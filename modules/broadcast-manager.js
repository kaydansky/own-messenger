export class BroadcastManager {
    constructor(app, authManager) {
        this.app = app;
        this.authManager = authManager;
    }

    async broadcastPublic() {
        const app = this.app;
        if (!app.user || app.user.is_anonymous === true) return;
        if (app.broadcastChannel?.type === 'public-polling') return;

        const pollIntervalMs = 5000;
        let isSyncing = false;

        const syncPublicEntries = async () => {
            if (isSyncing) return;
            if (!app.selectedDate) return;

            isSyncing = true;
            try {
                const result = await this.authManager.callDbAPI(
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

                if (app.broadcastChannel?.lastSignature !== nextSignature) {
                    if (!app.entries) app.entries = {};
                    app.entries[app.selectedDate] = nextEntries;
                    app.showEntries(app.selectedDate);
                    app.broadcastChannel.lastSignature = nextSignature;
                }
            } catch (error) {
                console.error('[Broadcast] Error syncing public entries:', error);
            } finally {
                isSyncing = false;
            }
        };

        app.broadcastChannel = {
            type: 'public-polling',
            intervalId: null,
            pollIntervalMs,
            syncPublicEntries,
            lastSignature: null
        };

        await syncPublicEntries();

        const intervalId = setInterval(() => {
            syncPublicEntries();
        }, pollIntervalMs);

        app.broadcastChannel.intervalId = intervalId;

        console.log('[Broadcast] Started public entries polling via /api/rpc/broadcast');
    }

    async broadcastPrivate() {
        const app = this.app;
        if (!app.user || app.user.is_anonymous === true) {
            return;
        }
        if (app.privateBroadcastChannel?.type === 'private-polling') {
            return;
        }

        const pollIntervalMs = 3000;
        let isSyncing = false;

        const syncPrivateMessages = async () => {
            if (isSyncing) return;
            if (!app.user?.id) return;

            isSyncing = true;
            try {
                const result = await this.authManager.callDbAPI(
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

                    if (app.privateBroadcastChannel?.lastSignature !== nextSignature) {
                        app.conversationMessages = processed;
                        const conversationContainer = document.getElementById('conversationMessages');
                        if (conversationContainer) {
                            conversationContainer.innerHTML = '';
                            await app.renderConversationMessages(app.conversationMessages, conversationContainer);
                            conversationContainer.scrollTop = conversationContainer.scrollHeight;
                        }
                        app.privateBroadcastChannel.lastSignature = nextSignature;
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

        app.privateBroadcastChannel = {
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

        const intervalId = setInterval(() => {
            syncPrivateMessages();
        }, pollIntervalMs);

        app.privateBroadcastChannel.intervalId = intervalId;

        console.log('[Broadcast] Started private messages polling via /api/rpc/broadcast');
    }

    // Send typing indicator to a contact
    async sendTypingIndicator(contactId, isTyping) {
        const app = this.app;
        if (!app.user || app.user.is_anonymous === true) return;
        
        // Ensure broadcast channel is initialized
        if (!app.privateBroadcastChannel) {
            await this.broadcastPrivate();
            // If still not available after initialization, exit
            if (!app.privateBroadcastChannel) return;
        }

        try {
            await app.privateBroadcastChannel.send({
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
}    