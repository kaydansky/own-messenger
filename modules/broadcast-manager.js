export class BroadcastManager {
    constructor(app) {
        this.app = app;
    }

    async broadcastPublic() {
        const app = this.app;
        if (!app.user || app.user.is_anonymous === true) return;
        if (app.broadcastChannel) return;

        app.broadcastChannel = app.supabase.channel('diary:entries', { config: { private: true } })
            .on('postgres_changes', {
                event: 'INSERT',
                schema: 'public',
                table: 'diary_entries'
            }, (payload) => {
                const data = payload.new;
                if (app.user.id === data.user_id) return;
                if (data.fire_time && new Date(data.fire_time) > new Date()) return;

                const newEntry = {
                    id: data.id,
                    user_id: data.user_id,
                    username: data.username,
                    text: data.text,
                    images: data.images || [],
                    type: 'entry',
                    createdAt: data.created_at,
                    updatedAt: data.updated_at,
                    isEdited: data.is_edited || false,
                    editDate: data.edit_date || null
                };

                if (!app.entries[data.date]) {
                    app.entries[data.date] = [];
                }
                app.entries[data.date].push(newEntry);
                app.showEntries(app.selectedDate);
            })
            .on('postgres_changes', {
                event: 'DELETE',
                schema: 'public',
                table: 'diary_entries'
            }, (payload) => {
                const data = payload.old;
                const deletedId = data.id;
                
                if (!app.entries || !app.selectedDate || !app.entries[app.selectedDate]) {
                    console.warn('Cannot delete entry: entries or selectedDate missing', { entries: app.entries, selectedDate: app.selectedDate });
                    return;
                }
                app.entries[app.selectedDate] = app.entries[app.selectedDate].filter(e => e.id !== deletedId);
                app.showEntries(app.selectedDate);
            })
            .subscribe((status) => {
                if (status === 'SUBSCRIBED') {
                    console.log('Subscribed to diary realtime channel');
                } else {
                    console.log('Channel status:', status);
                }
            });
    }

    async broadcastPrivate() {
        const app = this.app;
        if (!app.user || app.user.is_anonymous === true) {
            return;
        }
        if (app.privateBroadcastChannel) {
            return;
        }

        const channel = app.supabase.channel('private:messages', { config: { private: true } });
        
        app.privateBroadcastChannel = channel
            .on('postgres_changes', {
                event: 'INSERT',
                schema: 'public',
                table: 'private_messages'
            }, async (payload) => {
                const data = payload.new;
                const userId = app.user.id;
                // Check if the message involves the current user
                if (data.sender_id !== userId && data.contact_id !== userId) {
                    return;
                }

                // Fetch sender username (we may need to get from user map)
                const users = await app.fetchUsers();
                const userMap = new Map(users.map(u => [u.id, u.username]));
                if (app.user && app.user.id) {
                    const currentUsername = app.user.user_metadata?.username || app.user.email || 'Unknown';
                    userMap.set(app.user.id, currentUsername);
                }
                const senderUsername = userMap.get(data.sender_id) || null;

                // Determine the other user's ID
                const otherUserId = data.sender_id === userId ? data.contact_id : data.sender_id;

                // Compute forwarded_from_username if forwarded_from exists
                let forwarded_from_username = null;
                if (data.forwarded_from) {
                    forwarded_from_username = userMap.get(data.forwarded_from) || null;
                }

                // Compute parent_entry if parent_entry_id exists
                let parent_entry = null;
                if (data.parent_entry_id) {
                    // Try to find parent message in conversationMessages
                    const parentMsg = app.conversationMessages?.find(msg => msg.id === data.parent_entry_id);
                    if (parentMsg) {
                        parent_entry = {
                            id: parentMsg.id,
                            username: parentMsg.username || null,
                            text: app.truncateQuote(parentMsg.text) || null,
                            images: parentMsg.images || [],
                            createdAt: parentMsg.created_at
                        };
                    }
                }

                // Create a message object similar to fetchPrivateConversation format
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
                    parent_entry: parent_entry,
                    forwarded_from_id: data.forwarded_from || null,
                    forwarded_from_username: forwarded_from_username
                };

                // Process through app._processDiaryEntry to ensure consistent property names
                const newMessage = app._processDiaryEntry(rawMessage, null);

                // If we have a conversation open with the other user, add the message
                if (app.currentViewingUserId === otherUserId) {
                    if (!Array.isArray(app.conversationMessages)) {
                        app.conversationMessages = [];
                    }
                    // Check if message already exists (idempotency)
                    if (!app.conversationMessages.find(msg => msg.id === newMessage.id)) {
                        app.conversationMessages.push(newMessage);
                        // Keep sorted chronologically (use createdAt property after processing)
                        app.conversationMessages.sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
                        // Render the new message
                        const conversationContainer = document.getElementById('conversationMessages');
                        if (conversationContainer) {
                            try {
                                await app.renderConversationMessages([newMessage], conversationContainer);
                                // Scroll to bottom
                                conversationContainer.scrollTop = conversationContainer.scrollHeight;
                            } catch (error) {
                                console.error('[Broadcast] Error rendering message:', error);
                            }
                        } else {
                            // console.log('[Broadcast] conversationContainer not found');
                        }
                    } else {
                        // console.log('[Broadcast] Message already exists in conversationMessages, skipping');
                    }
                } else {
                    // console.log('[Broadcast] Conversation not open with this user (currentViewingUserId:', app.currentViewingUserId, ')');
                }

                // Refresh contacts list to show updated preview and unread count
                if (app.conversationManager && app.conversationManager.loadContactsList) {
                    // Debounce or schedule to avoid excessive calls
                    setTimeout(() => {
                        app.conversationManager.loadContactsList(true);
                    }, 300);
                }
            })
            .on('postgres_changes', {
                event: 'DELETE',
                schema: 'public',
                table: 'private_messages'
            }, (payload) => {
                const data = payload.old;
                const userId = app.user.id;

                // Determine if user is involved in this message
                // If sender_id/contact_id are missing (possible in DELETE payload), assume involvement due to RLS
                let userInvolved = false;
                if (data.sender_id !== undefined || data.contact_id !== undefined) {
                    userInvolved = data.sender_id === userId || data.contact_id === userId;
                } else {
                    // Fields missing, assume user is involved (RLS ensures only relevant users receive the event)
                    userInvolved = true;
                }
                if (!userInvolved) {
                    return;
                }

                const deletedId = data.id;
                // Remove from conversationMessages if present
                if (Array.isArray(app.conversationMessages)) {
                    const index = app.conversationMessages.findIndex(msg => msg.id === deletedId);

                    if (index !== -1) {
                        app.conversationMessages.splice(index, 1);

                        // Re-render conversation
                        const conversationContainer = document.getElementById('conversationMessages');
                        if (conversationContainer) {
                            conversationContainer.innerHTML = '';
                            try {
                                app.renderConversationMessages(app.conversationMessages, conversationContainer);
                            } catch (error) {
                                console.error('[Broadcast] Error re-rendering conversation:', error);
                            }
                        } else {
                            // console.log('[Broadcast] conversationContainer not found');
                        }
                    } else {
                        // console.log('[Broadcast] Message not found in conversationMessages (maybe not loaded)');
                    }
                } else {
                    // console.log('[Broadcast] conversationMessages is not an array:', app.conversationMessages);
                }

                // Refresh contacts list
                if (app.conversationManager && app.conversationManager.loadContactsList) {
                    setTimeout(() => {
                        app.conversationManager.loadContactsList(true);
                    }, 300);
                }
            })
            .on('postgres_changes', {
                event: 'UPDATE',
                schema: 'public',
                table: 'private_messages'
            }, (payload) => {
                const data = payload.new;
                const userId = app.user.id;
                if (data.sender_id !== userId && data.contact_id !== userId) {
                    return;
                }

                const updatedId = data.id;
                // Update in conversationMessages if present
                if (Array.isArray(app.conversationMessages)) {
                    const index = app.conversationMessages.findIndex(msg => msg.id === updatedId);
                    if (index !== -1) {
                        // Merge updates with camelCase property names to match processed entries
                        const existing = app.conversationMessages[index];
                        app.conversationMessages[index] = {
                            ...existing,
                            text: data.message_text,
                            images: data.images || existing.images,
                            isEdited: data.edited || existing.isEdited,
                            editDate: data.edit_timestamp || existing.editDate,
                            read: data.read || existing.read,
                            readTimestamp: data.read_timestamp || existing.readTimestamp,
                            updatedAt: data.edit_timestamp || data.created_at
                        };

                        // Re-render conversation
                        const conversationContainer = document.getElementById('conversationMessages');
                        if (conversationContainer) {
                            conversationContainer.innerHTML = '';
                            app.renderConversationMessages(app.conversationMessages, conversationContainer);
                        } else {
                            console.log('[Broadcast] conversationContainer not found for update');
                        }
                    } else {
                        console.log('[Broadcast] Message not found in conversationMessages for update');
                    }
                }

                // Refresh contacts list (for read status changes)
                if (app.conversationManager && app.conversationManager.loadContactsList) {
                    setTimeout(() => {
                        app.conversationManager.loadContactsList(true);
                    }, 300);
                }
            })
            .on('broadcast', { event: 'typing' }, (payload) => {
                // Handle typing indicator events
                const { userId, contactId, isTyping, username } = payload.payload;
                const currentUserId = app.user.id;
                
                // Only process if the typing event is for the current conversation
                if (contactId !== currentUserId) return;
                
                // If we're viewing a conversation with this user, show/hide typing indicator
                if (app.currentViewingUserId === userId) {
                    app.showTypingIndicator(userId, username, isTyping);
                }
            })
            .on('error', (error) => {
                console.error('[Broadcast] Private messages channel error:', error);
            })
            .on('close', () => {
                console.log('[Broadcast] Private messages channel closed');
            })
            .subscribe((status, err) => {
                if (err) {
                    console.error('[Broadcast] Private messages channel subscription error:', err);
                }
                if (status === 'SUBSCRIBED') {
                    console.log('[Broadcast] Subscribed to private messages realtime channel');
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