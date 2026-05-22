import { AuthManager } from './modules/auth-manager.js';
import { BroadcastManager } from './modules/broadcast-manager.js';
import { ModalManager } from './modules/modal-manager.js';
import { EventRegistry } from './modules/event-registry.js';
import { LikeDislikeManager } from './modules/like-dislike-manager.js';
import { CalendarManager } from './modules/calendar-manager.js';
import { PollManager } from './modules/poll-manager.js';
import { ImageManager } from './modules/image-manager.js';
import { ConversationManager } from './modules/conversation-manager.js';

class DiaryApp {
    constructor() {
        this.currentDate = new Date();
        this.authManager = new AuthManager(this);
        this.broadcastManager = new BroadcastManager(this);
        this.modalManager = new ModalManager();
        this.eventRegistry = new EventRegistry();
        this.calendarManager = new CalendarManager(this);
        this.pollManager = new PollManager(this);
        this.imageManager = new ImageManager(this);
        this.conversationManager = new ConversationManager(this);
        this.selectedDate = this.formatDateKey(new Date());
        this.likeDislikeManager = null;
        this.entries = {};
        this.editingEntryId = null;
        this.originalText = '';
        this.autoSaveEntryId = null;
        this._monthCache = new Map();
        this._imgObserver = null;
        this.currentLanguage = this.initLanguage();
        this.pollCountdowns = new Map(); // Track active poll countdown intervals
        this.user = null;
        this.searchQuery = '';
        this.isNotificationsEnabled = false;
        this.parentEntry = null; // To hold parent entry data when replying
        this.conversationQuoteDisplay = null; // Quote display for conversation replies
        this.currentEntryIsPrivate = false; // Whether the current entry action is for a private message
        this.currentEntryData = null; // Fallback for actions opened from feed/modal contexts
        this.currentPrivateMessageContactId = null; // Contact user ID for private message actions
        this.quoteMaxLength = 100; // Max length for quoted text
        this.aiEntryWordsLength = 100; // Avoid vanishing text in AI
        this.aiRandomUsersNumberMin = 2; // Min number of random users to retrieve
        this.aiRandomUsersNumberMax = 6; // Max number of random users to retrieve
        
        this.cachedUsers = null; // Cache for users list
        this.contactsLoaded = false; // Whether contacts list has been loaded
        
        this._conversationBackHandler = null; // Handler for conversation back button
        this._conversationDelegationHandler = null; // Handler for event delegation
        
        this.isAvatarUpload = false; // Flag to indicate avatar upload mode
        
        // Conversation lazy loading state
        this.conversationMessages = []; // All loaded messages for current conversation
        this.conversationOldestDate = null; // Date of oldest loaded message for pagination
        this.conversationOldestId = null; // ID of oldest loaded message for exact cursor
        this.isLoadingMoreMessages = false; // Flag to prevent multiple simultaneous loads
        this.conversationHasMoreMessages = true; // Whether there might be more older messages to load
        this.conversationScrollHandler = null; // Scroll event listener for lazy loading

        this.imageUploadFlow = null; // 'entry-compose' | 'entry-attach' | 'poll-attach' | 'private'
        this.pendingEntryImageFile = null;
        this.pendingEntryImagePreviewUrl = null;
        this.pendingPrivateMessageImageFile = null;
        this.pendingPrivateMessageImagePreviewUrl = null;

        this._isApplyingHistoryState = false;
        this._historyInitialized = false;
        this._navStateVersion = 1;
        this._activeImageUrl = null;
        this._entryReturnOnBackHandler = null;

        this.isEntryFeedView = true;
        this.entryFeedEntries = [];
        this.entryFeedEntryIds = new Set();
        this.entryFeedLimit = 20;
        this.entryFeedOffset = 0;
        this.entryFeedHasMore = true;
        this.entryFeedLoading = false;
        this.entryFeedScrollHandler = null;
        this._entryFeedReturnOnBackHandler = null;
        this._recentLocalFeedMutations = new Map();
        
        this.initServiceWorker();
        this.initElements();
        this._bindConversationFocusStateEvents();
        this.registerModals();
        this.initAuth();
    }

