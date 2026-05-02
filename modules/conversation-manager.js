export class ConversationManager {
    constructor(app) {
        this.app = app;
    }

    async fetchPrivateConversation(contactUserId, limit = 20, beforeDate = null, beforeId = null) {
        const app = this.app;
        if (!app.user) return [];
        const userId = app.user.id;

        try {
            const result = await this.app.authManager.callDbAPI('get_private_conversation', { userId, contactId: contactUserId, limit, beforeDate }, '/api/rpc/private');

            if (result?.error) {
                console.error('Error fetching private conversation:', result.error);
                return [];
            }

            const chronologicalData = [...result.data].reverse();
            const users = await app.fetchUsers();
            const userMap = new Map(users.map(u => [u.id, u.username]));
            if (app.user && app.user.id) {
                const currentUsername = app.user.user_metadata?.username || app.user.email || 'Unknown';
                userMap.set(app.user.id, currentUsername);
            }

            const mappedData = chronologicalData.map(msg => {
                const date = new Date(msg.created_at).toISOString().split('T')[0];
                const isEdited = msg.edited || false;
                const editDate = msg.edit_timestamp || null;
                const senderUsername = userMap.get(msg.sender_id) || null;

                let forwarded_from_username = null;
                if (msg.forwarded_from) {
                    forwarded_from_username = userMap.get(msg.forwarded_from) || 'Unknown';
                }

                let parentEntry = null;
                if (msg.parent_entry_id) {
                    const parentMsg = chronologicalData.find(m => m.id === msg.parent_entry_id);
                    if (parentMsg) {
                        const parentUsername = userMap.get(parentMsg.sender_id) || null;
                        parentEntry = {
                            id: parentMsg.id,
                            username: parentUsername,
                            text: app.truncateQuote(parentMsg.message_text) || null,
                            images: parentMsg.images || [],
                            createdAt: parentMsg.created_at
                        };
                    }
                }

                return {
                    id: msg.id,
                    user_id: msg.sender_id,
                    username: senderUsername,
                    text: msg.message_text,
                    images: msg.images || [],
                    created_at: msg.created_at,
                    updated_at: msg.edit_timestamp || msg.created_at,
                    is_edited: isEdited,
                    edit_date: editDate,
                    read: msg.read || false,
                    read_timestamp: msg.read_timestamp || null,
                    type: 'private_message',
                    date,
                    contact_id: msg.contact_id,
                    parent_entry: parentEntry,
                    forwarded_from_id: msg.forwarded_from || null,
                    forwarded_from_username: forwarded_from_username,
                    emoji: msg.emoji || null
                };
            });

            const processed = mappedData.map(entry => app._processDiaryEntry(entry, null));
            const entryIds = processed.map(e => e.id).filter(id => id && id.includes('-'));
            if (entryIds.length > 0) {
                await app.loadLikeDislikeDataForEntries(entryIds, processed);
            }
            return processed;
        } catch (err) {
            console.error('Failed to fetch private conversation:', err);
            return [];
        }
    }

    async loadMoreConversationMessages() {
        const app = this.app;
        if (!app.currentViewingUserId || app.isLoadingMoreMessages || !app.conversationHasMoreMessages) return;
        const conversationMessagesEl = document.getElementById('conversationMessages');
        if (!conversationMessagesEl) return;

        const loadingIndicator = document.createElement('div');
        loadingIndicator.className = 'conversation-loading';
        loadingIndicator.textContent = 'Загрузка более старых сообщений...';
        conversationMessagesEl.insertBefore(loadingIndicator, conversationMessagesEl.firstChild);

        app.isLoadingMoreMessages = true;
        try {
            const olderMessages = await this.fetchPrivateConversation(
                app.currentViewingUserId,
                20,
                app.conversationOldestDate,
                app.conversationOldestId
            );

            if (loadingIndicator.parentNode) loadingIndicator.remove();
            if (olderMessages.length === 0) {
                app.conversationHasMoreMessages = false;
                return;
            }

            const existingIds = new Set(app.conversationMessages.map(msg => msg.id));
            const newMessages = olderMessages.filter(msg => !existingIds.has(msg.id));
            if (newMessages.length === 0) {
                if (olderMessages.length > 0) {
                    const oldestMessage = olderMessages[0];
                    app.conversationOldestDate = oldestMessage.createdAt;
                    app.conversationOldestId = oldestMessage.id;
                }
                return;
            }

            app.conversationMessages = [...newMessages, ...app.conversationMessages];
            if (newMessages.length > 0) {
                const oldestMessage = newMessages[0];
                app.conversationOldestDate = oldestMessage.createdAt;
                app.conversationOldestId = oldestMessage.id;
            }
            if (olderMessages.length < 20) app.conversationHasMoreMessages = false;
            this.renderConversationMessages(newMessages, conversationMessagesEl, true);
        } catch (error) {
            console.error('Failed to load more conversation messages:', error);
            if (loadingIndicator.parentNode) loadingIndicator.remove();
        } finally {
            app.isLoadingMoreMessages = false;
        }
    }

    renderUserList(users, listElement, privateMessagesMap = null) {
        if (!listElement) return;
        listElement.innerHTML = '';
        
        // Sort users by last message date (most recent first)
        const sortedUsers = [...users];
        if (privateMessagesMap) {
            sortedUsers.sort((a, b) => {
                const entryA = privateMessagesMap.get(a.id);
                const entryB = privateMessagesMap.get(b.id);
                
                const getValidDate = (entry) => {
                    if (!entry || !entry.created_at) return null;
                    const date = new Date(entry.created_at);
                    return isNaN(date.getTime()) ? null : date;
                };
                
                const dateA = getValidDate(entryA);
                const dateB = getValidDate(entryB);
                
                // Both have dates: sort descending (newest first)
                if (dateA && dateB) {
                    return dateB.getTime() - dateA.getTime();
                }
                // Only A has date: A comes before B
                if (dateA && !dateB) {
                    return -1;
                }
                // Only B has date: B comes before A
                if (!dateA && dateB) {
                    return 1;
                }
                // Neither has date: keep original order
                return 0;
            });
        }
        
        const seenIds = new Set();
        const uniqueUsers = [];
        const duplicates = [];
        
        sortedUsers.forEach((u, index) => {
            if (u.id && seenIds.has(u.id)) {
                duplicates.push({ index, id: u.id, username: u.username });
            } else if (u.id) {
                seenIds.add(u.id);
                uniqueUsers.push(u);
            } else {
                // Users without id - include them but warn
                uniqueUsers.push(u);
            }
        });
        
        // if (duplicates.length > 0) {
        //     console.warn('[renderUserList] Found and removed duplicate users:', duplicates);
        //     console.log('[renderUserList] Unique users count:', uniqueUsers.length);
        // }
        
        uniqueUsers.forEach(u => {
            const li = document.createElement('li');
            li.className = 'clickable-user-item';
            li.dataset.userId = u.id || '';
            li.dataset.username = u.username || 'Unknown';

            const container = document.createElement('div');
            container.className = 'user-item-container';

            // Create avatar element using separate function
            const avatarContainer = this.createAvatarElement(u);

            const textContainer = document.createElement('div');
            textContainer.className = 'user-text-container';

            const nameSpan = document.createElement('span');
            nameSpan.className = 'user-name';
            nameSpan.textContent = u.username;
            textContainer.appendChild(nameSpan);

            // Add avatar and text containers to main container
            container.appendChild(avatarContainer);
            container.appendChild(textContainer);

            if (privateMessagesMap && u.id) {
                const previewSpan = document.createElement('span');
                previewSpan.className = 'message-preview';
                const entry = privateMessagesMap.get(u.id);
                
                if (entry && entry.text) {
                    const words = entry.text.trim().split(/\s+/);
                    previewSpan.textContent = words.slice(0, 5).join(' ');
                } else if (entry && entry.image) {
                    const imageIcon = document.createElement('i');
                    imageIcon.className = 'bi bi-image';
                    previewSpan.appendChild(imageIcon);
                    imageIcon.textContent = ' Фото';
                } else {
                    previewSpan.textContent = 'Нет сообщений';
                    previewSpan.classList.add('no-messages');
                }
                textContainer.appendChild(previewSpan);
                
                if (entry && entry.unreadCount > 0) {
                    const badge = document.createElement('div');
                    const tabBadge = document.getElementById('contactsTabBadge');
                    let displayCount = entry.unreadCount > 9 ? '9+' : entry.unreadCount.toString();
                    badge.className = 'unread-badge';
                    badge.textContent = displayCount;
                    container.appendChild(badge);
                    tabBadge.textContent = displayCount;
                    tabBadge.classList.remove('hidden');
                }
            }

            li.appendChild(container);
            li.addEventListener('click', () => {
                if (privateMessagesMap) {
                    this.showPrivateConversation(u.id, u.username, u.avatar_url);
                } else {
                    this.app.showUserEntriesModal(u.id, u.username);
                }
            });
            listElement.appendChild(li);
        });
    }

    async loadContactsList(forceReload = false) {
        const app = this.app;
        const contactsList = document.getElementById('contactsPeopleList');
        if (!contactsList) return;
        const contactsListSection = document.getElementById('contactsListSection');
        const conversationSection = document.getElementById('conversationSection');
        if (!app.user || app.user.is_anonymous === true) {
            if (contactsListSection) contactsListSection.classList.add('hidden');
            if (conversationSection) conversationSection.classList.add('hidden');
            return;
        }

        // Check if we're currently viewing a conversation
        const isViewingConversation = app.currentViewingUserId !== null ||
            (conversationSection && !conversationSection.classList.contains('hidden'));
        
        // Only switch to contacts list if we're not currently viewing a conversation
        // or if this is a normal load (not a force reload from broadcast)
        if (!isViewingConversation || !forceReload) {
            if (contactsListSection) contactsListSection.classList.remove('hidden');
            if (conversationSection) conversationSection.classList.add('hidden');
            app.currentViewingUserId = null;
            app.currentViewingUsername = null;
            // Update service worker that conversation is no longer being viewed
            app.updateServiceWorkerConversationState(false, null);
        } else {
            // console.log('[ConversationManager] loadContactsList: preserving conversation view', { isViewingConversation, forceReload, currentViewingUserId: app.currentViewingUserId });
        }
        
        if (app.contactsLoaded && !forceReload) return;

        const users = await app.fetchUsers();
        const privateMessagesMap = await app.fetchPrivateMessages();
        this.renderUserList(users, contactsList, privateMessagesMap);
        app.contactsLoaded = true;
    }

    async showPeopleModal() {
        const app = this.app;
        const users = await app.fetchUsers();
        const peopleList = document.getElementById('peopleList');
        this.renderUserList(users, peopleList);
        app.modalManager.show('people');
    }

    hidePeopleModal() {
        this.app.modalManager.hide('people');
    }

    // Show private message actions modal (delegated to modalManager)
    showPrivateMessageActionsModal(entryId, date) {
        const app = this.app;
        // Find the private message in conversationMessages array
        const entry = app.conversationMessages.find(msg => msg.id === entryId);
        if (!entry) {
            console.warn('Private message not found:', entryId);
            return;
        }
        
        // Determine if the message is owned by the current user
        const isOwnMessage = app.user && entry.user_id === app.user.id;
        const isWithinOneHour = (new Date() - new Date(entry.createdAt)) < 60 * 60 * 1000;
        
        // Show/hide buttons based on ownership and permissions
        document.getElementById('editEntryModalBtn').style.display = isOwnMessage && isWithinOneHour ? '' : 'none';
        document.getElementById('deleteEntryModalBtn').style.display = isOwnMessage ? '' : 'none';
        document.getElementById('imageEntryModalBtn').style.display = 'none';
        document.getElementById('copyEntryModalBtn').style.display = 'none';
        document.getElementById('shareEntryModalBtn').style.display = 'none';
        document.getElementById('forwardEntryModalBtn').style.display = app.user ? '' : 'none'; // Show forward for authenticated users
        
        // Set up reply button for private message (quote reply in conversation)
        // Use onclick to replace any existing handler (avoid multiple listeners)
        document.getElementById('replyEntryModalBtn').onclick = () => {
            if (!app.user || app.user.is_anonymous === true) {
                alert(app.t('signInToAddEntries'));
                return;
            }
            
            app.hideEntryActionsModal();
            // Focus conversation input and show quote above it
            const conversationInput = document.getElementById('conversationInput');
            if (conversationInput) {
                conversationInput.focus();
                // Clear any previous quote BEFORE setting new parentEntry
                app.hideConversationQuote();
                // Set parentEntry AFTER clearing previous quote
                app.parentEntry = {
                    id: entry.id,
                    username: entry.username || '',
                    createdAt: entry.createdAt || '',
                    text: app.truncateQuote(entry.text),
                    images: entry.images || []
                };
                // console.log('Reply clicked: parentEntry set with id:', entry.id, 'parentEntry object:', app.parentEntry);
                // Create and show quote display - use the parentEntry we just created
                app.showConversationQuote(app.parentEntry);
                // Do NOT prefill textarea with quote
            }
        };
        
        document.getElementById('forwardEntryModalBtn').onclick = () => {
            if (!app.user || app.user.is_anonymous === true) {
                return;
            }
            
            this.showForwardMessageModal(entryId);
        };

        const emojiPicker = document.getElementById('messageEmojiPicker');

        if (entry.user_id !== app.user.id) {
            emojiPicker.classList.remove('hidden');
            emojiPicker.onclick = (e) => {
                const emojiBtn = e.target.closest('.conversation-emoji-btn');
                if (!emojiBtn) return;
                const emoji = emojiBtn.dataset.emoji;
                if (!emoji) return;
                // this.insertEmojiAtMessage(emoji);
                app.hideEntryActionsModal();
                
                // Find the message container by entryId
                const messageContainer = document.querySelector(`.conversation-message[data-entry-id="${entryId}"]`);
                if (!messageContainer) {
                    console.warn('Message container not found for entryId:', entryId);
                    return;
                }
                
                // Find or create the emoji span in the message time element
                let emojiSpan = messageContainer.querySelector('.conversation-message-emoji');
                if (!emojiSpan) {
                    emojiSpan = document.createElement('span');
                    emojiSpan.className = 'conversation-message-emoji';
                    const timeSpan = messageContainer.querySelector('.conversation-message-time');
                    if (timeSpan) {
                        // Insert emoji before the time text
                        const timeText = timeSpan.firstChild;
                        if (timeText) {
                            timeSpan.insertBefore(emojiSpan, timeText);
                        } else {
                            timeSpan.appendChild(emojiSpan);
                        }
                    }
                }
                emojiSpan.textContent = emoji;
                
                // Update emoji in the local conversationMessages array
                const messageIndex = app.conversationMessages.findIndex(msg => msg.id === entryId);
                if (messageIndex !== -1) {
                    app.conversationMessages[messageIndex].emoji = emoji;
                }

                const resultEmoji = app.authManager.callDbAPI('assign_emoji_to_message', { messageId: entryId, emoji }, '/api/rpc/private');
                if (resultEmoji?.error) console.log('Failed assign emoji to message: ', resultEmoji.error);
            }
        } else {
            emojiPicker.classList.add('hidden');
        }

        // Store current entry info with private flag
        app.currentEntryId = entryId;
        app.currentEntryDate = date;
        app.currentEntryIsPrivate = true;
        app.currentPrivateMessageContactId = entry.contact_id;
        
        app.modalManager.show('entryActions');
    }

    async showForwardMessageModal(entryId) {
        const app = this.app;
        const entry = app.conversationMessages.find(msg => msg.id === entryId);
        if (!entry) {
            return;
        }

        const modal = document.getElementById('forwardModal');
        const list = document.getElementById('forwardUsersList');
        const sendBtn = document.getElementById('forwardSendBtn');
        const cancelBtn = document.getElementById('forwardCancelBtn');
        const loading = document.getElementById('forwardLoading');

        // Ensure modal exists
        if (!modal) {
            return;
        }

        // Clear previous
        if (list) list.innerHTML = '';
        if (loading) loading.classList.add('hidden');

        // Fetch users
        const users = await app.fetchUsers();
        const seenIds = new Set();
        const uniqueUsers = [];
        const duplicates = [];
        
        users.forEach((u, index) => {
            if (u.id && seenIds.has(u.id)) {
                duplicates.push({ index, id: u.id, username: u.username });
            } else if (u.id) {
                seenIds.add(u.id);
                uniqueUsers.push(u);
            }
        });
        
        // if (duplicates.length > 0) {
        //     console.warn('[ForwardModal] Found and removed duplicate users:', duplicates);
        //     console.log('[ForwardModal] Unique users count:', uniqueUsers.length);
        // }
        
        // Render list with checkboxes using unique users
        uniqueUsers.forEach(u => {
            if (u.id === app.user.id) return; // don't forward to self
            const li = document.createElement('li');
            const label = document.createElement('div');
            const checkboxContainer = document.createElement('div');
            const checkbox = document.createElement('input');
            const avatarContainer = this.createAvatarElement(u);
            li.className = 'forward-user-item';
            label.className = 'forward-user-label';
            checkbox.type = 'checkbox';
            checkbox.value = u.id;
            checkboxContainer.className = 'checkbox-container';
            label.appendChild(document.createTextNode(' ' + u.username));
            li.appendChild(avatarContainer);
            li.appendChild(label);
            li.appendChild(checkboxContainer);
            checkboxContainer.appendChild(checkbox);
            
            // Make the entire list item clickable to toggle checkbox
            li.addEventListener('click', (e) => {
                // If the click is directly on the checkbox, let the default behavior handle it
                if (e.target === checkbox) {
                    return;
                }
                checkbox.checked = !checkbox.checked;
                // Trigger change event for any listeners
                checkbox.dispatchEvent(new Event('change', { bubbles: true }));
            });
            
            if (list) list.appendChild(li);
        });

        // Set up send button
        if (sendBtn) {
            sendBtn.onclick = async () => {
                const selected = Array.from((list || document).querySelectorAll('#forwardUsersList input:checked')).map(cb => cb.value);
                if (selected.length === 0) {
                    alert('Select at least one user');
                    return;
                }
                if (loading) loading.classList.remove('hidden');
                sendBtn.disabled = true;
                try {
                    for (const recipientId of selected) {
                        await this.forwardMessage(entry, recipientId);
                    }
                    app.modalManager.hide('forward');
                    app.modalManager.hide('entryActions');
                } catch (error) {
                    console.error('Failed to forward message:', error);
                    app.showToast('Failed to forward message');
                } finally {
                    if (loading) loading.classList.add('hidden');
                    sendBtn.disabled = false;
                }
            };
        }

        if (cancelBtn) {
            cancelBtn.onclick = () => app.modalManager.hide('forward');
        }

        // Hide entry actions modal before showing forward modal to avoid stacking issues
        app.hideEntryActionsModal();
        
        // Show modal with Android Chrome mobile fix
        app.modalManager.show('forward');
        
        // Immediate inline styles as fallback for Android Chrome rendering issues
        modal.style.display = 'flex';
        modal.style.zIndex = '2000';
        
        // Force display for Android Chrome mobile (increased timeout for slower devices)
        setTimeout(() => {
            if (modal && !modal.classList.contains('show')) {
                modal.classList.add('show');
                modal.style.display = 'flex';
                modal.style.zIndex = '2000';
            }
            // Additional check for computed style
            const computedDisplay = window.getComputedStyle(modal).display;
        }, 100);
    }

    async forwardMessage(originalEntry, recipientId) {
        const app = this.app;
        const payload = {
            sender_id: app.user.id,
            contact_id: recipientId,
            message_text: originalEntry.text,
            images: originalEntry.images || [],
            forwarded_from: originalEntry.user_id,
            created_at: new Date().toISOString(),
            read: false,
            edited: false
        };

        if (originalEntry.parent_entry_id) payload.parent_entry_id = originalEntry.parent_entry_id;

        const result = await this.app.authManager.callDbAPI('save_private_message', { payload }, '/api/rpc/private');

        if (result?.error) throw result.error;

        await app.sendPushNotification('private_message', result.data.id, app.truncateMessage(result.data.message_text), recipientId);
    }

    async showUserEntriesModal(userId, username) {
        const app = this.app;
        app.currentViewingUserId = userId;
        app.currentViewingUsername = username;

        const titleElement = document.getElementById('userEntriesTitle');
        const infoElement = document.getElementById('userEntriesInfo');
        if (titleElement) titleElement.textContent = `${app.t('userEntriesTitle') || 'Записи пользователя'}: ${username}`;
        if (infoElement) infoElement.textContent = `${app.t('viewingUserEntries') || 'Просмотр записей пользователя'}: ${username}`;

        const loadingElement = document.getElementById('userEntriesLoading');
        const emptyElement = document.getElementById('userEntriesEmpty');
        const listElement = document.getElementById('userEntriesList');
        const loadMoreBtn = document.getElementById('loadMoreEntriesBtn');

        if (loadingElement) loadingElement.classList.remove('hidden');
        if (emptyElement) emptyElement.classList.add('hidden');
        if (listElement) listElement.innerHTML = '';
        if (loadMoreBtn) loadMoreBtn.classList.add('hidden');

        app.userEntriesOffset = 0;
        app.userEntriesHasMore = true;

        try {
            const entries = await app.getUserEntries(userId, username, 20, 0);
            if (loadingElement) loadingElement.classList.add('hidden');
            if (!entries || entries.length === 0) {
                if (emptyElement) emptyElement.classList.remove('hidden');
                return;
            }
            this.renderUserEntries(entries, listElement);
            if (entries.length >= 20 && loadMoreBtn) {
                loadMoreBtn.classList.remove('hidden');
                app.userEntriesHasMore = true;
            } else {
                app.userEntriesHasMore = false;
            }
            app.modalManager.show('userEntries');
        } catch (error) {
            console.error('Failed to load user entries:', error);
            if (loadingElement) loadingElement.classList.add('hidden');
            if (emptyElement) {
                emptyElement.textContent = app.t('loadError') || 'Ошибка загрузки';
                emptyElement.classList.remove('hidden');
            }
        }
    }

    async showPrivateConversation(contactUserId, contactUsername, contactAvatarUrl = null) {
        const app = this.app;
        app.currentViewingUserId = contactUserId;
        app.currentViewingUsername = contactUsername;
        app.conversationMessages = [];
        app.conversationOldestDate = null;
        app.conversationOldestId = null;
        app.isLoadingMoreMessages = false;
        app.conversationHasMoreMessages = true;

        // Update service worker with conversation state
        await app.updateServiceWorkerConversationState(true, contactUserId);
        // console.log('[ConversationManager] showPrivateConversation: updating service worker conversation state to true for contactUserId:', contactUserId);

        // Ensure private messages broadcast channel is active
        if (app.user && app.user.is_anonymous !== true) {
            app.broadcastManager.broadcastPrivate().catch(err => console.error('Failed to start private broadcast:', err));
        }

        const contactsListSection = document.getElementById('contactsListSection');
        const conversationSection = document.getElementById('conversationSection');
        const conversationAvatar = document.getElementById('conversationAvatar');
        const conversationContactName = document.getElementById('conversationContactName');
        const conversationMessages = document.getElementById('conversationMessages');
        const conversationInput = document.getElementById('conversationInput');
        const conversationSendBtn = document.getElementById('conversationSendBtn');
        const tabBadge = document.getElementById('contactsTabBadge');
        tabBadge.classList.add('hidden');

        if (app.conversationScrollHandler && conversationMessages) {
            conversationMessages.removeEventListener('scroll', app.conversationScrollHandler);
            app.conversationScrollHandler = null;
        }

        const setupConversationSendHandlers = () => {
            const freshSendBtn = document.getElementById('conversationSendBtn');
            const freshInput = document.getElementById('conversationInput');
            let freshImageBtn = document.getElementById('conversationImageBtn');
            if (!freshSendBtn || !freshInput) return;

            // If image button exists, clone it to remove any existing event listeners
            if (freshImageBtn) {
                const clonedBtn = freshImageBtn.cloneNode(true);
                freshImageBtn.parentNode.replaceChild(clonedBtn, freshImageBtn);
                freshImageBtn = clonedBtn; // update reference to the new button
                const imageClickListener = () => this.app.imageManager.handlePrivateMessageImageUpload(contactUserId);
                freshImageBtn.addEventListener('click', imageClickListener);
                freshImageBtn._imageClickListener = imageClickListener;
            }

            freshInput.addEventListener('input', function() {
                this.style.height = 'auto';
                this.style.height = `${this.scrollHeight}px`;
            });

            // Typing indicator logic
            let typingStartTimer = null;      // Timer for sending typing start after 1s of continuous input
            let typingStopTimer = null;       // Timer for sending typing stop after 3s of inactivity
            let lastTypingSent = 0;
            let isTypingActive = false;       // Track if we've sent typing start
            const TYPING_START_DELAY_MS = 1000; // Send typing start after 1s of input
            const TYPING_INACTIVITY_MS = 3000; // Send typing stop after 3s of inactivity

            const sendTypingEvent = (isTyping) => {
                if (!app.user || !app.broadcastManager) return;
                const now = Date.now();
                // Throttle typing events to avoid flooding
                if (isTyping && now - lastTypingSent < 500) return;
                
                app.broadcastManager.sendTypingIndicator(contactUserId, isTyping);
                lastTypingSent = now;
                isTypingActive = isTyping;
            };

            const handleInput = () => {
                // If we haven't sent typing start yet and no timer is running, start a timer for 1 second
                if (!isTypingActive && !typingStartTimer) {
                    typingStartTimer = setTimeout(() => {
                        sendTypingEvent(true);
                        typingStartTimer = null;
                        
                        // After sending typing start, set up inactivity timer
                        resetInactivityTimer();
                    }, TYPING_START_DELAY_MS);
                } else if (isTypingActive) {
                    // We've already sent typing start, reset the inactivity timer
                    resetInactivityTimer();
                }
                // If typingStartTimer is already running (user typing within 1s), do nothing
                // Timer will fire after 1s of continuous typing
            };

            const resetInactivityTimer = () => {
                // Clear any existing inactivity timer
                if (typingStopTimer) {
                    clearTimeout(typingStopTimer);
                }
                
                // Set new inactivity timer for 3 seconds
                typingStopTimer = setTimeout(() => {
                    sendTypingEvent(false);
                    isTypingActive = false;
                }, TYPING_INACTIVITY_MS);
            };

            const handleTypingStop = () => {
                // Clear all timers
                if (typingStartTimer) {
                    clearTimeout(typingStartTimer);
                    typingStartTimer = null;
                }
                if (typingStopTimer) {
                    clearTimeout(typingStopTimer);
                    typingStopTimer = null;
                }
                
                // Send typing stop if we were typing
                if (isTypingActive) {
                    sendTypingEvent(false);
                    isTypingActive = false;
                }
            };

            // Handle input events for typing detection
            freshInput.addEventListener('input', handleInput);

            // Send typing stop when message is sent
            const originalSendMessage = async () => {
                const text = freshInput.value.trim();
                if (!text || !app.user) return;
                freshInput.disabled = true;
                freshSendBtn.disabled = true;
                if (freshImageBtn) freshImageBtn.disabled = true;
                try {
                    // Send typing stop before sending message
                    handleTypingStop();
                    await this.saveConversationMessage(contactUserId, text);
                    freshInput.value = '';
                    freshInput.style.height = 'auto';
                } catch (err) {
                    console.error('Failed to send message:', err);
                    app.showToast(app.t('errorSavingEntry'));
                } finally {
                    freshInput.disabled = false;
                    freshSendBtn.disabled = false;
                    if (freshImageBtn) freshImageBtn.disabled = false;
                }
            };

            const sendMessage = originalSendMessage;

            freshSendBtn.onclick = sendMessage;
            // Enter key creates new line instead of sending
            // Users can click the send button to send messages
            freshInput.onkeydown = (e) => {
                // Optional: Allow Ctrl+Enter or Cmd+Enter to send
                if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                    e.preventDefault();
                    sendMessage();
                }
            };

            // Send typing stop when input loses focus
            freshInput.addEventListener('blur', () => {
                handleTypingStop();
            });

            // Ensure input is not focused when opening the conversation
            setTimeout(() => {
                freshInput.blur();
            }, 50);
        };

        if (conversationAvatar) {
            conversationAvatar.innerHTML = '';
            conversationAvatar.appendChild(this.createAvatarElement({ username: contactUsername, avatar_url: contactAvatarUrl }));
        }

        if (contactsListSection) contactsListSection.classList.add('hidden');
        if (conversationSection) conversationSection.classList.remove('hidden');
        if (conversationContactName) conversationContactName.textContent = contactUsername;

        // Re-sync after DOM visibility change to keep SW focus-state accurate
        await app.updateServiceWorkerConversationState(
            true,
            contactUserId,
            document.visibilityState === 'visible' && document.hasFocus()
        );
        if (conversationMessages) conversationMessages.innerHTML = '';

        if (conversationMessages) {
            conversationMessages.innerHTML = `<div class="conversation-empty">
                <div class="typing-dots">
                    <span></span>
                    <span></span>
                    <span></span>
                </div>
            </div>`;
        }

        try {
            const entries = await this.fetchPrivateConversation(contactUserId, 20);
            if (conversationMessages) conversationMessages.innerHTML = '';
            if (!entries || entries.length === 0) {
                if (conversationMessages) conversationMessages.innerHTML = '<div class="conversation-empty">Нет сообщений. Начните диалог!</div>';
                setupConversationSendHandlers();
                setTimeout(() => {
                    if (conversationInput) conversationInput.blur();
                }, 50);
                return;
            }
            app.conversationMessages = entries;
            if (entries.length > 0) {
                const oldestMessage = entries[0];
                app.conversationOldestDate = oldestMessage.createdAt;
                app.conversationOldestId = oldestMessage.id;
            }
            this.renderConversationMessages(entries, conversationMessages);
            setTimeout(() => {
                if (conversationMessages) conversationMessages.scrollTop = conversationMessages.scrollHeight;
            }, 100);

            app.conversationScrollHandler = () => {
                if (conversationMessages && conversationMessages.scrollTop < 100 && !app.isLoadingMoreMessages && app.conversationHasMoreMessages) {
                    this.loadMoreConversationMessages();
                }
            };
            if (conversationMessages) conversationMessages.addEventListener('scroll', app.conversationScrollHandler);
        } catch (error) {
            console.error('Failed to load private conversation:', error);
            if (conversationMessages) conversationMessages.innerHTML = '<div class="conversation-empty">Ошибка загрузки сообщений</div>';
        }

        const conversationSectionEl = document.getElementById('conversationSection');
        if (conversationSectionEl) {
            if (app._conversationDelegationHandler) {
                conversationSectionEl.removeEventListener('click', app._conversationDelegationHandler, true);
            }
            app._conversationDelegationHandler = (e) => {
                const backBtn = e.target.closest('#conversationBackBtn');
                if (backBtn) {
                    e.preventDefault();
                    // Removed stopPropagation to allow other handlers to fire
                    app._handleConversationBack();
                }
            };
            conversationSectionEl.addEventListener('click', app._conversationDelegationHandler, true);
        }

        if (app._conversationPopStateHandler) {
            window.removeEventListener('popstate', app._conversationPopStateHandler);
        }
        app._conversationPopStateHandler = () => {
            const conversationSection = document.getElementById('conversationSection');
            if (conversationSection && !conversationSection.classList.contains('hidden')) {
                app._handleConversationBack();
                history.pushState({ view: 'contacts' }, '', location.href);
            }
        };
        window.addEventListener('popstate', app._conversationPopStateHandler);
        history.pushState({ view: 'conversation', contactUserId, contactUsername }, '', location.href);

        const conversationBackBtn = document.getElementById('conversationBackBtn');
        if (conversationBackBtn) {
            // Remove any existing handlers to avoid duplicates
            conversationBackBtn.onclick = null;
            conversationBackBtn.removeEventListener('click', app._conversationDirectClickHandler);
            conversationBackBtn.removeEventListener('touchstart', app._conversationTouchHandler);
            
            // Unified click handler
            app._conversationDirectClickHandler = (e) => {
                e.preventDefault();
                // Removed stopPropagation to allow other handlers to fire
                app._handleConversationBack();
                return false;
            };
            
            // Touch handler for mobile
            app._conversationTouchHandler = (e) => {
                e.preventDefault();
                app._handleConversationBack();
                return false;
            };
            
            // Add both click and touch listeners
            conversationBackBtn.addEventListener('click', app._conversationDirectClickHandler);
            conversationBackBtn.addEventListener('touchstart', app._conversationTouchHandler, { passive: false });
            
            conversationBackBtn.style.pointerEvents = 'auto';
            conversationBackBtn.style.cursor = 'pointer';
        }

        setupConversationSendHandlers();
        // Defer blur to ensure it happens after all focus events have settled
        setTimeout(() => {
            if (conversationInput) {
                conversationInput.blur();
            }
        }, 50);
    }

    async renderConversationMessages(entries, container, prepend = false, replaceAll = false) {
        const app = this.app;
        if (!container) return;
        if (replaceAll) container.innerHTML = '';
        const fragment = document.createDocumentFragment();

        const existingBoundaryDateKey = (() => {
            if (!container || !container.children || container.children.length === 0) return null;
            if (prepend) {
                for (let i = 0; i < container.children.length; i++) {
                    const child = container.children[i];
                    if (child.dataset.date) return child.dataset.date;
                }
            } else {
                for (let i = container.children.length - 1; i >= 0; i--) {
                    const child = container.children[i];
                    if (child.dataset.date) return child.dataset.date;
                }
            }
            return null;
        })();

        let lastDateKey = existingBoundaryDateKey;
        const idsToMarkRead = [];

        entries.forEach(entry => {
            const messageDate = new Date(entry.createdAt);
            const dateKey = app.formatDateKey(messageDate);
            if (dateKey !== lastDateKey) {
                const dateHeader = document.createElement('div');
                dateHeader.className = 'conversation-date-header';
                dateHeader.dataset.date = dateKey;
                dateHeader.textContent = app.formatDate(dateKey);
                fragment.appendChild(dateHeader);
                lastDateKey = dateKey;
            }

            const messageDiv = document.createElement('div');
            const isSent = entry.user_id === app.user?.id;
            // Mark received messages as read
            // console.log('Processing conversation message ID:', entry.id, 'read status:', entry.read, 'contact_id:', entry.contact_id, 'app.user?.id:', app.user?.id);
            if (entry.contact_id === app.user?.id && !entry.read) {
                idsToMarkRead.push(entry.id);
                // entry.read = true;
                // entry.readTimestamp = new Date().toISOString();
            }
            messageDiv.className = `conversation-message ${isSent ? 'sent' : 'received'}`;
            messageDiv.style.userSelect = 'none';
            messageDiv.style.webkitUserSelect = 'none';
            messageDiv.dataset.date = dateKey;
            messageDiv.dataset.entryId = entry.id;

            // Store entry data for long press handling
            messageDiv.dataset.longPressEntryId = entry.id;
            messageDiv.dataset.longPressDateKey = dateKey;
            
            // Add touch/mouse event listeners for long press (consistent with app.js approach)
            let longPressTimer = null;
            
            const startLongPress = (e) => {
                longPressTimer = setTimeout(() => {
                    // Check authentication like in app.js
                    if (!app.user || app.user.is_anonymous === true) {
                        return;
                    }
                    this.showPrivateMessageActionsModal(entry.id, dateKey);
                }, 600);
            };
            
            const cancelLongPress = (e) => {
                if (longPressTimer) {
                    clearTimeout(longPressTimer);
                    longPressTimer = null;
                }
            };
            
            // Touch events (same as app.js with additional touchcancel)
            messageDiv.addEventListener('touchstart', startLongPress, { passive: true });
            messageDiv.addEventListener('touchend', cancelLongPress, { passive: false });
            messageDiv.addEventListener('touchmove', cancelLongPress, { passive: false });
            messageDiv.addEventListener('touchcancel', cancelLongPress, { passive: false });
            
            // Mouse events for desktop testing (additional to app.js approach)
            messageDiv.addEventListener('mousedown', startLongPress);
            messageDiv.addEventListener('mouseup', cancelLongPress);
            messageDiv.addEventListener('mouseleave', cancelLongPress);
            
            // Prevent context menu on long press (same as app.js)
            messageDiv.addEventListener('contextmenu', (e) => {
                e.preventDefault();
            });
            
            // Prevent text selection (additional to app.js approach)
            messageDiv.addEventListener('selectstart', (e) => {
                e.preventDefault();
            });

            // Add parent quote if this message is a reply
            if (entry.parentEntry && entry.parentEntry.id) {
                const parentQuote = document.createElement('div');
                parentQuote.className = 'conversation-parent-quote';
                parentQuote.style.userSelect = 'none';
                parentQuote.style.webkitUserSelect = 'none';
                
                // Build parent quote content
                const quoteContent = document.createElement('div');
                quoteContent.className = 'conversation-parent-quote-content';
                
                // Add text if present
                if (entry.parentEntry.text && entry.parentEntry.text.trim()) {
                    const textDiv = document.createElement('div');
                    textDiv.className = 'conversation-parent-quote-text';
                    textDiv.textContent = entry.parentEntry.text;
                    quoteContent.appendChild(textDiv);
                }
                
                // Add images if present
                const parentImages = entry.parentEntry.images || [];
                if (parentImages.length > 0) {
                    // console.log('Creating parent quote images for conversation entry', entry.id, 'images:', parentImages);
                    const imagesContainer = document.createElement('div');
                    imagesContainer.className = 'conversation-parent-quote-images';
                    imagesContainer.setAttribute('data-debug', 'parent-images-container');
                    parentImages.forEach((imgUrl, index) => {
                        const proxiedUrl = VERCEL_URL + '/api/rpc/image?url=' + encodeURIComponent(imgUrl);
                        const imgWrapper = document.createElement('div');
                        imgWrapper.className = 'conversation-parent-quote-image-wrapper';
                        imgWrapper.setAttribute('data-debug', `parent-image-${index}`);
                        const img = document.createElement('img');
                        img.src = proxiedUrl;
                        img.className = 'conversation-parent-quote-thumbnail';
                        img.loading = 'eager'; // Force eager loading on mobile
                        img.setAttribute('data-debug-url', proxiedUrl);
                        img.addEventListener('click', (e) => {
                            e.stopPropagation();
                            // Open the image in modal
                            app.showImageModal(proxiedUrl);
                        });
                        img.addEventListener('error', (e) => {
                            console.error('Failed to load parent image thumbnail:', imgUrl, e);
                        });
                        imgWrapper.appendChild(img);
                        imagesContainer.appendChild(imgWrapper);
                        // console.log('Created conversation image thumbnail for URL:', imgUrl);
                    });
                    quoteContent.appendChild(imagesContainer);
                } else {
                    // console.log('No parent images found for conversation entry', entry.id, 'parentEntry:', entry.parentEntry);
                }
                
                // Add author
                const authorDiv = document.createElement('div');
                authorDiv.className = 'conversation-parent-quote-author';
                authorDiv.textContent = `— ${entry.parentEntry.username}`;
                quoteContent.appendChild(authorDiv);
                
                parentQuote.appendChild(quoteContent);
                
                parentQuote.addEventListener('click', (e) => {
                    e.stopPropagation();
                    // Navigate to parent message in conversation list
                    const parentMsgEl = document.querySelector(`.conversation-message[data-entry-id="${entry.parentEntry.id}"]`);
                    if (parentMsgEl) {
                        parentMsgEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
                        // Highlight temporarily
                        parentMsgEl.classList.add('highlight');
                        setTimeout(() => parentMsgEl.classList.remove('highlight'), 2000);
                    }
                });
                messageDiv.appendChild(parentQuote);
            }

            // Add forwarded label if message is forwarded
            if (entry.forwarded_from_username) {
                const forwardedLabel = document.createElement('div');
                forwardedLabel.className = 'conversation-message-forwarded';
                forwardedLabel.textContent = `${app.t('forwardedFrom')} ${entry.forwarded_from_username}`;
                messageDiv.appendChild(forwardedLabel);
            }

            const textSpan = document.createElement('div');
            textSpan.className = 'conversation-message-text';
            textSpan.style.userSelect = 'none';
            textSpan.style.webkitUserSelect = 'none';
            // Preserve line breaks in message text
            textSpan.style.whiteSpace = 'pre-wrap';
            textSpan.style.wordBreak = 'break-word';
            if (entry.forwarded_from_username) {
                textSpan.classList.add('conversation-message-text-forwarded');
            }
            if (entry.text && entry.text.trim()) textSpan.innerHTML = app.escapeHtml(entry.text);
            if (entry.images && entry.images.length > 0) {
                entry.images.forEach(imgUrl => {
                    const proxiedUrl = VERCEL_URL + '/api/rpc/image?url=' + encodeURIComponent(imgUrl);
                    const imgWrapper = document.createElement('div');
                    imgWrapper.className = 'conversation-image-wrapper';
                    const img = document.createElement('img');
                    img.src = proxiedUrl;
                    img.className = 'conversation-image-thumbnail';
                    img.loading = 'lazy';
                    img.addEventListener('click', (e) => { 
                        e.preventDefault();
                        e.stopPropagation();
                        app.hideEntryActionsModal();
                        app.showImageModal(proxiedUrl);
                    });
                    imgWrapper.appendChild(img);
                    textSpan.appendChild(imgWrapper);
                });
            }

            const timeSpan = document.createElement('div');
            timeSpan.className = 'conversation-message-time';
            timeSpan.style.userSelect = 'none';
            timeSpan.style.webkitUserSelect = 'none';
            
            if (entry.emoji) {
                const emojiSpan = document.createElement('span');
                emojiSpan.className = 'conversation-message-emoji';
                emojiSpan.textContent = entry.emoji;
                timeSpan.appendChild(emojiSpan);
            }
            
            const timeText = document.createTextNode(messageDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false }));
            timeSpan.appendChild(timeText);

            // Add read status check mark for sent messages
            if (isSent) {
                const readSpan = document.createElement('span');
                readSpan.className = 'conversation-message-read';
                if (entry.read) {
                    readSpan.classList.add('read');
                }
                const icon = document.createElement('i');
                icon.className = entry.read ? 'bi bi-check-all' : 'bi bi-check';
                readSpan.appendChild(icon);
                timeSpan.appendChild(readSpan);
            }

            // Add 3 vertical dots menu icon
            const menuIcon = document.createElement('button');
            menuIcon.className = 'conversation-message-menu';
            menuIcon.type = 'button';
            menuIcon.setAttribute('aria-label', 'Message actions');
            menuIcon.innerHTML = `
                <i class="bi bi-three-dots-vertical"></i>
            `;
            menuIcon.addEventListener('click', (e) => {
                e.stopPropagation();
                e.preventDefault();
                this.showPrivateMessageActionsModal(entry.id, dateKey);
            });
            timeSpan.appendChild(menuIcon);

            // Add edited indicator if message was edited
            if (entry.isEdited && entry.editDate) {
                const editSpan = document.createElement('div');
                editSpan.className = 'conversation-message-edited';
                editSpan.style.userSelect = 'none';
                editSpan.style.webkitUserSelect = 'none';
                const editTime = new Date(entry.editDate);
                const formattedTime = editTime.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
                editSpan.textContent = ` ${app.t('editedAt')} ${formattedTime}`;
                messageDiv.appendChild(editSpan);
            }

            messageDiv.appendChild(textSpan);
            messageDiv.appendChild(timeSpan);
            fragment.appendChild(messageDiv);
        });

        // Mark messages as read in Supabase
        if (idsToMarkRead.length > 0) {
            this.app.authManager.callDbAPI('mark_messages_as_read', { idsToMarkRead, date: new Date().toISOString() }, '/api/rpc/private');
        }

        if (prepend && container.firstChild) {
            container.insertBefore(fragment, container.firstChild);
        } else {
            container.appendChild(fragment);
        }

        // No need to broadcast here - private messages are handled by broadcastPrivate
        // await app.broadcastManager.broadcastPublic();
    }

    async saveConversationMessage(contactUserId, text) {
        const app = this.app;
        if (!text) return;
        if (text.length > 1000) {
            alert(app.t('entryTextMaxLength'));
            return;
        }

        const conversationSendBtn = document.getElementById('conversationSendBtn');
        const conversationInput = document.getElementById('conversationInput');
        
        if (conversationSendBtn) {
            conversationSendBtn.disabled = true;
            conversationSendBtn.classList.add('spinning');
        }
        
        if (conversationInput) {
            conversationInput.value = '';
            conversationInput.disabled = true;
        }

        const payload = {
            sender_id: app.user.id,
            contact_id: contactUserId,
            message_text: text,
            images: [],
            created_at: new Date().toISOString(),
            read: false,
            edited: false
        };

        if (app.parentEntry && app.parentEntry.id) {
            // console.log('saveConversationMessage: parentEntry exists, id:', app.parentEntry.id, 'payload will include parent_entry_id');
            payload.parent_entry_id = app.parentEntry.id;
        } else {
            // console.log('saveConversationMessage: parentEntry is null or undefined or missing id:', app.parentEntry);
        }

        try {
            let data;
            
            if (app.editingEntryId && app.currentEntryIsPrivate) {
                // Update existing private message
                const updatePayload = {
                    message_text: text,
                    edited: true,
                    edit_timestamp: new Date().toISOString()
                };
                const resultUpdate = await this.app.authManager.callDbAPI('update_private_message', { payload: updatePayload, messageId: app.editingEntryId }, '/api/rpc/private');

                if (resultUpdate?.error) throw resultUpdate.error;
                data = resultUpdate.data;

                // Update local conversationMessages entry
                const messageIndex = app.conversationMessages.findIndex(msg => msg.id === app.editingEntryId);
                if (messageIndex !== -1) {
                    app.conversationMessages[messageIndex].text = text;
                    app.conversationMessages[messageIndex].isEdited = true;
                    app.conversationMessages[messageIndex].editDate = updatePayload.edit_timestamp;
                }

                // Revert send button text
                // const conversationSendBtn = document.getElementById('conversationSendBtn');
                // if (conversationSendBtn && conversationSendBtn.dataset.originalText) {
                //     conversationSendBtn.textContent = conversationSendBtn.dataset.originalText;
                //     delete conversationSendBtn.dataset.originalText;
                // }
            } else {
                // Insert new message
                const resultInsert = await this.app.authManager.callDbAPI('save_private_message', { payload }, '/api/rpc/private');

                if (resultInsert?.error) throw resultInsert.error;

                const conversationContainer = document.getElementById('conversationMessages');
                if (conversationContainer) {
                    const senderUsername = app.user.user_metadata?.username || null;
                    const tempEntry = {
                        id: resultInsert.data.id,
                        user_id: resultInsert.data.sender_id,
                        username: senderUsername,
                        text: resultInsert.data.message_text,
                        createdAt: resultInsert.data.created_at,
                        type: 'entry',
                        contact_id: contactUserId,
                        parentEntry: app.parentEntry || null
                    };
                    if (!Array.isArray(app.conversationMessages)) app.conversationMessages = [];
                    app.conversationMessages.push(tempEntry);
                    this.renderConversationMessages([tempEntry], conversationContainer);
                    conversationContainer.scrollTop = conversationContainer.scrollHeight;
                }

                await app.sendPushNotification('private_message', resultInsert.data.id, app.truncateMessage(resultInsert.data.message_text), contactUserId);
            }

            // Clear input and reset UI
            if (conversationInput) {
                conversationInput.value = '';
                conversationInput.style.height = 'auto';
            }

            app.hideConversationQuote();

            // If editing, we need to re-render the conversation to show edited indicator
            if (app.editingEntryId === null) {
                // Not editing, we already rendered new message
            } else {
                // Should not happen because we reset editing flags above, but just in case
                const conversationContainer = document.getElementById('conversationMessages');
                if (conversationContainer) {
                    // Re-render all messages to reflect edited indicator
                    this.renderConversationMessages(app.conversationMessages, conversationContainer, false, true);
                    conversationContainer.scrollTop = conversationContainer.scrollHeight;
                }

                // Reset editing flags
                app.editingEntryId = null;
            }

            return data;
        } catch (error) {
            console.error('Error saving conversation message:', error);
            app.showToast(app.t('errorSavingEntry'));
            throw error;
        } finally {
            if (conversationSendBtn) {
                conversationSendBtn.classList.remove('spinning');
                conversationSendBtn.disabled = false;
            }

            if (conversationInput) conversationInput.disabled = false;
        }
    }

    // Edit private message
    editPrivateMessage(id) {
        const app = this.app;
        // Find the message in conversationMessages
        const message = app.conversationMessages.find(msg => msg.id === id);
        if (!message) {
            console.warn('Private message not found:', id);
            return;
        }

        // Set editing flags
        app.editingEntryId = id;
        app.currentEntryIsPrivate = true;
        app.currentPrivateMessageContactId = message.contact_id;

        // Populate conversation input
        const conversationInput = document.getElementById('conversationInput');
        if (conversationInput) {
            conversationInput.value = message.text || '';
            // Trigger auto-resize
            conversationInput.dispatchEvent(new Event('input', { bubbles: true }));
        }

        // Optionally change send button text to "Update"
        // const conversationSendBtn = document.getElementById('conversationSendBtn');
        // if (conversationSendBtn) {
        //     const originalText = conversationSendBtn.dataset.originalText || conversationSendBtn.textContent;
        //     conversationSendBtn.dataset.originalText = originalText;
        //     conversationSendBtn.textContent = app.t('update') || 'Update';
        // }
    }

    renderUserEntries(entries, listElement) {
        if (!listElement) return;
        const app = this.app;
        entries.forEach(entry => {
            let element;
            if (entry.type === 'entry') {
                element = app.createEntryElementModal(entry, entry.date);
            } else if (entry.type === 'poll') {
                element = app.pollManager.createPollElement(entry, entry.date);
            } else {
                return;
            }
            listElement.appendChild(element);
        });

        entries.forEach(entry => {
            if (entry.images && entry.images.length > 0) {
                app.imageManager.loadEntryImages(entry.id, entry.images);
            }
        });

        const diaryEntryIds = entries.filter(e => e.type === 'entry').map(e => e.id);
        if (diaryEntryIds.length > 0) {
            app.refreshLikeDislikeCounts(diaryEntryIds);
        }

        const polls = entries.filter(e => e.type === 'poll');
        if (polls.length > 0) {
            app.updatePollCountdowns(polls);
        }
    }

    createAvatarElement(user) {
        const avatarContainer = document.createElement('div');
        avatarContainer.className = 'user-avatar-container';

        if (user.avatar_url) {
            const proxiedUrl = VERCEL_URL + '/api/rpc/image?url=' + encodeURIComponent(user.avatar_url);
            const avatarImg = document.createElement('img');
            avatarImg.className = 'user-avatar';
            avatarImg.src = proxiedUrl;
            avatarImg.alt = user.username;
            avatarImg.loading = 'lazy';
            avatarContainer.appendChild(avatarImg);
            avatarContainer.classList.add('clickable');
            avatarContainer.addEventListener('click', (e) => {
                e.stopPropagation();
                // Open the image in modal
                this.app.showImageModal(proxiedUrl);
            });
        } else {
            const avatarPlaceholder = document.createElement('div');
            avatarPlaceholder.className = 'user-avatar-placeholder';
            avatarPlaceholder.style.backgroundColor = user.avatar_color || '#4a5568';
            // avatarPlaceholder.style.color = '#fff';

            // Get first letter of username or '?' if empty
            const firstLetter = user.username && user.username.length > 0 ? user.username.charAt(0).toUpperCase() : '?';
            avatarPlaceholder.textContent = firstLetter;
            avatarContainer.appendChild(avatarPlaceholder);
        }

        return avatarContainer;
    }
}