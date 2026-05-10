export class BroadcastManager {
    constructor(app) {
        this.supabase = null;
        this.broadcastChannel = null;
        this.privateBroadcastChannel = null;
        this.app = app;
        this.unreadBadgeCount = null; // Cache for unread count, null means needs refresh
        this._privateRealtimeRecovering = false;
        this._publicRealtimeRecovering = false;
        this._publicRefreshTimer = null;
        this._publicReconcileInFlight = false;
        this._publicLifecycleHooksBound = false;
        this._onVisibilityReconcile = null;
        this._onOnlineReconcile = null;
        this._pollHydrationTimers = new Map();

        this._disableAutoLoopRequests = true;
        this._disableAutoPollingRpc = true;
        this._autoPollHydrationAllowedSources = new Set(['poll_create', 'poll_vote']);

        // Do NOT fail here if the CDN hasn't loaded yet.
        // We'll try to create the client lazily when realtime is actually needed.
        this._initSupabase();
    }

    _shouldAutoHydratePoll(source) {
        return this._autoPollHydrationAllowedSources.has(source);
    }

    _bindPublicLifecycleReconcileHooks() {
        if (this._publicLifecycleHooksBound || typeof document === 'undefined') return;

        if (this._disableAutoPollingRpc) return;
        
        if (this._disableAutoLoopRequests) {
            console.warn('[Broadcast] Lifecycle auto reconcile hooks disabled');
            return;
        }
        
        this._onVisibilityReconcile = () => {
            if (document.visibilityState === 'visible') {
                this.reconcilePublicFeed('visibilitychange');
            }
        };

        this._onOnlineReconcile = () => {
            this.reconcilePublicFeed('online');
        };

        document.addEventListener('visibilitychange', this._onVisibilityReconcile);
        window.addEventListener('online', this._onOnlineReconcile);
        this._publicLifecycleHooksBound = true;
    }

    _startPublicReconcileLoop() {
        if (this._publicRefreshTimer) clearInterval(this._publicRefreshTimer);

        if (this._disableAutoPollingRpc) return;
        
        this._bindPublicLifecycleReconcileHooks();

        if (this._disableAutoLoopRequests) {
            console.warn('[Broadcast] Auto reconcile loop disabled');
            return;
        }

        this._publicRefreshTimer = setInterval(() => {
            this.reconcilePublicFeed('interval');
        }, 15000);
    }

    async reconcilePublicFeed(reason = 'manual') {
        const app = this.app;
        if (!app.user || app.user.is_anonymous === true) return;
        if (this.broadcastChannel?.type === 'public-polling') return; // polling already reconciles
        if (this._publicReconcileInFlight) return;

        this._publicReconcileInFlight = true;
        try {
            if (app.isEntryFeedView) {
                // Reconcile visible feed window incrementally (no reset/full reload)
                const currentCount = (app.entryFeedEntries || []).length;
                const limit = Math.min(Math.max(currentCount + 20, app.entryFeedLimit || 30), 200);

                const rawFeed = await app._fetchUnifiedFeed({ limit, offset: 0, sort: 'desc' });
                const incoming = (rawFeed || [])
                    .filter(item => item?.id && item?.type)
                    .map(item => {
                        if (item.type === 'entry') {
                            return app._processDiaryEntry({
                                ...item,
                                parent_poll_id: item.parent_poll_id || item.poll_entry_id || null
                            }, item.username || null);
                        }

                        return {
                            id: item.id,
                            user_id: item.user_id,
                            question: item.question,
                            options: [],
                            createdAt: item.created_at,
                            username: item.username || null,
                            images: Array.isArray(item.images) ? item.images : [],
                            image: Array.isArray(item.images) ? (item.images[0] || null) : null,
                            type: 'poll',
                            date: item.date
                        };
                    })
                    .sort((a, b) => new Date(a.createdAt || 0) - new Date(b.createdAt || 0));

                let changed = false;
                for (const item of incoming) {
                    const before = JSON.stringify(
                        (app.entryFeedEntries || []).find(e => (e.type || 'entry') === (item.type || 'entry') && e.id === item.id) || null
                    );

                    app.upsertFeedItem(item);
                    app._upsertEntryInDateCache(item, item.date);

                    const after = JSON.stringify(
                        (app.entryFeedEntries || []).find(e => (e.type || 'entry') === (item.type || 'entry') && e.id === item.id) || null
                    );

                    if (before !== after) changed = true;

                    // if (item.type === 'poll') {
                    //     this._schedulePollHydration(item.id, item.date, 150);
                    // }
                }

                if (changed) {
                    app.renderEntryFeedFromState({ preserveScroll: true });
                }
            } else if (app.selectedDate) {
                // Reconcile selected day incrementally
                const [entriesData, pollsData] = await Promise.all([
                    app._fetchDiaryEntries({ date: app.selectedDate, sort: 'asc' }),
                    app._fetchPolls({ date: app.selectedDate })
                ]);

                const nextItems = [
                    ...(entriesData || []).map(e => app._processDiaryEntry(e, e.username || null)),
                    ...(pollsData || []).map(p => app._processPoll(p, p.username || null))
                ];

                const nextKeys = new Set(nextItems.map(e => `${e.type || 'entry'}:${e.id}`));
                const current = Array.isArray(app.entries?.[app.selectedDate]) ? app.entries[app.selectedDate] : [];
                const currentKeys = new Set(current.map(e => `${e.type || 'entry'}:${e.id}`));

                // Upsert changed/new
                nextItems.forEach(item => app._upsertEntryInDateCache(item, app.selectedDate));

                // Remove missing (deletes)
                if (app.entries?.[app.selectedDate]) {
                    app.entries[app.selectedDate] = app.entries[app.selectedDate].filter(
                        e => nextKeys.has(`${e.type || 'entry'}:${e.id}`)
                    );
                }

                // Hydrate polls in background (votes/options)
                // nextItems.filter(i => i.type === 'poll').forEach(p => {
                //     this._schedulePollHydration(p.id, app.selectedDate, 150);
                // });

                if (nextKeys.size !== currentKeys.size || [...nextKeys].some(k => !currentKeys.has(k))) {
                    app.showEntries(app.selectedDate);
                    app.renderCalendar();
                }
            }
        } catch (error) {
            console.warn(`[Broadcast] Public reconcile failed (${reason}):`, error);
        } finally {
            this._publicReconcileInFlight = false;
        }
    }

    async _attemptPublicRealtimeReconnectThenFallback(reason = 'unknown') {
        if (this._publicRealtimeRecovering) return;
        this._publicRealtimeRecovering = true;

        let fallbackReason = null;

        try {
            const app = this.app;
            if (!app.user || app.user.is_anonymous === true) return;

            const existingChannel = this.broadcastChannel;
            const isPollingChannel = existingChannel?.type === 'public-polling';
            if (isPollingChannel) return;

            if (existingChannel && this.supabase?.removeChannel) {
                try {
                    await this.supabase.removeChannel(existingChannel);
                } catch (removeError) {
                    console.warn('[Broadcast] Failed to remove public realtime channel before reconnect:', removeError);
                }
            }

            this.broadcastChannel = null;

            await new Promise(resolve => setTimeout(resolve, 1500));

            if (!app.user || app.user.is_anonymous === true) return;

            if (!this._initSupabase()) {
                fallbackReason = `supabase unavailable after reconnect attempt (${reason})`;
                return;
            }

            this._ensureRealtimeAuth();
            await this.broadcastPublic();

            const hasRealtimeChannel = this.broadcastChannel && this.broadcastChannel.type !== 'public-polling';
            if (hasRealtimeChannel) {
                console.log('[Broadcast] Reconnected public realtime channel successfully');
                return;
            }

            fallbackReason = `reconnect did not subscribe (${reason})`;
        } catch (error) {
            console.error('[Broadcast] Public realtime reconnect attempt failed:', error);
            fallbackReason = `reconnect error (${reason})`;
        } finally {
            this._publicRealtimeRecovering = false;
        }

        if (fallbackReason) {
            await this._switchPublicRealtimeToPolling(fallbackReason);
        }
    }

    async _switchPublicRealtimeToPolling(reason = 'unknown') {
        if (this._publicRealtimeRecovering) return;

        const existingChannel = this.broadcastChannel;
        if (existingChannel?.type === 'public-polling') return;

        const isRealtimeChannel = existingChannel && existingChannel.type !== 'public-polling';

        if (isRealtimeChannel && this.supabase?.removeChannel) {
            try {
                await this.supabase.removeChannel(existingChannel);
            } catch (removeError) {
                console.warn('[Broadcast] Failed to remove public realtime channel during fallback:', removeError);
            }
        }

        this.broadcastChannel = null;

        if (this._disableAutoLoopRequests) {
            console.warn(`[Broadcast] Public polling fallback blocked (auto loops disabled): ${reason}`);
            return;
        }

        console.warn(`[Broadcast] Switching public entries to polling (${reason})`);
        await this.broadcastPublicAPI();
    }

    _schedulePublicViewRefresh() {
        // keep method for compatibility, but do NOT hard-reload feed here anymore
        const app = this.app;
        if (!app.isEntryFeedView && app.selectedDate) {
            app.showEntries(app.selectedDate);
            app.renderCalendar();
        } else if (app.isEntryFeedView) {
            app.renderEntryFeedFromState({ preserveScroll: true });
        }
    }

    _initSupabase() {
        if (this.supabase) {
            this._ensureRealtimeAuth();
            return true;
        }
        if (typeof window !== 'undefined' && window.supabase?.createClient) {
            try {
                this.supabase = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
                this._ensureRealtimeAuth();
                return true;
            } catch (err) {
                console.warn('[Broadcast] Supabase client creation failed:', err);
            }
        }
        return false;
    }

    // Private channels require an authenticated JWT on the Realtime client.
    // Because this app manages its own auth session, we must push the token
    // into Supabase realtime explicitly.
    _ensureRealtimeAuth() {
        if (!this.supabase) return;
        const token = this.app.authManager?.getStoredAuthToken?.();
        if (token) {
            this.supabase.realtime.setAuth(token);
        }
    }

    // Update badge count directly without fetching from database
    _updateBadgeCount(delta) {
        const badge = document.getElementById('contactsTabBadge');
        if (!badge) return;

        // If we don't have a cached count, fetch it once
        if (this.unreadBadgeCount === null) {
            this.app.updateContactsTabBadge();
            return;
        }

        this.unreadBadgeCount = Math.max(0, this.unreadBadgeCount + delta);

        if (this.unreadBadgeCount > 0) {
            badge.textContent = this.unreadBadgeCount > 9 ? '9+' : this.unreadBadgeCount.toString();
            badge.classList.remove('hidden');
        } else {
            badge.classList.add('hidden');
        }
    }

    // Sync badge count with database (call periodically or when cache is stale)
    async syncBadgeCount() {
        if (this.app.updateContactsTabBadge) {
            await this.app.updateContactsTabBadge();
            // Note: updateContactsTabBadge updates the DOM directly, we don't update cache here
            // to avoid double-counting. Cache will be refreshed on next delta update.
            this.unreadBadgeCount = null; // Reset cache to force refresh on next delta
        }
    }

    _isSocketClosed1001Error(error) {
        const message = (error?.message || error || '').toString().toLowerCase();
        return message.includes('socket closed') && message.includes('1001');
    }

    async _attemptPrivateRealtimeReconnectThenFallback(reason = 'unknown') {
        if (this._privateRealtimeRecovering) return;
        this._privateRealtimeRecovering = true;

        let fallbackReason = null;

        try {
            const app = this.app;
            if (!app.user || app.user.is_anonymous === true) return;

            const existingChannel = this.privateBroadcastChannel;
            const isPollingChannel = existingChannel?.type === 'private-polling';
            if (isPollingChannel) return;

            if (existingChannel && this.supabase?.removeChannel) {
                try {
                    await this.supabase.removeChannel(existingChannel);
                } catch (removeError) {
                    console.warn('[Broadcast] Failed to remove private realtime channel before reconnect:', removeError);
                }
            }

            this.privateBroadcastChannel = null;

            // Retry once after a short delay (helps with transient browser/socket closes)
            await new Promise(resolve => setTimeout(resolve, 1500));

            if (!app.user || app.user.is_anonymous === true) return;

            if (!this._initSupabase()) {
                fallbackReason = `supabase unavailable after reconnect attempt (${reason})`;
                return;
            }

            this._ensureRealtimeAuth();
            await this.broadcastPrivate();

            const hasRealtimeChannel = this.privateBroadcastChannel && this.privateBroadcastChannel.type !== 'private-polling';
            if (hasRealtimeChannel) {
                console.log('[Broadcast] Reconnected private realtime channel successfully');
                return;
            }

            fallbackReason = `reconnect did not subscribe (${reason})`;
        } catch (error) {
            console.error('[Broadcast] Private realtime reconnect attempt failed:', error);
            fallbackReason = `reconnect error (${reason})`;
        } finally {
            this._privateRealtimeRecovering = false;
        }

        if (fallbackReason) {
            await this._switchPrivateRealtimeToPolling(fallbackReason);
        }
    }

    async _switchPrivateRealtimeToPolling(reason = 'unknown') {
        if (this._privateRealtimeRecovering) return;

        const existingChannel = this.privateBroadcastChannel;
        if (existingChannel?.type === 'private-polling') {
            return;
        }

        const isRealtimeChannel = existingChannel && existingChannel.type !== 'private-polling';

        if (isRealtimeChannel && this.supabase?.removeChannel) {
            try {
                await this.supabase.removeChannel(existingChannel);
            } catch (removeError) {
                console.warn('[Broadcast] Failed to remove private realtime channel during fallback:', removeError);
            }
        }

        this.privateBroadcastChannel = null;

        if (this._disableAutoLoopRequests) {
            console.warn(`[Broadcast] Private polling fallback blocked (auto loops disabled): ${reason}`);
            return;
        }

        console.warn(`[Broadcast] Switching private messages to polling (${reason})`);
        await this.broadcastPrivateAPI();
    }

    // NEW: best-effort date resolver from client cache
    _resolvePollDateFromCache(pollId) {
        const app = this.app;

        const fromFeed = (app.entryFeedEntries || []).find(e => e.type === 'poll' && e.id === pollId);
        if (fromFeed?.date) return fromFeed.date;

        const dateKeys = Object.keys(app.entries || {});
        for (const dateKey of dateKeys) {
            const found = (app.entries[dateKey] || []).find(e => e.type === 'poll' && e.id === pollId);
            if (found) return found.date || dateKey;
        }

        return null;
    }

    // Debounce + single place to hydrate/repaint poll
    _schedulePollHydration(pollId, dateHint = null, delayMs = 250, source = 'unknown') {
        if (!pollId) return;
        if (!this._shouldAutoHydratePoll(source)) return;

        const existing = this._pollHydrationTimers.get(pollId);
        if (existing) clearTimeout(existing);

        const app = this.app;
        const maxAttempts = source === 'poll_create' ? 6 : 1;
        let attempt = 0;

        const runHydration = async () => {
            attempt += 1;
            this._pollHydrationTimers.delete(pollId);

            const pollDate = dateHint || this._resolvePollDateFromCache(pollId);
            if (!pollDate) return;

            try {
                const hydratedPoll = await app.hydratePollForRealtime(pollId, pollDate);

                const optionsCount = Array.isArray(hydratedPoll?.options) ? hydratedPoll.options.length : 0;
                const shouldRetryCreate = source === 'poll_create' && optionsCount < 2 && attempt < maxAttempts;

                if (!hydratedPoll || shouldRetryCreate) {
                    if (attempt < maxAttempts) {
                        const retryDelay = Math.min(1200, delayMs + attempt * 200);
                        const retryTimer = setTimeout(runHydration, retryDelay);
                        this._pollHydrationTimers.set(pollId, retryTimer);
                    }
                    return;
                }

                app._upsertEntryInDateCache(hydratedPoll, pollDate);

                if (app.isEntryFeedView) {
                    app.upsertFeedItem(hydratedPoll);
                    app.renderEntryFeedFromState({ preserveScroll: true });
                } else if (app.selectedDate === pollDate) {
                    app.showEntries(app.selectedDate);
                }

                app.renderCalendar();
            } catch (err) {
                console.warn('[Broadcast] Poll hydrate failed:', err);

                if (source === 'poll_create' && attempt < maxAttempts) {
                    const retryDelay = Math.min(1200, delayMs + attempt * 200);
                    const retryTimer = setTimeout(runHydration, retryDelay);
                    this._pollHydrationTimers.set(pollId, retryTimer);
                }
            }
        };

        const timer = setTimeout(runHydration, delayMs);
        this._pollHydrationTimers.set(pollId, timer);
    }

    async broadcastPublicAPI() {
        const app = this.app;
        if (!app.user || app.user.is_anonymous === true) return;
        if (this.broadcastChannel?.type === 'public-polling') return;
        
        const pollIntervalMs = 5000;
        let isSyncing = false;

        const syncPublicEntries = async () => {
            if (isSyncing) return;
            if (!app.selectedDate) return;

            isSyncing = true;
            try {
                // Feed mode: use unified feed refresh (includes polls)
                if (app.isEntryFeedView) {
                    await app.showEntryFeedView({ reset: true });
                    return;
                }
                
                const result = await this.app.authManager.callDbAPI(
                    'get_public_broadcast_entries',
                    { date: app.selectedDate },
                    '/api/rpc/broadcast'
                );

                if (result?.error) {
                    console.error('[Broadcast] Failed to fetch public entries:', result.error);
                    return;
                }

                const data = Array.isArray(result?.data) ? result.data : [];
                const processedEntries = data.map(entry => app._processDiaryEntry(entry, null));
                const existingForDate = Array.isArray(app.entries?.[app.selectedDate])
                    ? app.entries[app.selectedDate]
                    : [];
                const pollsForDate = existingForDate.filter(entry => entry.type === 'poll');
                const nextEntries = [...pollsForDate, ...processedEntries];

                const nextSignature = JSON.stringify(
                    nextEntries
                        .map(entry => `${entry.id}:${entry.updatedAt || entry.createdAt || ''}:${entry.type}`)
                        .sort()
                );

                if (this.broadcastChannel?.lastSignature !== nextSignature) {
                    if (!app.entries) app.entries = {};
                    app.entries[app.selectedDate] = nextEntries;
                    app.showEntries(app.selectedDate);
                    this.broadcastChannel.lastSignature = nextSignature;
                }
            } catch (error) {
                console.error('[Broadcast] Error syncing public entries:', error);
            } finally {
                isSyncing = false;
            }
        };

        this.broadcastChannel = {
            type: 'public-polling',
            intervalId: null,
            pollIntervalMs,
            syncPublicEntries,
            lastSignature: null
        };

        await syncPublicEntries();

        if (this._disableAutoLoopRequests) {
            console.warn('[Broadcast] Public polling interval disabled');
            return;
        }

        const intervalId = setInterval(() => {
            syncPublicEntries();
        }, pollIntervalMs);

        this.broadcastChannel.intervalId = intervalId;

        console.log('[Broadcast] Started public entries polling via /api/rpc/broadcast');
    }

    async broadcastPrivateAPI() {
        const app = this.app;
        if (!app.user || app.user.is_anonymous === true) {
            return;
        }
        if (this.privateBroadcastChannel?.type === 'private-polling') {
            return;
        }

        const pollIntervalMs = 3000;
        let isSyncing = false;

        const syncPrivateMessages = async () => {
            if (isSyncing) return;
            if (!app.user?.id) return;

            isSyncing = true;
            try {
                const result = await this.app.authManager.callDbAPI(
                    'get_private_broadcast_messages',
                    { userId: app.user.id },
                    '/api/rpc/broadcast'
                );

                if (result?.error) {
                    console.error('[Broadcast] Failed to fetch private messages:', result.error);
                    return;
                }

                const rawMessages = Array.isArray(result?.data) ? result.data : [];
                const users = await app.fetchUsers();
                const userMap = new Map(users.map(u => [u.id, u.username]));

                if (app.user && app.user.id) {
                    const currentUsername = app.user.user_metadata?.username || app.user.email || 'Unknown';
                    userMap.set(app.user.id, currentUsername);
                }

                if (app.currentViewingUserId) {
                    const filteredRaw = rawMessages.filter(msg =>
                        (msg.sender_id === app.user.id && msg.contact_id === app.currentViewingUserId) ||
                        (msg.sender_id === app.currentViewingUserId && msg.contact_id === app.user.id)
                    );

                    const byId = new Map(filteredRaw.map(msg => [msg.id, msg]));
                    const processed = filteredRaw.map(msg => {
                        let parent_entry = null;
                        if (msg.parent_entry_id) {
                            const parentMsg = byId.get(msg.parent_entry_id) || app.conversationMessages?.find(m => m.id === msg.parent_entry_id);
                            if (parentMsg) {
                                parent_entry = {
                                    id: parentMsg.id,
                                    username: userMap.get(parentMsg.sender_id) || parentMsg.username || null,
                                    text: app.truncateQuote(parentMsg.message_text || parentMsg.text) || null,
                                    images: parentMsg.images || [],
                                    created_at: parentMsg.created_at || parentMsg.createdAt || null
                                };
                            }
                        }

                        const date = new Date(msg.created_at).toISOString().split('T')[0];
                        const senderUsername = userMap.get(msg.sender_id) || null;
                        const forwarded_from_username = msg.forwarded_from
                            ? (userMap.get(msg.forwarded_from) || null)
                            : null;

                        return app._processDiaryEntry({
                            id: msg.id,
                            user_id: msg.sender_id,
                            username: senderUsername,
                            text: msg.message_text,
                            images: msg.images || [],
                            created_at: msg.created_at,
                            updated_at: msg.edit_timestamp || msg.created_at,
                            is_edited: msg.edited || false,
                            edit_date: msg.edit_timestamp || null,
                            read: msg.read || false,
                            read_timestamp: msg.read_timestamp || null,
                            type: 'private_message',
                            date,
                            contact_id: msg.contact_id,
                            parent_entry,
                            forwarded_from_id: msg.forwarded_from || null,
                            forwarded_from_username
                        }, null);
                    }).sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));

                    const nextSignature = JSON.stringify(
                        processed
                            .map(msg => `${msg.id}:${msg.updatedAt || msg.createdAt || ''}:${msg.read ? 1 : 0}`)
                            .sort()
                    );

                    if (this.privateBroadcastChannel?.lastSignature !== nextSignature) {
                        app.conversationMessages = processed;
                        const conversationContainer = document.getElementById('conversationMessages');
                        if (conversationContainer) {
                            conversationContainer.innerHTML = '';
                            await app.renderConversationMessages(app.conversationMessages, conversationContainer);
                            conversationContainer.scrollTop = conversationContainer.scrollHeight;
                        }
                        this.privateBroadcastChannel.lastSignature = nextSignature;
                    }
                }

                if (app.conversationManager && app.conversationManager.loadContactsList) {
                    setTimeout(() => {
                        app.conversationManager.loadContactsList(true);
                    }, 300);
                }
            } catch (error) {
                console.error('[Broadcast] Error syncing private messages:', error);
            } finally {
                isSyncing = false;
            }
        };

        this.privateBroadcastChannel = {
            type: 'private-polling',
            intervalId: null,
            pollIntervalMs,
            syncPrivateMessages,
            lastSignature: null,
            send: async () => {
                // no-op for compatibility when sendTypingIndicator calls channel.send
                return null;
            }
        };

        await syncPrivateMessages();

        if (this._disableAutoLoopRequests) {
            console.warn('[Broadcast] Private polling interval disabled');
            return;
        }

        const intervalId = setInterval(() => {
            syncPrivateMessages();
        }, pollIntervalMs);

        this.privateBroadcastChannel.intervalId = intervalId;

        console.log('[Broadcast] Started private messages polling via /api/rpc/broadcast');
    }

    async broadcastPublic() {
        const app = this.app;
        if (!app.user || app.user.is_anonymous === true) return;

        if (!this._initSupabase()) {
            console.warn('[Broadcast] Supabase not available, falling back to public polling');
            return this.broadcastPublicAPI();
        }

        if (this.broadcastChannel) return;

        const channel = this.supabase.channel('diary:entries', { config: { private: true } });

        this.broadcastChannel = channel
            .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'diary_entries' }, (payload) => {
                const data = payload.new;
                const resolved = app._resolveEntryParentRefs ? app._resolveEntryParentRefs(data) : data;
                const newEntry = app._processDiaryEntry(data, null);

                app._upsertEntryInDateCache(newEntry, data.date);
                app.upsertFeedItem(newEntry);

                // Skip rerender if this is local echo of just-saved item
                if (app._isRecentLocalFeedMutation?.('entry', data.id)) return;

                if (app.isEntryFeedView) {
                    app.upsertFeedItem(newEntry);
                    app.renderEntryFeedFromState({ preserveScroll: true });
                } else {
                    if (app.selectedDate === data.date) app.showEntries(app.selectedDate);
                    app.renderCalendar();
                }
            })
            .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'diary_entries' }, (payload) => {
                const data = payload.new;
                const resolved = app._resolveEntryParentRefs ? app._resolveEntryParentRefs(data) : data;
                const updatedEntry = app._processDiaryEntry(data, null);
                app._upsertEntryInDateCache(updatedEntry, data.date);

                if (app.isEntryFeedView) {
                    app.upsertFeedItem(updatedEntry);
                    app.renderEntryFeedFromState({ preserveScroll: true });
                } else {
                    if (app.selectedDate === data.date) app.showEntries(app.selectedDate);
                    app.renderCalendar();
                }
            })
            .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'diary_entries' }, (payload) => {
                const deletedId = payload.old?.id;
                if (!deletedId) return;

                app._removeEntryFromDateCache(deletedId);
                app.removeFeedItem(deletedId);

                // Skip rerender if this is local echo of just-deleted item
                if (app._isRecentLocalFeedMutation?.('entry', deletedId)) return;

                if (app.isEntryFeedView) app.renderEntryFeedFromState({ preserveScroll: true });
                else { 
                    if (app.selectedDate) app.showEntries(app.selectedDate); 
                    app.renderCalendar(); 
                }
            })
            .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'polls' }, async (payload) => {
                const data = payload.new;

                const optimisticPoll = {
                    id: data.id,
                    user_id: data.user_id,
                    question: data.question,
                    options: [],
                    createdAt: data.created_at,
                    username: data.username || null,
                    images: Array.isArray(data.images) ? data.images : [],
                    image: Array.isArray(data.images) ? (data.images[0] || null) : null,
                    type: 'poll',
                    date: data.date
                };

                app._upsertEntryInDateCache(optimisticPoll, data.date);

                if (app.isEntryFeedView) {
                    app.upsertFeedItem(optimisticPoll);
                    app.renderEntryFeedFromState({ preserveScroll: true });
                } else {
                    if (app.selectedDate === data.date) app.showEntries(app.selectedDate);
                    app.renderCalendar();
                }

                // IMPORTANT: hydrate options for broadcasted new poll
                this._schedulePollHydration(data.id, data.date, 350, 'poll_create');
            })
            .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'polls' }, async (payload) => {
                const data = payload.new;
                const optimisticPoll = {
                    id: data.id,
                    user_id: data.user_id,
                    question: data.question,
                    options: [],
                    createdAt: data.created_at,
                    username: data.username || null,
                    images: Array.isArray(data.images) ? data.images : [],
                    image: Array.isArray(data.images) ? (data.images[0] || null) : null,
                    type: 'poll',
                    date: data.date
                };

                app._upsertEntryInDateCache(optimisticPoll, data.date);

                if (app.isEntryFeedView) {
                    app.upsertFeedItem(optimisticPoll);
                    app.renderEntryFeedFromState({ preserveScroll: true });
                } else {
                    if (app.selectedDate === data.date) app.showEntries(app.selectedDate);
                    app.renderCalendar();
                }

                // this._schedulePollHydration(data.id, data.date);
            })
            .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'polls' }, (payload) => {
                const deletedId = payload.old?.id;
                if (!deletedId) return;

                app._removeEntryFromDateCache(deletedId);
                app.removeFeedItem(deletedId);

                if (app.isEntryFeedView) {
                    app.renderEntryFeedFromState({ preserveScroll: true });
                } else {
                    if (app.selectedDate) app.showEntries(app.selectedDate);
                    app.renderCalendar();
                }
            })

            .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'poll_votes' }, (payload) => {
                const pollId = payload.new?.poll_id;
                this._schedulePollHydration(pollId, null, 250, 'poll_vote');
            })
            .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'poll_votes' }, (payload) => {
                const pollId = payload.old?.poll_id;
                this._schedulePollHydration(pollId, null, 250, 'poll_vote');
            })
            .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'poll_votes' }, (payload) => {
                const pollId = payload.new?.poll_id || payload.old?.poll_id;
                this._schedulePollHydration(pollId, null, 250, 'poll_vote');
            })

            .on('error', async (error) => {
                console.error('[Broadcast] Public entries channel error:', error);
                if (this._isSocketClosed1001Error(error)) {
                    await this._attemptPublicRealtimeReconnectThenFallback('socket closed 1001');
                }
            })
            .on('close', async () => {
                console.log('[Broadcast] Public entries channel closed');
                if (app.user && app.user.is_anonymous !== true) {
                    await this._attemptPublicRealtimeReconnectThenFallback('channel close event');
                }
            })
            .subscribe(async (status, err) => {
                if (err) {
                    console.error('[Broadcast] Public entries channel subscription error:', err);
                    if (this._isSocketClosed1001Error(err)) {
                        await this._attemptPublicRealtimeReconnectThenFallback('subscription socket closed 1001');
                        return;
                    }
                }

                if (status === 'SUBSCRIBED') {
                    console.log('[Broadcast] Subscribed to public realtime channel');
                    if (!this._disableAutoPollingRpc) {
                        this._startPublicReconcileLoop();
                        this.reconcilePublicFeed('subscribed');
                    }
                } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
                    console.warn('[Broadcast] Public realtime unavailable, attempting reconnect. Status:', status);
                    await this._attemptPublicRealtimeReconnectThenFallback(`status ${status}`);
                } else {
                    console.log('[Broadcast] Public channel status:', status);
                }
            });
    }

    async broadcastPrivate() {
        const app = this.app;
        if (!app.user || app.user.is_anonymous === true) {
            return;
        }

        // If Supabase isn't available, fall back to API polling so the app still works
        if (!this._initSupabase()) {
            console.warn('[Broadcast] Supabase not available, falling back to private polling');
            return this.broadcastPrivateAPI();
        }

        if (this.privateBroadcastChannel) {
            return;
        }

        const userId = app.user.id;
        const usernameCache = new Map();
        let userCacheInitialized = false;
        let contactsRefreshTimer = null;

        const getCurrentUsername = () => app.user?.user_metadata?.username || app.user?.email || 'Unknown';

        const ensureUsernameCache = async () => {
            if (userCacheInitialized) return;
            const users = await app.fetchUsers();
            users.forEach((u) => usernameCache.set(u.id, u.username));
            usernameCache.set(userId, getCurrentUsername());
            userCacheInitialized = true;
        };

        const scheduleContactsRefresh = () => {
            if (!app.conversationManager?.loadContactsList) return;
            if (contactsRefreshTimer) {
                clearTimeout(contactsRefreshTimer);
            }
            contactsRefreshTimer = setTimeout(async () => {
                await app.conversationManager.loadContactsList(true);
                // Sync badge count with database after contacts refresh to correct any drift
                await this.syncBadgeCount();
                contactsRefreshTimer = null;
            }, 300);
        };

        const channel = this.supabase.channel('private:messages', { config: { private: true } });
        
        this.privateBroadcastChannel = channel
            .on('postgres_changes', {
                event: 'INSERT',
                schema: 'public',
                table: 'private_messages'
            }, async (payload) => {
                const data = payload.new;
                if (data.sender_id !== userId && data.contact_id !== userId) {
                    return;
                }

                await ensureUsernameCache();
                const senderUsername = usernameCache.get(data.sender_id) || null;
                const forwarded_from_username = data.forwarded_from
                    ? (usernameCache.get(data.forwarded_from) || null)
                    : null;

                const otherUserId = data.sender_id === userId ? data.contact_id : data.sender_id;

                let parent_entry = null;
                if (data.parent_entry_id) {
                    const parentMsg = app.conversationMessages?.find(msg => msg.id === data.parent_entry_id);
                    if (parentMsg) {
                        parent_entry = {
                            id: parentMsg.id,
                            username: parentMsg.username || null,
                            text: app.truncateQuote(parentMsg.text) || null,
                            images: parentMsg.images || [],
                            createdAt: parentMsg.createdAt || parentMsg.created_at || null
                        };
                    }
                }

                const date = new Date(data.created_at).toISOString().split('T')[0];
                const rawMessage = {
                    id: data.id,
                    user_id: data.sender_id,
                    username: senderUsername,
                    text: data.message_text,
                    images: data.images || [],
                    created_at: data.created_at,
                    updated_at: data.edit_timestamp || data.created_at,
                    is_edited: data.edited || false,
                    edit_date: data.edit_timestamp || null,
                    read: data.read || false,
                    read_timestamp: data.read_timestamp || null,
                    type: 'private_message',
                    date,
                    contact_id: data.contact_id,
                    parent_entry,
                    forwarded_from_id: data.forwarded_from || null,
                    forwarded_from_username
                };

                const newMessage = app._processDiaryEntry(rawMessage, null);

                if (app.currentViewingUserId === otherUserId) {
                    if (!Array.isArray(app.conversationMessages)) {
                        app.conversationMessages = [];
                    }

                    if (!app.conversationMessages.find(msg => msg.id === newMessage.id)) {
                        app.conversationMessages.push(newMessage);
                        app.conversationMessages.sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));

                        const conversationContainer = document.getElementById('conversationMessages');
                        if (conversationContainer) {
                            try {
                                await app.renderConversationMessages([newMessage], conversationContainer);
                                conversationContainer.scrollTop = conversationContainer.scrollHeight;
                            } catch (error) {
                                console.error('[Broadcast] Error rendering message:', error);
                            }
                        }
                    }
                }

                // Update badge count efficiently: increment only if message is unread and for current user
                // Message is for current user when they are the recipient (contact_id === userId)
                const isIncomingMessage = data.contact_id === userId;
                const isUnread = data.read === false;
                if (isIncomingMessage && isUnread) {
                    this._updateBadgeCount(1);
                }

                scheduleContactsRefresh();
            })
            .on('postgres_changes', {
                event: 'DELETE',
                schema: 'public',
                table: 'private_messages'
            }, async (payload) => {
                const data = payload.old;

                let userInvolved = false;
                if (data.sender_id !== undefined || data.contact_id !== undefined) {
                    userInvolved = data.sender_id === userId || data.contact_id === userId;
                } else {
                    userInvolved = true;
                }
                if (!userInvolved) {
                    return;
                }

                const deletedId = data.id;
                if (Array.isArray(app.conversationMessages)) {
                    const index = app.conversationMessages.findIndex(msg => msg.id === deletedId);

                    if (index !== -1) {
                        app.conversationMessages.splice(index, 1);

                        const conversationContainer = document.getElementById('conversationMessages');
                        if (conversationContainer) {
                            try {
                                await app.renderConversationMessages(app.conversationMessages, conversationContainer, false, true);
                            } catch (error) {
                                console.error('[Broadcast] Error re-rendering conversation:', error);
                            }
                        }
                    }
                }

                // Update badge count efficiently: decrement only if deleted message was unread and for current user
                const isIncomingMessage = data.contact_id === userId;
                const wasUnread = data.read === false;
                if (isIncomingMessage && wasUnread) {
                    this._updateBadgeCount(-1);
                }

                scheduleContactsRefresh();
            })
            .on('postgres_changes', {
                event: 'UPDATE',
                schema: 'public',
                table: 'private_messages'
            }, async (payload) => {
                const data = payload.new;
                const oldData = payload.old;
                if (data.sender_id !== userId && data.contact_id !== userId) {
                    return;
                }

                const updatedId = data.id;
                if (Array.isArray(app.conversationMessages)) {
                    const index = app.conversationMessages.findIndex(msg => msg.id === updatedId);
                    if (index !== -1) {
                        const existing = app.conversationMessages[index];
                        app.conversationMessages[index] = {
                            ...existing,
                            text: data.message_text ?? existing.text,
                            images: data.images ?? existing.images,
                            isEdited: data.edited ?? existing.isEdited,
                            editDate: data.edit_timestamp ?? existing.editDate,
                            read: data.read ?? existing.read,
                            readTimestamp: data.read_timestamp ?? existing.readTimestamp,
                            updatedAt: data.edit_timestamp || data.created_at || existing.updatedAt
                        };

                        const conversationContainer = document.getElementById('conversationMessages');
                        if (conversationContainer) {
                            try {
                                await app.renderConversationMessages(app.conversationMessages, conversationContainer, false, true);
                            } catch (error) {
                                console.error('[Broadcast] Error re-rendering conversation after update:', error);
                            }
                        }
                    }
                }

                // Update badge count efficiently: adjust based on read status change
                // Only incoming messages (contact_id === userId) affect the badge
                const isIncomingMessage = data.contact_id === userId;
                if (isIncomingMessage && oldData && oldData.read !== undefined) {
                    const wasUnread = oldData.read === false;
                    const isUnread = data.read === false;
                    
                    if (wasUnread && !isUnread) {
                        // Marked as read: decrement
                        this._updateBadgeCount(-1);
                    } else if (!wasUnread && isUnread) {
                        // Marked as unread: increment
                        this._updateBadgeCount(1);
                    }
                }

                scheduleContactsRefresh();
            })
            .on('broadcast', { event: 'typing' }, (payload) => {
                const { userId: typingUserId, contactId, isTyping, username } = payload.payload;
                if (contactId !== userId) return;

                if (app.currentViewingUserId === typingUserId) {
                    app.showTypingIndicator(typingUserId, username, isTyping);
                }
            })
            .on('error', async (error) => {
                console.error('[Broadcast] Private messages channel error:', error);
                if (this._isSocketClosed1001Error(error)) {
                    await this._attemptPrivateRealtimeReconnectThenFallback('socket closed 1001');
                }
            })
            .on('close', async () => {
                console.log('[Broadcast] Private messages channel closed');

                // Some browsers (notably Firefox) may close websocket channels on lifecycle changes.
                // Retry realtime once, then fail over to polling if still unavailable.
                if (app.user && app.user.is_anonymous !== true) {
                    await this._attemptPrivateRealtimeReconnectThenFallback('channel close event');
                }
            })
            .subscribe(async (status, err) => {
                if (err) {
                    console.error('[Broadcast] Private messages channel subscription error:', err);
                    if (this._isSocketClosed1001Error(err)) {
                        await this._attemptPrivateRealtimeReconnectThenFallback('subscription socket closed 1001');
                        return;
                    }
                }

                if (status === 'SUBSCRIBED') {
                    console.log('[Broadcast] Subscribed to private messages realtime channel');
                } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
                    console.warn('[Broadcast] Private messages realtime unavailable, attempting reconnect. Status:', status);
                    await this._attemptPrivateRealtimeReconnectThenFallback(`status ${status}`);
                } else {
                    console.log('[Broadcast] Private messages channel status:', status);
                }
            });


    }


    // Send typing indicator to a contact
    async sendTypingIndicator(contactId, isTyping) {
        const app = this.app;
        if (!app.user || app.user.is_anonymous === true) return;
        
        // Ensure broadcast channel is initialized
        if (!this.privateBroadcastChannel) {
            await this.broadcastPrivate();
            // If still not available after initialization, exit
            if (!this.privateBroadcastChannel) return;
        }

        // If we're using the polling fallback, typing indicators aren't supported
        if (this.privateBroadcastChannel.type === 'private-polling') {
            return;
        }

        try {
            await this.privateBroadcastChannel.send({
                type: 'broadcast',
                event: 'typing',
                payload: {
                    userId: app.user.id,
                    contactId,
                    isTyping,
                    username: app.user.user_metadata?.username || app.user.email || 'Unknown'
                }
            });
        } catch (error) {
            console.error('Failed to send typing indicator:', error);
        }
    }

    // Stop all broadcast polling intervals
    stopBroadcasting() {
        const app = this.app;
        
        if (this.broadcastChannel?.intervalId) {
            clearInterval(this.broadcastChannel.intervalId);
            this.broadcastChannel.intervalId = null;
            console.log('[Broadcast] Stopped public entries polling');
        }
        
        if (this.privateBroadcastChannel?.intervalId) {
            clearInterval(this.privateBroadcastChannel.intervalId);
            this.privateBroadcastChannel.intervalId = null;
            console.log('[Broadcast] Stopped private messages polling');
        }

        if (this._publicRefreshTimer) {
            clearInterval(this._publicRefreshTimer);
            this._publicRefreshTimer = null;
        }

        if (this._publicLifecycleHooksBound) {
            document.removeEventListener('visibilitychange', this._onVisibilityReconcile);
            window.removeEventListener('online', this._onOnlineReconcile);
            this._publicLifecycleHooksBound = false;
            this._onVisibilityReconcile = null;
            this._onOnlineReconcile = null;
        }
        
        // Reset badge cache to force refresh on next initialization
        this.unreadBadgeCount = null;
    }

    // Restart public entries polling (if user is authenticated)
    restartPublicBroadcasting() {
        const app = this.app;
        if (!app.user || app.user.is_anonymous === true) return;
        
        if (this.broadcastChannel?.type === 'public-polling') {
            this.broadcastChannel.lastSignature = null;
            if (this.broadcastChannel.intervalId) {
                clearInterval(this.broadcastChannel.intervalId);
            }
            this.broadcastPublic();
        } else {
            this.broadcastPublic();
        }
    }

    // Restart private messages polling (if user is authenticated)
    restartPrivateBroadcasting() {
        const app = this.app;
        if (!app.user || app.user.is_anonymous === true) return;
        
        if (this.privateBroadcastChannel?.type === 'private-polling') {
            this.privateBroadcastChannel.lastSignature = null;
            if (this.privateBroadcastChannel.intervalId) {
                clearInterval(this.privateBroadcastChannel.intervalId);
            }
            app.broadcastPrivate();
        } else {
            app.broadcastPrivate();
        }
    }

    // Restart all broadcast polling
    restartBroadcasting() {
        this.restartPublicBroadcasting();
        this.restartPrivateBroadcasting();
    }
}