    initServiceWorker() {
        if ('serviceWorker' in navigator) {
            navigator.serviceWorker.register('service-worker.js')
                .then(registration => {
                    console.log('Service worker registered:', registration);
                    
                    registration.addEventListener('updatefound', () => {
                        const newWorker = registration.installing;
                        newWorker.addEventListener('statechange', () => {
                            if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
                                newWorker.postMessage({ type: 'SKIP_WAITING' });
                            }
                        });
                    });
                })
                .catch(err => console.error('Service worker registration failed:', err));

            const controllerChangeHandler = () => {
                // New SW is controlling the page; reload once to use fresh files
                window.location.reload();
            };
            this.eventRegistry.add(navigator.serviceWorker, 'controllerchange', controllerChangeHandler);
            this.eventRegistry.add(window, 'beforeunload', () => this.eventRegistry.clear());
        }
    }

    _bindConversationFocusStateEvents() {
        if (this._conversationFocusStateEventsBound) return;
        this._conversationFocusStateEventsBound = true;

        const syncState = () => {
            const isConversationVisible = Boolean(
                this.currentViewingUserId &&
                this.conversationSection &&
                !this.conversationSection.classList.contains('hidden')
            );

            this.updateServiceWorkerConversationState(
                isConversationVisible,
                isConversationVisible ? this.currentViewingUserId : null,
                document.visibilityState === 'visible' && document.hasFocus()
            );
        };

        this._syncConversationFocusState = syncState;

        document.addEventListener('visibilitychange', syncState);
        ['focus', 'blur', 'pageshow', 'pagehide'].forEach(eventName => {
            window.addEventListener(eventName, syncState);
        });
    }

    // Initialize language from localStorage or browser
    initLanguage() {
        const saved = localStorage.getItem('language');
        if (saved && translations[saved]) return saved;
        
        const browserLang = navigator.language.split('-')[0];
        return translations[browserLang] ? browserLang : 'ru';
    }

    // Get translation
    t(key) {
        return translations[this.currentLanguage][key] || key;
    }

    // Simple debounce helper bound to the instance
    debounce(fn, wait = 300) {
        let timer = null;
        return (...args) => {
            if (timer) clearTimeout(timer);
            timer = setTimeout(() => {
                try { fn.apply(this, args); } catch (e) { console.error(e); }
            }, wait);
        };
    }
    resizeTextareaToContent(textarea) {
        if (!textarea) return;
        const computedMinHeight = Number.parseFloat(window.getComputedStyle(textarea).minHeight);
        const fallbackMinHeight = textarea.id === 'entryTextarea' ? 120 : 40;
        const computedMaxHeight = Number.parseFloat(window.getComputedStyle(textarea).maxHeight);
        const fallbackMaxHeight = textarea.id === 'entryTextarea' ? 220 : 200;
        const minHeight = Number.isFinite(computedMinHeight) && computedMinHeight > 0
            ? computedMinHeight
            : fallbackMinHeight;
        const maxHeight = Number.isFinite(computedMaxHeight) && computedMaxHeight > 0
            ? computedMaxHeight
            : fallbackMaxHeight;

        if (!Number.isFinite(computedMinHeight) || computedMinHeight <= 0) {
            textarea.style.minHeight = `${minHeight}px`;
        }

        if (!Number.isFinite(computedMaxHeight) || computedMaxHeight <= 0) {
            textarea.style.maxHeight = `${maxHeight}px`;
        }

        textarea.style.height = 'auto';
        const contentHeight = textarea.scrollHeight;
        const nextHeight = Math.max(minHeight, Math.min(contentHeight, maxHeight));
        textarea.style.height = `${nextHeight}px`;

        const shouldScroll = contentHeight > maxHeight || textarea.value.length > 100;
        textarea.style.overflowY = shouldScroll ? 'auto' : 'hidden';
    }

    updateEntryComposerState() {
        if (!this.entryTextarea || !this.saveEntryBtn) return;
        this.resizeTextareaToContent(this.entryTextarea);
        const hasText = this.entryTextarea.value.trim().length > 0;
        this.saveEntryBtn.disabled = this.pendingEntryImageFile ? false : !hasText;
        this.saveEntryBtn.classList.toggle('active', hasText);
    }

    updateConversationComposerState(inputEl = this.conversationInputEl, sendBtnEl = document.getElementById('conversationSendBtn')) {
        if (!inputEl) return;
        this.resizeTextareaToContent(inputEl);
        if (!sendBtnEl) return;
        const hasText = inputEl.value.trim().length > 0;
        sendBtnEl.disabled = this.pendingPrivateMessageImageFile ? false : !hasText;
    }

    // Change language
    changeLanguage(lang) {
        this.currentLanguage = lang;
        localStorage.setItem('language', lang);
        this.updateUI();
        this.hideLanguageModal();
    }

    // Update all UI text
    updateUI() {
        document.querySelectorAll('[data-i18n]').forEach(el => {
            if (el.id !== 'accountBtn' && !el.closest('#accountBtn')) {
                el.textContent = this.t(el.dataset.i18n);
            }
        });
        
        document.querySelectorAll('[data-i18n-placeholder]').forEach(el => {
            el.placeholder = this.t(el.dataset.i18nPlaceholder);
        });
        
        this.searchInput.placeholder = this.t('searchPlaceholder');
        this.entryTextarea.placeholder = this.t('writeThoughts');
        
        const weekdaysContainer = document.getElementById('weekdaysContainer');
        if (weekdaysContainer) {
            weekdaysContainer.innerHTML = this.t('weekdays').map(day => 
                `<div class="weekday">${day}</div>`
            ).join('');
        }
        
        this.monthSelect.innerHTML = '';
        const placeholder = document.createElement('option');
        placeholder.value = '';
        placeholder.textContent = this.t('selectMonth');
        placeholder.disabled = true;
        placeholder.selected = true;
        this.monthSelect.appendChild(placeholder);
        
        for (let month = 0; month < 12; month++) {
            const option = document.createElement('option');
            option.value = month;
            option.textContent = this.t('months')[month];
            this.monthSelect.appendChild(option);
        }
        this.updateDateSelects();
        
        // if (this.selectedDate) {
        //     this.renderEntries(this.selectedDate);
        // }
        this.renderCalendar();
        
        if (this.user) {
            this.updateAuthUI();
        }
    }

    // Initialize tab switching
    initTabs() {
        const tabButtons = document.querySelectorAll('.main-tab');

        // Initial tab restore: do NOT push history
        const savedTab = localStorage.getItem('selectedTab');
        const initialTab = (savedTab && document.getElementById(savedTab))
            ? savedTab
            : (tabButtons[0]?.dataset.tab || 'chatTab');

        this.switchTabById(initialTab, { pushHistory: false });

        // User click: push history (default behavior)
        tabButtons.forEach(btn => {
            // Skip buttons that are handled by handleIconMenuClick
            if (btn.id === 'btnFeedView' || btn.dataset.tab === 'contactsTab') {
                return;
            }
            btn.addEventListener('click', () => {
                this.switchTabById(btn.dataset.tab); // pushHistory defaults to true
            });
        });
    }

    // Initialize authentication
    async initAuth() {
        return this.authManager.initAuth();
    }

    // Update auth UI
    async updateAuthUI() {
        await this.authManager.updateAuthUI();
        // Update contacts tab badge when auth state changes
        this.updateContactsTabBadge();
    }

    // Show authentication form
    showAuthForm() {
        return this.authManager.showAuthForm();
    }

    // Show confirmation
    showConfirmation() {
        return this.authManager.showConfirmation();
    }

    // Show main app
    showMainApp() {
        return this.authManager.showMainApp();
    }

    compileEmailFromUsername(username) {
        return this.authManager.compileEmailFromUsername(username);
    }

    // Sign in
    showSignIn() {
        return this.authManager.showSignIn();
    }

    // Sign out user
    async signOut() {
        return this.authManager.signOut();
    }

    // Show auth error
    showAuthError(message) {
        return this.authManager.showAuthError(message);
    }

    // Hide auth error
    hideAuthError() {
        return this.authManager.hideAuthError();
    }

    // Initialize app after authentication
    async init() {
        this.initTheme();
        this.initEventListeners();
        this.checkNavigationTarget();

        // Initialize LikeDislikeManager for authenticated users
        if (this.user) {
            this.likeDislikeManager = new LikeDislikeManager(this);
            await this.updateNotificationButtonState(); // <-- SYNC STATE FROM DB
            this.initPushNotifications();
        }

        const selectedDate = await this.loadEntriesForMonth(
            this.currentDate.getFullYear(),
            this.currentDate.getMonth()
        );

        if (selectedDate) this.selectedDate = selectedDate;
        
        this.updateUI();
        this.handleNotificationClick();
        this.loadContactsList().catch(err =>
            console.error('Failed to load contacts list:', err)
        );

        if (this.user) this.showEntries(this.selectedDate);

        if (this.user && this.user.is_anonymous !== true) {
            this.broadcastManager.broadcastPrivate().catch(err =>
                console.error('Failed to start private broadcast:', err)
            );

            // Start public realtime immediately (entries + polls updates)
            this.broadcastManager.broadcastPublic().catch(err =>
                console.error('Failed to start public broadcast:', err)
            );
        }

        document.getElementById('logoContainer').classList.add('hidden');
        this.showMainApp();
        await this.showEntryFeedView({ reset: true });
    }

    // Handle notification click from service worker
    handleNotificationClick() {
        const params = new URLSearchParams(window.location.search);
        const date = params.get('date');
        const entryId = params.get('entryId');
        const type = params.get('type');
        
        if (!type) return;
        

        if (type === 'private_message') {
            // Handle private message notification
            this.handlePrivateMessageNotification(entryId);
            this._replaceNavState();
            window.history.replaceState(this._buildNavState(), '', '/');
            return;
        }

        if (!date) {
            console.warn('Notification click missing date for non-private type:', { type, entryId });
            this._replaceNavState();
            window.history.replaceState(this._buildNavState(), '', '/');
            return;
        }

        this.switchToChatTab();
        const [year, month] = date.split('-').map(Number);
        this.currentDate = new Date(year, month - 1, 1);
        this.selectedDate = date;
        this.loadEntriesForMonth(year, month - 1).then(() => {
            this.renderCalendar();
        });
        if (entryId) {
            this.scrollToEntry(entryId);
        }
        this._replaceNavState();
        window.history.replaceState(this._buildNavState(), '', '/');
    }

    // Handle private message notification
    async handlePrivateMessageNotification(messageId) {
        if (!messageId || !this.user) {
            console.warn('No message ID or user not logged in');
            return;
        }
        
        try {
            // Fetch the private message from supabase
            const resultMessages = await this.authManager.callDbAPI('get_private_message_by_id', { messageId }, '/api/rpc/private');
            
            if (resultMessages?.error) {
                console.error('Error fetching private message:', resultMessages.error);
                return;
            }

            if (!resultMessages?.data) {
                console.warn('Private message not found');
                return;
            }

            // Check that the logged user has access to the message (their ID = contact_id)
            if (resultMessages.data.contact_id !== this.user.id) {
                console.warn('User does not have access to this message');
                // Optionally show an alert to the user
                this.showToast(this.t('accessDenied') || 'You do not have access to this message');
                return;
            }

            // Determine the contact user (sender)
            const contactUserId = resultMessages.data.sender_id;

            if (!contactUserId) {
                console.warn('Private message sender is missing');
                return;
            }

            // Fetch contact username
            const resultUser = await this.authManager.callDbAPI('get_user', { userId: contactUserId}, '/api/rpc/users');
            const contactUsername = resultUser?.data?.username || '?';
  
            // Navigate to contactsTab
            const switched = this.switchToContactsTab();

            // Open conversation with the contact
            await this.conversationManager.showPrivateConversation(contactUserId, contactUsername);

            // Scroll to the specific message after conversation loads
            setTimeout(() => {
                this.scrollToPrivateMessage(messageId);
            }, 500);
            
        } catch (error) {
            console.error('Error handling private message notification:', error);
        }
    }

    // Switch to contacts tab
    switchToContactsTab({ pushHistory = true } = {}) {
        this.switchTabById('contactsTab', { pushHistory });
        return;
    }

    switchToChatTab({ pushHistory = true } = {}) {
        this.switchTabById('chatTab', { pushHistory });
        return;
    }

    // Scroll to a specific private message in the conversation
    scrollToPrivateMessage(messageId) {
        setTimeout(() => {
            const messageEl = document.querySelector(`.conversation-message[data-entry-id="${messageId}"]`);
            if (messageEl) {
                messageEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
                messageEl.classList.add('highlight');
                setTimeout(() => messageEl.classList.remove('highlight'), 2000);
            }
        }, 100);
    }

    // Check localStorage for navigation target (e.g., from quote click)
    checkNavigationTarget() {
        const navData = localStorage.getItem('navigateTo');
        if (!navData) return;
        
        try {
            const { date, entryId, timestamp } = JSON.parse(navData);
            
            // Navigation target expires after 10 seconds
            if (Date.now() - timestamp > 10000) {
                localStorage.removeItem('navigateTo');
                return;
            }

            // Clear navigation target so it doesn't repeat
            localStorage.removeItem('navigateTo');
            
            // Navigate to entry
            if (date) {
                const [year, month] = date.split('-').map(Number);
                this.currentDate = new Date(year, month - 1, 1);
                this.selectedDate = date;
                
                this.loadEntriesForMonth(year, month - 1).then(() => {
                    this.renderCalendar();
                    this.showEntries(date);
                    
                    if (entryId) {
                        setTimeout(() => {
                            const entryEl = document.querySelector(`[data-entry-id="${entryId}"]`);
                            if (entryEl) {
                                const entryItem = entryEl.closest('.entry-item');
                                if (entryItem) {
                                    this.scrollToEntry(entryId);
                                }
                            }
                        }, 500);
                    }
                });
            }
        } catch (e) {
            localStorage.removeItem('navigateTo');
        }
    }
            
    // Update notification button state
    async updateNotificationButtonState() {
        const notificationsBtn = document.getElementById('notificationsBtn');
        if (!notificationsBtn || !this.user) return;

        const icon = document.getElementById('notificationsIcon');
        const span = notificationsBtn.querySelector('span');

        icon.className = 'bi bi-bell';
        span.setAttribute('data-i18n', 'turnOnNotifications');
        span.textContent = this.t('turnOnNotifications');

        try {
            const result = await this.authManager.callDbAPI('init_push_notifications', { userId: this.user.id }, '/api/rpc/notification');

            if (result?.error) {
                console.error('Error checking notification state:', result.error);
                this.isNotificationsEnabled = false;
                return;
            }

            // data is now a boolean (true/false) from the backend
            this.isNotificationsEnabled = result.data === true;
            
            if (this.isNotificationsEnabled) {
                icon.className = 'bi bi-bell-slash';
                span.setAttribute('data-i18n', 'turnOffNotifications');
                span.textContent = this.t('turnOffNotifications');
                
                // Verify the browser subscription still exists
                if ('serviceWorker' in navigator && 'PushManager' in window) {
                    try {
                        const registration = await navigator.serviceWorker.ready;
                        const subscription = await registration.pushManager.getSubscription();
                        if (!subscription) {
                            // Browser subscription is missing but DB says we're subscribed
                            // This can happen if browser cleared storage or subscription expired
                            await this.subscribeToNotifications();
                            console.warn('Browser subscription missing but DB says subscribed');
                            // We could auto-resubscribe here, but for now just update UI
                            this.isNotificationsEnabled = false;
                            icon.className = 'bi bi-bell';
                            span.setAttribute('data-i18n', 'turnOnNotifications');
                            span.textContent = this.t('turnOnNotifications');
                        }
                    } catch (error) {
                        console.warn('Error verifying browser subscription:', error);
                    }
                }
            } else {
                // Don't auto-subscribe - let user click the button
                // Just update UI to show "turn on notifications"
                icon.className = 'bi bi-bell';
                span.setAttribute('data-i18n', 'turnOnNotifications');
                span.textContent = this.t('turnOnNotifications');
            }
        } catch (error) {
            console.error('Failed to update notification button state:', error);
            this.isNotificationsEnabled = false;
        }
    }

    // Toggle notifications
    async toggleNotifications() {
        this.hideHeaderMenu();
        if (!this.user || this.user.is_anonymous === true) return;
        
        if (this.isNotificationsEnabled) {
            await this.unsubscribeFromNotifications();
        } else {
            await this.subscribeToNotifications();
        }
    }

    // Subscribe to notifications
    async subscribeToNotifications() {
        if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
            alert(this.t('alertPushNotificationsNotSupported'));
            return;
        }

        try {
            const permission = await Notification.requestPermission();
            if (permission !== 'granted') {
                alert(this.t('alertNotificationsDenied'));
                return;
            }

            const registration = await navigator.serviceWorker.ready;
            let subscription = await registration.pushManager.getSubscription();
            
            if (!subscription) {
                subscription = await registration.pushManager.subscribe({
                    userVisibleOnly: true,
                    applicationServerKey: this.urlBase64ToUint8Array(VAPID_PUBLIC_KEY)
                });
            }

            // Manually construct subscription object instead of using toJSON()
            // Some browsers omit fields from toJSON()
            const subscriptionData = {
                endpoint: subscription.endpoint,
                keys: {
                    p256dh: this.arrayBufferToBase64(subscription.getKey('p256dh')),
                    auth: this.arrayBufferToBase64(subscription.getKey('auth'))
                }
            };
            
            const result = await this.authManager.callDbAPI('subscribe_user', { userId: this.user.id, subscription: subscriptionData }, '/api/rpc/notification');
            if (result?.error) {
                // If subscription already exists in DB, treat as success
                const isDuplicate = result.error.message && result.error.message.includes('duplicate key value violates unique constraint');
                if (!isDuplicate) throw result.error;
            }

            await this.updateNotificationButtonState();
            this.showToast(this.t('notificationsEnabled'));
        } catch (error) {
            console.error('Failed to subscribe:', error);
            alert(this.t('alertFailedToEnableNotifications'));
        }
    }

    // Unsubscribe from notifications
    async unsubscribeFromNotifications() {
        try {
            let endpoint = null;
            // Get current subscription endpoint if available
            if ('serviceWorker' in navigator && 'PushManager' in window) {
                try {
                    const registration = await navigator.serviceWorker.ready;
                    const subscription = await registration.pushManager.getSubscription();
                    if (subscription) {
                        endpoint = subscription.endpoint;
                    }
                } catch (error) {
                    console.warn('Could not get current subscription:', error);
                }
            }
            
            const result = await this.authManager.callDbAPI(
                'un_subscribe_user',
                { userId: this.user.id, endpoint },
                '/api/rpc/notification'
            );
            if (result?.error) throw result.error;
            
            await this.updateNotificationButtonState();
            this.showToast(this.t('notificationsDisabled'));
        } catch (error) {
            console.error('Failed to unsubscribe:', error);
            alert(this.t('alertFailedToDisableNotifications'));
        }
    }

    // Initialize push notifications
    async initPushNotifications() {
        const hasDismissed = localStorage.getItem('notificationBannerDismissed');
        if (hasDismissed) return;

        // State was already synced in init() via updateNotificationButtonState()
        if (this.isNotificationsEnabled) return; // Already subscribed

        // Show banner for new users
        if (Notification.permission !== 'denied') {
            this.showNotificationBanner();
        }
    }

    // Show notification banner
    showNotificationBanner() {
        const banner = document.getElementById('notificationBanner');
        banner.innerHTML = `
            <div class="notification-banner">
                <div class="notification-banner-content">
                    <i class="bi bi-bell notification-banner-icon"></i>
                    <span class="notification-banner-text">${this.t('notificationBannerText')}</span>
                </div>
                <div class="notification-banner-actions">
                    <button class="notification-banner-btn primary" id="enableNotificationsBtn">
                        ${this.t('enableNotifications')}
                    </button>
                    <button class="notification-banner-btn secondary" id="dismissBannerBtn">
                        ${this.t('notNow')}
                    </button>
                </div>
            </div>
        `;
        
        document.getElementById('enableNotificationsBtn').addEventListener('click', () => {
            this.hideNotificationBanner();
            this.subscribeToNotifications();
        });
        
        document.getElementById('dismissBannerBtn').addEventListener('click', () => {
            this.hideNotificationBanner();
        });
    }

    // Hide notification banner
    hideNotificationBanner() {
        const banner = document.getElementById('notificationBanner');
        banner.innerHTML = '';
        localStorage.setItem('notificationBannerDismissed', 'true');
    }

    // Convert VAPID key
    urlBase64ToUint8Array(base64String) {
        const padding = '='.repeat((4 - base64String.length % 4) % 4);
        const base64 = (base64String + padding).replace(/\-/g, '+').replace(/_/g, '/');
        const rawData = window.atob(base64);
        const outputArray = new Uint8Array(rawData.length);
        for (let i = 0; i < rawData.length; ++i) {
            outputArray[i] = rawData.charCodeAt(i);
        }
        return outputArray;
    }

    // Convert ArrayBuffer to Base64 string
    arrayBufferToBase64(buffer) {
        const bytes = new Uint8Array(buffer);
        let binary = '';
        for (let i = 0; i < bytes.byteLength; i++) {
            binary += String.fromCharCode(bytes[i]);
        }
        return btoa(binary);
    }

    // Send push notification to all users except author (or to contact_id for private messages)
    async sendPushNotification(type, entryId = null, message = null, contactId = null) {
        // return;
        if (!this.user || this.user.is_anonymous === true) return;

        try {
            await fetch(`${SUPABASE_URL}/functions/v1/send-notification`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${SUPABASE_ANON_KEY}`
                },
                body: JSON.stringify({
                    username: this.user.user_metadata?.username || 'Someone',
                    userId: this.user.id,
                    type: type,
                    date: this.selectedDate,
                    entryId: entryId,
                    message: message,
                    contactId: contactId
                })
            });
            
            // Set app badge to indicate new content was added
            if ('setAppBadge' in navigator) {
                try {
                    // Get current badge count or default to 0
                    const currentCount = await navigator.getAppBadge?.() || 0;
                    await navigator.setAppBadge(currentCount + 1);
                } catch (badgeError) {
                    console.warn('Failed to set app badge:', badgeError);
                }
            }
        } catch (error) {
            console.error('Failed to send push notification:', error);
        }
    }

    // Update service worker with current conversation state
    async updateServiceWorkerConversationState(isViewingConversation = false, viewingUserId = null, isAppFocused = null) {
        if (!('serviceWorker' in navigator)) {
            console.warn('Service worker not supported');
            return;
        }
        
        const focused = isAppFocused === null
            ? (document.visibilityState === 'visible' && document.hasFocus())
            : isAppFocused === true;
        
        try {
            // Wait for service worker to be ready
            const registration = await navigator.serviceWorker.ready;
            
            // Use active service worker if controller is not available yet
            const sw = navigator.serviceWorker.controller || registration.active;
            
            if (!sw) {
                console.warn('No active service worker available');
                return;
            }

            sw.postMessage({
                type: 'CONVERSATION_STATE_UPDATE',
                isViewingConversation: isViewingConversation,
                viewingUserId: viewingUserId,
                isAppFocused: focused
            });
        } catch (error) {
            console.error('Failed to update service worker conversation state:', error);
        }
    }

    // Initialize theme
    initTheme() {
        const savedTheme = localStorage.getItem('theme');
        const mql = window.matchMedia?.('(prefers-color-scheme: dark)');
        const systemTheme = mql?.matches ? 'dark' : 'light';

        // If user has explicitly chosen a theme, use it.
        // Otherwise, use system theme.
        const theme = savedTheme || systemTheme;

        document.documentElement.setAttribute('data-theme', theme);
        this.themeIcon.className = theme === 'dark' ? 'bi bi-sun-fill' : 'bi bi-moon-fill';

        // Bind once: auto-update only while there is NO user-selected theme in localStorage
        if (!this._systemThemeListenerBound && mql) {
            this._systemThemeListenerBound = true;

            this._systemThemeChangeHandler = (e) => {
                // If user later selected theme manually, stop auto-switch behavior
                if (localStorage.getItem('theme')) return;

                const nextTheme = e.matches ? 'dark' : 'light';
                document.documentElement.setAttribute('data-theme', nextTheme);
                this.themeIcon.className = nextTheme === 'dark' ? 'bi bi-sun-fill' : 'bi bi-moon-fill';
            };

            if (typeof mql.addEventListener === 'function') {
                mql.addEventListener('change', this._systemThemeChangeHandler);
            } else if (typeof mql.addListener === 'function') {
                // Safari/older browsers fallback
                mql.addListener(this._systemThemeChangeHandler);
            }
        }
    }

    // Cache DOM element references
    initElements() {
        this.calendarDays = document.getElementById('calendarDays');
        this.currentMonthEl = document.getElementById('currentMonth');
        this.prevMonthBtn = document.getElementById('prevMonth');
        this.nextMonthBtn = document.getElementById('nextMonth');
        this.todayBtn = document.getElementById('todayBtn');
        this.entriesSection = document.getElementById('entriesSection');
        this.selectedDateTitle = document.getElementById('selectedDateTitle');
        // this.shareDayBtn = document.getElementById('shareDayBtn');
        this.yearSelect = document.getElementById('yearSelect');
        this.monthSelect = document.getElementById('monthSelect');
        this.aiUserSelect = document.getElementById('aiUserSelect');
        this.imageModal = document.getElementById('imageModal');
        this.imageModalClose = document.getElementById('imageModalClose');
        this.modalImage = document.getElementById('modalImage');
        this.mobileImageOptions = document.getElementById('mobileImageOptions');
        this.fileInput = document.getElementById('fileInput');
        this.cameraInput = document.getElementById('cameraInput');
        this.imageContextMenu = document.getElementById('imageContextMenu');
        this.currentImageUrl = null;
        this.currentImageEntryId = null;
        this.entryForm = document.getElementById('entryForm');
        this.entryTextarea = document.getElementById('entryTextarea');
        this.saveEntryBtn = document.getElementById('saveEntryBtn');
        this.clearCacheBtn = document.getElementById('clearCacheBtn');

        this.entryComposeIconBtnEl = document.getElementById('entryComposeIconBtn');
        this.entryComposeImageBtnEl = document.getElementById('entryComposeImageBtn');
        this.entryComposePollBtnEl = document.getElementById('entryComposePollBtn');
        this.entryEmojiPickerEl = document.getElementById('entryEmojiPicker');
        
        // Reply quote elements
        this.replyQuoteDisplay = document.getElementById('replyQuoteDisplay');
        this.replyQuoteAuthor = document.getElementById('replyQuoteAuthor');
        this.replyQuoteText = document.getElementById('replyQuoteText');
        this.cancelReplyBtn = document.getElementById('cancelReplyBtn');
        
        this.entryList = document.getElementById('entryList');
        this.entryNavigation = document.getElementById('entryNavigation');
        this.prevEntryBtn = document.getElementById('prevEntryBtn');
        this.nextEntryBtn = document.getElementById('nextEntryBtn');
        this.searchInput = document.getElementById('searchInput');
        this.searchInput.setAttribute('autocomplete', 'new-password');
        this.searchInput.setAttribute('readonly', 'readonly');
        setTimeout(() => this.searchInput.removeAttribute('readonly'), 100);
        this.searchResults = document.getElementById('searchResults');
        this.searchClear = document.getElementById('searchClear');
        this.headerMenuToggle = document.getElementById('headerMenuToggle');
        this.headerDropdown = document.getElementById('headerDropdown');
        this.toggleThemeBtn = document.getElementById('toggleThemeBtn');
        this.themeIcon = document.getElementById('themeIcon');
        this.signOutBtn = document.getElementById('signOutBtn');
        this.resetEmail = document.getElementById('resetEmail');
        // this.refreshButton = document.getElementById('refreshButton');
        this.aiBtn = document.getElementById('aiBtn');
        this.aiForm = document.getElementById('aiForm');
        this.aiTextarea = document.getElementById('aiTextarea');
        // this.savePromptBtn = document.getElementById('savePromptBtn');
        // this.clearPromptBtn = document.getElementById('clearPromptBtn');
        this.lengthSelect = document.getElementById('lengthSelect');
        
        // Poll elements
        this.pollForm = document.getElementById('pollForm');
        this.pollQuestion = document.getElementById('pollQuestion');
        this.pollOptionsContainer = document.querySelector('.poll-options');
        this.savePollBtn = document.getElementById('savePollBtn');
        this.clearPollBtn = document.getElementById('clearPollBtn');

        // Conversation elements
        this.conversationMessagesEl = document.getElementById('conversationMessages');
        this.conversationSection = document.getElementById('conversationSection');
        this.conversationInputEl = document.getElementById('conversationInput');
        this.conversationIconBtnEl = document.getElementById('conversationIconBtn');
        this.conversationEmojiPickerEl = document.getElementById('conversationEmojiPicker');

        this.deleteAvatarBtn = document.getElementById('deleteAvatarBtn');

        this.pendingEntryImageBlock = document.getElementById('pendingEntryImageBlock');
        this.pendingEntryImagePreview = document.getElementById('pendingEntryImagePreview');
        this.removePendingEntryImageBtn = document.getElementById('removePendingEntryImageBtn');
        
        this.pendingPrivateImageBlock = document.getElementById('pendingPrivateImageBlock');
        this.pendingPrivateImagePreview = document.getElementById('pendingPrivateImagePreview');
        this.removePendingPrivateImageBtn = document.getElementById('removePendingPrivateImageBtn');

        // Top icons menu
        this.btnFeedView = document.getElementById('btnFeedView');
        this.btnCalendarView = document.getElementById('btnCalendarView');
        this.openCalendarBtn = document.getElementById('openCalendarBtn');
        this.closeCalendarBtn = document.getElementById('closeCalendarBtn');
        this.toggleSearchBtn = document.getElementById('toggleSearch');
        this.contactsTabBtn = document.querySelector('.icon-menu-item[data-tab="contactsTab"]');

        this.entryFeed = document.getElementById('entryFeed');
        this.entryFeedMessages = document.getElementById('entryFeedMessages');
        this.searchContainer = document.getElementById('searchContainer');
        this.calendar = document.getElementById('calendar');

        // Apply display mode styles
        this.applyDisplayModeStyles();
    }

    // Set up event listeners
    initEventListeners() {
        this.toggleSearchBtn.addEventListener('click', () => this.toggleSearch());
        this.btnCalendarView?.addEventListener('click', () => this.handleIconMenuClick('calendar'));
        this.btnFeedView?.addEventListener('click', () => this.handleIconMenuClick('feed'));
        this.contactsTabBtn?.addEventListener('click', () => this.handleIconMenuClick('contacts'));


        this.prevMonthBtn.addEventListener('click', () => this.changeMonth(-1));
        this.nextMonthBtn.addEventListener('click', () => {
            if (this.canNavigateToFuture(1)) this.changeMonth(1);
        });
        this.todayBtn.addEventListener('click', () => this.goToToday());
        this.calendarManager.initSwipeAndWheelNavigation();
        this.calendarManager.initCalendarToggle();
        this.prevEntryBtn.addEventListener('click', () => this.navigateEntry(-1));
        this.nextEntryBtn.addEventListener('click', () => this.navigateEntry(1));
        this.initEntrySwipeNavigation();
        // this.shareDayBtn.addEventListener('click', () => this.shareDay());
        this.imageModalClose.addEventListener('click', () => this.requestBackNavigation());
        this.fileInput.addEventListener('change', (e) => {
            const file = e.target.files[0];
            const isComposeFlow = ['entry-compose', 'private'].includes(this.imageUploadFlow);

            if (file) {
                if (this.isAvatarUpload) {
                    this.processAvatarFile(file);
                    this.isAvatarUpload = false;
                } else if (isComposeFlow) {
                    this.imageManager.startEntryImageCompose(file);
                } else if (this.imageUploadFlow === 'private-compose') {
                    this.imageManager.startPrivateMessageImageCompose(file, this.currentPrivateMessageContactId);
                } else {
                    // existing immediate upload flow (private/attach/poll)
                    if (!this.currentEntryId && !this.currentPrivateMessageContactId) {
                        this.createEntryForImageUpload();
                    }
                    this.imageManager.processImageFile(file);
                }
            } else {
                this.hideMobileOptions();
                e.target.value = '';
                this.isAvatarUpload = false;
                this.imageUploadFlow = null;
            }
        });

        this.cameraInput.addEventListener('change', (e) => {
            const file = e.target.files[0];
            const isComposeFlow = ['entry-compose', 'private'].includes(this.imageUploadFlow);

            if (file) {
                if (this.isAvatarUpload) {
                    this.processAvatarFile(file);
                    this.isAvatarUpload = false;
                } else if (isComposeFlow) {
                    this.imageManager.startEntryImageCompose(file);
                }  else if (this.imageUploadFlow === 'private-compose') {
                    this.imageManager.startPrivateMessageImageCompose(file, this.currentPrivateMessageContactId);
                } else {
                    // existing immediate upload flow (private/attach/poll)
                    if (!this.currentEntryId && !this.currentPrivateMessageContactId) {
                        this.createEntryForImageUpload();
                    }
                    this.imageManager.processImageFile(file);
                }
            } else {
                this.hideMobileOptions();
                e.target.value = '';
                this.isAvatarUpload = false;
                this.imageUploadFlow = null;
            }
        });

        document.getElementById('cameraBtn').addEventListener('click', () => this.cameraInput.click());
        document.getElementById('selectImageBtn').addEventListener('click', () => this.fileInput.click());
        document.getElementById('cancelImageBtn').addEventListener('click', () => this.hideMobileOptions());
        document.getElementById('shareImageBtn').addEventListener('click', () => this.shareImage());
        document.getElementById('deleteImageBtn').addEventListener('click', () => this.imageManager.confirmImageDelete());
        document.getElementById('shareImageModalBtn').addEventListener('click', () => {
            const entry = this.entries[this.selectedDate]?.find(e => e.id === this.currentImageEntryId);
            if (entry) {
                this.shareImage(this.selectedDate, entry);
            }
        });
        document.getElementById('deleteImageModalBtn').addEventListener('click', () => this.imageManager.confirmImageDelete());
        document.getElementById('cancelImageActionsBtn').addEventListener('click', () => this.hideImageActionsModal());
        this.saveEntryBtn.addEventListener('click', () => this.doneEntry());
        
        // Setup auto-expandable textarea for entryTextarea
        if (this.entryTextarea) {
            this.entryTextarea.addEventListener('input', () => {
                this.updateEntryComposerState();
            });
        }
        
        // Setup auto-expandable textarea for conversationInput
        const conversationInput = document.getElementById('conversationInput');
        if (conversationInput) {
            conversationInput.addEventListener('input', () => {
                this.updateConversationComposerState(conversationInput);
            });
        }
        
        // Event listener for canceling reply
        if (this.cancelReplyBtn) {
            this.cancelReplyBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                this.cancelReply();
            });
        }
        
        // this.entryTextarea.addEventListener('keyup', (e) => {
        //     if (e.key === 'Enter' && e.ctrlKey) {
        //         this.doneEntry();
        //     }
        // });
        // Debounced search input to reduce DB queries
        this._debouncedSearch = this.debounce((e) => this.handleSearch(e.target.value), 300);
        this.searchInput.addEventListener('input', this._debouncedSearch);
        // Update clear button visibility on input
        this.searchInput.addEventListener('input', () => this.updateSearchClearVisibility());

        // Clear search button
        if (this.searchClear) {
            this.searchClear.addEventListener('click', () => {
                this.searchInput.value = '';
                this.searchResults.classList.add('hidden');
                // Optionally trigger search to clear results
                this.handleSearch('');
                this.updateSearchClearVisibility();
            });
        }

        // Initial update of clear button visibility
        this.updateSearchClearVisibility();

        // Event delegation for entry actions and image clicks
        if (this.entryList) {
            this.entryList.addEventListener('click', (e) => {
                const menuBtn = e.target.closest('.menu-btn');
                if (menuBtn) {
                    e.stopPropagation();
                    const entryId = menuBtn.dataset.entryId;
                    const date = menuBtn.dataset.date;
                    const entries = this.entries[date] || [];
                    const entry = entries.find(en => en.id === entryId);
                    if (entry && entry.type === 'poll') {
                        // if (menuBtn.dataset.userId !== this.user?.id) {
                        //     menuBtn.classList.add('hidden');
                        // } else {
                            this.showPollActionsModal(entryId, date);
                        // }
                    } else {
                        this.showEntryActionsModal(entryId, date);
                    }
                    return;
                }

                const img = e.target.closest('.image-thumbnail');
                if (img) {
                    const src = img.dataset?.src || img.src;
                    if (src) this.imageManager.showImageModal(src);
                    return;
                }

                const likeBtn = e.target.closest('.btn-like');
                if (likeBtn) {
                    e.stopPropagation();
                    const entryId = likeBtn.dataset.entryId;
                    this.handleLikeDislike(entryId, true);
                    return;
                }

                const dislikeBtn = e.target.closest('.btn-dislike');
                if (dislikeBtn) {
                    e.stopPropagation();
                    const entryId = dislikeBtn.dataset.entryId;
                    this.handleLikeDislike(entryId, false);
                    return;
                }
            });

            // Delegate poll radio changes
            this.entryList.addEventListener('change', (e) => {
                const input = e.target.closest('input[type="radio"]');
                if (!input) return;
                const name = input.name || '';
                if (name.startsWith('poll-')) {
                    const pollId = name.replace('poll-', '');
                    const optionId = input.value;
                    this.pollManager.voteOnPoll(pollId, optionId);
                }
            });
        }

        // Feed: delegate poll radio changes (for createPollElement rendered inside feed)
        if (this.entryFeedMessages) {
            this.entryFeedMessages.addEventListener('change', (e) => {
                const input = e.target.closest('input[type="radio"]');
                if (!input) return;

                const name = input.name || '';
                if (!name.startsWith('poll-')) return;

                const pollId = name.replace('poll-', '');
                const optionId = input.value;
                this.pollManager.voteOnPoll(pollId, optionId);
            });

            this.entryFeedMessages.addEventListener('click', (e) => {
                const menuBtn = e.target.closest('.menu-btn');
                if (menuBtn) {
                    e.stopPropagation();

                    const entryId = menuBtn.dataset.entryId;
                    const date = menuBtn.dataset.date;
                    const feedEntry = this.entryFeedEntries.find(en => en.id === entryId);

                    if (feedEntry?.type === 'poll') {
                        this.showPollActionsModal(entryId, date, feedEntry);
                    } else {
                        this.showEntryActionsModal(entryId, date, feedEntry);
                    }
                    return;
                }

                const img = e.target.closest('.image-thumbnail');
                if (img) {
                    const src = img.dataset?.src || img.src;
                    if (src) this.imageManager.showImageModal(src);
                    return;
                }

                const likeBtn = e.target.closest('.btn-like');
                if (likeBtn) {
                    e.stopPropagation();
                    const entryId = likeBtn.dataset.entryId;
                    this.handleLikeDislike(entryId, true);
                    return;
                }

                const dislikeBtn = e.target.closest('.btn-dislike');
                if (dislikeBtn) {
                    e.stopPropagation();
                    const entryId = dislikeBtn.dataset.entryId;
                    this.handleLikeDislike(entryId, false);
                    return;
                }
            });
        }

        this.headerMenuToggle.addEventListener('click', (e) => {
            e.stopPropagation();
            this.toggleHeaderMenu();
        });

        this.toggleThemeBtn.addEventListener('click', () => this.toggleTheme());
        document.getElementById('signInBtn').addEventListener('click', () => this.showSignIn());
        // document.getElementById('footerSignInLink').addEventListener('click', () => this.showSignIn());
        document.getElementById('accountBtn').addEventListener('click', () => this.showAccountModal());
        document.getElementById('peopleBtn').addEventListener('click', () => this.showPeopleModal());
        this.signOutBtn.addEventListener('click', () => this.signOut());
        // const conversationBackBtn = document.getElementById('conversationBackBtn');
        // if (conversationBackBtn) {
        //     conversationBackBtn.addEventListener('click', (e) => {
        //         e.preventDefault();
        //         // Removed stopPropagation to avoid conflicts with other handlers
        //         this.requestBackNavigation();
        //     });
        // }
        
        // Emoji button event listeners
        if (this.conversationIconBtnEl && this.conversationInputEl && this.conversationEmojiPickerEl) {
            this.conversationIconBtnEl.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                this.toggleConversationEmojiPicker({ focusInput: false });
            });

            this.conversationEmojiPickerEl.addEventListener('click', (e) => {
                e.stopPropagation();
                const emojiBtn = e.target.closest('.conversation-emoji-btn');
                if (!emojiBtn) return;
                const emoji = emojiBtn.dataset.emoji;
                if (!emoji) return;
                this.insertEmojiAtCursor(emoji);
            });

            document.addEventListener('click', () => {
                this.hideConversationEmojiPicker();
            });
        }
        
        // this.aiBtn.addEventListener('click', () => {
        //     if (!this.user && this.user.email !== 'kaydansky@gmail.com' && this.user.email !== 'info@kaydansky.ru') return alert(this.t('Куды?..'));
        //     this.showAiPromptForm();
        // });
        // this.clearPromptBtn.addEventListener('click', () => this.hideAiForm());
        // this.savePromptBtn.addEventListener('click', () => this.generateAiEntry());
        
        // Setup auto-expandable textarea for aiTextarea
        if (this.aiTextarea) {
            this.aiTextarea.addEventListener('input', function() {
                this.style.height = 'auto';
                this.style.height = (this.scrollHeight) + 'px';
            });
        }
        
        document.getElementById('shareEntryModalBtn').addEventListener('click', () => this.handleEntryAction('share'));
        document.getElementById('copyEntryModalBtn').addEventListener('click', () => this.handleEntryAction('copy'));
        document.getElementById('forwardEntryModalBtn').addEventListener('click', () => this.handleEntryAction('forward'));
        document.getElementById('imageEntryModalBtn').addEventListener('click', () => this.handleEntryAction('image'));
        document.getElementById('editEntryModalBtn').addEventListener('click', () => this.handleEntryAction('edit'));
        document.getElementById('deleteEntryModalBtn').addEventListener('click', () => this.handleEntryAction('delete'));
        document.getElementById('imagePollModalBtn').addEventListener('click', () => this.handleEntryAction('image'));
        document.getElementById('sharePollModalBtn').addEventListener('click', () => this.handleEntryAction('share'));
        document.getElementById('deletePollModalBtn').addEventListener('click', () => this.handleEntryAction('delete'));
        document.getElementById('cancelEntryActionsBtn').addEventListener('click', () => this.hideEntryActionsModal());
        document.getElementById('cancelPollActionsBtn').addEventListener('click', () => this.hidePollActionsModal());
        document.getElementById('languageBtn').addEventListener('click', () => this.showLanguageModal());
        document.getElementById('cancelLanguageBtn').addEventListener('click', () => this.hideLanguageModal());
        document.querySelectorAll('#languageModal [data-lang]').forEach(btn => {
            btn.addEventListener('click', () => this.changeLanguage(btn.dataset.lang));
        });
        document.getElementById('deleteAllEntriesBtn').addEventListener('click', () => this.deleteAllEntries());
        document.getElementById('deleteAllImagesBtn').addEventListener('click', () => this.deleteAllImages());
        document.getElementById('deleteAccountBtn').addEventListener('click', () => this.deleteAccountConfirm());
        document.getElementById('cancelAccountBtn').addEventListener('click', () => this.hideAccountModal());
        document.getElementById('cancelPeopleBtn').addEventListener('click', () => this.hidePeopleModal());
        document.getElementById('cancelAvatarBtn').addEventListener('click', () => this.hideChangeAvatarModal());
        
        // Avatar upload event listeners
        document.getElementById('selectAvatarBtn').addEventListener('click', () => this.handleAvatarUpload());
        document.getElementById('cameraAvatarBtn').addEventListener('click', () => this.handleCameraAvatar());
        this.deleteAvatarBtn.addEventListener('click', () => this.imageManager.deleteAvatar());
        
        // User entries modal event listeners
        document.getElementById('backToPeopleBtn').addEventListener('click', () => {
            this.hideUserEntriesModal();
            this.showPeopleModal();
        });
        document.getElementById('closeUserEntriesBtn').addEventListener('click', () => this.hideUserEntriesModal());
        document.getElementById('loadMoreEntriesBtn').addEventListener('click', () => this.loadMoreUserEntries());
        
        // if (!this.user || (this.user.email !== 'kaydansky@gmail.com' && this.user.email !== 'info@kaydansky.ru')) {
        //     this.clearCacheBtn.classList.add('hidden');
        // }
        
        document.getElementById('clearCacheBtn').addEventListener('click', () => this.clearCache());
        document.addEventListener('click', () => this.hideHeaderMenu());
        this.yearSelect.addEventListener('change', () => this.resetMonthSelect());
        this.monthSelect.addEventListener('change', () => this.jumpToDate());
        this.populateDateSelects();
        document.getElementById('sendResetBtn').addEventListener('click', () => this.sendPasswordReset());
        document.getElementById('cancelResetBtn').addEventListener('click', () => this.hideResetPasswordModal());
        document.getElementById('updatePasswordBtn').addEventListener('click', () => this.updatePassword());
        document.getElementById('cancelUpdatePasswordBtn').addEventListener('click', () => this.hideUpdatePasswordModal());
        document.getElementById('changeUsernameBtn').addEventListener('click', () => this.showChangeUsernameModal());
        document.getElementById('avatarBtn').addEventListener('click', () => this.showChangeAvatarModal());
        document.getElementById('updateUsernameBtn').addEventListener('click', () => this.updateUsername());
        document.getElementById('cancelUsernameBtn').addEventListener('click', () => this.hideChangeUsernameModal());
        document.getElementById('notificationsBtn').addEventListener('click', () => this.toggleNotifications());
        document.getElementById('shareAppBtn').addEventListener('click', () => this.shareApp());
        document.getElementById('howItWorksBtn').addEventListener('click', () => this.showHowItWorksModal());
        document.getElementById('closeHowItWorksBtn').addEventListener('click', () => this.hideHowItWorksModal());
        // document.getElementById('refreshButton').addEventListener('click', () => this.refreshDay());
        
        // Poll event listeners


        this.savePollBtn.addEventListener('click', () => this.pollManager.savePoll());
        this.clearPollBtn.addEventListener('click', () => this.hidePollForm());
        
        // Setup auto-expandable textarea for pollQuestion
        if (this.pollQuestion) {
            this.pollQuestion.addEventListener('input', function() {
                this.style.height = 'auto';
                this.style.height = (this.scrollHeight) + 'px';
            });
        }
        
        // Add event listener for dynamically adding option fields
        this.pollOptionsContainer.addEventListener('input', (e) => {
            if (e.target.classList.contains('poll-option-input')) {
                this.handleOptionInput(e.target);
            }
        });

        this.removePendingEntryImageBtn?.addEventListener('click', () => {
            this.clearPendingEntryImageCompose();
        });

        this.removePendingPrivateImageBtn?.addEventListener('click', () => {
            this.clearPendingPrivateMessageImage();
        });

        // Initialize tab switching
        this.initTabs();
        this.initGlobalBackNavigation();

        const openEntryImageCompose = () => {
            if (!this.user || this.user.is_anonymous === true) return alert(this.t('signInToAddImages'));
            this.currentEntryId = null;
            this.currentEntryIsPrivate = false;
            this.imageUploadFlow = 'entry-compose';
            this.imageManager.handleImageUpload();
        };

        const openPollCompose = () => {
            if (!this.user || this.user.is_anonymous === true) return alert(this.t('alertSignInToCreatePoll'));
            this.showPollForm();
        };

        // Entry composer buttons
        this.entryComposeImageBtnEl?.addEventListener('click', openEntryImageCompose);
        this.entryComposePollBtnEl?.addEventListener('click', openPollCompose);

        // Entry emoji picker
        if (this.entryComposeIconBtnEl && this.entryTextarea && this.entryEmojiPickerEl) {
            this.entryComposeIconBtnEl.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                this.toggleEntryEmojiPicker({ focusInput: false });
            });

            this.entryEmojiPickerEl.addEventListener('click', (e) => {
                e.stopPropagation();
                const emojiBtn = e.target.closest('.conversation-emoji-btn');
                if (!emojiBtn) return;
                const emoji = emojiBtn.dataset.emoji;
                if (!emoji) return;
                this.insertEmojiAtCursor(emoji, this.entryTextarea);
            });

            document.addEventListener('click', () => {
                this.hideEntryEmojiPicker();
            });
        }
    }

    // Toggle custom emoji picker for entry composer
    toggleEntryEmojiPicker(options = {}) {
        const { focusInput = true } = options;
        if (!this.entryEmojiPickerEl) return;

        const isHidden = this.entryEmojiPickerEl.classList.contains('hidden');
        this.entryEmojiPickerEl.classList.toggle('hidden', !isHidden);

        if (focusInput && this.entryTextarea) {
            this.entryTextarea.focus();
            const length = this.entryTextarea.value.length;
            this.entryTextarea.setSelectionRange(length, length);
        }
    }

    hideEntryEmojiPicker() {
        if (!this.entryEmojiPickerEl) return;
        this.entryEmojiPickerEl.classList.add('hidden');
    }

    // Replaces old insertEmojiAtCursor(emoji)
    insertEmojiAtCursor(emoji, targetInput = null) {
        const input = targetInput || this.conversationInputEl || document.getElementById('conversationInput');
        if (!input || typeof input.selectionStart !== 'number') return;

        const start = input.selectionStart;
        const end = input.selectionEnd;
        const text = input.value;

        input.value = text.slice(0, start) + emoji + text.slice(end);

        const newPos = start + emoji.length;
        input.focus();
        input.setSelectionRange(newPos, newPos);
        input.dispatchEvent(new Event('input', { bubbles: true }));
    }



    toggleSearch() {
        this.searchContainer.classList.toggle('hidden');
        this.toggleSearchBtn.classList.toggle('active');
    }

    // Register all modals for centralized management
    registerModals() {
        // Entry/Poll actions modals (no special callbacks needed)
        this.modalManager.register('entryActions', 'entryActionsModal');
        this.modalManager.register('pollActions', 'pollActionsModal');
        this.modalManager.register('imageActions', 'imageActionsModal');
        this.modalManager.register('image', 'imageModal', null, () => {
            URL.revokeObjectURL(this.modalImage.src);
            this._activeImageUrl = null;
        });

        // Account & Auth modals
        this.modalManager.register('language', 'languageModal', () => this.hideHeaderMenu());
        this.modalManager.register('account', 'accountModal', () => {
            this.hideHeaderMenu();
            this.populateAccountInfo();
        });
        this.modalManager.register('resetPassword', 'resetPasswordModal', null, () => {

            // this.resetEmail.value = '';
        });
        this.modalManager.register('updatePassword', 'updatePasswordModal', null, () => {
            document.getElementById('newPassword').value = '';
            document.getElementById('confirmNewPassword').value = '';
            document.getElementById('newUsername').value = '';
        });
        this.modalManager.register('changeUsername', 'changeUsernameModal', () => {
            this.hideAccountModal();
            document.getElementById('newUsername').value = this.user?.user_metadata?.username || '';
        }, () => {
            document.getElementById('newUsername').value = '';
        });
        this.modalManager.register('changeAvatar', 'changeAvatarModal', () => {
            this.hideAccountModal();
        });

        // Info modals
        this.modalManager.register('howItWorks', 'howItWorksModal', () => this.hideHeaderMenu());
        this.modalManager.register('people', 'peopleModal', null, () => this.hideHeaderMenu());
        this.modalManager.register('userEntries', 'userEntriesModal', null, () => {
            this.currentViewingUserId = null;
            this.currentViewingUsername = null;
            this.userEntriesOffset = 0;
            document.getElementById('userEntriesList').innerHTML = '';
            document.getElementById('userEntriesLoading').classList.add('hidden');
            document.getElementById('userEntriesEmpty').classList.add('hidden');
            document.getElementById('loadMoreEntriesBtn').classList.add('hidden');
        });
        this.modalManager.register('forward', 'forwardModal', null, () => {
            // Clear forward modal state
            const forwardUsersList = document.getElementById('forwardUsersList');
            const forwardLoading = document.getElementById('forwardLoading');
            const forwardModal = document.getElementById('forwardModal');
            if (forwardUsersList) forwardUsersList.innerHTML = '';
            if (forwardLoading) forwardLoading.classList.add('hidden');
            // Clear inline styles that were set as Android Chrome mobile fix
            if (forwardModal) {
                forwardModal.style.display = '';
                forwardModal.style.zIndex = '';
            }
        });
    }

    // Load entries for specific month from Supabase
    async loadEntriesForMonth(year, month, forceReload = false) {
        const monthKey = `${year}-${String(month + 1).padStart(2, '0')}`;

        // Return cached month if available (deep clone to avoid accidental mutations)
        if (this._monthCache && this._monthCache.has(monthKey) && !forceReload) {
            try {
                this.entries = JSON.parse(JSON.stringify(this._monthCache.get(monthKey)));
            } catch (e) {
                this.entries = Object.assign({}, this._monthCache.get(monthKey));
            }
            // Compute and return the last date that has any content
            const cachedDates = Object.keys(this.entries).sort().reverse();
            for (const d of cachedDates) {
                if ((this.entries[d] || []).length > 0) return d;
            }
            return null;
        }
            
        this.showLoadingOverlay();

        try {
            const lastDay = new Date(year, month + 1, 0).getDate();
            const startDate = `${monthKey}-01`;
            const endDate = `${monthKey}-${String(lastDay).padStart(2, '0')}`;
            
            // Fetch diary entries and polls for the month using helpers
            const [entriesData, pollsData] = await Promise.all([
                this._fetchDiaryEntries({
                    dateRange: [startDate, endDate],
                    sort: 'asc'
                }),
                this._fetchPolls({ dateRange: [startDate, endDate] })
            ]);

            // Group entries by date
            this.entries = {};
            
            // Process diary entries
            entriesData.forEach(entry => {
                if (!this.entries[entry.date]) this.entries[entry.date] = [];
                this.entries[entry.date].push(this._processDiaryEntry(entry, null));
            });

            // Process polls
            pollsData.forEach(poll => {
                const pollDate = poll.date;
                if (!this.entries[pollDate]) this.entries[pollDate] = [];
                this.entries[pollDate].push(this._processPoll(poll, null));
            });

            // Load poll vote counts and user votes
            const pollIds = pollsData.map(poll => poll.id);
            if (pollIds.length > 0) {
                await this._loadPollVoteCounts(pollIds);
                await this._loadUserVotesForPolls(pollIds);
            }

            await this.loadLikeDislikeData();

            // Cache loaded month data (deep copy)
            try {
                this._monthCache.set(monthKey, JSON.parse(JSON.stringify(this.entries)));
            } catch (e) {
                this._monthCache.set(monthKey, Object.assign({}, this.entries));
            }
        } finally {
            this.hideLoadingOverlay();
        }

        // After loading, return the last date in the month that has any content.
        const loadedDates = Object.keys(this.entries).sort().reverse();
        for (const d of loadedDates) {
            if ((this.entries[d] || []).length > 0) return d;
        }

        return null;
    }

    async loadLikeDislikeData() {
        if (!this.user) return;

        const entryIds = [];
        for (const date in this.entries) {
            for (const entry of this.entries[date]) {
                if (entry.type === 'entry' && entry.id && entry.id.includes('-')) {
                    entryIds.push(entry.id);
                }
            }
        }

        if (entryIds.length === 0) return;

        try {
            const [counts, userStatuses] = await Promise.all([
                this.likeDislikeManager.getCounts(entryIds),
                this.likeDislikeManager.getUserStatus(entryIds)
            ]);

            for (const date in this.entries) {
                for (const entry of this.entries[date]) {
                    if (entry.type !== 'entry') continue;

                    const countData = counts.find(c => c.entry_id === entry.id);
                    const statusData = userStatuses.find(s => s.entry_id === entry.id);

                    entry.likesCount = countData?.likes_count || 0;
                    entry.dislikesCount = countData?.dislikes_count || 0;
                    entry.userVote = statusData?.is_like ?? null;
                }
            }
        } catch (error) {
            console.error('Ошибка загрузки лайков/дизлайков:', error);
        }
    }

    // Helper to fetch diary entries with optional filters
    async _fetchDiaryEntries({
        dateRange,
        userId,
        date,
        limit,
        offset,
        sort
    } = {}) {
        const result = await this.authManager.callDbAPI(
            'get_diary_entries',
            {
                dateRange,
                userId,
                date,
                limit,
                offset,
                sort
            },
            '/api/rpc/diary'
        );

        if (result.error) {
            console.error('Error fetching diary entries:', result.error);
            return [];
        }

        return result.data || [];
    }

    // Helper to fetch polls with optional filters
    async _fetchPolls({ dateRange, userId, date, limit, offset } = {}) {
        const result = await this.authManager.callDbAPI('get_polls', { dateRange, userId, date, limit, offset }, '/api/rpc/polling');
        
        if (result.error) {
            console.error('Error fetching polls:', result.error);
            return [];
        }

        return result.data || [];
    }

    // Helper to fetch unified feed (entries + polls) from backend view
    async _fetchUnifiedFeed({ dateRange, userId, date, limit, offset, sort = 'desc' } = {}) {
        const result = await this.authManager.callDbAPI(
            'get_unified_feed',
            { dateRange, userId, date, limit, offset, sort },
            '/api/rpc/diary'
        );

        if (result?.error) {
            console.error('Error fetching unified feed:', result.error);
            return [];
        }

        return result?.data || [];
    }

    // Process a raw diary entry into standardized format
    _processDiaryEntry(entry, usernameFallback = null) {
        const source = this._resolveEntryParentRefs(entry || {});
        const rawParentEntry = entry?.parent_entry || null;
        const rawParentPoll = entry?.parent_poll || null;

        const hasParentEntry = Boolean(entry?.parent_entry_id || rawParentEntry?.id);
        const hasParentPoll = Boolean(entry?.parent_poll_id || rawParentPoll?.id);

        return {
            id: entry.id,
            user_id: entry.user_id,
            username: entry.username || usernameFallback,
            text: entry.text,
            images: entry.images || [],
            createdAt: entry.created_at,
            updatedAt: entry.updated_at,
            isEdited: entry.is_edited || false,
            editDate: entry.edit_date || null,
            read: entry.read || false,
            readTimestamp: entry.read_timestamp || null,
            contact_id: entry.contact_id || null,
            originalText: entry.text,
            originalImages: [...(entry.images || [])],
            type: entry.type || 'entry',
            date: entry.date,
            parentEntry: hasParentEntry ? {
                id: rawParentEntry?.id || entry?.parent_entry_id || null,
                username: rawParentEntry?.username || null,
                text: this.truncateQuote(rawParentEntry?.text) || null,
                images: Array.isArray(rawParentEntry?.images) ? rawParentEntry.images : [],
                createdAt: rawParentEntry?.created_at || rawParentEntry?.createdAt || null
            } : null,
            parentPoll: hasParentPoll ? {
                id: rawParentPoll?.id || entry?.parent_poll_id || null,
                username: rawParentPoll?.username || null,
                text: this.truncateQuote(rawParentPoll?.question || rawParentPoll?.text) || null,
                images: Array.isArray(rawParentPoll?.images) ? rawParentPoll.images : [],
                createdAt: rawParentPoll?.created_at || rawParentPoll?.createdAt || null
            } : null,
            forwarded_from_id: entry.forwarded_from_id || null,
            forwarded_from_username: entry.forwarded_from_username || null,
            emoji: entry.emoji || null
        };
    }

    // Process a raw poll into standardized format
    _processPoll(poll, usernameFallback = null) {
        const options = poll.poll_options.map(option => ({
            id: option.id,
            text: option.option_text,
            position: option.position,
            votes: 0
        })).sort((a, b) => a.position - b.position);

        const normalizedImages = Array.isArray(poll.images)
            ? poll.images
            : poll.image
                ? [poll.image]
                : [];

        return {
            id: poll.id,
            user_id: poll.user_id,
            question: poll.question,
            options: options,
            createdAt: poll.created_at,
            username: poll.username || usernameFallback,
            images: poll.images,
            image: poll.image ?? normalizedImages[0] ?? null,
            type: 'poll',
            date: poll.date
        };
    }

    // Load poll vote counts for given poll IDs and update entries
    async _loadPollVoteCounts(pollIds, targetEntries = null) {
        if (!pollIds || pollIds.length === 0) return;

        try {
            const result = await this.authManager.callDbAPI('get_poll_vote_counts', { pollIds }, '/api/rpc/polling');

            if (!result) return;

            // Determine which entries to update
            const entriesToUpdate = targetEntries || this.entries;
            const isGroupedByDate = targetEntries === null ||
                (typeof entriesToUpdate === 'object' && !Array.isArray(entriesToUpdate));

            if (isGroupedByDate) {
                // Update vote counts in grouped entries (by date)
                result.forEach(voteCount => {
                    for (const date in entriesToUpdate) {
                        const poll = entriesToUpdate[date].find(entry =>
                            entry.type === 'poll' &&
                            entry.options.some(option => option.id === voteCount.option_id)
                        );
                        
                        if (poll) {
                            const option = poll.options.find(opt => opt.id === voteCount.option_id);
                            if (option) {
                                option.votes = voteCount.vote_count || 0;
                                break;
                            }
                        }
                    }
                });
            } else {
                // Update vote counts in flat array
                result.forEach(voteCount => {
                    const poll = entriesToUpdate.find(entry =>
                        entry.type === 'poll' &&
                        entry.options.some(option => option.id === voteCount.option_id)
                    );
                    
                    if (poll) {
                        const option = poll.options.find(opt => opt.id === voteCount.option_id);
                        if (option) {
                            option.votes = voteCount.vote_count || 0;
                        }
                    }
                });
            }
        } catch (error) {
            console.error('Error loading poll vote counts:', error);
        }
    }

    // Load user votes for given poll IDs and update entries
    async _loadUserVotesForPolls(pollIds, targetEntries = null) {
        if (!this.user || !pollIds || pollIds.length === 0) return;

        try {
            const result = await this.authManager.callDbAPI('get_user_votes_for_polls', { pollIds: pollIds, userId: this.user.id }, '/api/rpc/polling');

            if (!result) return;

            // Determine which entries to update
            const entriesToUpdate = targetEntries || this.entries;
            const isGroupedByDate = targetEntries === null ||
                (typeof entriesToUpdate === 'object' && !Array.isArray(entriesToUpdate));

            if (isGroupedByDate) {
                // Update user votes in grouped entries (by date)
                result.forEach(userVote => {
                    for (const date in entriesToUpdate) {
                        const poll = entriesToUpdate[date].find(entry =>
                            entry.type === 'poll' && entry.id === userVote.poll_id
                        );
                        
                        if (poll) {
                            poll.userVote = userVote;
                            break;
                        }
                    }
                });
            } else {
                // Update user votes in flat array
                result.forEach(userVote => {
                    const poll = entriesToUpdate.find(entry =>
                        entry.type === 'poll' && entry.id === userVote.poll_id
                    );
                    
                    if (poll) {
                        poll.userVote = userVote;
                    }
                });
            }
        } catch (error) {
            console.error('Error loading user votes for polls:', error);
        }
    }

    // Save entries to Supabase
    async saveEntries() {
        // Only save entries for the current selected date
        const entries = this.entries[this.selectedDate];
        if (!entries || entries.length === 0) return;

        // Save only entries that have been modified (new or edited)
        for (const entry of entries) {
            if (entry.type !== 'entry') continue; // Skip polls

            const payload = {
                user_id: this.user.id,
                username: this.user.user_metadata?.username || null,
                date: this.selectedDate,
                text: entry.text,
                images: entry.images || [],
                updated_at: new Date().toISOString()
            };

            let needsSave = false;

            // If entry has a UUID (contains hyphens), it's an existing entry from database
            if (entry.id && entry.id.includes('-')) {
                payload.id = entry.id;

                // Check if text changed
                const textChanged = entry.originalText !== undefined && entry.text !== entry.originalText;
                
                // Check if images array changed (simple but effective: compare JSON strings)
                const originalImages = entry.originalImages || [];
                const imagesChanged = JSON.stringify(originalImages) !== JSON.stringify(entry.images || []);

                needsSave = textChanged || imagesChanged;

                if (!needsSave) {
                    continue; // No changes → skip
                }
                // For existing entries with changes, set edit flags
                payload.is_edited = true;
                payload.edit_date = new Date().toISOString();
            } else {
                // New entry → always save
                needsSave = true;
            }
            
            const result = await this.authManager.callDbAPI('save_entries', { payload }, '/api/rpc/diary');

            // Update the entry ID if it was a new entry
            if (result.data && result.data[0] && (!entry.id || !entry.id.includes('-'))) {
                entry.id = result.data[0].id;
            }
            
            // Update originalText and originalImages after successful save
            entry.originalText = entry.text;
            entry.originalImages = [...(entry.images || [])]; // deep copy
            // Update edit flags if they were set in payload
            if (payload.is_edited) {
                entry.isEdited = true;
                entry.editDate = payload.edit_date;
            }
        }
        // Invalidate cached month for the selected date so next fetch reads fresh data
        try {
            const monthKey = this.selectedDate.slice(0,7); // YYYY-MM
            if (this._monthCache && this._monthCache.has(monthKey)) this._monthCache.delete(monthKey);
        } catch (e) {
            // ignore
        }
    }

    // Update visibility of search clear button
    updateSearchClearVisibility() {
        if (!this.searchClear) return;
        const hasValue = this.searchInput.value.trim().length > 0;
        if (hasValue) {
            this.searchClear.classList.remove('hidden');
        } else {
            this.searchClear.classList.add('hidden');
        }
    }

    // Handle search input
    async handleSearch(query) {
        if (!query || !query.trim()) {
            this.searchResults.classList.add('hidden');
            return;
        }

        const q = query.trim();
        const result = await this.authManager.callDbAPI('search_entries_polls', { query: q }, '/api/rpc/diary');

        // Combine results from both queries
        const diaryEntries = result.entriesResult.data || [];
        const polls = result.pollsResult.data || [];
        const data = [...diaryEntries, ...polls];

        if (data.length === 0) {
            this.searchResults.innerHTML = '<div class="no-entries">' + this.t('noResults') + '</div>';
            this.searchResults.classList.remove('hidden');
            return;
        }

        this.searchResults.innerHTML = data.map(result => {
            // Determine if this is an entry or poll
            const isPoll = result.question !== undefined;
            const preview = isPoll
                ? result.question.substring(0, 100)
                : result.text.substring(0, 100);
            const previewWithEllipsis = preview.length > 100 ? preview + '...' : preview;
            return `
                <div class="search-result-item" data-date="${result.date}" data-entry-id="${result.id}">
                    <div class="search-result-date">${this.formatDate(result.date)}</div>
                    <div class="search-result-text">${this.truncateText(previewWithEllipsis)}</div>
                </div>
            `;
        }).join('');

        // Use event delegation on searchResults container
        this.searchResults.removeEventListener('click', this._searchResultsClick);
        this._searchResultsClick = async (e) => {
            const item = e.target.closest('.search-result-item');
            if (!item) return;
            const date = item.dataset.date;
            const entryId = item.dataset.entryId;
            const [year, month, day] = date.split('-').map(Number);
            this.currentDate = new Date(year, month - 1, day);
            this.selectedDate = date;
            this.searchQuery = q;
            this.showLoadingOverlay();
            this._prepareBackToFeedEntry(entryId);

            try {
                if (this.isEntryFeedView) {
                    await this.focusEntryInFeed(entryId);
                } else {
                    await this.loadEntriesForMonth(year, month - 1);
                    this.showEntries(date);
                    this.scrollToEntry(entryId);
                }
            } catch (e) {
                this.showToast(this.t('noEntries'));
                console.error(e);
            } finally {
                this.hideLoadingOverlay();
            }
                       
            // this.searchInput.value = '';
            // this.searchResults.classList.add('hidden');
        };
        this.searchResults.addEventListener('click', this._searchResultsClick);

        this.searchResults.classList.remove('hidden');
    }

    async handleLikeDislike(entryId, isLike) {
        if (!this.user) {
            alert(this.t('signInToLike'));
            return;
        }
        
        const entryEl = document.querySelector(
            `.entry-feed-message[data-entry-id="${entryId}"], .entry-item[data-entry-id="${entryId}"]`
        );
        if (!entryEl) return;

        const currentStatus = entryEl.dataset.userVote === 'true' ? true : 
                             entryEl.dataset.userVote === 'false' ? false : null;

        try {
            const newStatus = await this.likeDislikeManager.toggleVote(entryId, currentStatus, isLike);
            const entry = this.entries[this.selectedDate]?.find(e => e.id === entryId);
            
            if (entry) {
                // Update user's vote status
                const prevStatus = entry.userVote;
                entry.userVote = newStatus;
                
                // Update counters
                if (prevStatus === true) entry.likesCount = (entry.likesCount || 0) - 1;
                if (prevStatus === false) entry.dislikesCount = (entry.dislikesCount || 0) - 1;
                if (newStatus === true) entry.likesCount = (entry.likesCount || 0) + 1;
                if (newStatus === false) entry.dislikesCount = (entry.dislikesCount || 0) + 1;
                
                // If vote was removed (newStatus === null), counters are already decremented above
            }

            // Refresh UI
            entryEl.dataset.userVote = newStatus === null ? '' : newStatus;
            
            // Refresh button states
            const likeBtn = entryEl.querySelector('.btn-like');
            const dislikeBtn = entryEl.querySelector('.btn-dislike');
            
            likeBtn.classList.toggle('active', newStatus === true);
            dislikeBtn.classList.toggle('active', newStatus === false);
            
            // Refresh icons
            likeBtn.querySelector('i').className = newStatus === true ? 'bi bi-hand-thumbs-up-fill' : 'bi bi-hand-thumbs-up';
            dislikeBtn.querySelector('i').className = newStatus === false ? 'bi bi-hand-thumbs-down-fill' : 'bi bi-hand-thumbs-down';
            
            // Refresh counters
            await this.refreshLikeDislikeCounts([entryId]);
            
        } catch (error) {
            console.error('Vote error:', error);
            this.showToast(this.t('voteError'));
        }
    }

    async refreshLikeDislikeCounts(entryIds) {
        if (!entryIds || entryIds.length === 0) return;

        try {
            const [counts, userStatuses] = await Promise.all([
                this.likeDislikeManager.getCounts(entryIds),
                this.likeDislikeManager.getUserStatus(entryIds)
            ]);

            for (const entryId of entryIds) {
                const entryEl = document.querySelector(
                    `.entry-feed-message[data-entry-id="${entryId}"], .entry-item[data-entry-id="${entryId}"]`
                );
                if (!entryEl) continue;

                const countData = counts.find(c => c.entry_id === entryId);
                const userStatus = userStatuses.find(s => s.entry_id === entryId);

                const entry =
                    this.entries[this.selectedDate]?.find(e => e.id === entryId) ||
                    this.entryFeedEntries?.find(e => e.id === entryId);

                if (entry) {
                    entry.likesCount = countData?.likes_count || 0;
                    entry.dislikesCount = countData?.dislikes_count || 0;
                    entry.userVote = userStatus?.is_like ?? null;
                }

                // Refesh counters in UI
                const likeBtn = entryEl.querySelector('.btn-like');
                const dislikeBtn = entryEl.querySelector('.btn-dislike');
                
                if (likeBtn) {
                    likeBtn.querySelector('.count').textContent = countData?.likes_count || 0;
                    likeBtn.classList.toggle('filled', (countData?.likes_count || 0) > 0);
                }
                if (dislikeBtn) {
                    dislikeBtn.querySelector('.count').textContent = countData?.dislikes_count || 0;
                    dislikeBtn.classList.toggle('filled', (countData?.dislikes_count || 0) > 0);
                }

                // Refresh user vote status
                if (userStatus !== undefined) {
                    entryEl.dataset.userVote = userStatus.is_like ? 'true' : 'false';
                    
                    // Update visual state of buttons
                    if (likeBtn) likeBtn.classList.toggle('active', userStatus.is_like === true);
                    if (dislikeBtn) dislikeBtn.classList.toggle('active', userStatus.is_like === false);
                    
                    // Refresh icons
                    if (likeBtn) likeBtn.querySelector('i').className = userStatus.is_like ? 'bi bi-hand-thumbs-up-fill' : 'bi bi-hand-thumbs-up';
                    if (dislikeBtn) dislikeBtn.querySelector('i').className = userStatus.is_like === false ? 'bi bi-hand-thumbs-down-fill' : 'bi bi-hand-thumbs-down';
                }
            }
        } catch (error) {
            console.error('Ошибка обновления счётчиков:', error);
        }
    }

    // Compress image with adaptive quality based on original size
    async compressImage(blob, maxWidth = 1920, maxHeight = 1920) {
        return new Promise((resolve, reject) => {
            const img = new Image();
            const canvas = document.createElement('canvas');
            const ctx = canvas.getContext('2d');
            
            img.onload = () => {
                try {
                    let { width, height } = img;
                    
                    // Resize if dimensions exceed max
                    if (width > maxWidth || height > maxHeight) {
                        const ratio = Math.min(maxWidth / width, maxHeight / height);
                        width *= ratio;
                        height *= ratio;
                    }
                    
                    canvas.width = width;
                    canvas.height = height;
                    ctx.drawImage(img, 0, 0, width, height);
                    
                    // Adaptive quality: larger images get lower quality to reduce final size
                    const originalSize = blob.size;
                    let quality = 0.8; // Default quality
                    
                    if (originalSize > 5 * 1024 * 1024) {
                        // > 5MB: compress harder
                        quality = 0.6;
                    } else if (originalSize > 2 * 1024 * 1024) {
                        // > 2MB: compress moderately
                        quality = 0.7;
                    }
                    
                    canvas.toBlob((compressedBlob) => {
                        if (!compressedBlob) {
                            reject(new Error('Canvas compression failed'));
                            return;
                        }
                        resolve(compressedBlob);
                    }, 'image/jpeg', quality);
                } catch (err) {
                    reject(err);
                }
            };
            
            img.onerror = () => reject(new Error('Failed to load image'));
            img.src = URL.createObjectURL(blob);
        });
    }

    // Save image to Supabase Storage
    async saveImage(blob, fileName = null) {
        // Use provided fileName or generate default
        if (!fileName) {
            fileName = `${this.user.id}/${Date.now()}.jpg`;
        }

        // Convert blob to base64 for JSON transport
        const base64 = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onloadend = () => resolve(reader.result.split(',')[1]);
            reader.onerror = reject;
            reader.readAsDataURL(blob);
        });
        
        // Upload image as base64 payload with explicit mime type
        const token = this.authManager.getStoredAuthToken();     
        const detectedContentType = blob?.type || 'image/jpeg';
        const response = await fetch(VERCEL_URL + '/api/rpc/storage', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                ...(token ? { Authorization: `Bearer ${token}` } : {})
            },
            body: JSON.stringify({
                action: 'save_image',
                fileName,
                blob: base64,
                contentType: detectedContentType
            })
        });
        
        const responseText = await response.text();
        let resultSave;
        try {
            resultSave = JSON.parse(responseText);
        } catch {
            throw new Error(`Image upload failed: ${responseText || `Server error ${response.status}`}`);
        }

        if (resultSave?.error) {
            console.error('Supabase storage upload failed:', resultSave.error);
            throw new Error(`Image upload failed: ${resultSave.error.message}`);
        }

        // Get public URL
        const resultUrl = await this.authManager.callDbAPI('get_url', { fileName }, '/api/rpc/storage');

        return resultUrl?.publicUrl;
    }

    // Get image from Supabase Storage
    async getImage(imageUrl) {
        return fetch(imageUrl).then(r => r.blob());
    }

    // Check if navigation to future month is allowed
    canNavigateToFuture(direction) {
        if (direction <= 0) return true;
        const today = new Date();
        const nextMonth = new Date(this.currentDate);
        nextMonth.setMonth(nextMonth.getMonth() + direction);
        return nextMonth <= today;
    }

    // Show a full-screen loading overlay with spinner and disable UI
    showLoadingOverlay() {
        if (this._loadingOverlay) return;
        const overlay = document.createElement('div');
        overlay.className = 'loading-overlay';
        overlay.id = 'loadingOverlay';

        const spinner = document.createElement('div');
        spinner.className = 'loading-spinner';

        const sr = document.createElement('span');
        sr.className = 'sr-only';
        sr.textContent = (this.t && this.t('loading')) || 'Loading...';

        spinner.appendChild(sr);
        overlay.appendChild(spinner);
        document.body.appendChild(overlay);

        this._loadingOverlay = overlay;
        document.body.setAttribute('aria-busy', 'true');
        const main = document.getElementById('mainContainer');
        if (main) main.setAttribute('aria-hidden', 'true');
        if (document.activeElement) document.activeElement.blur();
    }

    // Hide loading overlay and re-enable UI
    hideLoadingOverlay() {
        if (!this._loadingOverlay) return;
        this._loadingOverlay.remove();
        this._loadingOverlay = null;
        document.body.removeAttribute('aria-busy');
        const main = document.getElementById('mainContainer');
        if (main) main.removeAttribute('aria-hidden');
    }

    // Delegate calendar operations to CalendarManager
    async changeMonth(direction) {
        return this.calendarManager.changeMonth(direction);
    }

    async goToToday() {
        return this.calendarManager.goToToday();
    }

    populateDateSelects() {
        return this.calendarManager.populateDateSelects();
    }

    updateDateSelects() {
        return this.calendarManager.updateDateSelects();
    }

    resetMonthSelect() {
        return this.calendarManager.resetMonthSelect();
    }

    async jumpToDate() {
        return this.calendarManager.jumpToDate();
    }

    renderCalendar() {
        return this.calendarManager.renderCalendar();
    }

    formatDateKey(date) {
        return this.calendarManager.formatDateKey(date);
    }

    formatDate(dateKey) {
        return this.calendarManager.formatDate(dateKey);
    }
    
    // Format time remaining until poll expiration as "days hours minutes seconds"
    formatTimeRemaining(milliseconds) {
        const seconds = Math.floor(milliseconds / 1000);
        if (seconds <= 0) return this.t('pollExpired');

        const days = Math.floor(seconds / (24 * 60 * 60));
        const hours = Math.floor((seconds % (24 * 60 * 60)) / (60 * 60));
        const minutes = Math.floor((seconds % (60 * 60)) / 60);
        const secs = seconds % 60;

        return `${this.t('pollExpDate')} ${days} ${this.t('shortD')} ${hours} ${this.t('shortH')} ${minutes} ${this.t('shortM')} ${secs} ${this.t('shortS')}`;
    }
    
    // Check if poll has expired
    isPollExpired(poll) {
        if (!poll.createdAt) return false;
        const pollCreationTime = new Date(poll.createdAt).getTime();
        const currentTime = new Date().getTime();
        const timeElapsed = (currentTime - pollCreationTime) / 1000; // Convert to seconds
        return timeElapsed > POLL_LIFETIME_SECONDS;
    }

    // Display entries section
    showEntries(date) {
        if (!this.isEntryFeedView) {
            this.entriesSection.classList.remove('hidden');
            this.entryNavigation?.classList.remove('hidden');
        } 

        const footer = document.querySelector('#chatTab .footer');
        if (footer) {
            footer.classList.remove('hidden');
        }

        this.selectedDateTitle.textContent = this.formatDate(date);
        this.renderEntries(date);
        this.updateDateSelects();
    }


    // Render list of entries
    renderEntries(date) {
        const todayKey = this.formatDateKey(new Date());
        if (this.selectedDate !== todayKey) {
            this.hideEntryForm()
        }

        const entries = this.entries[date] || [];
        // this.toggleAddPollBtn();

        // Sort entries by timestamp ascending (oldest first, newest last)
        entries.sort((a, b) => {
            const timeA = new Date(a.createdAt || 0).getTime();
            const timeB = new Date(b.createdAt || 0).getTime();
            return timeA - timeB;
        });
        
        // this.shareDayBtn.style.display = entries.length === 0 ? 'none' : 'flex';
        this.updateEntryNavigation();

        if (entries.length === 0) {
            const message = this.t('noEntries');
            this.entryList.innerHTML = `<li class="no-entries">${message}</li>`;
            return;
        }
        
        // Build entries using DocumentFragment with DOM factories (no HTML templates)
        const frag = document.createDocumentFragment();

        for (const entry of entries) {
            const el = entry.type === 'poll' ? this.createPollElement(entry, date) : this.createEntryElement(entry, date);
            frag.appendChild(el);
        }
        
        // Clear and append fragment in one reflow
        this.entryList.innerHTML = '';
        this.entryList.appendChild(frag);

        // Load images lazily for entries
        entries.forEach(entry => {
            if (entry.images && entry.images.length > 0) {
                this.imageManager.loadEntryImages(entry.id, entry.images);
            }
        });

        this.searchQuery = '';

        // Initialize poll countdown timers and start updates (single update manager)
        this.updatePollCountdowns(entries, this.entryList);
        
        // Auto-scroll to bottom to show newest entries
        // setTimeout(() => {
        //     if (this.entriesSection && !this.entriesSection.classList.contains('hidden')) {
        //         window.scrollTo(0, this.entriesSection.scrollHeight);
        //     }
        // }, 300);
    }

    // Check if a date is earlier than today
    isDateEarlierThanToday(dateString) {
        // Get today's date in YYYY-MM-DD format (local time zone)
        const today = new Date();
        const todayStr = today.getFullYear() + '-' +
            String(today.getMonth() + 1).padStart(2, '0') + '-' +
            String(today.getDate()).padStart(2, '0');

        return dateString < todayStr;
    }



    // Update poll countdowns in real-time
    updatePollCountdowns(entries, container = document) {
        const currentPollIds = new Set();
        entries.forEach(entry => {
            // Check for poll by type or by poll-specific properties (options/question)
            if ((entry.type === 'poll' || (entry.options && Array.isArray(entry.options))) && entry.createdAt) {
                currentPollIds.add(entry.id);
            }
        });

        // Clear intervals for polls no longer displayed
        for (const [pollId, intervalId] of this.pollCountdowns.entries()) {
            if (!currentPollIds.has(pollId)) {
                clearInterval(intervalId);
                this.pollCountdowns.delete(pollId);
            }
        }

        // Set up intervals for visible polls
        entries.forEach(entry => {
            // Check for poll by type or by poll-specific properties
            if (entry.type !== 'poll' && !(entry.options && Array.isArray(entry.options))) return;
            if (!entry.createdAt) return;

            const pollElement = container.querySelector(
            `.entry-item[data-poll-id="${entry.id}"]`
            );
            
            if (!pollElement) return;

            const countdownEl = pollElement.querySelector(
                `.poll-countdown[data-poll-id="${entry.id}"]`
            );

            if (!countdownEl) return;

            const isExpired = this.isPollExpired(entry);

            // Clear any existing interval for this poll (DOM may have been re-rendered)
            if (this.pollCountdowns.has(entry.id)) {
                clearInterval(this.pollCountdowns.get(entry.id));
                this.pollCountdowns.delete(entry.id);
            }
            
            if (!isExpired) {
                // Update immediately first
                const pollCreationTime = new Date(entry.createdAt).getTime();
                const expirationTime = pollCreationTime + POLL_LIFETIME_SECONDS * 1000;
                const currentTime = Date.now();
                const timeLeft = expirationTime - currentTime;
                
                if (timeLeft > 0) {
                    countdownEl.textContent = this.formatTimeRemaining(timeLeft);
                    countdownEl.classList.remove('poll-expired');
                    
                    // Start interval to update every second
                    const intervalId = setInterval(() => {
                        const nowExpired = this.isPollExpired(entry);
                        if (nowExpired) {
                            countdownEl.textContent = this.t('pollExpired');
                            countdownEl.classList.add('poll-expired');
                            clearInterval(intervalId);
                            this.pollCountdowns.delete(entry.id);
                            return;
                        }

                        const pollCreationTime = new Date(entry.createdAt).getTime();
                        const expirationTime = pollCreationTime + POLL_LIFETIME_SECONDS * 1000;
                        const currentTime = Date.now();
                        const timeLeft = expirationTime - currentTime;
                        const timeRemaining = this.formatTimeRemaining(timeLeft);
                        countdownEl.textContent = timeRemaining;
                    }, 1000);

                    this.pollCountdowns.set(entry.id, intervalId);
                } else {
                    countdownEl.textContent = this.t('pollExpired');
                    countdownEl.classList.add('poll-expired');
                }
            } else {
                countdownEl.textContent = this.t('pollExpired');
                countdownEl.classList.add('poll-expired');
            }
        });
    }


    // DOM factory for creating entry element (avoids innerHTML per entry)
    createEntryElement(entry, date) {
        const li = document.createElement('li');
        li.className = 'entry-item';
        li.setAttribute('data-entry-id', entry.id);
        li.dataset.userVote = entry.userVote === true ? 'true' : entry.userVote === false ? 'false' : '';

        const contentDiv = document.createElement('div');
        contentDiv.className = 'entry-content';

        // Render Parent Entry Quote if exists
        if (entry.parentEntry) {
            const quote = document.createElement('div');
            quote.className = 'reply-quote';

            const quoteDateTime = entry.parentEntry.createdAt
                ? new Date(entry.parentEntry.createdAt).toLocaleDateString('ru-Ru', { day: '2-digit', month: '2-digit', year: 'numeric' }) 
                + ' ' + new Date(entry.parentEntry.createdAt).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', hour12: false }) 
                : '';
            
            const author = document.createElement('span');
            author.className = 'reply-quote-author';
            author.innerHTML = `— ${this.escapeHtml(entry.parentEntry.username)}<br>${quoteDateTime}`;
            
            const text = document.createElement('div');
            text.className = 'reply-quote-text';
            
            // Strip footnote references like [1] from the text
            const cleanParentText = (entry.parentEntry.text || '').replace(/\[\d+\]/g, '');
            text.innerHTML = this.truncateText(cleanParentText);

            // Add images if present
            const parentImages = entry.parentEntry.images || [];
            if (parentImages.length > 0) {
                const imagesContainer = document.createElement('div');
                imagesContainer.className = 'reply-quote-images';
                imagesContainer.setAttribute('data-debug', 'regular-parent-images-container');
                parentImages.forEach((imgUrl, index) => {
                    const imgWrapper = document.createElement('div');
                    imgWrapper.className = 'reply-quote-image-wrapper';
                    imgWrapper.setAttribute('data-debug', `regular-parent-image-${index}`);
                    const img = document.createElement('img');
                    const proxiedUrl = VERCEL_URL + '/api/rpc/image?url=' + encodeURIComponent(imgUrl);
                    img.src = proxiedUrl;
                    img.className = 'reply-quote-thumbnail';
                    img.loading = 'eager'; // Force eager loading on mobile
                    img.setAttribute('data-debug-url', proxiedUrl);
                    img.addEventListener('click', (e) => {
                        e.stopPropagation();
                        this.imageManager.showImageModal(proxiedUrl);
                    });
                    imgWrapper.appendChild(img);
                    imagesContainer.appendChild(imgWrapper);
                });
                
                text.appendChild(imagesContainer);
            }
            
            quote.appendChild(author);
            quote.appendChild(text);
            contentDiv.appendChild(quote);

            // Make quote clickable to navigate to parent entry
            quote.style.cursor = 'pointer';
            quote.addEventListener('click', () => {
                this._handleParentQuoteNavigation(entry, date);
            });
        }

        // Render Parent Poll Quote if exists
        if (entry.parentPoll) {
            const quote = document.createElement('div');
            quote.className = 'reply-quote';

            const quoteDateTime = entry.parentPoll.createdAt
                ? new Date(entry.parentPoll.createdAt).toLocaleDateString('ru-Ru', { day: '2-digit', month: '2-digit', year: 'numeric' }) 
                + ' ' + new Date(entry.parentPoll.createdAt).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', hour12: false }) 
                : '';
            
            const author = document.createElement('span');
            author.className = 'reply-quote-author';
            author.innerHTML = `— ${this.escapeHtml(entry.parentPoll.username)}<br>${quoteDateTime}`;
            
            const text = document.createElement('div');
            text.className = 'reply-quote-text';
            
            // Strip footnote references like [1] from the text
            const cleanParentText = (entry.parentPoll.text || '').replace(/\[\d+\]/g, '');
            text.innerHTML = this.truncateText(cleanParentText);

            // Add images if present
            const parentImages = entry.parentPoll.images || [];
            if (parentImages.length > 0) {
                const imagesContainer = document.createElement('div');
                imagesContainer.className = 'reply-quote-images';
                imagesContainer.setAttribute('data-debug', 'regular-parent-images-container');
                parentImages.forEach((imgUrl, index) => {
                    const imgWrapper = document.createElement('div');
                    imgWrapper.className = 'reply-quote-image-wrapper';
                    imgWrapper.setAttribute('data-debug', `regular-parent-image-${index}`);
                    const img = document.createElement('img');
                    const proxiedUrl = VERCEL_URL + '/api/rpc/image?url=' + encodeURIComponent(imgUrl);
                    img.src = proxiedUrl;
                    img.className = 'reply-quote-thumbnail';
                    img.loading = 'eager'; // Force eager loading on mobile
                    img.setAttribute('data-debug-url', proxiedUrl);
                    img.addEventListener('click', (e) => {
                        e.stopPropagation();
                        this.imageManager.showImageModal(proxiedUrl);
                    });
                    imgWrapper.appendChild(img);
                    imagesContainer.appendChild(imgWrapper);
                });
                
                text.appendChild(imagesContainer);
            }
            
            quote.appendChild(author);
            quote.appendChild(text);
            contentDiv.appendChild(quote);

            // Make quote clickable to navigate to parent entry
            quote.style.cursor = 'pointer';
            quote.addEventListener('click', () => {
                this._handleParentQuoteNavigation(entry, date);
            });
        }

        // Add author and time if present
        if (entry.username) {
            const authorDiv = document.createElement('div');
            authorDiv.className = 'entry-author';
            
            // Dash and clickable username
            const dashText = document.createTextNode('— ');
            authorDiv.appendChild(dashText);
            
            const usernameSpan = document.createElement('span');
            usernameSpan.className = entry.user_id !== this.user?.id ? 'clickable-username' : '';
            usernameSpan.setAttribute('title', this.t('privateConversation'));
            usernameSpan.textContent = entry.username;
            
            if (entry.user_id !== this.user?.id) {
                usernameSpan.addEventListener('click', async (e) => {
                    e.stopPropagation();
                    if (!this.user || this.user.is_anonymous === true) {
                        this.authManager.showSignIn();
                        return;
                    }
                    this.switchToContactsTab();
                    await new Promise(resolve => setTimeout(resolve, 100));
                    await this.conversationManager.showPrivateConversation(entry.user_id, entry.username, entry.avatar_url);
                });
            }

            authorDiv.appendChild(usernameSpan);
            
            const br = document.createElement('br');
            authorDiv.appendChild(br);

            const timeSpan = document.createElement('span');
            timeSpan.className = 'entry-time';
            if (entry.createdAt) {
                const dateStr = new Date(entry.createdAt).toLocaleDateString('ru-Ru', { day: '2-digit', month: '2-digit', year: 'numeric' });
                const timeStr = new Date(entry.createdAt).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false });
                timeSpan.textContent = `${dateStr} ${timeStr}`;
            }
            authorDiv.appendChild(timeSpan);
            
            // Add edit indicator if entry was edited
            if (entry.isEdited && entry.editDate) {
                const editSpan = document.createElement('span');
                editSpan.className = 'entry-edited';
                const editTime = new Date(entry.editDate);
                const formattedTime = editTime.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false });
                editSpan.textContent = ` ${this.t('editedAt')} ${formattedTime}`;
                authorDiv.appendChild(editSpan);
            }
            
            contentDiv.appendChild(authorDiv);
        }

        // Entry text
        const textDiv = document.createElement('div');
        textDiv.className = 'entry-text';
        textDiv.style.userSelect = 'none';
        textDiv.style.webkitUserSelect = 'none';

        // Strip footnote references like [1] from the text
        const cleanText = (entry.text || '').replace(/\[\d+\]/g, '');

        if (this.searchQuery) {
            textDiv.innerHTML = this.highlightText(this.truncateText(this.escapeHtml(cleanText)), this.searchQuery);
        } else {
            textDiv.innerHTML = this.truncateText(this.escapeHtml(cleanText));
        }
        contentDiv.appendChild(textDiv);

        // Long press handler for replying on mobile
        let longPressTimer;
        textDiv.addEventListener('touchstart', (e) => {
            longPressTimer = setTimeout(() => {
                if (!this.user || this.user.is_anonymous === true) {
                    alert(this.t('signInToAddEntries'));
                    return;
                }
                this.parentEntry = {
                    id: entry.id,
                    username: entry.username || '',
                    createdAt: entry.createdAt || '',
                    text: this.truncateQuote(entry.text),
                    images: entry.images || []
                };
                this.showEntryForm();
            }, 600);
        }, { passive: true });

        textDiv.addEventListener('touchend', () => clearTimeout(longPressTimer));
        textDiv.addEventListener('touchmove', () => clearTimeout(longPressTimer));

        // Prevent context menu on Android
        textDiv.addEventListener('contextmenu', (e) => e.preventDefault());

        // Images container
        const imagesDiv = document.createElement('div');
        imagesDiv.className = 'entry-images';
        imagesDiv.id = `images-${entry.id}`;
        contentDiv.appendChild(imagesDiv);

        li.appendChild(contentDiv);

        // Entry actions
        const actionsDiv = document.createElement('div');
        actionsDiv.className = 'entry-actions';

        const likeBtn = document.createElement('button');
        likeBtn.className = `btn-like ${entry.userVote === true ? 'active' : ''} ${(entry.likesCount || 0) > 0 && (entry.userVote !== true) ? 'filled' : ''}`;
        likeBtn.setAttribute('data-entry-id', entry.id);
        likeBtn.setAttribute('title', this.t('like'));
        likeBtn.innerHTML = `<i class="bi bi-hand-thumbs-up${entry.userVote === true ? '-fill' : ''}"></i> <span class="count">${entry.likesCount || 0}</span>`;

        const dislikeBtn = document.createElement('button');
        dislikeBtn.className = `btn-dislike ${entry.userVote === false ? 'active' : ''} ${(entry.dislikesCount || 0) > 0 && (entry.userVote !== false) ? 'filled' : ''}`;
        dislikeBtn.setAttribute('data-entry-id', entry.id);
        dislikeBtn.setAttribute('title', this.t('dislike'));
        dislikeBtn.innerHTML = `<i class="bi bi-hand-thumbs-down${entry.userVote === false ? '-fill' : ''}"></i> <span class="count">${entry.dislikesCount || 0}</span>`;

        actionsDiv.appendChild(likeBtn);
        actionsDiv.appendChild(dislikeBtn);

        const menuBtn = document.createElement('button');
        menuBtn.className = 'menu-btn';
        menuBtn.setAttribute('data-entry-id', entry.id);
        menuBtn.setAttribute('data-date', date);
        menuBtn.title = this.t('entryOptions');
        menuBtn.innerHTML = '<i class="bi bi-three-dots-vertical"></i>';

        actionsDiv.appendChild(menuBtn);
        li.appendChild(actionsDiv);

        return li;
    }

    // Scroll to and highlight the parent entry
    scrollToEntry(entryId) {
        setTimeout(() => {
            const entryEl = document.querySelector(`.entry-item[data-entry-id="${entryId}"]`);
            const pollEl = document.querySelector(`.poll-item[data-poll-id="${entryId}"]`);
            const elToScroll = entryEl || pollEl;

            if (elToScroll) {
                elToScroll.scrollIntoView({ behavior: 'smooth', block: 'center' });
                elToScroll.classList.add('highlight');
                setTimeout(() => elToScroll.classList.remove('highlight'), 2000);
            }
        }, 100);
    }

    // DOM factory for creating poll element (avoids innerHTML per poll)
    createPollElement(poll, date) {
        const li = document.createElement('li');
        li.className = 'entry-item poll-item';
        li.setAttribute('data-poll-id', poll.id);

        const contentDiv = document.createElement('div');
        contentDiv.className = 'entry-content';

        // Prevent text selection (Android long-press menu trigger)
        contentDiv.style.userSelect = 'none';
        contentDiv.style.webkitUserSelect = 'none';

        // Long press handler for replying on mobile
        let longPressTimer;
        contentDiv.addEventListener('touchstart', (e) => {
            longPressTimer = setTimeout(() => {
                if (!this.user || this.user.is_anonymous === true) {
                    alert(this.t('signInToAddEntries'));
                    return;
                }
                this.parentEntry = {
                    id: poll.id,
                    username: poll.username || '',
                    createdAt: poll.createdAt || '',
                    text: this.truncateQuote(poll.question),
                    images: poll.images || []
                };
                this.showEntryForm();
            }, 600);
        }, { passive: true });

        contentDiv.addEventListener('touchend', () => clearTimeout(longPressTimer));
        contentDiv.addEventListener('touchmove', () => clearTimeout(longPressTimer));

        // Prevent context menu on Android
        contentDiv.addEventListener('contextmenu', (e) => e.preventDefault());

        // Add author and time if present
        if (poll.username) {
            const authorDiv = document.createElement('div');
            authorDiv.className = 'entry-author';

            // Dash and clickable username
            const dashText = document.createTextNode('— ');
            authorDiv.appendChild(dashText);
            
            const usernameSpan = document.createElement('span');
            usernameSpan.className = poll.user_id !== this.user.id ? 'clickable-username' : '';
            usernameSpan.setAttribute('title', this.t('privateConversation'));
            usernameSpan.textContent = poll.username;

            if (poll.user_id !== this.user.id) {
                usernameSpan.addEventListener('click', async (e) => {
                    e.stopPropagation();
                    if (!this.user || this.user.is_anonymous === true) {
                        this.authManager.showSignIn();
                        return;
                    }
                    this.switchToContactsTab();
                    await new Promise(resolve => setTimeout(resolve, 100));
                    await this.conversationManager.showPrivateConversation(poll.user_id, poll.username, poll.avatar_url);
                });
            }

            // usernameSpan.addEventListener('click', () => {
            //     this.showUserEntriesModal(poll.user_id, poll.username);
            // });

            const pollTime = poll.createdAt ? new Date(poll.createdAt).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', hour12: false, day: 'numeric', month: 'long' }) : '';
            const timeSpan = document.createElement('span');
            timeSpan.innerHTML = ` &bull; ${pollTime} <br> `;
            authorDiv.appendChild(usernameSpan);
            authorDiv.appendChild(timeSpan);

            const countdownSpan = document.createElement('span');
            countdownSpan.className = 'poll-countdown';
            countdownSpan.setAttribute('data-poll-id', poll.id);

            const isExpired = this.isPollExpired(poll);
            if (!isExpired && poll.createdAt) {
                const pollCreationTime = new Date(poll.createdAt).getTime();
                const expirationTime = pollCreationTime + (POLL_LIFETIME_SECONDS * 1000);
                const timeLeft = expirationTime - Date.now();
                countdownSpan.textContent = this.formatTimeRemaining(timeLeft);
            } else {
                countdownSpan.innerHTML = `<span class="poll-expired">${this.t('pollExpired')}</span>`;
            }

            authorDiv.appendChild(countdownSpan);
            contentDiv.appendChild(authorDiv);
        }

        // Poll question
        const questionDiv = document.createElement('div');
        questionDiv.className = 'poll-question';
        questionDiv.innerHTML = this.truncateText(poll.question);
        contentDiv.appendChild(questionDiv);

        // Images container
        const imagesDiv = document.createElement('div');
        imagesDiv.className = 'entry-images';
        imagesDiv.id = `images-${poll.id}`;
        contentDiv.appendChild(imagesDiv);

        // Poll options
        const optionsDiv = document.createElement('div');
        optionsDiv.className = 'poll-options';

        const isExpired = this.isPollExpired(poll);
        poll.options.forEach(option => {
            const optionDiv = document.createElement('div');
            optionDiv.className = 'poll-option';

            const labelEl = document.createElement('label');
            labelEl.className = 'poll-option-label';

            const input = document.createElement('input');
            input.type = 'radio';
            input.name = `poll-${poll.id}`;
            input.value = option.id;

            if (this.user && poll.userVote && poll.userVote.option_id === option.id) {
                input.checked = true;
            }

            if (isExpired) {
                input.disabled = true;
            }

            const optionText = document.createElement('span');
            optionText.className = 'poll-option-text';
            optionText.textContent = option.text;

            const voteCount = document.createElement('span');
            voteCount.className = 'poll-vote-count';
            voteCount.textContent = option.votes || 0;

            labelEl.appendChild(input);
            labelEl.appendChild(optionText);
            labelEl.appendChild(voteCount);

            optionDiv.appendChild(labelEl);
            optionsDiv.appendChild(optionDiv);

            input.addEventListener('contextmenu', (e) => e.preventDefault());
            input.oncontextmenu = () => false;
        });

        contentDiv.appendChild(optionsDiv);
        li.appendChild(contentDiv);

        // Poll actions (only show menu for owner)
        const actionsDiv = document.createElement('div');
        actionsDiv.className = 'entry-actions';

        // if (this.user && poll.user_id === this.user.id) {
            const menuBtn = document.createElement('button');
            menuBtn.className = 'menu-btn';
            menuBtn.setAttribute('data-entry-id', poll.id);
            menuBtn.setAttribute('data-date', date);
            menuBtn.setAttribute('data-user-id', poll.user_id);
            menuBtn.title = this.t('entryOptions');
            menuBtn.innerHTML = '<i class="bi bi-three-dots-vertical"></i>';
            actionsDiv.appendChild(menuBtn);
        // }

        li.appendChild(actionsDiv);
        
        // Make the entire poll clickable to navigate to its date
        // li.style.cursor = 'pointer';
        // li.addEventListener('click', (e) => {
        //     // Don't trigger if clicking on interactive elements
        //     if (e.target.closest('input[type="radio"]') || e.target.closest('.menu-btn')) {
        //         return;
        //     }

        //     const pollDate = date; // date parameter is poll.date
        //     if (pollDate) {
        //         const [year, month, day] = pollDate.split('-').map(Number);
        //         this.currentDate = new Date(year, month - 1, day);
        //         this.selectedDate = pollDate;
                
        //         // Close the user entries modal if it's open
        //         if (this.modalManager.isVisible('userEntries')) {
        //             this.hideUserEntriesModal();
        //         }

        //         if (this.modalManager.isVisible('people')) {
        //             this.hidePeopleModal();
        //         }
                
        //         // Navigate to the poll's date
        //         this.loadEntriesForMonth(year, month - 1).then(() => {
        //             this.renderCalendar();
        //             this.showEntries(pollDate);
        //             this.entriesSection.classList.remove('hidden');
        //             this.scrollToEntry(poll.id);
        //         });
        //     }
        // });

        return li;
    }

    // Show entry form
    async showEntryForm(image = false, text) {
        this.entryTextarea.value = text || '';
        this.updateEntryComposerState();
        this.saveEntryBtn.disabled = true;
        this.saveEntryBtn.classList.remove('active');

        // Always navigate to today's page if not already there
        const todayKey = this.formatDateKey(new Date());
        if (this.selectedDate !== todayKey) {
            this.selectedDate = todayKey;
            this.goToToday();
        }

        await this.broadcastManager.broadcastPublic();
        this.originalText = this.entryTextarea.value;
        this.autoSaveEntryId = null;
        this.entryTextarea.focus();
        this.pollForm.classList.add('hidden');

        if (image) this.saveEntryBtn.disabled = false;


        // Show parent entry quote if replying
        if (this.parentEntry) {
            this.replyQuoteAuthor.innerHTML = `— ${this.escapeHtml(this.parentEntry.username)}`;
            
            // Clear existing content
            this.replyQuoteText.innerHTML = '';
            
            // Add text
            const textNode = document.createTextNode(this.parentEntry.text);
            this.replyQuoteText.appendChild(textNode);
            
            // Add images if present
            if (this.parentEntry.images && this.parentEntry.images.length > 0) {
                const imagesContainer = document.createElement('div');
                imagesContainer.className = 'reply-quote-images';

                this.parentEntry.images.forEach(imgUrl => {
                    const imgWrapper = document.createElement('div');
                    imgWrapper.className = 'reply-quote-image-wrapper';
                    const img = document.createElement('img');
                    const proxiedUrl = VERCEL_URL + '/api/rpc/image?url=' + encodeURIComponent(imgUrl);
                    img.src = proxiedUrl;
                    img.className = 'reply-quote-thumbnail';
                    img.addEventListener('click', (e) => {
                        e.stopPropagation();
                        this.imageManager.showImageModal(proxiedUrl);
                    });
                    imgWrapper.appendChild(img);
                    imagesContainer.appendChild(imgWrapper);
                });
                
                this.replyQuoteText.appendChild(imagesContainer);
            }
            
            this.replyQuoteDisplay.classList.remove('hidden');
        } else {
            this.replyQuoteDisplay.classList.add('hidden');
        }
    }

// Hide entry form
    clearEntryForm(hideForm = true) {
        this.entryTextarea.value = '';
        this.updateEntryComposerState();
        this.editingEntryId = null;
        this.originalText = '';
        this.autoSaveEntryId = null;
        this.clearPendingEntryImageCompose();
        this.imageUploadFlow = null;
    }

    cancelReply() {
        this.parentEntry = null;
        this.replyQuoteDisplay.classList.add('hidden');
    }

    // Toggle custom emoji picker for conversation input
    toggleConversationEmojiPicker(options = {}) {
        const { focusInput = true } = options;
        if (!this.conversationEmojiPickerEl) return;
        const isHidden = this.conversationEmojiPickerEl.classList.contains('hidden');
        if (isHidden) {
            this.conversationEmojiPickerEl.classList.remove('hidden');
        } else {
            this.conversationEmojiPickerEl.classList.add('hidden');
        }

        if (focusInput && this.conversationInputEl) {
            this.conversationInputEl.focus();
            const length = this.conversationInputEl.value.length;
            this.conversationInputEl.setSelectionRange(length, length);
            this.conversationInputEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
    }

    // Hide custom emoji picker for conversation input
    hideConversationEmojiPicker() {
        if (!this.conversationEmojiPickerEl) return;
        this.conversationEmojiPickerEl.classList.add('hidden');
    }

    // Hide conversation quote
    hideConversationQuote(clearParentEntry = true) {
        // console.log('hideConversationQuote called, clearParentEntry:', clearParentEntry, 'current parentEntry:', this.parentEntry);
        if (this.conversationQuoteDisplay && this.conversationQuoteDisplay.parentNode) {
            this.conversationQuoteDisplay.remove();
        }
        this.conversationQuoteDisplay = null;
        if (clearParentEntry) {
            this.parentEntry = null;
            // console.log('hideConversationQuote: parentEntry cleared');
        }
    }

    // Navigate to parent message in conversation list
    navigateToParentMessage(parentEntryId) {
        const parentMsgEl = document.querySelector(`.conversation-message[data-entry-id="${parentEntryId}"]`);
        if (parentMsgEl) {
            parentMsgEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
            // Highlight temporarily
            parentMsgEl.classList.add('highlight');
            setTimeout(() => parentMsgEl.classList.remove('highlight'), 2000);
        }
    }
        
    // Show poll form
    showPollForm() {
        const todayKey = this.formatDateKey(new Date());
        if (this.selectedDate !== todayKey) {
            this.selectedDate = todayKey;
            if (!this.isEntryFeedView) this.goToToday();
        }
        
        this.pollForm.classList.remove('hidden');
        this.pollQuestion.focus();
    }

    // Handle option input for poll
    handleOptionInput(target) {
        const optionsContainer = target.closest('.poll-options');
        const optionInputs = optionsContainer.querySelectorAll('.poll-option-input');
        const lastInput = optionInputs[optionInputs.length - 1];
        
        // If the last input has text and it's the one being typed in, add a new input
        if (lastInput.value.trim() !== '' && target === lastInput) {
            const newOption = document.createElement('div');
            newOption.className = 'poll-option';
            newOption.innerHTML = '<input type="text" class="poll-option-input" placeholder="' + (optionInputs.length + 1) + '" maxlength="100">';
            optionsContainer.appendChild(newOption);
        }
        
        // If the target is empty and not the last input, remove the last empty input
        if (target.value.trim() === '' && target !== lastInput && optionInputs.length > 2) {
            const emptyInputs = Array.from(optionInputs).filter(input => input.value.trim() === '');
            if (emptyInputs.length > 1) {
                const lastEmpty = emptyInputs[emptyInputs.length - 1];
                if (lastEmpty !== optionInputs[0] && lastEmpty !== optionInputs[1]) {
                    lastEmpty.parentElement.remove();
                }
            }
        }
    }

    hideEntryForm() {
        this.entryTextarea.value = '';
        this.updateEntryComposerState();
        this.saveEntryBtn.disabled = true;
        this.saveEntryBtn.classList.remove('active');
        this.editingEntryId = null;
        this.originalText = '';
        this.autoSaveEntryId = null;
        this.clearPendingEntryImageCompose();
        this.imageUploadFlow = null;
    }

    // Hide poll form
    hidePollForm() {
        this.pollForm.classList.add('hidden');
        this.pollQuestion.value = '';
        
        // Clear all option inputs except the first two
        const optionInputs = this.pollOptionsContainer.querySelectorAll('.poll-option-input');
        for (let i = 0; i < optionInputs.length; i++) {
            if (i < 2) {
                optionInputs[i].value = '';
            } else {
                optionInputs[i].closest('.poll-option').remove();
            }
        }
    }

    hideAiForm() {
        this.aiForm.classList.add('hidden');
        this.aiTextarea.value = '';
    }

    // Finish editing entry
    doneEntry() {
        const text = this.entryTextarea.value.trim();

        if (text || this.pendingEntryImageFile) {
            this.saveEntry();
        } else {
            this.clearEntryForm(false);
        }
    }

    // Save entry
    async saveEntry() {
        const text = this.entryTextarea.value.trim();
        if (!this.pendingEntryImageFile && !text) return;
        if (text.length > 1000) {
            alert(this.t('entryTextMaxLength'));
            return;
        }

        // Show spinner and disable buttons
        this.saveEntryBtn.disabled = true;
        this.saveEntryBtn.textContent = '';
        this.saveEntryBtn.classList.add('spinning');

        // Determine entry date:
        // - Admin users (kaydansky@gmail.com, info@kaydansky.ru): use selected date
        // - Regular users: always use today's date
        const isAdmin = this.user && (
            this.user.email === 'kaydansky@gmail.com' || 
            this.user.email === 'info@kaydansky.ru'
        );
        
        // const entryDate = isAdmin ? this.selectedDate : this.formatDateKey(new Date());
        const entryDate = this.formatDateKey(new Date());

        const replyContext = this.parentEntry
            ? {
                ...this.parentEntry,
                images: Array.isArray(this.parentEntry.images) ? [...this.parentEntry.images] : []
            }
            : null;
  
        const payload = {
            user_id: this.user.id,
            username: this.user.user_metadata?.username || null,
            date: entryDate,
            text: text,
            parent_entry_id: this.parentEntry?.id || null, // Include parent ID if replying
            parent_poll_id: this.parentEntry?.poll_id || null // Include poll ID if replying
        };

        if (this.editingEntryId) {
            // Ensure entries for selectedDate exists
            if (!this.entries[this.selectedDate]) {
                this.entries[this.selectedDate] = [];
            }
            
            let entryRef = this.entries[this.selectedDate].find(e => e.id === this.editingEntryId);
            
            // If not found, search across all dates
            if (!entryRef) {
                for (const date in this.entries) {
                    entryRef = this.entries[date].find(e => e.id === this.editingEntryId);
                    if (entryRef) break;
                }
            }
            
            // If still not found, we cannot update local state, but we can still upsert
            if (!entryRef) {
                console.warn('Editing entry not found in local state, proceeding with upsert');
            }
            
            payload.id = this.editingEntryId;
            payload.updated_at = new Date().toISOString();
            // Set edit flags
            payload.is_edited = true;
            payload.edit_date = new Date().toISOString();
            
            // Check if text changed (only if entryRef exists)
            if (entryRef) {
                const textChanged = entryRef.originalText !== undefined && text !== entryRef.originalText;
                if (!textChanged) {
                    return; // No changes → skip
                }
                entryRef.text = text;
                entryRef.originalText = text;
                entryRef.isEdited = true;
                entryRef.editDate = payload.edit_date;
            }
        }

        let uploadedImageUrl = null;
        if (this.pendingEntryImageFile && !this.editingEntryId) {
            const compressedBlob = await this.compressImage(this.pendingEntryImageFile, 1920, 1920);
            uploadedImageUrl = await this.saveImage(compressedBlob);
            payload.images = [uploadedImageUrl];
        }

        try {
            const result = await this.authManager.callDbAPI('save_entry', { payload }, '/api/rpc/diary');
 
            if (result?.error) throw result.error;

            // Build normalized saved entry and update both caches immediately
            const savedRaw = {
                ...result.data,
                type: 'entry',
                date: result?.data?.date || entryDate,
                images: result?.data?.images || (uploadedImageUrl ? [uploadedImageUrl] : [])
            };

            if (!savedRaw.parent_entry && savedRaw.parent_entry_id && replyContext?.id === savedRaw.parent_entry_id) {
                savedRaw.parent_entry = {
                    id: replyContext.id,
                    username: replyContext.username || null,
                    created_at: replyContext.createdAt || null,
                    text: replyContext.text || null,
                    images: Array.isArray(replyContext.images) ? replyContext.images : []
                };
            }

            if (!savedRaw.parent_poll && savedRaw.parent_poll_id && replyContext?.poll_id === savedRaw.parent_poll_id) {
                savedRaw.parent_poll = {
                    id: replyContext.poll_id,
                    username: replyContext.username || null,
                    created_at: replyContext.createdAt || null,
                    question: replyContext.text || null,
                    images: Array.isArray(replyContext.images) ? replyContext.images : []
                };
            }

            const savedEntry = this._processDiaryEntry(savedRaw, savedRaw.username || null);

            this._upsertEntryInDateCache(savedEntry, savedRaw.date);
            this.upsertFeedItem(savedEntry);

            this.parentEntry = null; // Reset reply state

            // Render current view from local state (no hard dependency on realtime timing)
            if (this.isEntryFeedView) {
                this.renderEntryFeedFromState({ preserveScroll: true });
            } else {
                if (this.selectedDate === savedRaw.date) {
                    this.showEntries(this.selectedDate);
                }
                this.renderCalendar();
            }

            // Invalidate month cache for the saved entry month
            try {
                const monthKey = (savedRaw.date || this.selectedDate).slice(0, 7);
                if (this._monthCache?.has(monthKey)) this._monthCache.delete(monthKey);
            } catch (e) {
                // ignore
            }

            // Restore buttons
            this.saveEntryBtn.classList.remove('spinning');
            this.saveEntryBtn.disabled = false;
            this.clearEntryForm(false);

            // Focus on newly added entry
            this.scrollToEntry(result.data.id);
            this.replyQuoteDisplay.classList.add('hidden');
            this._markRecentLocalFeedMutation(savedEntry.type || 'entry', savedEntry.id);   
            await this.sendPushNotification('entry', result.data.id, this.truncateMessage(result.data.text));
        } catch (error) {
            console.error('Error saving entry:', error);
            this.showToast(this.t('errorSavingEntry'));
        } finally {
            this.clearPendingEntryImageCompose();
            this.imageUploadFlow = null;
            this.saveEntryBtn.disabled = true;
            this.saveEntryBtn.innerHTML = '<i class="fa-solid fa-share"></i>';
            // Reset textarea height to initial
            this.entryTextarea.style.height = 'auto';
            const todayKey = this.formatDateKey(new Date());
            if (this.selectedDate !== todayKey) {
                this.selectedDate = todayKey;
                this.renderEntries(this.selectedDate);
                this.goToToday();
            }
        }
    }

    // Clear entry
    async clearEntry() {
        if (this.entryTextarea.value.trim() && !confirm(this.t('undoConfirm'))) {
            return;
        }
        this.entryTextarea.value = this.originalText;
        this.updateEntryComposerState();
        
        if (this.editingEntryId) {
            const entry = this.entries[this.selectedDate].find(e => e.id === this.editingEntryId);
            if (entry) {
                entry.text = entry.originalText || ''; // Restore to original text
                if (entry.text.trim() === '') {
                    this.entries[this.selectedDate] = this.entries[this.selectedDate].filter(e => e.id !== this.editingEntryId);
                    if (this.entries[this.selectedDate].length === 0) {
                        delete this.entries[this.selectedDate];
                    }
                }
            }
        } else if (this.autoSaveEntryId) {
            if (this.entries[this.selectedDate]) {
                this.entries[this.selectedDate] = this.entries[this.selectedDate].filter(e => e.id !== this.autoSaveEntryId);
                if (this.entries[this.selectedDate].length === 0) {
                    delete this.entries[this.selectedDate];
                }
            }
        }
        
        this.autoSaveEntryId = null;
        
        await this.saveEntries();
        this.renderEntries(this.selectedDate);
        this.renderCalendar();
        this.entryTextarea.focus();
    }

    // Show entry actions modal (delegated to modalManager)
    showEntryActionsModal(entryId, date, entryOverride = null) {
        const entryFromDate = (this.entries[date] || []).find(e => e.id === entryId);
        const entryFromFeed = this.entryFeedEntries?.find(e => e.id === entryId);
        const entry = entryOverride || entryFromDate || entryFromFeed;

        if (!entry) return;

        const resolvedDate = date || entry.date || this.selectedDate;

        // Only show edit/delete for own entries
        const isOwnEntry = this.user && entry.user_id === this.user.id;
        const isToday = resolvedDate === this.formatDateKey(new Date());

        document.getElementById('editEntryModalBtn').style.display = isOwnEntry && isToday ? '' : 'none';
        document.getElementById('deleteEntryModalBtn').style.display = isOwnEntry ? '' : 'none';
        document.getElementById('imageEntryModalBtn').style.display = isOwnEntry ? '' : 'none';
        document.getElementById('copyEntryModalBtn').style.display = this.user ? '' : 'none';
        document.getElementById('shareEntryModalBtn').style.display = this.user ? '' : 'none';
        document.getElementById('forwardEntryModalBtn').style.display = 'none';

        const replyEntryBtn = document.getElementById('replyEntryModalBtn');
        replyEntryBtn.onclick = () => {
            if (!this.user || this.user.is_anonymous === true) {
                alert(this.t('signInToAddEntries'));
                return;
            }

            this.parentEntry = {
                id: entry.id,
                username: entry.username || '',
                createdAt: entry.createdAt || '',
                text: this.truncateQuote(entry.text),
                images: entry.images || []
            };
            this.hideEntryActionsModal();
            this.showEntryForm();
        };

        this.currentEntryId = entryId;
        this.currentEntryDate = resolvedDate;
        this.currentEntryIsPrivate = false;
        this.currentEntryData = entry;

        this.modalManager.show('entryActions');
    }

    // Truncate quote text for display in reply
    truncateQuote(text) {
        if (!text) return '';
        if (text.length > this.quoteMaxLength) {
            return text.substring(0, this.quoteMaxLength) + '...';
        }
        return text;
    }

    // Show poll actions modal (delegated to modalManager)
    showPollActionsModal(pollId, date, pollOverride = null) {
        const pollFromDate = (this.entries[date] || []).find(e => e.id === pollId);
        const pollFromFeed = this.entryFeedEntries?.find(e => e.id === pollId);
        const poll = pollOverride || pollFromDate || pollFromFeed;

        if (!poll) return;

        const resolvedDate = date || poll.date || this.selectedDate;

        const isOwnPoll = this.user && poll.user_id === this.user.id;
        document.getElementById('deletePollModalBtn').style.display = isOwnPoll ? '' : 'none';
        document.getElementById('imagePollModalBtn').style.display = isOwnPoll ? '' : 'none';
        document.getElementById('sharePollModalBtn').style.display = isOwnPoll ? '' : 'none';

        const replyPollBtn = document.getElementById('replyPollModalBtn');
        replyPollBtn.style.display = this.user ? '' : 'none';
        replyPollBtn.onclick = () => {
            if (!this.user || this.user.is_anonymous === true) {
                alert(this.t('signInToAddEntries'));
                return;
            }

            const pollImages = Array.isArray(poll?.images)
                ? poll.images
                : poll?.image
                    ? [poll.image]
                    : [];

            this.parentEntry = {
                poll_id: poll.id,
                username: poll.username || '',
                createdAt: poll.createdAt || '',
                text: this.truncateQuote(poll.question || ''),
                images: pollImages
            };

            this.hidePollActionsModal();
            this.showEntryForm();
        };

        this.currentEntryId = pollId;
        this.currentEntryDate = resolvedDate;
        this.currentEntryIsPrivate = false;
        this.currentEntryData = poll;

        this.modalManager.show('pollActions');
    }

    // Hide entry actions modal (delegated to modalManager)
    hideEntryActionsModal() {
        this.modalManager.hide('entryActions');
    }

    // Hide poll actions modal (delegated to modalManager)
    hidePollActionsModal() {
        this.modalManager.hide('pollActions');
    }

    // Handle entry action
    handleEntryAction(action) {
        this.hideEntryActionsModal();
        this.hidePollActionsModal();
        
        let entry = null;
        if (this.currentEntryIsPrivate) {
            // Find private message in conversationMessages
            entry = this.conversationMessages.find(msg => msg.id === this.currentEntryId);
        } else {
            // Find public entry in entries
            const entries = this.entries[this.currentEntryDate] || [];
            entry = entries.find(e => e.id === this.currentEntryId)
                || this.currentEntryData
                || this.entryFeedEntries?.find(e => e.id === this.currentEntryId)
                || null;
        }
        
        if (action === 'share' && entry) {
            if (this.currentEntryIsPrivate) {
                this.sharePrivateMessage(entry);
            } else {
                this.shareEntry(entry, this.currentEntryDate);
            }
        } else if (action === 'copy' && entry) {
            this.copyEntryText(entry);
        } else if (action === 'forward' && entry) {
            if (this.currentEntryIsPrivate) {
                this.showForwardMessageModal(this.currentEntryId);
            }
        } else if (action === 'edit') {
            if (this.currentEntryIsPrivate) {
                // Edit private message
                this.conversationManager.editPrivateMessage(this.currentEntryId);
            } else {
                this.editEntry(this.currentEntryId);
            }
        } else if (action === 'delete') {
            if (this.currentEntryIsPrivate) {
                this.deletePrivateMessage(this.currentEntryId);
            } else {
                this.deleteEntry(this.currentEntryId, entry);
            }
        } else if (action === 'image') {
            if (this.currentEntryIsPrivate) {
                this.imageUploadFlow = 'private';
                this.imageManager.handlePrivateMessageImageUpload(this.currentPrivateMessageContactId);
            } else {
                this.imageUploadFlow = entry?.type === 'poll' ? 'poll-attach' : 'entry-attach';
                this.imageManager.handleImageUpload();
            }
        }

        // Cleanup transient action context
        this.currentEntryData = null;
    }

    setPendingEntryImageCompose(file) {
        this.clearPendingEntryImageCompose();

        this.pendingEntryImageFile = file;
        this.pendingEntryImagePreviewUrl = URL.createObjectURL(file);

        if (this.pendingEntryImagePreview) {
            this.pendingEntryImagePreview.src = this.pendingEntryImagePreviewUrl;
        }
        this.pendingEntryImageBlock?.classList.remove('hidden');
    }

    clearPendingEntryImageCompose() {
        this.pendingEntryImageFile = null;

        if (this.pendingEntryImagePreviewUrl) {
            URL.revokeObjectURL(this.pendingEntryImagePreviewUrl);
        }
        this.pendingEntryImagePreviewUrl = null;

        if (this.pendingEntryImagePreview) {
            this.pendingEntryImagePreview.removeAttribute('src');
        }
        this.pendingEntryImageBlock?.classList.add('hidden');
    }

    setPendingPrivateMessageImage(file, contactUserId = null) {
        this.clearPendingPrivateMessageImage();

        this.pendingPrivateMessageImageFile = file;
        this.pendingPrivateMessageImagePreviewUrl = URL.createObjectURL(file);

        if (this.pendingPrivateImagePreview) {
            this.pendingPrivateImagePreview.src = this.pendingPrivateMessageImagePreviewUrl;
        }
        this.pendingPrivateImageBlock?.classList.remove('hidden');

        if (contactUserId) {
            this.currentPrivateMessageContactId = contactUserId;
        }
    }

    clearPendingPrivateMessageImage() {
        this.pendingPrivateMessageImageFile = null;

        if (this.pendingPrivateMessageImagePreviewUrl) {
            URL.revokeObjectURL(this.pendingPrivateMessageImagePreviewUrl);
        }
        this.pendingPrivateMessageImagePreviewUrl = null;

        if (this.pendingPrivateImagePreview) {
            this.pendingPrivateImagePreview.removeAttribute('src');
        }
        this.pendingPrivateImageBlock?.classList.add('hidden');
    }

    // Copy entry text
    async copyEntryText(entry) {
        console.log(entry.text);
        
        // Check if entry is a poll and has question text
        if (entry.type === 'poll') {
            if (!entry.question || entry.question.trim() === '') {
                alert(this.t('noTextToCopy'));
                return;
            }
            try {
                await navigator.clipboard.writeText(entry.question);
                this.showToast(this.t('textCopied'));
            } catch (err) {
                alert(this.t('failedToCopy'));
            }
            return;
        }
        
        // For regular entries, check for meaningful text
        if (!entry.text || entry.text.trim() === '') {
            alert(this.t('noTextToCopy'));
            return;
        }

        if (!this.user) {
            return;
        }
        
        try {
            await navigator.clipboard.writeText(entry.text);
            this.showToast(this.t('textCopied'));
        } catch (err) {
            alert(this.t('failedToCopy'));
        }
    }

    // Show toast notification
    showToast(message, type = '') {
        const toast = document.createElement('div');
        toast.className = 'toast-notification';
        toast.textContent = message;
        document.body.appendChild(toast);
        
        setTimeout(() => toast.classList.add('show'), 10);

        if (type) {
            toast.classList.add(type);
        }
        
        setTimeout(() => {
            toast.classList.remove('show');
            setTimeout(() => document.body.removeChild(toast), 300);
        }, 3000);
    }

    // Show/hide typing indicator for a user in conversation
    showTypingIndicator(userId, username, isTyping) {
        const conversationContainer = document.getElementById('conversationMessages');
        if (!conversationContainer) return;

        const typingIndicatorId = `typing-indicator-${userId}`;
        let typingIndicator = document.getElementById(typingIndicatorId);

        if (isTyping) {
            // Create or update typing indicator
            if (!typingIndicator) {
                // const typingText = this.t('isTyping');
                const typingText = 'печатает...';
                typingIndicator = document.createElement('div');
                typingIndicator.id = typingIndicatorId;
                typingIndicator.className = 'typing-indicator';
                typingIndicator.innerHTML = `
                    <div class="typing-dots">
                        <span></span>
                        <span></span>
                        <span></span>
                    </div>
                    <span class="typing-text">${username} ${typingText}</span>
                `;
                conversationContainer.appendChild(typingIndicator);
            }
            typingIndicator.style.display = 'flex';
            // Scroll to bottom to show typing indicator
            conversationContainer.scrollTop = conversationContainer.scrollHeight;
        } else {
            // Hide typing indicator
            if (typingIndicator) {
                typingIndicator.style.display = 'none';
            }
        }
    }

    // Edit entry
    editEntry(id) {
        // Ensure entries for selectedDate exists
        if (!this.entries[this.selectedDate]) {
            this.entries[this.selectedDate] = [];
        }
        
        let entry = this.entries[this.selectedDate].find(e => e.id === id);
        
        // If not found, search across all dates
        if (!entry) {
            for (const date in this.entries) {
                entry = this.entries[date].find(e => e.id === id);
                if (entry) break;
            }
        }
        
        if (!entry) return;

        this.editingEntryId = id;
        
        if (entry.parentEntry) {
            this.parentEntry = { 
                id: entry.parentEntry?.id || null, 
                text: entry.parentEntry?.text || '',
            };
        }

        this.autoSaveEntryId = null;
        this.entryTextarea.value = entry.text;
        this.showEntryForm(false, entry.text);
    }

    // Delete entry (entry or poll)
    async deleteEntry(id, entryOverride = null) {
        if (!confirm(this.t('deleteEntryConfirm'))) return;

        let entry = entryOverride
            || this.entryFeedEntries?.find(e => e.id === id)
            || null;

        // fallback: search day cache
        if (!entry) {
            if (!this.entries[this.selectedDate]) this.entries[this.selectedDate] = [];
            entry = this.entries[this.selectedDate].find(e => e.id === id);

            if (!entry) {
                for (const date in this.entries) {
                    entry = this.entries[date].find(e => e.id === id);
                    if (entry) break;
                }
            }
        }

        if (!entry) {
            console.warn('Entry not found in local state, fallback delete as diary entry');
        }

        if (entry?.type === 'poll') {
            const delPoll = await this.authManager.callDbAPI('delete_poll', { pollId: id }, '/api/rpc/polling');
            if (delPoll?.error) {
                console.error('delete_poll failed:', delPoll.error);
                this.showToast(this.t('errorLoadingEntries') || 'Delete failed');
                return;
            }
        } else {
            if (entry?.images?.length) {
                for (const imageUrl of entry.images) {
                    await this.imageManager.deleteImageFromStorage(imageUrl);
                }
            }

            const delEntry = await this.authManager.callDbAPI('delete_entry', { id }, '/api/rpc/diary');
            if (delEntry?.error) {
                console.error('delete_entry failed:', delEntry.error);
                this.showToast(this.t('errorLoadingEntries') || 'Delete failed');
                return;
            }
        }

        // Keep local feed cache consistent immediately
        this.entryFeedEntries = (this.entryFeedEntries || []).filter(e => e.id !== id);
        this.entryFeedEntryIds?.delete(`entry:${id}`);
        this.entryFeedEntryIds?.delete(`poll:${id}`);

        this._removeEntryFromDateCache(id);
        this.removeFeedItem(id);

        this._markRecentLocalFeedMutation(entry?.type || 'entry', id);

        // Invalidate month cache for visible month
        try {
            const monthKey = this.selectedDate?.slice(0, 7);
            if (monthKey && this._monthCache?.has(monthKey)) this._monthCache.delete(monthKey);
        } catch (_) {}

        // Refresh active view
        if (this.isEntryFeedView) {
            this.renderEntryFeedFromState({ preserveScroll: true });
        } else {
            if (this.selectedDate) this.showEntries(this.selectedDate);
            this.renderCalendar();
        }
    }

    // Delete private message
    async deletePrivateMessage(id) {
        if (!confirm(this.t('deleteEntryConfirm'))) return;

        // Find the private message in conversationMessages
        const entry = this.conversationMessages.find(msg => msg.id === id);
        if (!entry) {
            console.warn('Private message not found:', id);
            return;
        }

        // Delete images from storage if present
        if (entry.images && entry.images.length > 0) {
            for (const imageUrl of entry.images) {
                await this.imageManager.deleteImageFromStorage(imageUrl);
            }
        }

        // Delete from Supabase
        await this.authManager.callDbAPI('delete_message', { messageId: id }, '/api/rpc/private');

        // Remove from local state
        const index = this.conversationMessages.findIndex(msg => msg.id === id);
        if (index !== -1) {
            this.conversationMessages.splice(index, 1);
        }

        // Ensure messages are sorted chronologically before rendering
        this.conversationMessages.sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));

        // Update oldest message pointers
        if (this.conversationMessages.length > 0) {
            this.conversationOldestDate = this.conversationMessages[0].createdAt;
            this.conversationOldestId = this.conversationMessages[0].id;
        } else {
            this.conversationOldestDate = null;
            this.conversationOldestId = null;
        }

        // Re-render conversation messages with complete replacement
        // Get fresh reference to container to avoid stale references
        const conversationMessagesEl = document.getElementById('conversationMessages');
        if (conversationMessagesEl) {
            // Completely clear and rebuild the container
            conversationMessagesEl.innerHTML = '';
            this.renderConversationMessages(this.conversationMessages, conversationMessagesEl);
        }

        // this.showToast(this.t('entryDeleted'));
    }

    // Share private message (text only, no public URL)
    async sharePrivateMessage(entry) {
        if (!this.user) {
            return;
        }

        const hasText = entry.text && entry.text.trim() !== '';
        const hasImage = entry.images && entry.images.length > 0;

        if (!hasText && !hasImage) {
            alert(this.t('nothingToShare'));
            return;
        }

        const shareData = {
            title: `${this.t('appTitle')} • ${this.t('privateConversation')}`
        };

        if (hasText) {
            const shareText = entry.text.length > 50 ? entry.text.substring(0, 50) + '...' : entry.text;
            shareData.text = `${this.t('sharedFrom')} ${this.t('appTitle')}:\n\n«${shareText}»\n— ${entry.username}`;
            
            if (hasImage) {
                shareData.text += `\n\n${this.t('entryContainsImages')}`;
            }
        } else if (hasImage) {
            shareData.text = `${this.t('sharedImages')} ${this.t('appTitle')}.`;
        }

        if (navigator.canShare && navigator.canShare(shareData)) {
            try {
                await navigator.share(shareData);
            } catch (err) {
                console.error('Share failed:', err.message);
            }
        } else {
            // Fallback: copy to clipboard
            try {
                await navigator.clipboard.writeText(shareData.text || entry.text || '');
                this.showToast(this.t('textCopied'));
            } catch (err) {
                console.error('Clipboard copy failed:', err);
            }
        }
    }

    // Share entry
    async shareEntry(entry, dateStr) {
        if (!this.user) {
            return;
        }
        const readableDate = this.formatDate(dateStr);
        const entryUrl = `${APP_URL}/?date=${dateStr}&entryId=${entry.id}`;
        const hasText = entry.text && entry.text.trim() !== '';
        const hasQuestion = entry.type === 'poll' && entry.question && entry.question.trim() !== '';
        const hasImage = entry.images && entry.images.length > 0;
        const isPoll = entry.type === 'poll';

        if (!hasText && !hasImage && !hasQuestion) {
            alert(this.t('nothingToShare'));
            return;
        }

        // if (entry.images && entry.images.length > 0) {
        //     for (const imageUrl of entry.images) {
        //         const blob = await this.getImage(imageUrl);
        //         if (blob) {
        //             const file = new File([blob], `diary-image.jpg`, { type: 'image/jpeg' });
        //             files.push(file);
        //         }
        //     }
        // }

        const shareData = {
            title: `${this.t('appTitle')} • ${readableDate}`
        };

        if (hasText || hasQuestion) {
            const shareText = hasText 
                ? (entry.text.length > 50 ? entry.text.substring(0, 50) + '...' : entry.text) 
                : (entry.question.length > 50 ? entry.question.substring(0, 50) + '...' : entry.question);
            const titleText = isPoll ? this.t('sharedPoll') : this.t('sharedFrom');
            shareData.text = `${titleText} ${this.t('appTitle')}:\n\n«${shareText}»\n— ${entry.username}`;

            if (hasImage) {
                shareData.text += `\n\n${this.t('entryContainsImages')}`;
            }

            shareData.text += isPoll ? `\n\n${this.t('lookOnSite')}: ${entryUrl}` : `\n\n${this.t('lookOriginal')}: ${entryUrl}`;
        } else if (hasImage) {
            shareData.text = `${this.t('sharedImages')} ${this.t('appTitle')}. ${this.t('lookOnSite')}:\n\n${entryUrl}\n\n`;
        }
        
        // if (files.length > 0) {
        //     shareData.files = files;
        // }

        if (navigator.canShare && navigator.canShare(shareData)) {
            try {
                await navigator.share(shareData);
            } catch (err) {
                console.error('Share failed:', err.message);
            }
        } else {
            // Fallback for browsers that don't support file sharing
            console.log('File sharing not supported in this browser/OS combination.');
        }
    }

    // Share day
    shareDay() {
        const entries = this.entries[this.selectedDate] || [];
        
        if (entries.length === 0) {
            alert(this.t('noEntriesToShare'));
            return;
        }
        
        const readableDate = this.formatDate(this.selectedDate);
        const separator = "\n" + "─".repeat(10) + "\n";
        const entriesText = entries.map(entry => entry.text).filter(text => text && text.trim()).join(separator);
        
        if (!entriesText.trim()) {
            alert(this.t('noTextEntriesToShare'));
            return;
        }
        
        const sharedText = `${readableDate}\n\n${entriesText}`;
        
        if (navigator.share) {
            navigator.share({
                title: `Diary • ${readableDate}`,
                text: sharedText
            }).catch(err => console.log("Share cancelled or failed", err));
        } else {
            alert(this.t('shareNotSupported'));
        }
    }

    // Handle avatar upload from gallery
    handleAvatarUpload() {
        this.isAvatarUpload = true;
        const isMobile = /Android|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);
        
        if (isMobile) {
            // For mobile, we need to show mobile options but we want to differentiate between gallery and camera
            // We'll just trigger file input directly for simplicity
            this.fileInput.click();
        } else {
            this.fileInput.click();
        }
    }

    // Handle avatar upload from camera
    handleCameraAvatar() {
        this.isAvatarUpload = true;
        const isMobile = /Android|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);
        
        if (isMobile) {
            this.cameraInput.click();
        } else {
            this.cameraInput.click();
        }
    }

    // Process avatar image file
    async processAvatarFile(file) {
        if (!file) return;
        
        if (!this.user) {
            alert(this.t('signInToUploadAvatar'));
            return;
        }
        
        if (file.size > MAX_IMAGE_FILE_SIZE) {
            alert(this.t('imageTooLarge'));
            return;
        }
        
        this.hideMobileOptions();
        this.hideChangeAvatarModal();
        this.showLoadingOverlay();
        
        try {
            // Compress image before upload
            const compressedBlob = await this.compressImage(file, 800, 800); // Smaller dimensions for avatar
            const fileName = `avatars/${this.user.id}/${Date.now()}.jpg`;
            
            // Use saveImage method for consistency with custom fileName
            const publicUrl = await this.saveImage(compressedBlob, fileName);
            
            // Update users table with avatar_url
            const result = await this.authManager.callDbAPI('update_avatar', { avatarUrl: publicUrl, userId: this.user.id }, '/api/rpc/users');

            if (result?.error) throw result.error;
            
            // Update local user metadata if needed
            if (this.user.user_metadata) {
                this.user.user_metadata.avatar_url = publicUrl;
            }
            
            // Show success message
            this.showToast(this.t('avatarUpdated'));
            
            // Reset file inputs
            this.fileInput.value = '';
            this.cameraInput.value = '';

            this.showAccountModal();
        } catch (error) {
            console.error('Error processing avatar:', error);
            alert(this.t('alertImageProcessingFailed'));
        } finally {
            this.hideLoadingOverlay();
        }
    }

    // Create entry for image upload (delegated to ImageManager)
    createEntryForImageUpload() {
        return this.imageManager.createEntryForImageUpload();
    }
    
    // Show image modal
    async showImageModal(imageUrl, { pushHistory = true } = {}) {
        const isAlreadyOpen = this.modalManager.isVisible('image');
        const currentUrl = this._activeImageUrl || this.modalImage?.src || null;
        const isSameImage = isAlreadyOpen && currentUrl === imageUrl;

        // Prevent duplicate pushState for same open image
        if (isSameImage) return;

        this._activeImageUrl = imageUrl;
        this.modalImage.src = imageUrl;
        this.modalManager.show('image');

        if (pushHistory) this._pushNavState({ imageUrl });
    }

    // Close image modal
    closeImageModal({ pushHistory = true } = {}) {
        this.modalManager.hide('image');
        this._activeImageUrl = null;
        if (pushHistory) this._pushNavState({ imageUrl: null });
    }

    // Add image delete handlers
    addImageDeleteHandlers(img, imageUrl, entryId) {
        // Check if user owns this entry
        const entry = this.entries[this.selectedDate]?.find(e => e.id === entryId);
        const isOwnEntry = this.user && entry && entry.user_id === this.user.id;

        // Only add custom handlers if user owns the entry
        // if (!isOwnEntry) return;
        
        let longPressTimer;
        
        img.addEventListener('touchstart', (e) => {
            longPressTimer = setTimeout(() => {
                e.preventDefault();
                this.showImageActionsModal(imageUrl, entryId);
            }, 600);
        });
        
        img.addEventListener('touchend', () => {
            clearTimeout(longPressTimer);
        });
        
        img.addEventListener('touchmove', () => {
            clearTimeout(longPressTimer);
        });

        // Prevent native context menu on Android long-press
        img.addEventListener('contextmenu', (e) => {
            e.preventDefault();
            this.showImageActionsModal(imageUrl, entryId);
        });

        // Also prevent oncontextmenu via attribute for extra compatibility
        img.oncontextmenu = () => false
    }

    // Hide image context menu
    hideImageContextMenu() {
        this.imageContextMenu.classList.remove('show');
    }

    // Show image actions modal
    showImageActionsModal(imageUrl, entryId) {
        this.currentImageUrl = imageUrl;
        this.currentImageEntryId = entryId;
        
        // Check if user owns this entry
        const entry = this.entries[this.selectedDate]?.find(e => e.id === entryId);
        const isOwnEntry = this.user && entry && entry.user_id === this.user.id;
        
        // Hide delete button if not owner or not authenticated
        document.getElementById('deleteImageModalBtn').style.display = isOwnEntry ? 'block' : 'none';
        
        this.modalManager.show('imageActions');
    }

    // Hide image actions modal
    hideImageActionsModal() {
        this.modalManager.hide('imageActions');
    }

    // Share image
    async shareImage(dateStr, entry) {
        if (!this.currentImageUrl) return;
        
        this.hideImageContextMenu();
        this.hideImageActionsModal();
        // const blob = await this.getImage(this.currentImageUrl);
        const readableDate = this.formatDate(dateStr);
        const entryUrl = `${APP_URL}/?date=${dateStr}&entryId=${entry.id}`;
        const shareData = {
            title: `${this.t('appTitle')} • ${readableDate}`,
            text: `${this.t('sharedImages')} ${this.t('appTitle')}. ${this.t('lookOnSite')}:\n\n${entryUrl}\n\n`,
        };

        if (navigator.canShare && navigator.canShare(shareData)) {
            try {
                await navigator.share(shareData);
            } catch (err) {
                console.error('Share failed:', err.message);
            }
        } else {
            // Fallback for browsers that don't support file sharing
            console.log('File sharing not supported in this browser/OS combination.');
        }
        
        // if (blob && navigator.share) {
        //     const file = new File([blob], 'diary-image.jpg', { type: 'image/jpeg' });
        //     try {
        //         await navigator.share({
        //             title: `${this.t('appTitle')} • ${readableDate}`,
        //             text: `${this.t('sharedFrom')} ${this.t('appTitle')}\n${entryUrl}\n\n`,
        //             files: [file]
        //         });
        //     } catch (err) {
        //         console.log('Share cancelled or failed', err);
        //     }
        // } else {
        //     alert(this.t('imageSharingNotSupported'));
        // }
    }

    // Toggle header menu
    toggleHeaderMenu() {
        this.headerDropdown.classList.toggle('show');
    }

    // Hide header menu
    hideHeaderMenu() {
        this.headerDropdown.classList.remove('show');
    }

    // Show language modal
    showLanguageModal() {
        this.modalManager.show('language');
    }

    // Hide language modal
    hideLanguageModal() {
        this.modalManager.hide('language');
    }

    hideMobileOptions() {
        this.mobileImageOptions.classList.remove('show');
    }

    // Fill account modal user info (avatar + username)
    async populateAccountInfo() {
        const accountAvatarEl = document.getElementById('accountAvatar');
        const accountUsernameEl = document.getElementById('accountUsername');
        if (!accountAvatarEl || !accountUsernameEl) return;

        accountAvatarEl.innerHTML = '';

        const result = await this.authManager.callDbAPI('get_user', { userId: this.user.id}, '/api/rpc/users');
              
        if (result?.error) {
            console.error(result.error);
        }

        const username = result.data?.username || 'Unknown';
        const avatarUrl = result.data?.avatar_url || null;
        
        if (avatarUrl) {
            const proxiedUrl = VERCEL_URL + '/api/rpc/image?url=' + encodeURIComponent(avatarUrl);
            const img = document.createElement('img');
            img.src = proxiedUrl;
            img.alt = username;
            img.className = 'account-avatar-image';
            img.loading = 'lazy';
            accountAvatarEl.appendChild(img);
            this.deleteAvatarBtn.classList.remove('hidden');
            img.addEventListener('click', (e) => {
                e.stopPropagation();
                this.hideAccountModal();
                this.imageManager.showImageModal(proxiedUrl);
            });
        } else {
            const placeholder = document.createElement('div');
            placeholder.className = 'account-avatar-placeholder';
            placeholder.textContent = (username || '?').trim().charAt(0).toUpperCase() || '?';
            accountAvatarEl.appendChild(placeholder);
            this.deleteAvatarBtn.classList.add('hidden');
        }

        accountUsernameEl.textContent = username;
    }

    // Show account modal
    showAccountModal() {
        this.modalManager.show('account');
    }


    // Hide account modal
    hideAccountModal() {
        this.modalManager.hide('account');
    }

    // Show reset password modal
    showResetPasswordModal() {
        this.modalManager.show('resetPassword');
    }

    // Hide reset password modal
    hideResetPasswordModal() {
        this.modalManager.hide('resetPassword');
    }

    // Send password reset email
    async sendPasswordReset() {
        const email = this.resetEmail.value.trim();
        if (!email) return;

        const result = await this.authManager.callDbAPI('reset_password', { email, redirectTo: `${window.location.origin}/` }, '/api/rpc/auth');

        if (result?.error) {
            alert(this.t('resetEmailError'));
        } else {
            alert(this.t('resetEmailSent'));
            this.hideResetPasswordModal();
        }
    }

    // Show update password modal
    showUpdatePasswordModal() {
        this.modalManager.show('updatePassword');
    }

    // Hide update password modal
    hideUpdatePasswordModal() {
        this.modalManager.hide('updatePassword');
    }

    // Update password
    async updatePassword() {
        const newPassword = document.getElementById('newPassword').value;
        const confirmPassword = document.getElementById('confirmNewPassword').value;

        if (!newPassword || !confirmPassword) return;
        if (newPassword !== confirmPassword) {
            alert(this.t('passwordsDoNotMatch'));
            return;
        }
        
        const result = await this.authManager.callDbAPI('update_password', { password: newPassword }, '/api/rpc/auth');

        if (result?.error) {
            alert(this.t('passwordUpdateError'));
        } else {
            alert(this.t('passwordUpdated'));
            this.hideUpdatePasswordModal();
        this.hideChangeUsernameModal();
            window.location.hash = '';
        }
    }

    _prepareUsernameInputForMobile() {
        const input = document.getElementById('newUsername');
        if (!input) return;

        input.setAttribute('type', 'text');
        input.setAttribute('autocomplete', 'new-password');
        input.setAttribute('autocorrect', 'off');
        input.setAttribute('autocapitalize', 'off');
        input.setAttribute('spellcheck', 'false');
        input.setAttribute('inputmode', 'text');

        // Prevent password manager/autofill prompt on mobile before focus
        input.setAttribute('readonly', 'readonly');

        setTimeout(() => {
            input.removeAttribute('readonly');
        }, 80);
    }
        
    // Show change username modal
    showChangeUsernameModal() {
        this.modalManager.show('changeUsername');
        this._prepareUsernameInputForMobile();
    }

    // Hide change username modal
    hideChangeUsernameModal() {
        this.modalManager.hide('changeUsername');
    }

    showChangeAvatarModal() {
        this.modalManager.show('changeAvatar');
    }

    hideChangeAvatarModal() {
        this.modalManager.hide('changeAvatar');
    }

    // Show how it works modal
    showHowItWorksModal() {
        this.modalManager.show('howItWorks');
    }

    // Hide how it works modal
    hideHowItWorksModal() {
        this.modalManager.hide('howItWorks');
    }

    // Fetch users from database (same logic as showPeopleModal)
    async fetchUsers() {
        // Return cached users if available
        if (this.cachedUsers !== null) {
            return this.cachedUsers;
        }
        
        let users = [];

        try {
            const result = await this.authManager.callDbAPI('get_users', {}, '/api/rpc/users');

            if (!result.error && result.data && result.data.length > 0) {
                // Deduplicate by user id to prevent duplicates while preserving order
                const userMap = new Map();
                const deduped = [];
                result.data.forEach(u => {
                    if (u.id && !userMap.has(u.id)) {
                        const userObj = {
                            id: u.id,
                            username: u?.username || u.email || 'Unknown',
                            created_at: u.created_at,
                            avatar_url: u.avatar_url || null,
                            avatar_color: u.avatar_color || null
                        };
                        userMap.set(u.id, userObj);
                        deduped.push(userObj);
                    }
                });
                users = deduped;
            }
        } catch (err) {
            console.error('Failed to load users:', err);
        }
        
        // Exclude the logged-in user from the results
        if (this.user && this.user.id) {
            users = users.filter(u => u.id !== this.user.id);
        }
        
        // Cache the result
        this.cachedUsers = users;
        return users;
    }

    // Fetch private messages for the logged-in user, grouped by contact (other user)
    async fetchPrivateMessages() {
        if (!this.user) {
            return new Map();
        }
        const userId = this.user.id;
        try {
            const result = await this.authManager.callDbAPI('get_private_messages_for_user_id', { userId }, '/api/rpc/private');
            
            if (result.error) {
                console.error('Error fetching private messages:', result.error);
                return new Map();
            }

            // Group by the other user (contact)
            const contactMap = new Map();
            const unreadCounts = new Map();
            
            result.data.forEach(msg => {
                // Determine the other user's ID
                const otherUserId = msg.sender_id === userId ? msg.contact_id : msg.sender_id;
                if (!otherUserId) return;
                
                // Keep only the most recent message per contact
                if (!contactMap.has(otherUserId) ||
                    new Date(msg.created_at) > new Date(contactMap.get(otherUserId).created_at)) {
                    // Map to diary_entries-like format for compatibility
                    contactMap.set(otherUserId, {
                        id: msg.id,
                        text: msg.message_text,
                        image: msg.images && msg.images.length > 0 ? true : false,
                        created_at: msg.created_at,
                        user_id: msg.sender_id,
                        contact_id: msg.contact_id,
                        read: msg.read
                    });
                }
                
                // Count unread messages where current user is recipient
                if (msg.read === false && msg.contact_id === userId) {
                    unreadCounts.set(otherUserId, (unreadCounts.get(otherUserId) || 0) + 1);
                }
            });

            // Add unreadCount to each contact entry
            for (const [contactId, entry] of contactMap) {
                entry.unreadCount = unreadCounts.get(contactId) || 0;
            }

            // await this.broadcastManager.broadcastPrivate();
            
            return contactMap;
        } catch (err) {
            console.error('Failed to fetch private messages:', err);
            return new Map();
        }
    }

    // Fetch private conversation between logged-in user and a specific contact user
    // Helper to load like/dislike data for a list of entries (similar to loadLikeDislikeData but for arbitrary array)
    async loadLikeDislikeDataForEntries(entryIds, entriesArray) {
        if (!entryIds || entryIds.length === 0) return;
        try {
            const [counts, userStatuses] = await Promise.all([
                this.likeDislikeManager.getCounts(entryIds),
                this.likeDislikeManager.getUserStatus(entryIds)
            ]);
            entriesArray.forEach(entry => {
                if (entry.type !== 'entry') return;
                const countData = counts.find(c => c.entry_id === entry.id);
                const statusData = userStatuses.find(s => s.entry_id === entry.id);
                entry.likesCount = countData?.likes_count || 0;
                entry.dislikesCount = countData?.dislikes_count || 0;
                entry.userVote = statusData?.is_like ?? null;
            });
        } catch (error) {
            console.error('Error loading like/dislike data:', error);
        }
    }

    // Load contacts list (for contacts section)
    async loadContactsList(forceReload = false) {
        const result = await this.conversationManager.loadContactsList(forceReload);
        return result;
    }

    // Update contacts tab badge with total unread messages count
    async updateContactsTabBadge() {
        if (!this.user) return;
        
        try {
            const privateMessagesMap = await this.fetchPrivateMessages();
            let totalUnread = 0;
            
            // Sum up unread counts from all contacts
            for (const [contactId, entry] of privateMessagesMap) {
                if (entry.unreadCount && entry.unreadCount > 0) {
                    totalUnread += entry.unreadCount;
                }
            }
            
            const badge = document.getElementById('contactsTabBadge');
            if (!badge) return;
            
            if (totalUnread > 0) {
                badge.textContent = totalUnread > 9 ? '9+' : totalUnread.toString();
                badge.classList.remove('hidden');
            } else {
                badge.classList.add('hidden');
            }

            badge.addEventListener('click', (e) => { this.handleIconMenuClick('contacts') });
        } catch (error) {
            console.error('Failed to update contacts tab badge:', error);
        }
    }

    // Show people modal
    async showPeopleModal() {
        return this.conversationManager.showPeopleModal();
    }

    // Hide people modal
    hidePeopleModal() {
        return this.conversationManager.hidePeopleModal();
    }

    // Show user entries modal
    async showUserEntriesModal(userId, username) {
        return this.conversationManager.showUserEntriesModal(userId, username);
    }

    // Show private conversation in contacts tab (not modal)
    // Render conversation messages
    renderConversationMessages(entries, container, prepend = false, replaceAll = false) {
        return this.conversationManager.renderConversationMessages(entries, container, prepend, replaceAll);
    }


    // Render user entries to the list
    renderUserEntries(entries, listElement) {
        return this.conversationManager.renderUserEntries(entries, listElement);
    }

    _prepareBackToChildEntry(childDate, childEntryId) {
        if (!this._isValidDateKey(childDate) || !childEntryId) return;

        // Remove previous pending handler (if any)
        if (this._entryReturnOnBackHandler) {
            window.removeEventListener('popstate', this._entryReturnOnBackHandler);
            this._entryReturnOnBackHandler = null;
        }

        this._entryReturnOnBackHandler = async () => {
            try {
                const [year, month, day] = childDate.split('-').map(Number);
                this.currentDate = new Date(year, month - 1, day);
                this.selectedDate = childDate;

                await this.loadEntriesForMonth(year, month - 1);
                this.renderCalendar();
                this.showEntries(childDate);
                this.entriesSection.classList.remove('hidden');
                this.scrollToEntry(childEntryId);
            } finally {
                this._entryReturnOnBackHandler = null;
            }
        };

        // One back-step dedicated to returning to the child entry
        history.pushState(this._buildNavState(), '', location.href);
        window.addEventListener('popstate', this._entryReturnOnBackHandler, { once: true });
    }

    _isValidDateKey(dateKey) {
        return typeof dateKey === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateKey);
    }

    _navigateToEntryOnDate(dateKey, entryId) {
        if (!this._isValidDateKey(dateKey) || !entryId) {
            console.warn('Invalid navigation target:', { dateKey, entryId });
            return;
        }

        const [year, month, day] = dateKey.split('-').map(Number);
        if ([year, month, day].some(Number.isNaN)) {
            console.warn('Failed to parse dateKey:', dateKey);
            return;
        }

        this.currentDate = new Date(year, month - 1, day);
        this.selectedDate = dateKey;

        this.loadEntriesForMonth(year, month - 1).then(() => {
            this.renderCalendar();
            this.showEntries(dateKey);
            this.entriesSection.classList.remove('hidden');
            this.scrollToEntry(entryId);
        });
    }

    _handleParentQuoteNavigation(entry, childDateHint) {
        const parentObject = entry?.parentEntry || entry?.parentPoll;
        if (!parentObject?.id) return;

        const parentDate = parentObject.createdAt
            ? new Date(parentObject.createdAt).toISOString().split('T')[0]
            : null;

        const childDate =
            childDateHint ||
            entry.date ||
            (entry.createdAt ? new Date(entry.createdAt).toISOString().split('T')[0] : null);

        if (!parentDate || !childDate) return;

        // Prepare one-time "Back" return to child entry
        this._prepareBackToChildEntry(childDate, entry.id);

        // Navigate to parent entry
        this._navigateToEntryOnDate(parentDate, parentObject.id);
    }

    createEntryElementModal(entry, date) {
        const li = document.createElement('li');
        li.className = 'entry-item';
        li.setAttribute('data-entry-id', entry.id);
        li.dataset.userVote = entry.userVote === true ? 'true' : entry.userVote === false ? 'false' : '';

        const contentDiv = document.createElement('div');
        contentDiv.className = 'entry-content';

        // Render Parent Entry Quote if exists
        if (entry.parentEntry) {
            const quote = document.createElement('div');
            quote.className = 'reply-quote';

            const quoteDateTime = entry.parentEntry.createdAt
                ? new Date(entry.parentEntry.createdAt).toLocaleDateString('ru-Ru', { day: '2-digit', month: '2-digit', year: 'numeric' }) 
                + ' ' + new Date(entry.parentEntry.createdAt).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', hour12: false }) 
                : '';
            
            const author = document.createElement('span');
            author.className = 'reply-quote-author';
            author.innerHTML = `— ${this.escapeHtml(entry.parentEntry.username)}${quoteDateTime}`;
            
            const text = document.createElement('div');
            text.className = 'reply-quote-text';
            
            // Strip footnote references like [1] from the text
            const cleanParentText = (entry.parentEntry.text || '').replace(/\[\d+\]/g, '');
            text.innerHTML = this.truncateText(cleanParentText);
            
            // Add images if present
            const parentImages = entry.parentEntry.images || [];
            if (parentImages.length > 0) {
                const imagesContainer = document.createElement('div');
                imagesContainer.className = 'reply-quote-images';
                
                parentImages.forEach(imgUrl => {
                    const imgWrapper = document.createElement('div');
                    imgWrapper.className = 'reply-quote-image-wrapper';
                    const img = document.createElement('img');
                    const proxiedUrl = VERCEL_URL + '/api/rpc/image?url=' + encodeURIComponent(imgUrl);
                    img.src = proxiedUrl;
                    img.className = 'reply-quote-thumbnail';
                    img.loading = 'lazy';
                    img.addEventListener('click', (e) => {
                        e.stopPropagation();
                        this.imageManager.showImageModal(proxiedUrl);
                    });
                    imgWrapper.appendChild(img);
                    imagesContainer.appendChild(imgWrapper);
                });
                
                text.appendChild(imagesContainer);
            }
            
            quote.appendChild(author);
            quote.appendChild(text);
            contentDiv.appendChild(quote);

            // Make quote clickable to navigate to parent entry
            quote.style.cursor = 'pointer';
            quote.addEventListener('click', () => {
                this._handleParentQuoteNavigation(entry, date);
            });
        }

        // Add author and time if present
        if (entry.username) {
            const authorDiv = document.createElement('div');
            authorDiv.className = 'entry-author';
            authorDiv.innerHTML = `— ${this.escapeHtml(entry.username)} <br> `;

            const timeSpan = document.createElement('span');
            timeSpan.className = 'entry-time';
            if (entry.createdAt) {
                const dateStr = new Date(entry.createdAt).toLocaleDateString('ru-Ru', { day: '2-digit', month: '2-digit', year: 'numeric' });
                const timeStr = new Date(entry.createdAt).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false });
                timeSpan.textContent = `${dateStr} ${timeStr}`;
            }
            authorDiv.appendChild(timeSpan);
            
            // Add edit indicator if entry was edited
            if (entry.isEdited && entry.editDate) {
                const editSpan = document.createElement('span');
                editSpan.className = 'entry-edited';
                const editTime = new Date(entry.editDate);
                const formattedTime = editTime.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false });
                editSpan.textContent = ` ${this.t('editedAt')} ${formattedTime}`;
                authorDiv.appendChild(editSpan);
            }
            
            contentDiv.appendChild(authorDiv);
        }

        // Entry text
        const textDiv = document.createElement('div');
        textDiv.className = 'entry-text';
        textDiv.style.userSelect = 'none';
        textDiv.style.webkitUserSelect = 'none';

        // Strip footnote references like [1] from the text
        const cleanText = (entry.text || '').replace(/\[\d+\]/g, '');

        if (this.searchQuery) {
            textDiv.innerHTML = this.highlightText(this.truncateText(this.escapeHtml(cleanText)), this.searchQuery);
        } else {
            textDiv.innerHTML = this.truncateText(this.escapeHtml(cleanText));
        }
        contentDiv.appendChild(textDiv);

        // Long press handler for replying on mobile
        let longPressTimer;
        textDiv.addEventListener('touchstart', (e) => {
            longPressTimer = setTimeout(() => {
                if (!this.user || this.user.is_anonymous === true) {
                    alert(this.t('signInToAddEntries'));
                    return;
                }
                this.parentEntry = {
                    id: entry.id,
                    username: entry.username || '',
                    createdAt: entry.createdAt || '',
                    text: this.truncateQuote(entry.text)
                };
                this.showEntryForm();
            }, 600);
        }, { passive: true });

        textDiv.addEventListener('touchend', () => clearTimeout(longPressTimer));
        textDiv.addEventListener('touchmove', () => clearTimeout(longPressTimer));

        // Prevent context menu on Android
        textDiv.addEventListener('contextmenu', (e) => e.preventDefault());

        // Images container
        const imagesDiv = document.createElement('div');
        imagesDiv.className = 'entry-images';
        imagesDiv.id = `images-${entry.id}`;
        contentDiv.appendChild(imagesDiv);

        li.appendChild(contentDiv);

        // Make the entire entry clickable to navigate to its date
        li.style.cursor = 'pointer';
        li.addEventListener('click', (e) => {
            // Don't trigger if clicking on the parent entry quote (it has its own handler)
            if (e.target.closest('.reply-quote')) {
                return;
            }

            const entryDate = date; // date parameter is entry.date
            if (entryDate) {
                const [year, month, day] = entryDate.split('-').map(Number);
                this.currentDate = new Date(year, month - 1, day);
                this.selectedDate = entryDate;

                // Close the user entries modal if it's open
                if (this.modalManager.isVisible('userEntries')) {
                    this.hideUserEntriesModal();
                }

                if (this.modalManager.isVisible('people')) {
                    this.hidePeopleModal();
                }

                // Navigate to the entry's date
                this.loadEntriesForMonth(year, month - 1).then(() => {
                    this.renderCalendar();
                    this.showEntries(entryDate);
                    this.entriesSection.classList.remove('hidden');
                    this.scrollToEntry(entry.id);
                });
            }
        });

        return li;
    }

    // Load more user entries
    async loadMoreUserEntries() {
        if (!this.currentViewingUserId || !this.currentViewingUsername || !this.userEntriesHasMore) {
            return;
        }
        
        const loadMoreBtn = document.getElementById('loadMoreEntriesBtn');
        const listElement = document.getElementById('userEntriesList');
        
        if (loadMoreBtn) loadMoreBtn.classList.add('hidden');
        
        this.userEntriesOffset += 20;
        
        try {
            const entries = await this.getUserEntries(
                this.currentViewingUserId,
                this.currentViewingUsername,
                20,
                this.userEntriesOffset
            );
            
            if (!entries || entries.length === 0) {
                this.userEntriesHasMore = false;
                return;
            }
            
            this.renderUserEntries(entries, listElement);
            
            // Show load more button if there might be more entries
            if (entries.length >= 20 && loadMoreBtn) {
                loadMoreBtn.classList.remove('hidden');
            } else {
                this.userEntriesHasMore = false;
            }
            
        } catch (error) {
            console.error('Failed to load more user entries:', error);
            this.userEntriesOffset -= 20; // Revert offset on error
            if (loadMoreBtn) loadMoreBtn.classList.remove('hidden');
        }
    }

    // Hide user entries modal
    hideUserEntriesModal() {
        this.modalManager.hide('userEntries');
        this.currentViewingUserId = null;
        this.currentViewingUsername = null;
        this.userEntriesOffset = 0;
        this.userEntriesHasMore = false;
    }

    // Show forward modal
    showForwardMessageModal(entryId) {
        return this.conversationManager.showForwardMessageModal(entryId);
    }

    signUpHash() {
        const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
        let result = '';
        for (let i = 0; i < 16; i++) {
            result += chars.charAt(Math.floor(Math.random() * chars.length));
        }
        return result;
    }

    async cleanUpRegistrationCodes() {
        try {
            const cutoff = new Date(Date.now() - REGISTER_LINK_LIFETIME_SECONDS * 1000).toISOString();
            const result = await this.authManager.callDbAPI('clean_up_registration_codes', { cutoff }, '/api/rpc/auth');

            if (result?.error) {
                console.warn('Failed to cleanup old signup codes (non-critical):', result.error.message);
            }
        } catch (cleanupError) {
            console.warn('Signup codes cleanup failed (non-critical):', cleanupError.message);
        }
    }

    // Share app
    async shareApp() {
        this.hideHeaderMenu();

        if (navigator.share) {
            try {
                // let hash = this.signUpHash();
                
                // Clean up old signup codes - non-blocking
                // this.cleanUpRegistrationCodes();
                
                // Insert new signup code - if this fails, share without referral code
                // try {
                //     const result = await this.authManager.callDbAPI('add_registration_code', { code: hash }, '/api/rpc/auth');
                    
                //     if (result?.error) {
                //         console.warn('Failed to save signup hash, sharing without referral:', error_insert.message);
                //         hash = null; // Share without referral code
                //     }
                // } catch (insertError) {
                //     console.warn('Signup hash insertion failed, sharing without referral:', insertError.message);
                //     hash = null; // Share without referral code
                // }

                // Share with or without referral code
                const shareData = {
                    title: this.t('appTitle'),
                    text: this.t('appSubtitle'),
                    url: `${APP_URL}/?signup`
                    // url: hash ? `${APP_URL}/?code=${hash}` : APP_URL
                };
                
                await navigator.share(shareData);
            } catch (err) {
                if (err.name !== 'AbortError') {
                    console.error('Share failed:', err);
                }
            }
        } else {
            alert(this.t('shareNotSupported'));
        }
    }

    // Update username
    async updateUsername() {
        const newUsername = document.getElementById('newUsername').value.trim();
        
        if (!newUsername || newUsername.length < 2) {
            alert(this.t('usernameMinLength'));
            return;
        }
        
        if (newUsername.length > 20) {
            alert(this.t('usernameMaxLength'));
            return;
        }
        
        if (!/^[a-zA-Zа-яА-Я0-9 ]+$/.test(newUsername)) {
            alert(this.t('usernameLettersNumbers'));
            return;
        }
        
        if (newUsername === this.user.user_metadata?.username) {
            this.hideChangeUsernameModal();
            return;
        }
        
        try {
            const result = await this.authManager.callDbAPI('update_username', { newUsername }, '/api/rpc/auth');
            
            if (result?.error) throw result.error;
            
            this.user.user_metadata.username = newUsername;
            this.updateAuthUI();
            this.showToast(this.t('alertUsernameChanged'));
            this.hideChangeUsernameModal();
            
            if (this.selectedDate) {
                this.renderEntries(this.selectedDate);
            }
        } catch (error) {
            console.error('Error updating username:', error);
            alert(this.t('alertUsernameChangeFailed') + error.message);
        } finally {
            setTimeout(() => {
                window.location.href = '/';
            }, 3000);
        }
    }

    // Delete all entries
    async deleteAllEntries() {
        if (!confirm(this.t('deleteAllEntriesConfirm'))) return;
        
        this.hideAccountModal();
        
        const result = await this.authManager.callDbAPI('delete_user_entries', { userId: this.user.id }, '/api/rpc/auth');

        if (result?.error) {
            alert(this.t('errorDeletingEntries') + result.error.message);
            return;
        }
        
        await this.loadEntriesForMonth(this.currentDate.getFullYear(), this.currentDate.getMonth());
        this.renderCalendar();
        if (this.selectedDate) {
            this.renderEntries(this.selectedDate);
        }
        this.showToast(this.t('allEntriesDeleted'));
    }

    // Delete all images
    async deleteAllImages() {
        if (!confirm(this.t('deleteAllImagesConfirm'))) return;
        
        this.hideAccountModal();
        
        await this.imageManager.deleteAllUserImages();        
        await this.authManager.callDbAPI('delete_user_images', { userId: this.user.id }, '/api/rpc/auth');
        await this.loadEntriesForMonth(this.currentDate.getFullYear(), this.currentDate.getMonth());
        
        if (this.selectedDate) {
            this.renderEntries(this.selectedDate);
        }
        
        this.showToast(this.t('allImagesDeleted'));
    }

    // Delete account
    async deleteAccountConfirm() {
        if (!confirm(this.t('deleteAccountConfirm'))) return;
        
        this.hideAccountModal();
        
        try {
            const result = await this.authManager.callDbAPI('delete_account', {}, '/api/rpc/auth');

            if (result?.error) {
                console.error('Failed to delete account:', result.error);
                this.showToast(this.t('failedToDeleteAccount'));
                return;
            }

            // Stop all broadcast polling before signing out
            if (this.broadcastManager && this.broadcastManager.stopBroadcasting) {
                this.broadcastManager.stopBroadcasting();
            }

            await this.authManager.signOut();
            this.showToast(this.t('accountDeleted'));
        } catch (error) {
            console.error('Failed to delete account:', error);
            this.showToast(this.t('failedToDeleteAccount'));
        }
    }

    // Toggle theme
    toggleTheme() {
        const currentTheme = document.documentElement.getAttribute('data-theme');
        const newTheme = currentTheme === 'dark' ? 'light' : 'dark';
        
        document.documentElement.setAttribute('data-theme', newTheme);
        localStorage.setItem('theme', newTheme);
        this.themeIcon.className = newTheme === 'dark' ? 'bi bi-sun-fill' : 'bi bi-moon-fill';

        this.hideHeaderMenu();
    }

    // Clear cache and reload - completely clears all cached files and storage
    async clearCache() {
        this.hideHeaderMenu();
        
        try {
            // Show feedback to user
            this.showToast(this.t('clearingCache'));
            
            // 1. Tell service worker to skip waiting and claim clients
            if ('serviceWorker' in navigator && navigator.serviceWorker.controller) {
                try {
                    navigator.serviceWorker.controller.postMessage({ type: 'SKIP_WAITING' });
                } catch (e) {
                    console.warn('Could not send SKIP_WAITING message:', e);
                }
            }
            
            // 2. Unregister all service workers
            if ('serviceWorker' in navigator) {
                const registrations = await navigator.serviceWorker.getRegistrations();
                for (const registration of registrations) {
                    await registration.unregister();
                    console.log('Service worker unregistered:', registration.scope);
                }
            }
            
            // 3. Delete all caches
            if ('caches' in window) {
                const cacheNames = await caches.keys();
                console.log('Found caches to delete:', cacheNames);
                await Promise.all(cacheNames.map(name => {
                    console.log('Deleting cache:', name);
                    return caches.delete(name);
                }));
                console.log('All caches deleted');
            }
            
            // 4. Clear sessionStorage (temporary session data)
            try {
                sessionStorage.clear();
                console.log('sessionStorage cleared');
            } catch (e) {
                console.warn('Could not clear sessionStorage:', e);
            }
            
            // 5. Clear specific localStorage items that are cache-related
            // Preserve: language, theme, selectedTab, auth tokens, notification banner state
            // Clear: navigation targets and any other temporary/cached data
            try {
                const itemsToPreserve = [
                    'language',
                    'theme',
                    'selectedTab',
                    'supabase.auth.token',
                    'notificationBannerDismissed'
                ];
                
                // Get all localStorage keys
                const allKeys = Object.keys(localStorage);
                for (const key of allKeys) {
                    // Only remove keys that are not in the preserve list
                    if (!itemsToPreserve.some(preservedKey => key === preservedKey || key.startsWith(preservedKey))) {
                        // Special handling: keep auth-related items
                        if (key.includes('auth') || key.includes('token') || key.includes('user')) {
                            continue;
                        }
                        localStorage.removeItem(key);
                        console.log('Removed localStorage item:', key);
                    }
                }
                
                // Specifically remove navigation target as it's temporary
                localStorage.removeItem('navigateTo');
                console.log('LocalStorage cache items cleared');
            } catch (e) {
                console.warn('Could not clear localStorage cache items:', e);
            }
            
            // 6. Clear any IndexedDB databases if they exist
            // Note: This is a best-effort attempt since we need to know database names
            try {
                if ('indexedDB' in window && window.indexedDB.databases) {
                    const databases = await window.indexedDB.databases();
                    for (const db of databases) {
                        if (db.name) {
                            window.indexedDB.deleteDatabase(db.name);
                            console.log('IndexedDB database deletion requested:', db.name);
                        }
                    }
                }
            } catch (e) {
                console.warn('Could not clear IndexedDB:', e);
            }
            
            // 7. Force reload with cache busting
            console.log('Cache cleared, reloading page...');
            this.showToast(this.t('cacheCleared'));
            
            // Small delay to ensure toast is visible
            setTimeout(() => {
                // Force reload bypassing cache
                window.location.reload(true);
            }, 500);
            
        } catch (error) {
            console.error('Error during cache clearing:', error);
            this.showToast(this.t('cacheClearFailed'));
            // Still reload even if there was an error
            setTimeout(() => {
                window.location.reload();
            }, 1000);
        } finally {
            this.subscribeToNotifications();
        }
    }

    // Escape HTML
    escapeHtml(text) {
        if (text === null || text === undefined) return '';

        const div = document.createElement('div');
        div.textContent = text;
        let escaped = div.innerHTML;

        // Convert email addresses to mailto: links
        escaped = escaped.replace(/\b([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})\b/g, '<a href="mailto:$1">$1</a>');

        // Convert http/https URLs to anchors
        escaped = escaped.replace(/(https?:\/\/[^\s<]+)/gi, '<a href="$1" target="_blank" rel="noopener noreferrer">$1</a>');

        // Convert www. links (add http:// for href)
        escaped = escaped.replace(/(^|[^:\/\w])(www\.[^\s<]+)/gi, (match, prefix, url) => {
            return prefix + `<a href="http://${url}" target="_blank" rel="noopener noreferrer">${url}</a>`;
        });

        return escaped;
    }

    // Highlight search query in text
    highlightText(text, query) {
        const escaped = this.escapeHtml(text);
        const words = query.trim().split(/\s+/);
        let result = escaped;
        
        words.forEach(word => {
            const regex = new RegExp(`(${word})`, 'gi');
            result = result.replace(regex, '<mark>$1</mark>');
        });
        
        return result;
    }

    // Animate page turning effect for mobile swipe
    async animatePageTurn(direction) {
        const outClass = direction > 0 ? 'swipe-out-left' : 'swipe-out-right';
        const inClass = direction > 0 ? 'swipe-in-right' : 'swipe-in-left';
        
        this.calendarDays.classList.add(outClass);
        
        setTimeout(() => {
            this.currentDate.setMonth(this.currentDate.getMonth() + direction);
            this.renderCalendar();
            this.calendarDays.classList.remove(outClass);
            this.calendarDays.classList.add(inClass);
            
            requestAnimationFrame(() => {
                this.calendarDays.classList.remove(inClass);
            });
            
            this.loadEntriesForMonth(this.currentDate.getFullYear(), this.currentDate.getMonth()).then(() => {
                this.renderCalendar();
            });
        }, 150);
    }

    // Initialize entry swipe navigation
    initEntrySwipeNavigation() {
        let startX = 0;
        let startY = 0;
        
        this.entryList.addEventListener('touchstart', (e) => {
            if (e.target.closest('.image-thumbnail') || e.target.closest('.menu-btn')) return;
            startX = e.touches[0].clientX;
            startY = e.touches[0].clientY;
            this.entryList.style.transition = 'none';
        }, { passive: true });
        
        this.entryList.addEventListener('touchmove', (e) => {
            if (!startX || e.target.closest('.image-thumbnail') || e.target.closest('.menu-btn')) return;
            
            const currentX = e.touches[0].clientX;
            const diffX = currentX - startX;
            
            if (Math.abs(diffX) > 10) {
                const translateX = Math.max(-100, Math.min(100, diffX * 0.3));
                this.entryList.style.transform = `translateX(${translateX}px)`;
            }
        }, { passive: true });
        
        this.entryList.addEventListener('touchend', (e) => {
            if (!startX || !startY || e.target.closest('.image-thumbnail') || e.target.closest('.menu-btn')) return;
            
            const endX = e.changedTouches[0].clientX;
            const endY = e.changedTouches[0].clientY;
            const diffX = startX - endX;
            const diffY = startY - endY;
            
            this.entryList.style.transition = '';
            this.entryList.style.transform = '';
            
            if (Math.abs(diffX) > Math.abs(diffY) && Math.abs(diffX) > 50) {
                const direction = diffX > 0 ? 1 : -1;
                this.navigateEntry(direction);
            }
            
            startX = 0;
            startY = 0;
        }, { passive: true });
    }

    // Get all dates with entries from database
    async getAllEntryDates() {
        // Get dates from diary entries
        const resultEntry = await this.authManager.callDbAPI('get_dates_from_diary_entries', {}, '/api/rpc/diary');
        
        // Get dates from polls
        const resultPoll = await this.authManager.callDbAPI('get_dates_from_polls', {}, '/api/rpc/polling');
        
        // Combine dates from both sources
        const allDates = [];
        
        if (resultEntry.data && resultEntry.data.length > 0) {
            allDates.push(...resultEntry.data.map(entry => entry.date));
        }
        
        if (resultPoll.data && resultPoll.data.length > 0) {
            allDates.push(...resultPoll.data.map(poll => poll.date));
        }
        
        // Remove duplicates and sort
        return [...new Set(allDates)].sort();
    }

    // Navigate to previous/next entry
    async navigateEntry(direction) {
        const allDates = await this.getAllEntryDates();
        
        if (allDates.length === 0) return;
        
        // Check if allDates is empty/null/undefined
        if (!allDates || allDates.length === 0) return;
        
        // Find the first and last dates
        const firstDate = allDates[0];
        const lastDate = allDates[allDates.length - 1];
        
        // Check if we can navigate in the requested direction
        if (direction < 0 && this.selectedDate <= firstDate) return; // Can't go before first date
        if (direction > 0 && this.selectedDate >= lastDate) return; // Can't go after last date
        
        // Find the current date index in the sorted array
        let currentIndex = allDates.indexOf(this.selectedDate);
        
        // If the current date isn't in the array, find the closest date
        if (currentIndex === -1) {
            // Find the first date that is greater than the selected date
            currentIndex = allDates.findIndex(date => date > this.selectedDate);
            
            // If we're going backwards and didn't find a date, use the last date
            if (direction < 0 && currentIndex === -1) {
                currentIndex = allDates.length;
            }
            
            // Adjust the index for backwards navigation
            if (direction < 0) {
                currentIndex = currentIndex === -1 ? allDates.length - 1 : currentIndex - 1;
            }
        } else {
            // Normal navigation
            currentIndex += direction;
        }
        
        // Check bounds
        if (currentIndex < 0 || currentIndex >= allDates.length) return;
        
        const newDate = allDates[currentIndex];
        const [year, month] = newDate.split('-').map(Number);
        
        // Previous entry (direction < 0): current out right, new in from left
        // Next entry (direction > 0): current out left, new in from right
        const outClass = direction < 0 ? 'swipe-out-right' : 'swipe-out-left';
        const inClass = direction < 0 ? 'swipe-in-left' : 'swipe-in-right';
        
        this.entryList.classList.add(outClass);
        
        setTimeout(async () => {
            if (year !== this.currentDate.getFullYear() || month - 1 !== this.currentDate.getMonth()) {
                this.currentDate = new Date(year, month - 1, 1);
                await this.loadEntriesForMonth(year, month - 1);
                this.renderCalendar();
            }
            
            this.selectedDate = newDate;
            this.selectedDateTitle.textContent = this.formatDate(newDate);
            this.updateDateSelects();
            this.renderCalendar();
            
            this.entryList.classList.remove(outClass);
            this.entryList.classList.add(inClass);
            this.renderEntries(newDate);
            
            requestAnimationFrame(() => {
                this.entryList.classList.remove(inClass);
            });
            
            // Update navigation button states
            this.updateEntryNavigation();
        }, 100);
    }

    // Update entry navigation buttons state
    async updateEntryNavigation() {
        const allDates = await this.getAllEntryDates();
        
        if (allDates.length === 0) {
            this.entryNavigation.classList.add('hidden');
            return;
        }
        
        if (allDates.length <= 1) {
            this.entryNavigation.classList.add('hidden');
            return;
        }
        
        // Check if allDates is empty/null/undefined
        if (!allDates || allDates.length === 0) {
            this.prevEntryBtn.disabled = true;
            this.nextEntryBtn.disabled = true;
            return;
        }
        
        // Find the first and last dates
        const firstDate = allDates[0];
        const lastDate = allDates[allDates.length - 1];
        
        // Compare this.selectedDate with first and last dates
        this.prevEntryBtn.disabled = this.selectedDate <= firstDate;
        this.nextEntryBtn.disabled = this.selectedDate >= lastDate;
    }

    // Check if running as standalone PWA (iOS)
    isRunningAsStandalone() {
        // iOS Safari
        if ('standalone' in navigator) {
            return navigator.standalone === true;
        }
        // Android Chrome
        if (window.matchMedia('(display-mode: standalone)').matches) {
            return true;
        }
        return false;
    }

    // Apply appropriate body class based on display mode
    applyDisplayModeStyles() {
        if (this.isRunningAsStandalone() || 
            window.innerWidth <= 768 || 
            'ontouchstart' in window) {
            document.body.classList.add('mobile-view');
        } else {
            document.body.classList.add('desktop-view');
        }
    }

async showAiPromptForm() {
        this.aiForm.classList.remove('hidden');
        this.aiTextarea.focus();
        this.pollForm.classList.add('hidden');
        const aiUsers = await this.getAiUsers();
        this.populateAiUsersSelect(aiUsers);
    }

    async getAiUsers() {
        const { data: aiUsers, error } = await this.supabase
            .from('users')
            .select('*')
            .eq('ai_user', true);
        if (error) {
            console.error('Error fetching AI users:', error);
            return [];
        }
        return aiUsers || [];
    }

    populateAiUsersSelect(aiUsers) {
        this.aiUserSelect.innerHTML = '<option value="">Random</option>';
        aiUsers.forEach(user => {
            const option = document.createElement('option');
            option.value = user.id;
            option.textContent = user.username || user.email;
            this.aiUserSelect.appendChild(option);
        });
    }

    async selectAiUsers(aiUserId, all) {
        if (aiUserId) {
            // Use selected user ID
            const { data: userData, error } = await this.supabase
                .from('users')
                .select('*')
                .eq('id', aiUserId)
                .eq('ai_user', true)
                .single();

            if (error || !userData) {
                alert('Selected AI user not found');
                return [];
            }

            return [userData];
        } else {
            // Randomly select multiple AI users
            const { data: aiUsers, error } = await this.supabase
                .from('users')
                .select('*')
                .eq('ai_user', true);

            if (error) throw error;
            if (!aiUsers || aiUsers.length === 0) {
                alert('No AI users available');
                return [];
            }

            if (all === true) {
                return aiUsers;
            } else {
                // Random count between min and max
                const min = this.aiRandomUsersNumberMin;
                const max = this.aiRandomUsersNumberMax;
                const count = Math.floor(Math.random() * (max - min + 1)) + min;
                const limitedCount = Math.min(count, aiUsers.length);
                const shuffled = aiUsers.sort(() => 0.5 - Math.random());
                return shuffled.slice(0, limitedCount);
            }
        }
    }

    async generateAiEntry() {
        const prompt = this.aiTextarea.value.trim();
        const wordsLength = this.lengthSelect.value || this.aiEntryWordsLength;
        const selectedAiUserId = this.aiUserSelect.value;
        if (!prompt) return;

        try {
            const selectedAiUsers = await this.selectAiUsers(selectedAiUserId);
            if (!selectedAiUsers || selectedAiUsers.length === 0) {
                alert('Selected AI user not found');
                return;
            }

            for (const selectedAiUser of selectedAiUsers) {
                const payload = {
                    userId: selectedAiUser.id,
                    username: selectedAiUser.username,
                    gender: selectedAiUser.male ? 'male' : 'female',
                    prompt: prompt,
                    outputLength: wordsLength
                };

                const response = await fetch('https://private-diary-cloud.vercel.app/api/ai-insert', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(payload)
                });

                if (!response.ok) {
                    const err = await response.json().catch(() => ({}));
                    console.error('AI insert error', err);
                }
            }

            this.showToast(`AI prompt triggered for ${selectedAiUsers.length} user(s)`);
            this.hideAiForm();
        } catch (error) {
            console.error('Error fetching AI users:', error);
            this.showToast('Failed to generate AI prompt');
        }
    }

    async generateAiReply(prompt, starterUsername, starterEntryId, parentEntryId, poll = false) {
        if (!prompt) return;
        
        const wordCount = prompt.trim().split(/\s+/).length;
        if (wordCount < 5) return;

        try {
            let aiUserId = '626dcb47-2770-4c9c-9849-c4f6bbc9d521'; // Алексей perplexity
            let parentEntry = null;
            let contextEntry = null;

            // If parentEntryId is provided, fetch its ai_user user_id from diary_entries
            if (parentEntryId) {
                const { data: parentData } = await this.supabase
                    .from('diary_entries')
                    .select('user_id, text')
                    .eq('ai_entry', true)
                    .eq('id', parentEntryId)
                    .single();

                if (parentData?.user_id && parentData?.text) {
                    aiUserId = parentData .user_id;
                    parentEntry = parentData.text;
                }
            } else if (!poll) {
                // Get the last two entries ordered by created_at descending
                const { data: recentEntries, error: entriesError } = await this.supabase
                    .from('diary_entries')
                    .select('id, text, created_at, user_id')
                    .order('created_at', { ascending: false })
                    .limit(2);

                if (!entriesError && recentEntries && recentEntries.length >= 2) {
                    const lastEntry = recentEntries[0];
                    const penultimateEntry = recentEntries[1];

                    // Check if entries are more than 30 minutes apart
                    const lastTime = new Date(lastEntry.created_at).getTime();
                    const penultimateTime = new Date(penultimateEntry.created_at).getTime();
                    const timeDiffMinutes = (lastTime - penultimateTime) / (1000 * 60);

                    if (timeDiffMinutes < 30) {
                        contextEntry = penultimateEntry.text;
                    }
                }
            }

            const selectedAiUsers = await this.selectAiUsers(aiUserId);
            if (!selectedAiUsers || selectedAiUsers.length === 0) {
                return;
            }

            for (const selectedAiUser of selectedAiUsers) {
                const payload = {
                    userId: selectedAiUser.id,
                    username: selectedAiUser.username,
                    gender: selectedAiUser.male ? 'male' : 'female',
                    prompt: prompt,
                    outputLength: this.aiEntryWordsLength,
                    starterUsername: starterUsername,
                    starterEntryId: starterEntryId,
                    parentEntry: parentEntry,
                    contextEntry: contextEntry
                };

                const response = await fetch('https://private-diary-cloud.vercel.app/api/ai-reply', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(payload)
                });

                if (!response.ok) {
                    const err = await response.json().catch(() => ({}));
                    console.error('AI insert error', err);
                }
            }
        } catch (error) {
            console.error('Error fetching AI users:', error);
            this.showToast('Failed to generate AI reply');
        }
    }

    async voteAiPoll(prompt, pollId, options) {
        if (!prompt || !pollId || !options || !options.length) return;

        try {
            const selectedAiUsers = await this.selectAiUsers(null, true);
            if (!selectedAiUsers || selectedAiUsers.length === 0) {
                return;
            }

            for (const selectedAiUser of selectedAiUsers) {
                const payload = {
                    userId: selectedAiUser.id,
                    username: selectedAiUser.username,
                    prompt: prompt,
                    pollId: pollId,
                    options: options
                };

                const response = await fetch('https://private-diary-cloud.vercel.app/api/ai-vote', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(payload)
                });

                if (!response.ok) {
                    const err = await response.json().catch(() => ({}));
                    console.error('AI vote error', err);
                }
            }
        } catch (error) {
            console.error('Error AI poll voting:', error);
            this.showToast('Failed to generate AI vote');
        }
    }

    // Get all entries for a specific user
    async getUserEntries(userId, username, limit = 50, offset = 0) {

        try {
            // Fetch diary entries and polls using helper functions
            const [entriesData, pollsData] = await Promise.all([
                this._fetchDiaryEntries({
                    userId,
                    limit,
                    offset,
                    sort: 'desc'
                }),
                this._fetchPolls({ userId, limit, offset })
            ]);

            // Combine and format entries
            const userEntries = [];

            // Process diary entries
            entriesData?.forEach(entry => {
                userEntries.push(this._processDiaryEntry(entry, username));
            });

            // Process polls
            pollsData?.forEach(poll => {
                userEntries.push(this._processPoll(poll, username));
            });

            // Sort by creation date (newest first)
            userEntries.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

            // Load vote counts for polls using the helper
            const pollIds = pollsData?.map(poll => poll.id) || [];
            if (pollIds.length > 0) {
                await this._loadPollVoteCounts(pollIds, userEntries);
            }

            // Note: getUserEntries does NOT load user votes or like/dislike data
            return userEntries;
        } catch (error) {
            console.error('Error in getUserEntries:', error);
            return [];
        }
    }

    async refreshDay() {
        if (!this.selectedDate) return;

        this.showLoadingOverlay();
        try {
            // Fetch entries and polls for the selected date using helper functions
            const [entriesData, pollsData] = await Promise.all([
                this._fetchDiaryEntries({
                    date: this.selectedDate,
                    sort: 'asc'
                }),
                this._fetchPolls({ date: this.selectedDate })
            ]);

            // Clear and rebuild entries for this date
            this.entries[this.selectedDate] = [];

            // Process diary entries
            entriesData?.forEach(entry => {
                this.entries[this.selectedDate].push(this._processDiaryEntry(entry));
            });

            // Process polls
            pollsData?.forEach(poll => {
                this.entries[this.selectedDate].push(this._processPoll(poll));
            });

            // Load vote counts and user votes for polls
            const pollIds = pollsData?.map(poll => poll.id) || [];
            if (pollIds.length > 0) {
                await this._loadPollVoteCounts(pollIds);
                await this._loadUserVotesForPolls(pollIds);
            }

            // Load like/dislike data
            await this.loadLikeDislikeData();

            // Re-render
            this.renderEntries(this.selectedDate);
            this.renderCalendar(); // Update calendar to reflect any changes
        } finally {
            this.hideLoadingOverlay();
        }
    }

    truncateText(text, wordsLength = 8) {
        if (!text) return '';

        if (this.user) return text;
        
        const words = text.trim().split(/\s+/);
        
        if (words.length <= wordsLength) {
            return text;
        }
        
        // Get the words to display
        const displayWords = words.slice(0, wordsLength);
        
        // Create a span with fade-out effect on last 3 words
        const lastThreeWords = displayWords.slice(-3).join(' ');
        const beforeLastThree = displayWords.slice(0, -3).join(' ');
        
        // Return HTML with gradient fade on last 3 words
        return `${beforeLastThree}${beforeLastThree ? ' ' : ''}<span class="fade-out-text">${lastThreeWords}</span>`;
    }

    // Handle conversation back button click
    _handleConversationBack({ pushHistory = true } = {}) {
        const contactsListSection = document.getElementById('contactsListSection');
        const conversationSection = document.getElementById('conversationSection');
        const conversationMessages = document.getElementById('conversationMessages');
        
        if (contactsListSection) {
            contactsListSection.classList.remove('hidden');
        }
        if (conversationSection) {
            conversationSection.classList.add('hidden');
        }
        
        // Clean up scroll event listener
        if (this.conversationScrollHandler && conversationMessages) {
            conversationMessages.removeEventListener('scroll', this.conversationScrollHandler);
            this.conversationScrollHandler = null;
        }
        
        // Reset conversation state
        this.currentViewingUserId = null;
        this.currentViewingUsername = null;
        this.conversationMessages = [];
        this.conversationOldestDate = null;
        this.conversationOldestId = null;
        this.isLoadingMoreMessages = false;
        this.conversationHasMoreMessages = true;
        
        // Clear any pending reply quote
        this.hideConversationQuote();
        this.clearPendingPrivateMessageImage();
        this.imageUploadFlow = null;
        
        // Immediately sync SW state to avoid suppressing notifications after leaving conversation
        this.updateServiceWorkerConversationState(false, null).catch(err =>
            console.error('Failed to sync service worker conversation state:', err)
        );
        
        // Refresh the contacts list to update last message preview
        this.loadContactsList(true).catch(err => console.error('Failed to refresh contacts list:', err));

        if (pushHistory) this._pushNavState({ conversation: null });
    }

    truncateMessage(text, maxLength = 50) {
        if (!text) return '';
        if (text.length <= maxLength) {
            return text;
        }
        return text.substring(0, maxLength) + '...';
    }

    _getCurrentTabId() {
        const activePane = document.querySelector('.tab-pane.active');
        if (activePane?.id) return activePane.id;

        const activeBtn = document.querySelector('.main-tab.active');
        if (activeBtn?.dataset?.tab) return activeBtn.dataset.tab;

        return localStorage.getItem('selectedTab') || 'chatTab';
    }

    _isConversationVisible() {
        return !!(this.currentViewingUserId && this.conversationSection && !this.conversationSection.classList.contains('hidden'));
    }

    _getIconMenuMode() {
        const tabId = this._getCurrentTabId();
        if (tabId === 'contactsTab') return 'contacts';
        return this.isEntryFeedView ? 'feed' : 'calendar';
    }

    _setIconMenuButtonVisibility(visibleIds = [], hiddenIds = []) {
        const contactsTabBtn = this.contactsTabBtn || document.querySelector('.icon-menu-item[data-tab="contactsTab"]');
        const allButtons = {
            btnFeedView: this.btnFeedView,
            btnCalendarView: this.btnCalendarView,
            openCalendarBtn: this.openCalendarBtn,
            closeCalendarBtn: this.closeCalendarBtn,
            toggleSearch: this.toggleSearchBtn,
            contactsTabBtn
        };

        Object.keys(allButtons).forEach(key => {
            const btn = allButtons[key];
            if (!btn) return;

            if (visibleIds.includes(key)) {
                btn.classList.remove('hidden');
            } else if (hiddenIds.includes(key)) {
                btn.classList.add('hidden');
            }
        });
    }

    async _applyIconMenuMode(mode, { pushHistory = false, resetFeed = false } = {}) {
        const normalizedMode = ['feed', 'contacts', 'calendar'].includes(mode) ? mode : this._getIconMenuMode();

        if (normalizedMode === 'feed') {
            await this.switchTabById('chatTab', { pushHistory: false });
            this.entryFeed?.classList.remove('hidden');
            this.entriesSection?.classList.add('hidden');
            this.entryNavigation?.classList.add('hidden');
            this._setIconMenuButtonVisibility(
                ['btnCalendarView', 'toggleSearch', 'contactsTabBtn'],
                ['btnFeedView', 'openCalendarBtn', 'closeCalendarBtn']
            );
            this.isEntryFeedView = true;
            await this.showEntryFeedView({ reset: resetFeed });
        } else if (normalizedMode === 'contacts') {
            await this.switchTabById('contactsTab', { pushHistory: false });
            this._setIconMenuButtonVisibility(
                ['btnFeedView', 'btnCalendarView'],
                ['contactsTabBtn', 'toggleSearch', 'openCalendarBtn', 'closeCalendarBtn']
            );
            this.isEntryFeedView = false;
            this.hideEntryFeedView();
        } else {
            await this.switchTabById('chatTab', { pushHistory: false });
            this.entriesSection?.classList.remove('hidden');
            this.entryNavigation?.classList.remove('hidden');
            this.entryFeed?.classList.add('hidden');
            this.calendar?.classList.add('hidden');
            this._setIconMenuButtonVisibility(
                ['openCalendarBtn', 'contactsTabBtn', 'toggleSearch', 'btnFeedView'],
                ['btnCalendarView', 'closeCalendarBtn']
            );
            this.isEntryFeedView = false;
            this.hideEntryFeedView();
        }

        if (pushHistory) this._pushNavState({ iconMode: normalizedMode });
    }

    _buildNavState(overrides = {}) {
        return {
            __appNav: true,
            v: this._navStateVersion,
            tab: this._getCurrentTabId(),
            iconMode: this._getIconMenuMode(),
            selectedDate: this.selectedDate || null,
            conversation: this._isConversationVisible()
                ? {
                    userId: this.currentViewingUserId,
                    username: this.currentViewingUsername || null
                }
                : null,
            imageUrl: this.modalManager.isVisible('image') ? (this._activeImageUrl || this.modalImage?.src || null) : null,
            ...overrides
        };
    }

    _replaceNavState(overrides = {}) {
        history.replaceState(this._buildNavState(overrides), '', location.href);
    }

    _pushNavState(overrides = {}) {
        if (this._isApplyingHistoryState) return;
        history.pushState(this._buildNavState(overrides), '', location.href);
    }

    async _applyNavState(state) {
        // fallback if no valid app state
        const target = (state && state.__appNav) ? state : this._buildNavState({ conversation: null, imageUrl: null });

        this._isApplyingHistoryState = true;
        try {
            // 1) tab
            await this.switchTabById(target.tab || 'chatTab', { pushHistory: false });
            await this._applyIconMenuMode(target.iconMode || (target.tab === 'contactsTab' ? 'contacts' : 'calendar'), { pushHistory: false, resetFeed: false });

            // 2) conversation
            const shouldShowConversation = !!target.conversation?.userId;
            if (shouldShowConversation) {
                await this.switchToContactsTab({ pushHistory: false });
                await this.conversationManager.showPrivateConversation(
                    target.conversation.userId,
                    target.conversation.username || '?',
                    null,
                    { pushHistory: false }
                );
            } else {
                this._handleConversationBack({ pushHistory: false });
            }

            // 3) image modal
            if (target.imageUrl) {
                await this.imageManager.showImageModal(target.imageUrl, { pushHistory: false });
            } else if (this.modalManager.isVisible('image')) {
                this.modalManager.hide('image');
                this._activeImageUrl = null;
            }
        } finally {
            this._isApplyingHistoryState = false;
        }
    }

    initGlobalBackNavigation() {
        if (this._historyInitialized) return;
        this._historyInitialized = true;

        history.replaceState(this._buildNavState(), '', location.href);

        window.addEventListener('popstate', async (e) => {
            await this._applyNavState(e.state);
        });
    }

    requestBackNavigation() {
        history.back();
    }

    async switchTabById(tabId, { pushHistory = true } = {}) {
        const tabButtons = document.querySelectorAll('.main-tab');
        const tabPanes = document.querySelectorAll('.tab-pane');

        if (tabId === 'contactsTab' && (!this.user || this.user.is_anonymous === true)) {
            this.authManager.showSignIn();
            tabId = 'chatTab';
        }

        if (tabId === 'chatTab') this._handleConversationBack({ pushHistory: false });

        tabButtons.forEach(btn => btn.classList.toggle('hidden', btn.dataset.tab === tabId));
        tabPanes.forEach(pane => pane.classList.toggle('active', pane.id === tabId));

        localStorage.setItem('selectedTab', tabId);

        if (tabId === 'contactsTab') {
            this.toggleSearchBtn.classList.add('hidden');
            this.loadContactsList(true);
        } else if (tabId === 'chatTab') {
            this.updateServiceWorkerConversationState(false, null);
        }

        if (pushHistory) this._pushNavState({ tab: tabId });
    }

    async toggleEntryFeedView() {
        if (this.isEntryFeedView) {
            this.hideEntryFeedView();
            this.btnCalendarView.classList.add('hidden');
            this.btnFeedView.classList.remove('hidden');
            this.openCalendarBtn?.classList.remove('hidden');
        } else {
            this.btnCalendarView.classList.remove('hidden');
            this.btnFeedView.classList.add('hidden');
            await this.showEntryFeedView({ reset: true });
        }
    }

    /**
     * Handle icon menu button clicks with explicit visibility rules.
     * @param {'feed'|'contacts'|'calendar'} action - Which button was clicked.
     */
    async handleIconMenuClick(action) {
        await this._applyIconMenuMode(action, { pushHistory: true, resetFeed: action === 'feed' });
    }

    async showEntryFeedView({ reset = false } = {}) {
        this.isEntryFeedView = true;

        // this.toggleFeedBtn?.classList.add('active');

        this.calendar?.classList.add('hidden');
        this.openCalendarBtn?.classList.add('hidden');
        this.closeCalendarBtn?.classList.add('hidden');
        this.entriesSection?.classList.add('hidden');
        this.entryNavigation?.classList.add('hidden');
        this.entryFeed?.classList.remove('hidden');


        if (!this.entryFeedMessages) return;

        if (!this.entryFeedScrollHandler) {
            this.entryFeedScrollHandler = this.debounce(() => {
                if (!this.entryFeedMessages) return;
                if (this.entryFeedMessages.scrollTop <= 40) {
                    this.loadOlderEntryFeedEntries();
                }
            }, 200);

            this.entryFeedMessages.addEventListener('scroll', this.entryFeedScrollHandler, { passive: true });
        }


        if (reset || this.entryFeedEntries.length === 0) {
            this.resetEntryFeedState();
            this.entryFeedLoading = true;  // ← set before initial load too
            try {
                await this.loadEntryFeedEntries({ prepend: false });
            } finally {
                this.entryFeedLoading = false;
            }
        }
    }

    hideEntryFeedView() {
        this.isEntryFeedView = false;

        // this.toggleFeedBtn?.classList.remove('active');
        this.entryFeed?.classList.add('hidden');

        if (this.entryFeedMessages && this.entryFeedScrollHandler) {
            this.entryFeedMessages.removeEventListener('scroll', this.entryFeedScrollHandler);
            this.entryFeedScrollHandler = null;
        }

        if (this.selectedDate) {
            this.showEntries(this.selectedDate);
        }
    }

    resetEntryFeedState() {
        this.entryFeedEntries = [];
        this.entryFeedEntryIds = new Set();
        this.entryFeedOffset = 0;
        this.entryFeedHasMore = true;
        this.entryFeedLoading = false;

        if (this.entryFeedMessages) {
            this.entryFeedMessages.innerHTML = '';
        }
    }

    async loadOlderEntryFeedEntries() {
        if (!this.entryFeedHasMore || this.entryFeedLoading) return;
        this.entryFeedLoading = true;  // ← SET IMMEDIATELY, before any await
        
        try {
            await this.loadEntryFeedEntries({ prepend: true });
        } finally {
            this.entryFeedLoading = false;
        }
    }

    async loadEntryFeedEntries({ prepend = false } = {}) {
        if (!this.entryFeedHasMore) return;

        const container = this.entryFeedMessages;
        if (!container) return;

        if (!prepend && this.entryFeedEntries.length === 0) {
            container.innerHTML = `<div class="conversation-empty">
                <div class="typing-dots">
                    <span></span>
                    <span></span>
                    <span></span>
                </div>
            </div>`;
        }

        try {
            // Unified feed page (entries + polls) from one source
            const rawFeed = await this._fetchUnifiedFeed({
                limit: this.entryFeedLimit,
                offset: this.entryFeedOffset,
                sort: 'desc'
            });

            const safeFeed = rawFeed || [];

            // Advance one shared offset
            this.entryFeedOffset += this.entryFeedLimit;

            // Continue while current page is full
            this.entryFeedHasMore = safeFeed.length === this.entryFeedLimit;

            // Normalize unified items into app feed shape
            const normalizedFeed = safeFeed
                .filter(item => item?.id && item?.type)
                .map(item => {
                    if (item.type === 'entry') {
                        // ensure both parent key variants are supported
                        const entryWithParentAliases = {
                            ...item,
                            parent_poll_id: item.parent_poll_id || item.poll_entry_id || null
                        };
                        return this._processDiaryEntry(entryWithParentAliases, item.username || null);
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
                .filter(item => {
                    const key = `${item.type || 'entry'}:${item.id}`;
                    if (this.entryFeedEntryIds.has(key)) return false;
                    this.entryFeedEntryIds.add(key);
                    return true;
                });

            // --- Step 4: hydrate polls and load vote data ---
            const pollItems = normalizedFeed.filter(item => item.type === 'poll');
            const pollIds = pollItems.map(p => p.id);

            if (pollIds.length > 0) {
                const pollIdSet = new Set(pollIds);
                const pollDates = [...new Set(pollItems.map(p => p.date).filter(Boolean))];
                const detailedPollMap = new Map();

                // Fetch full poll payloads (with poll_options) for affected dates
                await Promise.all(
                    pollDates.map(async (pollDate) => {
                        const dayPolls = await this._fetchPolls({ date: pollDate });
                        (dayPolls || []).forEach(rawPoll => {
                            if (pollIdSet.has(rawPoll.id)) {
                                detailedPollMap.set(
                                    rawPoll.id,
                                    this._processPoll(rawPoll, rawPoll.username || null)
                                );
                            }
                        });
                    })
                );

                // Merge detailed poll data into normalized feed items
                normalizedFeed.forEach(item => {
                    if (item.type !== 'poll') return;
                    const fullPoll = detailedPollMap.get(item.id);
                    if (!fullPoll) return;

                    item.question = fullPoll.question;
                    item.options = fullPoll.options || [];
                    item.images = fullPoll.images || [];
                    item.image = fullPoll.image ?? null;
                    item.createdAt = fullPoll.createdAt || item.createdAt;
                    item.username = fullPoll.username || item.username;
                    item.user_id = fullPoll.user_id || item.user_id;
                    item.date = fullPoll.date || item.date;
                });

                // Load total votes per option
                await this._loadPollVoteCounts(pollIds, normalizedFeed);

                // Load current user vote per poll
                await this._loadUserVotesForPolls(pollIds, normalizedFeed);
            }
            // --- end Step 4 ---

            // Hydrate like/dislike state for entry items in this feed page
            const feedEntryIds = normalizedFeed
                .filter(item => item.type === 'entry' && item.id)
                .map(item => item.id);

            if (feedEntryIds.length > 0 && this.likeDislikeManager) {
                await this.loadLikeDislikeDataForEntries(feedEntryIds, normalizedFeed);
            }

            if (normalizedFeed.length === 0 && !this.entryFeedHasMore) {
                if (this.entryFeedEntries.length === 0) {
                    container.innerHTML = `
                        <div class="conversation-empty">
                            ${this.t('noEntries')}
                        </div>
                    `;
                }
                return;
            }

            // Render in chronological order (oldest -> newest)
            const chronologicalEntries = normalizedFeed.sort((a, b) => {
                return new Date(a.createdAt || 0) - new Date(b.createdAt || 0);
            });

            const prevKeys = new Set(
                (this.entryFeedEntries || []).map(e => this._feedKey(e.type, e.id))
            );

            const merged = prepend
                ? [...chronologicalEntries, ...this.entryFeedEntries]
                : [...this.entryFeedEntries, ...chronologicalEntries];

            this.entryFeedEntries = this._dedupeAndSortFeedEntries(merged);

            // Render only truly new keys to avoid duplicate DOM append
            const renderChunk = chronologicalEntries.filter(
                item => !prevKeys.has(this._feedKey(item.type, item.id))
            );

            if (renderChunk.length > 0) {
                this.renderEntryFeedEntries(renderChunk, { prepend });
            }

            if (!prepend) {
                requestAnimationFrame(() => {
                    container.scrollTo({
                        top: container.scrollHeight,
                        behavior: 'auto'
                    });
                });
            }
        } catch (error) {
            console.error('Failed to load entry feed:', error);
            this.showToast(this.t('errorLoadingEntries') || 'Failed to load entries');
        }
    }

    renderEntryFeedEntries(entries, { prepend = false } = {}) {
        const container = this.entryFeedMessages;
        if (!container) return;

        if (!prepend && container.querySelector('.conversation-empty')) {
            container.innerHTML = '';
        }

        const fragment = document.createDocumentFragment();

        const existingBoundaryDateKey = (() => {
            if (!container.children || container.children.length === 0) return null;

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

        entries.forEach(entry => {
            const entryDate = entry.createdAt ? new Date(entry.createdAt) : null;
            const dateKey = entryDate ? this.formatDateKey(entryDate) : (entry.date || '');

            if (dateKey && dateKey !== lastDateKey) {
                const dateHeader = document.createElement('div');
                dateHeader.className = 'conversation-date-header';
                dateHeader.dataset.date = dateKey;
                dateHeader.textContent = this.formatDate(dateKey);
                fragment.appendChild(dateHeader);
                lastDateKey = dateKey;
            }

            fragment.appendChild(this.createEntryFeedMessageElement(entry, dateKey));
        });

        if (prepend && container.firstChild) {
            const prevScrollTop = container.scrollTop;
            const prevScrollHeight = container.scrollHeight;

            container.insertBefore(fragment, container.firstChild);

            const newScrollHeight = container.scrollHeight;
            const heightDelta = newScrollHeight - prevScrollHeight;
            container.scrollTo({ top: prevScrollTop + heightDelta, behavior: 'auto' });
        } else {
            container.appendChild(fragment);
        }

        // Feed poll images: load only after DOM insertion
        entries.forEach(item => {
            if (item?.type === 'poll' && Array.isArray(item.images) && item.images.length > 0) {
                this.imageManager.loadEntryImages(item.id, item.images);
            }
        });

        // Initialize poll countdown timers for feed view
        this.updatePollCountdowns(entries, this.entryFeedMessages);
    }

    _prepareBackToFeedEntry(childEntryId) {
        if (!childEntryId || !this.entryFeedMessages) return;

        if (this._entryFeedReturnOnBackHandler) {
            window.removeEventListener('popstate', this._entryFeedReturnOnBackHandler);
            this._entryFeedReturnOnBackHandler = null;
        }

        const returnScrollTop = this.entryFeedMessages.scrollTop;

        this._entryFeedReturnOnBackHandler = async () => {
            try {
                if (!this.isEntryFeedView) {
                    await this.showEntryFeedView();
                }

                if (this.entryFeedMessages) {
                    this.entryFeedMessages.scrollTo({
                        top: returnScrollTop,
                        behavior: 'auto'
                    });
                }

                await this.focusEntryInFeed(childEntryId);
            } finally {
                this._entryFeedReturnOnBackHandler = null;
            }
        };

        history.pushState(this._buildNavState(), '', location.href);
        window.addEventListener('popstate', this._entryFeedReturnOnBackHandler, { once: true });
    }

    async focusEntryInFeed(entryId) {
        if (!entryId || !this.entryFeedMessages) return false;

        const focusExistingEntry = () => {
            const target = this.entryFeedMessages.querySelector(`.entry-feed-message[data-entry-id="${entryId}"]`);
            if (!target) return false;

            target.scrollIntoView({ behavior: 'smooth', block: 'center' });
            target.classList.add('highlight');
            setTimeout(() => target.classList.remove('highlight'), 2000);
            return true;
        };

        if (focusExistingEntry()) return true;

        while (this.entryFeedHasMore && !this.entryFeedLoading) {
            await this.loadOlderEntryFeedEntries();
            if (focusExistingEntry()) return true;
        }

        return focusExistingEntry();
    }

    createEntryFeedMessageElement(entry, dateKey = null) {
        // Render polls in feed using existing poll renderer
        if (entry?.type === 'poll') {
            const pollDate =
                entry.date ||
                dateKey ||
                (entry.createdAt ? this.formatDateKey(new Date(entry.createdAt)) : '');

            const pollEl = this.createPollElement(entry, pollDate);

            // Normalize feed hooks (used by focus/highlight/navigation helpers)
            pollEl.classList.add('entry-feed-message', 'entry-feed-poll-item');
            pollEl.dataset.entryId = entry.id || '';
            pollEl.dataset.date = pollDate || '';

            return pollEl;
        }

        const message = document.createElement('div');
        const isOwn = !!(this.user && entry.user_id === this.user.id);

        let longPressTimer = null;
        const startLongPress = (e) => {
            longPressTimer = setTimeout(() => {
                // Check authentication like in app.js
                if (!this.user || this.user.is_anonymous === true) {
                    return;
                }

                if (entry?.type === 'poll') {
                    this.showPollActionsModal(entry.id, entry.date, entry);
                } else {
                    this.showEntryActionsModal(entry.id, entry.date, entry);
                }
            }, 600);
        };

        const cancelLongPress = (e) => {
            if (longPressTimer) {
                clearTimeout(longPressTimer);
                longPressTimer = null;
            }
        };

        message.style.userSelect = 'none';
        message.style.webkitUserSelect = 'none';
        message.addEventListener('touchstart', startLongPress, { passive: true });
        message.addEventListener('touchend', cancelLongPress, { passive: false });
        message.addEventListener('touchmove', cancelLongPress, { passive: false });
        message.addEventListener('touchcancel', cancelLongPress, { passive: false });
        message.addEventListener('contextmenu', (e) => { e.preventDefault(); });
        message.addEventListener('selectstart', (e) => { e.preventDefault(); });
        message.addEventListener('mousedown', startLongPress);
        message.addEventListener('mouseup', cancelLongPress);
        message.addEventListener('mouseleave', cancelLongPress);

        // const navigateToEntry = () => {
        //     if (!entry?.date) return;

        //     const [year, month, day] = entry.date.split('-').map(Number);
        //     if ([year, month, day].some(Number.isNaN)) return;

        //     this.currentDate = new Date(year, month - 1, day);
        //     this.selectedDate = entry.date;

        //     this.hideEntryFeedView();

        //     this.loadEntriesForMonth(year, month - 1).then(() => {
        //         this.renderCalendar();
        //         this.showEntries(entry.date);
        //         this.entriesSection.classList.remove('hidden');
        //         this.scrollToEntry(entry.id);
        //     });
        // };

        message.className = `conversation-message entry-feed-message ${isOwn ? 'sent' : 'received'}`;
        message.dataset.entryId = entry.id || '';
        message.dataset.date = dateKey || entry.date || '';
        message.dataset.userVote = entry.userVote === true ? 'true' : entry.userVote === false ? 'false' : '';

        // Parent quote block (entry or poll)
        if (entry.parentEntry?.id || entry.parentPoll?.id) {
            const parentObject = entry.parentEntry || entry.parentPoll;

            const parentQuote = document.createElement('div');
            parentQuote.className = 'conversation-parent-quote';

            const quoteContent = document.createElement('div');
            quoteContent.className = 'conversation-parent-quote-content';

            if (parentObject.text && parentObject.text.trim()) {
                const textDiv = document.createElement('div');
                textDiv.className = 'conversation-parent-quote-text';
                textDiv.textContent = parentObject.text;
                quoteContent.appendChild(textDiv);
            }

            const parentImages = Array.isArray(parentObject.images) ? parentObject.images : [];
            if (parentImages.length > 0) {
                const imagesContainer = document.createElement('div');
                imagesContainer.className = 'conversation-parent-quote-images';

                parentImages.forEach(imgUrl => {
                    const proxiedUrl = VERCEL_URL + '/api/rpc/image?url=' + encodeURIComponent(imgUrl);

                    const imgWrapper = document.createElement('div');
                    imgWrapper.className = 'conversation-parent-quote-image-wrapper';

                    const img = document.createElement('img');
                    img.src = proxiedUrl;
                    img.className = 'conversation-parent-quote-thumbnail';
                    img.loading = 'lazy';

                    img.addEventListener('click', (e) => {
                        e.stopPropagation();
                        this.imageManager.showImageModal(proxiedUrl);
                    });

                    imgWrapper.appendChild(img);
                    imagesContainer.appendChild(imgWrapper);
                });

                quoteContent.appendChild(imagesContainer);
            }

            const authorDiv = document.createElement('div');
            authorDiv.className = 'conversation-parent-quote-author';
            authorDiv.textContent = `— ${parentObject.username || ''}`;
            quoteContent.appendChild(authorDiv);

            parentQuote.appendChild(quoteContent);

            parentQuote.addEventListener('click', async (e) => {
                e.stopPropagation();
                const parent = entry.parentEntry || entry.parentPoll;
                if (!parent?.id) return;

                this._prepareBackToFeedEntry(entry.id);

                const focused = await this.focusEntryInFeed(parent.id);
                if (!focused) {
                    this.showToast(this.t('noEntries'));
                }
            });

            message.appendChild(parentQuote);
        }

        // Author (clickable for other users)
        if (!isOwn && entry.username) {
            const author = document.createElement('div');
            author.className = 'conversation-message-author clickable-username';
            author.textContent = entry.username;

            author.addEventListener('click', async (e) => {
                e.stopPropagation();

                if (!this.user || this.user.is_anonymous === true) {
                    this.authManager.showSignIn();
                    return;
                }

                await this.switchToContactsTab();
                await new Promise(resolve => setTimeout(resolve, 100));
                await this.conversationManager.showPrivateConversation(
                    entry.user_id,
                    entry.username,
                    entry.avatar_url
                );
            });

            message.appendChild(author);
        }

        // Text (entry only in this branch)
        const messageText = entry.text;
        if (messageText) {
            const text = document.createElement('div');
            text.className = 'conversation-message-text entry-feed-message-text';

            const cleanText = String(messageText).replace(/\[\d+\]/g, '');
            text.innerHTML = this.truncateText(this.escapeHtml(cleanText), 40);

            message.appendChild(text);
        }

        // Images: supports both entry.images and poll.image fallback
        const feedImages = Array.isArray(entry.images)
            ? entry.images
            : (entry.image ? [entry.image] : []);

        if (feedImages.length > 0) {
            const images = document.createElement('div');
            images.className = 'conversation-image-wrapper entry-feed-images';

            feedImages.forEach(imageUrl => {
                const proxiedUrl = VERCEL_URL + '/api/rpc/image?url=' + encodeURIComponent(imageUrl);

                const img = document.createElement('img');
                img.className = 'conversation-image-thumbnail image-thumbnail';
                img.src = proxiedUrl;
                img.loading = 'lazy';
                img.alt = '';

                img.addEventListener('click', (e) => {
                    e.stopPropagation();
                    this.imageManager.showImageModal(proxiedUrl);
                });

                images.appendChild(img);
            });

            message.appendChild(images);
        }

        // Timestamp
        const time = document.createElement('div');
        time.className = 'conversation-message-time';

        if (entry.createdAt) {
            const createdAt = new Date(entry.createdAt);
            time.innerHTML = `<span class="time-to-left">${createdAt.toLocaleTimeString('ru-RU', {
                hour: '2-digit',
                minute: '2-digit',
                hour12: false,
                day: 'numeric',
                month: 'long'
            })}</span>`;
        }

        // Entry actions
        // const actionsDiv = document.createElement('div');
        // actionsDiv.className = 'entry-actions';

        const likeBtn = document.createElement('button');
        likeBtn.className = `btn-like ${entry.userVote === true ? 'active' : ''} ${(entry.likesCount || 0) > 0 && (entry.userVote !== true) ? 'filled' : ''}`;
        likeBtn.setAttribute('data-entry-id', entry.id);
        likeBtn.setAttribute('title', this.t('like'));
        likeBtn.innerHTML = `<i class="bi bi-hand-thumbs-up${entry.userVote === true ? '-fill' : ''}"></i> <span class="count">${entry.likesCount || 0}</span>`;

        const dislikeBtn = document.createElement('button');
        dislikeBtn.className = `btn-dislike ${entry.userVote === false ? 'active' : ''} ${(entry.dislikesCount || 0) > 0 && (entry.userVote !== false) ? 'filled' : ''}`;
        dislikeBtn.setAttribute('data-entry-id', entry.id);
        dislikeBtn.setAttribute('title', this.t('dislike'));
        dislikeBtn.innerHTML = `<i class="bi bi-hand-thumbs-down${entry.userVote === false ? '-fill' : ''}"></i> <span class="count">${entry.dislikesCount || 0}</span>`;

        time.appendChild(likeBtn);
        time.appendChild(dislikeBtn);

        const menuBtn = document.createElement('button');
        menuBtn.className = 'menu-btn';
        menuBtn.setAttribute('data-entry-id', entry.id);
        menuBtn.setAttribute('data-date', entry.date);
        menuBtn.title = this.t('entryOptions');
        menuBtn.innerHTML = '<i class="bi bi-three-dots-vertical"></i>';

        time.appendChild(menuBtn);
        message.appendChild(time);

        // Open source day/entry when tapping message body (but not inner controls)
        // message.addEventListener('click', (e) => {
        //     if (e.target.closest('.clickable-username')) return;
        //     if (e.target.closest('.conversation-parent-quote')) return;
        //     if (e.target.closest('.image-thumbnail')) return;
        //     navigateToEntry();
        // });

        return message;
    }

    _feedKey(type, id) {
        return `${type || 'entry'}:${id}`;
    }

    _mergeEntrySnapshot(prevItem, nextItem) {
        if (!prevItem) return nextItem;
        if (!nextItem) return prevItem;

        const merged = { ...prevItem, ...nextItem };
        const type = nextItem.type || prevItem.type || 'entry';

        if (type === 'poll') {
            const prevOptions = Array.isArray(prevItem.options) ? prevItem.options : [];
            const nextOptions = Array.isArray(nextItem.options) ? nextItem.options : [];

            // Prevent losing hydrated options when incoming payload is partial (options: [])
            if (nextOptions.length === 0 && prevOptions.length > 0) {
                merged.options = prevOptions;
            }

            const prevImages = Array.isArray(prevItem.images) ? prevItem.images : [];
            const nextImages = Array.isArray(nextItem.images) ? nextItem.images : [];
            if (nextImages.length === 0 && prevImages.length > 0) {
                merged.images = prevImages;
                if (!merged.image && prevItem.image) merged.image = prevItem.image;
            }

            if ((!nextItem.question || !String(nextItem.question).trim()) && prevItem.question) {
                merged.question = prevItem.question;
            }
        }

        return merged;
    }

    _dedupeAndSortFeedEntries(entries = []) {
        const byKey = new Map();

        for (const item of entries) {
            if (!item?.id) continue;
            const key = this._feedKey(item.type, item.id);
            const prev = byKey.get(key);
            byKey.set(key, prev ? this._mergeEntrySnapshot(prev, item) : item);
        }

        const deduped = Array.from(byKey.values()).sort(
            (a, b) => new Date(a.createdAt || 0) - new Date(b.createdAt || 0)
        );

        this.entryFeedEntryIds = new Set(
            deduped.map(item => this._feedKey(item.type, item.id))
        );

        return deduped;
    }

    _upsertEntryInDateCache(entry, dateHint = null) {
        const dateKey = dateHint || entry?.date;
        if (!dateKey || !entry?.id) return;

        if (!this.entries[dateKey]) this.entries[dateKey] = [];
        const arr = this.entries[dateKey];
        const idx = arr.findIndex(e => e.id === entry.id && (e.type || 'entry') === (entry.type || 'entry'));

        if (idx >= 0) arr[idx] = this._mergeEntrySnapshot(arr[idx], entry);
        else arr.push(entry);

        arr.sort((a, b) => new Date(a.createdAt || 0) - new Date(b.createdAt || 0));
    }

    _removeEntryFromDateCache(entryId) {
        for (const dateKey of Object.keys(this.entries || {})) {
            this.entries[dateKey] = (this.entries[dateKey] || []).filter(e => e.id !== entryId);
            if (this.entries[dateKey].length === 0) delete this.entries[dateKey];
        }
    }

    upsertFeedItem(item) {
        if (!item?.id) return;

        const key = this._feedKey(item.type, item.id);
        const existing = (this.entryFeedEntries || []).filter(
            e => this._feedKey(e.type, e.id) === key
        );

        const mergedExisting = existing.reduce(
            (acc, e) => this._mergeEntrySnapshot(acc, e),
            null
        );

        const mergedItem = this._mergeEntrySnapshot(mergedExisting, item);

        this.entryFeedEntries = (this.entryFeedEntries || []).filter(
            e => this._feedKey(e.type, e.id) !== key
        );

        this.entryFeedEntries.push(mergedItem);
        this.entryFeedEntries = this._dedupeAndSortFeedEntries(this.entryFeedEntries);
    }

    removeFeedItem(entryId) {
        this.entryFeedEntries = (this.entryFeedEntries || []).filter(e => e.id !== entryId);
        this.entryFeedEntryIds?.delete(this._feedKey('entry', entryId));
        this.entryFeedEntryIds?.delete(this._feedKey('poll', entryId));
    }

    renderEntryFeedFromState({ preserveScroll = true } = {}) {
        const container = this.entryFeedMessages;
        if (!container) return;

        const prevBottomOffset = preserveScroll
            ? (container.scrollHeight - container.scrollTop)
            : null;

        container.innerHTML = '';

        if (!this.entryFeedEntries || this.entryFeedEntries.length === 0) {
            container.innerHTML = `<div class="conversation-empty">${this.t('noEntries')}</div>`;
            return;
        }

        this.renderEntryFeedEntries([...this.entryFeedEntries], { prepend: false });

        if (preserveScroll && prevBottomOffset !== null) {
            requestAnimationFrame(() => {
                container.scrollTop = Math.max(0, container.scrollHeight - prevBottomOffset);
            });
        }
    }

    async hydratePollForRealtime(pollId, pollDate) {
        const dayPolls = await this._fetchPolls({ date: pollDate });
        const raw = (dayPolls || []).find(p => p.id === pollId);
        if (!raw) return null;

        const poll = this._processPoll(raw, raw.username || null);
        await this._loadPollVoteCounts([poll.id], [poll]);
        await this._loadUserVotesForPolls([poll.id], [poll]);
        return poll;
    }

    _markRecentLocalFeedMutation(type, id) {
        if (!id) return;
        const key = this._feedKey(type, id);
        this._recentLocalFeedMutations.set(key, Date.now());

        // cleanup old marks
        const cutoff = Date.now() - 5000;
        for (const [k, ts] of this._recentLocalFeedMutations.entries()) {
            if (ts < cutoff) this._recentLocalFeedMutations.delete(k);
        }
    }

    _isRecentLocalFeedMutation(type, id, ttlMs = 4000) {
        const key = this._feedKey(type, id);
        const ts = this._recentLocalFeedMutations.get(key);
        return !!ts && (Date.now() - ts) <= ttlMs;
    }
    
    _findCachedFeedOrDateItemById(itemId, typeHint = null) {
        if (!itemId) return null;

        const feedMatch = (this.entryFeedEntries || []).find(item =>
            item?.id === itemId && (!typeHint || (item.type || 'entry') === typeHint)
        );
        if (feedMatch) return feedMatch;

        for (const dateKey of Object.keys(this.entries || {})) {
            const dayItems = this.entries?.[dateKey] || [];
            const found = dayItems.find(item =>
                item?.id === itemId && (!typeHint || (item.type || 'entry') === typeHint)
            );
            if (found) return found;
        }

        return null;
    }

    _resolveEntryParentRefs(rawEntry = {}) {
        const normalized = { ...rawEntry };

        if (!normalized.parent_entry && normalized.parent_entry_id) {
            const parent = this._findCachedFeedOrDateItemById(normalized.parent_entry_id, 'entry');
            if (parent) {
                normalized.parent_entry = {
                    id: parent.id,
                    username: parent.username || null,
                    created_at: parent.createdAt || parent.created_at || null,
                    text: parent.text || null,
                    images: Array.isArray(parent.images) ? parent.images : []
                };
            }
        }

        if (!normalized.parent_poll && normalized.parent_poll_id) {
            const parent = this._findCachedFeedOrDateItemById(normalized.parent_poll_id, 'poll');
            if (parent) {
                normalized.parent_poll = {
                    id: parent.id,
                    username: parent.username || null,
                    created_at: parent.createdAt || parent.created_at || null,
                    question: parent.question || parent.text || null,
                    images: Array.isArray(parent.images) ? parent.images : (parent.image ? [parent.image] : [])
                };
            }
        }

        return normalized;
    }
}

// Initialize app
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => new DiaryApp());
} else {
    new DiaryApp();
}
