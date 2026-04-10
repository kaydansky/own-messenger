// Modal manager to handle show/hide for all modals consistently
class ModalManager {
    constructor() {
        this.modals = new Map();
    }

    // Register a modal with optional setup and cleanup callbacks
    register(name, elementId, setupFn = null, cleanupFn = null) {
        this.modals.set(name, { elementId, setupFn, cleanupFn });
    }

    // Show a modal, optionally executing setup callback
    show(name) {
        const modal = this.modals.get(name);
        if (!modal) {
            console.warn(`Modal "${name}" not registered`);
            return;
        }
        const element = document.getElementById(modal.elementId);
        if (element) {
            element.classList.add('show');
            if (modal.setupFn) modal.setupFn();
        }
    }

    // Hide a modal, optionally executing cleanup callback
    hide(name) {
        const modal = this.modals.get(name);
        if (!modal) {
            console.warn(`Modal "${name}" not registered`);
            return;
        }
        const element = document.getElementById(modal.elementId);
        if (element) {
            element.classList.remove('show');
            if (modal.cleanupFn) modal.cleanupFn();
        }
    }

    // Toggle modal visibility
    toggle(name) {
        const modal = this.modals.get(name);
        if (!modal) return;
        const element = document.getElementById(modal.elementId);
        if (element) {
            element.classList.toggle('show');
            if (element.classList.contains('show') && modal.setupFn) {
                modal.setupFn();
            } else if (!element.classList.contains('show') && modal.cleanupFn) {
                modal.cleanupFn();
            }
        }
    }

    // Check if modal is visible
    isVisible(name) {
        const modal = this.modals.get(name);
        if (!modal) return false;
        const element = document.getElementById(modal.elementId);
        return element ? element.classList.contains('show') : false;
    }
}

class LikeDislikeManager {
    constructor(supabaseClient) {
        this.supabase = supabaseClient;
    }

    async vote(entryId, isLike) {
        const { data: { session } } = await this.supabase.auth.getSession();
        if (!session) {
            throw new Error('Authorization required');
        }

        const { error } = await this.supabase
            .from('likes_dislikes')
            .upsert({
                entry_id: entryId,
                user_id: session.user.id,
                is_like: isLike
            }, {
                onConflict: 'entry_id, user_id'
            });

        if (error) throw error;
    }

    async removeVote(entryId) {
        const { data: { session } } = await this.supabase.auth.getSession();
        if (!session) return;

        const { error } = await this.supabase
            .from('likes_dislikes')
            .delete()
            .match({ entry_id: entryId, user_id: session.user.id });

        if (error) console.error('Error removing vote:', error);
    }

    async getCounts(entryIds) {
        if (!entryIds || !entryIds.length) return [];

        const { data, error } = await this.supabase
            .rpc('get_like_dislike_counts', { entry_ids: entryIds });

        if (error) {
            console.error('Error fetching counters:', error);
            return [];
        }

        return data || [];
    }

    async getUserStatus(entryIds) {
        const { data: { session } } = await this.supabase.auth.getSession();
        if (!session || !entryIds || !entryIds.length) return [];

        const { data, error } = await this.supabase
            .rpc('get_user_like_dislike_status', { entry_ids: entryIds });

        if (error) {
            console.error('Error fetching user status:', error);
            return [];
        }

        return data || [];
    }

    async toggleVote(entryId, currentStatus, isLike) {
        if (currentStatus === isLike) {
            await this.removeVote(entryId);
            return null;
        }

        await this.vote(entryId, isLike);
        return isLike;
    }
}

class DiaryApp {
    constructor() {
        this.supabase = null;
        this.currentDate = new Date();
        this.selectedDate = this.formatDateKey(new Date());
        this.modalManager = new ModalManager();
        this.likeDislikeManager = null;
        this.entries = {};
        this.editingEntryId = null;
        this.originalText = '';
        this.autoSaveEntryId = null;
        this._monthCache = new Map();
        this._imgObserver = null;
        this.currentLanguage = this.initLanguage();
        this.user = null;
        this.isAuthMode = true;
        this.searchQuery = '';
        this.isNotificationsEnabled = false;
        this.broadcastChannel = null; // Track the broadcast channel
        this.parentEntry = null; // To hold parent entry data when replying
        this.currentEntryIsPrivate = false; // Whether the current entry action is for a private message
        this.currentPrivateMessageContactId = null; // Contact user ID for private message actions
        this.quoteMaxLength = 100; // Max length for quoted text
        this.aiEntryWordsLength = 100; // Avoid vanishing text in AI
        this.aiRandomUsersNumberMin = 2; // Min number of random users to retrieve
        this.aiRandomUsersNumberMax = 6; // Max number of random users to retrieve
        
        this.cachedUsers = null; // Cache for users list
        this.contactsLoaded = false; // Whether contacts list has been loaded
        
        this._conversationBackHandler = null; // Handler for conversation back button
        this._conversationDelegationHandler = null; // Handler for event delegation
        
        // Conversation lazy loading state
        this.conversationMessages = []; // All loaded messages for current conversation
        this.conversationOldestDate = null; // Date of oldest loaded message for pagination
        this.conversationOldestId = null; // ID of oldest loaded message for exact cursor
        this.isLoadingMoreMessages = false; // Flag to prevent multiple simultaneous loads
        this.conversationHasMoreMessages = true; // Whether there might be more older messages to load
        this.conversationScrollHandler = null; // Scroll event listener for lazy loading
        
        this.initServiceWorker();
        this.initElements();
        this.registerModals();
        this.initAuth();
    }

    initServiceWorker() {
        if ('serviceWorker' in navigator) {
            navigator.serviceWorker.register('service-worker.js')
                .then(registration => {
                    registration.addEventListener('updatefound', () => {
                        const newWorker = registration.installing;
                        newWorker.addEventListener('statechange', () => {
                            if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
                                newWorker.postMessage({ type: 'SKIP_WAITING' });
                            }
                        });
                    });
                })
                .then(console.log('Service worker registered'))
                .catch(err => console.error('Service worker registration failed:', err));

            navigator.serviceWorker.addEventListener('controllerchange', () => {
                // New SW is controlling the page; reload once to use fresh files
                window.location.reload();
            });
        }
    }

    // Initialize language from localStorage or browser
    initLanguage() {
        const saved = localStorage.getItem('language');
        if (saved && translations[saved]) return saved;
        
        const browserLang = navigator.language.split('-')[0];
        return translations[browserLang] ? browserLang : 'en';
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
        const tabPanes = document.querySelectorAll('.tab-pane');

        const switchTab = (tabId) => {
            // Deny access to contacts tab for not authenticated users
            if (tabId === 'contactsTab' && (!this.user || this.user.is_anonymous === true)) {
                // Show alert and switch to chat tab instead
                alert(this.t('signInToViewContacts'));
                tabId = 'chatTab';
            }
            // Update active button
            tabButtons.forEach(btn => {
                if (btn.dataset.tab === tabId) {
                    btn.classList.add('active');
                } else {
                    btn.classList.remove('active');
                }
            });
            // Show active pane
            tabPanes.forEach(pane => {
                if (pane.id === tabId) {
                    pane.classList.add('active');
                } else {
                    pane.classList.remove('active');
                }
            });
            // Save selected tab to localStorage
            localStorage.setItem('selectedTab', tabId);
            // Load data for specific tabs
            if (tabId === 'contactsTab') {
                this.loadContactsList();
            }
        };

        // Load saved tab from localStorage
        const savedTab = localStorage.getItem('selectedTab');
        if (savedTab && document.getElementById(savedTab)) {
            // Switch to saved tab
            switchTab(savedTab);
        } else {
            // Default to first tab if none saved
            const firstTab = tabButtons[0]?.dataset.tab;
            if (firstTab) {
                switchTab(firstTab);
            }
        }

        tabButtons.forEach(btn => {
            btn.addEventListener('click', () => {
                const tabId = btn.dataset.tab;
                switchTab(tabId);
            });
        });
    }

    // Initialize authentication
    async initAuth() {
        if (window.supabase?.createClient) {
            this.supabase = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
        }
        
        if (!this.supabase) {
            console.error('Supabase failed to initialize');
            return;
        }

        this.likeDislikeManager = new LikeDislikeManager(this.supabase);

        const { data: { session } } = await this.supabase.auth.getSession();
        this.user = session?.user || null;
        
        this.supabase.auth.onAuthStateChange(async (event, session) => {
            if (event === 'PASSWORD_RECOVERY') {
                this.user = session.user;
                this.cachedUsers = null; // Invalidate user cache
                this.showUpdatePasswordModal();
            } else if (event === 'SIGNED_IN') {
                this.user = session.user;
                this.cachedUsers = null; // Invalidate user cache
                document.getElementById('authContainer').classList.add('hidden');
                document.getElementById('mainContainer').classList.remove('hidden');
                this.updateAuthUI();
                // await this.broadcast();
                
                // Re-render entries when user signs in to update UI
                if (this.selectedDate) {
                    this.renderEntries(this.selectedDate);
                }
            } else if (event === 'SIGNED_OUT') {
                this.user = null;
                this.cachedUsers = null; // Invalidate user cache
                // Clean up broadcast channel when user signs out
                if (this.broadcastChannel) {
                    this.supabase.removeChannel(this.broadcastChannel);
                    this.broadcastChannel = null;
                }
                this.updateAuthUI();
            }
        });

        // If URL has query parameter 'register', show sign-in form (with sign-up tab)
        const urlParams = new URLSearchParams(window.location.search);
        if (urlParams.has('register')) {
            this.showSignIn();
        } else {
            this.showMainApp();
        }
        // await this.broadcast();
        await this.init();
    }

    async broadcast() {
        if (!this.user || this.user.is_anonymous === true) return;

        // Skip if channel already exists
        if (this.broadcastChannel) return;

        // Create a new channel with proper configuration for database changes
        this.broadcastChannel = this.supabase.channel('diary:entries', {config: { private: true }})
            .on('postgres_changes', {
                event: 'INSERT',
                schema: 'public',
                table: 'diary_entries'
            }, (payload) => {
                const data = payload.new;
                if (this.user.id === data.user_id) return;
                
                // Check if entry is scheduled for the future
                if (data.fire_time && new Date(data.fire_time) > new Date()) return;

                // Update UI: prepend or append new entry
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
                
                // Ensure entries array exists for the date
                if (!this.entries[data.date]) {
                    this.entries[data.date] = [];
                }
                
                this.entries[data.date].push(newEntry);
                this.showEntries(this.selectedDate);
            })
            .on('postgres_changes', {
                event: 'DELETE',
                schema: 'public',
                table: 'diary_entries'
            }, (payload) => {
                const data = payload.old;
                const deletedId = data.id;
                
                // Remove from entries array for that date
                this.entries[this.selectedDate] = this.entries[this.selectedDate].filter(e => e.id !== deletedId);
                this.showEntries(this.selectedDate);
            })
            .subscribe((status) => {
                if (status === 'SUBSCRIBED') {
                    console.log('Subscribed to diary realtime channel');
                } else {
                    console.log('Channel status:', status);
                }
            });
    }

    // Update auth UI
    async updateAuthUI() {
        const signInBtn = document.getElementById('signInBtn');
        const signOutBtn = document.getElementById('signOutBtn');
        const accountBtn = document.getElementById('accountBtn');
        const notificationsBtn = document.getElementById('notificationsBtn');
        const addEntryBtn = document.getElementById('addEntryBtn');
        const addPollBtn = document.getElementById('addPollBtn');
        const addImageBtn = document.getElementById('addImageBtn');
        const peopleBtn = document.getElementById('peopleBtn');
        const aiBtn = document.getElementById('aiBtn');

        if (this.user && (this.user.email === 'kaydansky@gmail.com' || this.user.email === 'info@kaydansky.ru')) {
            if (aiBtn) aiBtn.style.display = 'block';
        } else {
            if (aiBtn) aiBtn.style.display = 'none';
        }
        
        if (this.user && this.user.is_anonymous === false) {
            if (signInBtn) signInBtn.style.display = 'none';
            if (footerText) footerText.style.display = 'none';
            if (signOutBtn) signOutBtn.style.display = 'block';
            if (accountBtn) accountBtn.style.display = 'block';
            if (peopleBtn) peopleBtn.style.display = 'block';
            if (notificationsBtn) notificationsBtn.style.display = 'block';
            if (addEntryBtn) addEntryBtn.style.display = 'flex';
            if (addPollBtn) addPollBtn.style.display = 'flex';
            if (addImageBtn) addImageBtn.style.display = 'flex';
            
            if (notificationsBtn) await this.updateNotificationButtonState();
            
            let username = this.user.user_metadata?.username;
            if (!username) {
                const { data } = await this.supabase
                    .from('diary_entries')
                    .select('username')
                    .eq('user_id', this.user.id)
                    .limit(1)
                    .single();
                username = data?.username || 'User';
            }
            
            if (accountBtn) {
                const accountSpan = accountBtn.querySelector('span');
                if (accountSpan) accountSpan.textContent = `${this.t('account')} | ${username}`;
            }
        } else {
            if (signInBtn) signInBtn.style.display = 'block';
            if (footerText) footerText.style.display = 'block';
            if (signOutBtn) signOutBtn.style.display = 'none';
            if (accountBtn) accountBtn.style.display = 'none';
            if (peopleBtn) peopleBtn.style.display = 'none';
            if (notificationsBtn) notificationsBtn.style.display = 'none';
            if (addEntryBtn) addEntryBtn.style.display = 'none';
            if (addImageBtn) addImageBtn.style.display = 'none';
            if (addPollBtn) addPollBtn.style.display = 'none';
        }

        this.toggleAddPollBtn();
    }

    // Show authentication form
    showAuthForm() {
        document.getElementById('authContainer').classList.remove('hidden');
        document.querySelector('.auth-card:first-child').classList.remove('hidden');
        document.getElementById('confirmationCard').classList.add('hidden');
        this.initAuthEventListeners();
        
        // If URL has query parameter 'register', activate sign-up tab
        const urlParams = new URLSearchParams(window.location.search);
        if (urlParams.has('register')) {
            const signupTab = document.getElementById('signupTab');
            const authSubmit = document.getElementById('authSubmit');
            if (signupTab) {
                signupTab.click();
                signupTab.classList.add('active');
                // Wait for DOM update before changing textContent
                setTimeout(() => {
                    authSubmit.textContent = this.t('signUp');
                }, 0);
            }
        }
    }

    // Show confirmation
    showConfirmation() {
        document.querySelector('.auth-card:first-child').classList.add('hidden');
        document.getElementById('confirmationCard').classList.remove('hidden');
        
        document.getElementById('backToLoginBtn').addEventListener('click', () => {
            this.showAuthForm();
            document.getElementById('loginTab').click();
        }, { once: true });
    }

    // Show main app
    showMainApp() {
        document.getElementById('authContainer').classList.add('hidden');
        document.getElementById('mainContainer').classList.remove('hidden');
        this.isAuthMode = false;
        this.updateAuthUI();
    }

    // Initialize auth event listeners
    initAuthEventListeners() {
        const loginTab = document.getElementById('loginTab');
        const signupTab = document.getElementById('signupTab');
        const authForm = document.getElementById('authForm');
        const authSubmit = document.getElementById('authSubmit');
        const usernameInput = document.getElementById('authUsername');
        const passwordRepeat = document.getElementById('authPasswordRepeat');
        const togglePassword = document.getElementById('togglePassword');
        const togglePasswordRepeat = document.getElementById('togglePasswordRepeat');
        const authPassword = document.getElementById('authPassword');

        // Set up password reset link
        const forgotPasswordLink = document.getElementById('forgotPasswordLink');
        if (forgotPasswordLink) {
            forgotPasswordLink.addEventListener('click', () => this.showResetPasswordModal());
        }

        togglePassword.addEventListener('click', () => {
            const type = authPassword.type === 'password' ? 'text' : 'password';
            authPassword.type = type;
            togglePassword.querySelector('i').className = type === 'password' ? 'bi bi-eye' : 'bi bi-eye-slash';
        });

        togglePasswordRepeat.addEventListener('click', () => {
            const type = passwordRepeat.type === 'password' ? 'text' : 'password';
            passwordRepeat.type = type;
            togglePasswordRepeat.querySelector('i').className = type === 'password' ? 'bi bi-eye' : 'bi bi-eye-slash';
        });

        loginTab.addEventListener('click', () => {
            loginTab.classList.add('active');
            signupTab.classList.remove('active');
            authSubmit.textContent = this.t('signIn');
            // usernameInput.removeAttribute('required');
            passwordRepeat.removeAttribute('required');
            // usernameInput.classList.add('hidden');
            passwordRepeat.parentElement.classList.add('hidden');
        });

        signupTab.addEventListener('click', () => {
            signupTab.classList.add('active');
            loginTab.classList.remove('active');
            authSubmit.textContent = this.t('signUp');
            usernameInput.classList.remove('hidden');
            usernameInput.setAttribute('required', '');
            passwordRepeat.parentElement.classList.remove('hidden');
            passwordRepeat.setAttribute('required', '');
        });

        authForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            const oldUsers = ['kaydansky@gmail.com', 'info@kaydansky.ru', 'sidorin73@yandex.ru'];
            // const email = document.getElementById('authEmail').value;
            const password = document.getElementById('authPassword').value;
            const username = usernameInput.value.trim();
            const email = oldUsers.includes(username) ? username : this.compileEmailFromUsername(username);

            const isLogin = loginTab.classList.contains('active');

            if (!isLogin) {
                const passwordRepeatValue = passwordRepeat.value;
                if (password !== passwordRepeatValue) {
                    this.showAuthError(this.t('passwordsDoNotMatch'));
                    return;
                }
                if (!/^[a-zA-Zа-яА-Я0-9 ]+$/.test(username) || username.length < 3) {
                    this.showAuthError(this.t('usernameInvalid'));
                    return;
                }
                if (username.length > 20) {
                    this.showAuthError(this.t('usernameTooLong'));
                    return;
                }
            }

            try {
                if (isLogin) {
                    await this.signIn(email, password);
                } else {
                    await this.signUp(email, password, username);
                }
                this.hideAuthError();
            } catch (error) {
                this.showAuthError(error.message);
            }
        });
    }

    compileEmailFromUsername(username) {
        // DJB2 hash function
        let hash = 5381;
        const str = username.toLowerCase();
        for (let i = 0; i < str.length; i++) {
            hash = (hash * 33) ^ str.charCodeAt(i);
        }
        const hashHex = (hash >>> 0).toString(16);
        return `${hashHex}@snt-tishinka.ru`;
    }

    // Sign in user
    async signIn(email, password) {
        const { error } = await this.supabase.auth.signInWithPassword({ email, password });
        if (error) throw error;
    }

    // Sign up user
    async signUp(email, password, username) {
        const { data: existingUsers } = await this.supabase
            .from('diary_entries')
            .select('username')
            .ilike('username', username)
            .limit(1);
        
        if (existingUsers && existingUsers.length > 0) {
            throw new Error(this.t('usernameTaken'));
        }
        
        const { data, error } = await this.supabase.auth.signUp({
            email,
            password,
            options: {
                data: {
                    username: username
                }
            }
        });
        if (error) throw error;
        location.href = '/';
        // this.showConfirmation();
    }

    // Sign in
    showSignIn() {
        document.getElementById('mainContainer').classList.add('hidden');
        this.showAuthForm();
    }

    // Sign out user
    async signOut() {
        try {
            await this.supabase.auth.signOut();
        } catch (error) {
            // Force local logout on session errors
            if (error.code === 'session_not_found') {
                localStorage.removeItem('supabase.auth.token');
                sessionStorage.clear();
            } else {
                console.error('Logout error:', error);
            }
        }
        // Always clear local state and update UI
        this.user = null;
        this.updateAuthUI();
        document.getElementById('authContainer').classList.remove('hidden');
        document.getElementById('mainContainer').classList.add('hidden');
        this.hideHeaderMenu();
        this.showToast(this.t('loggedOut'));
    }

    // Show auth error
    showAuthError(message) {
        const errorEl = document.getElementById('authError');
        errorEl.textContent = message;
        errorEl.classList.remove('hidden');
    }

    // Hide auth error
    hideAuthError() {
        document.getElementById('authError').classList.add('hidden');
    }

    // Initialize app after authentication
    async init() {
        this.initTheme();
        this.initEventListeners();
        
        // Check for navigation target from localStorage (e.g., from quote click)
        this.checkNavigationTarget();
        
        // Find most recent entry date from both diary entries and polls
        if (!this.user || this.user.is_anonymous === true) {
            const [recentEntry, recentPoll] = await Promise.all([
                this.supabase
                    .from('diary_entries')
                    .select('date')
                    .or(`fire_time.is.null,fire_time.lte.now`)
                    .order('date', { ascending: false })
                    .limit(1)
                    .single(),
                this.supabase
                    .from('polls')
                    .select('date')
                    .order('date', { ascending: false })
                    .limit(1)
                    .single()
            ]);
            
            // Determine the most recent date between entries and polls
            let mostRecentDate = null;
            
            if (recentEntry?.data?.date && recentPoll?.data?.date) {
                // Both exist, choose the more recent one
                mostRecentDate = recentEntry.data.date > recentPoll.data.date ? recentEntry.data.date : recentPoll.data.date;
            } else if (recentEntry?.data?.date) {
                // Only entry exists
                mostRecentDate = recentEntry.data.date;
            } else if (recentPoll?.data?.date) {
                // Only poll exists
                mostRecentDate = recentPoll.data.date;
            }
            
            if (mostRecentDate) {
                const [year, month] = mostRecentDate.split('-').map(Number);
                this.currentDate = new Date(year, month - 1, 1);
                this.selectedDate = mostRecentDate;
            } else {
                this.selectedDate = this.formatDateKey(new Date());
            }
        }
        
        await this.loadEntriesForMonth(this.currentDate.getFullYear(), this.currentDate.getMonth());
        this.updateUI();
        
        if (this.user) {
            this.initPushNotifications();
        }

        this.handleNotificationClick();
        this.showEntries(this.selectedDate);
        
        // Load contacts list (non‑blocking)
        this.loadContactsList().catch(err => console.error('Failed to load contacts list:', err));
    }

    // Handle notification click from service worker
    handleNotificationClick() {
        const params = new URLSearchParams(window.location.search);
        const date = params.get('date');
        const entryId = params.get('entryId');
        
        if (date) {
            const [year, month] = date.split('-').map(Number);
            this.currentDate = new Date(year, month - 1, 1);
            this.selectedDate = date;
            this.loadEntriesForMonth(year, month - 1).then(() => {
                this.renderCalendar();
                this.showEntries(date);
                this.entriesSection.classList.remove('hidden');
                if (entryId) {
                    this.scrollToEntry(entryId);
                }
            });
            window.history.replaceState({}, '', '/');
        }
        
        // Listen for messages from service worker
        if ('serviceWorker' in navigator) {
            navigator.serviceWorker.addEventListener('message', (event) => {
                if (event.data.type === 'OPEN_ENTRY') {
                    const { date, entryId } = event.data;

                    if (date) {
                        const [year, month] = date.split('-').map(Number);
                        this.currentDate = new Date(year, month - 1, 1);
                        this.selectedDate = date;
                        this.loadEntriesForMonth(year, month - 1).then(() => {
                            this.renderCalendar();
                            this.showEntries(date);
                            this.entriesSection.classList.remove('hidden');
                            if (entryId) {
                                this.scrollToEntry(entryId);
                            }
                        });
                    }
                }
            });
        }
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
        const { data } = await this.supabase
            .from('push_subscriptions')
            .select('id')
            .eq('user_id', this.user.id)
            .maybeSingle();
        
        this.isNotificationsEnabled = !!data;
        const icon = notificationsBtn.querySelector('i');
        const span = notificationsBtn.querySelector('span');
        
        if (this.isNotificationsEnabled) {
            icon.className = 'bi bi-bell-slash';
            span.setAttribute('data-i18n', 'turnOffNotifications');
            span.textContent = this.t('turnOffNotifications');
        } else {
            icon.className = 'bi bi-bell';
            span.setAttribute('data-i18n', 'turnOnNotifications');
            span.textContent = this.t('turnOnNotifications');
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

            const { error } = await this.supabase
                .from('push_subscriptions')
                .insert({
                    user_id: this.user.id,
                    subscription: subscription.toJSON()
                });

            if (error) throw error;
            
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
            const { error } = await this.supabase
                .from('push_subscriptions')
                .delete()
                .eq('user_id', this.user.id);

            if (error) throw error;
            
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
        
        const { data } = await this.supabase
            .from('push_subscriptions')
            .select('id')
            .eq('user_id', this.user.id)
            .maybeSingle();
        
        if (data) return; // Already subscribed
        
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

    // Send push notification to all users except author
    async sendPushNotification(type, entryId = null, message = null) {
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
                    message: message
                })
            });
        } catch (error) {
            console.error('Failed to send push notification:', error);
        }
    }

    // Initialize theme
    initTheme() {
        const savedTheme = localStorage.getItem('theme');
        const theme = savedTheme || 'dark';
        
        document.documentElement.setAttribute('data-theme', theme);
        this.themeIcon.className = theme === 'dark' ? 'bi bi-sun-fill' : 'bi bi-moon-fill';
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
        this.addEntryBtn = document.getElementById('addEntryBtn');
        this.addImageBtn = document.getElementById('addImageBtn');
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
        this.clearEntryBtn = document.getElementById('clearEntryBtn');
        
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
        this.headerMenuToggle = document.getElementById('headerMenuToggle');
        this.headerDropdown = document.getElementById('headerDropdown');
        this.toggleThemeBtn = document.getElementById('toggleThemeBtn');
        this.themeIcon = document.getElementById('themeIcon');
        this.signOutBtn = document.getElementById('signOutBtn');
        this.resetEmail = document.getElementById('resetEmail');
        this.replyButton = document.getElementById('replyButton');
        this.replyBtnSeparator = document.getElementById('replyBtnSeparator');
        this.refreshButton = document.getElementById('refreshButton');
        this.aiBtn = document.getElementById('aiBtn');
        this.aiForm = document.getElementById('aiForm');
        this.aiTextarea = document.getElementById('aiTextarea');
        this.savePromptBtn = document.getElementById('savePromptBtn');
        this.clearPromptBtn = document.getElementById('clearPromptBtn');
        this.lengthSelect = document.getElementById('lengthSelect');
        
        // Poll elements
        this.pollForm = document.getElementById('pollForm');
        this.pollQuestion = document.getElementById('pollQuestion');
        this.pollOptionsContainer = document.querySelector('.poll-options');
        this.savePollBtn = document.getElementById('savePollBtn');
        this.clearPollBtn = document.getElementById('clearPollBtn');
        this.addPollBtn = document.getElementById('addPollBtn');

        // Conversation elements
        this.conversationMessagesEl = document.getElementById('conversationMessages');
        this.conversationSection = document.getElementById('conversationSection');

        // Apply display mode styles
        this.applyDisplayModeStyles();
    }

    // Set up event listeners
    initEventListeners() {
        this.prevMonthBtn.addEventListener('click', () => this.changeMonth(-1));
        this.nextMonthBtn.addEventListener('click', () => {
            if (this.canNavigateToFuture(1)) this.changeMonth(1);
        });
        this.todayBtn.addEventListener('click', () => this.goToToday());
        this.initSwipeAndWheelNavigation();
        this.prevEntryBtn.addEventListener('click', () => this.navigateEntry(-1));
        this.nextEntryBtn.addEventListener('click', () => this.navigateEntry(1));
        this.initEntrySwipeNavigation();
        this.addEntryBtn.addEventListener('click', () => {
            if (!this.user || this.user.is_anonymous === true) return alert(this.t('signInToAddEntries'));
            this.showEntryForm();
        });
        this.addImageBtn.addEventListener('click', () => {
            if (!this.user || this.user.is_anonymous === true) return alert(this.t('signInToAddImages'));
            // Reset currentEntryId to ensure a new entry is created
            this.currentEntryId = null;
            this.handleImageUpload();
        });
        // this.shareDayBtn.addEventListener('click', () => this.shareDay());
        this.imageModalClose.addEventListener('click', () => this.closeImageModal());
        this.fileInput.addEventListener('change', (e) => {
            const file = e.target.files[0];

            if (file) {
                // Only create a new entry if we're not attaching to an existing entry
                if (!this.currentEntryId) {
                    this.createEntryForImageUpload();
                }
                this.processImageFile(file);
            } else {
                // User cancelled file selection or no file selected
                this.hideMobileOptions();
                // Reset file input value to allow re-selection
                e.target.value = '';
            }
        });
        this.cameraInput.addEventListener('change', (e) => {
            const file = e.target.files[0];

            if (file) {
                // Only create a new entry if we're not attaching to an existing entry
                if (!this.currentEntryId) {
                    this.createEntryForImageUpload();
                }
                this.processImageFile(file);
            } else {
                // User cancelled camera or no photo taken
                this.hideMobileOptions();
                // Reset camera input value to allow re-selection
                e.target.value = '';
            }
        });
        document.getElementById('selectImageBtn').addEventListener('click', () => this.fileInput.click());
        document.getElementById('cameraBtn').addEventListener('click', () => this.cameraInput.click());
        document.getElementById('cancelImageBtn').addEventListener('click', () => this.hideMobileOptions());
        document.getElementById('shareImageBtn').addEventListener('click', () => this.shareImage());
        document.getElementById('deleteImageBtn').addEventListener('click', () => this.confirmImageDelete());
        document.getElementById('shareImageModalBtn').addEventListener('click', () => {
            const entry = this.entries[this.selectedDate]?.find(e => e.id === this.currentImageEntryId);
            if (entry) {
                this.shareImage(this.selectedDate, entry);
            }
        });
        document.getElementById('deleteImageModalBtn').addEventListener('click', () => this.confirmImageDelete());
        document.getElementById('cancelImageActionsBtn').addEventListener('click', () => this.hideImageActionsModal());
        this.saveEntryBtn.addEventListener('click', () => this.doneEntry());
        this.clearEntryBtn.addEventListener('click', () => this.hideEntryForm());
        
        // Setup auto-expandable textarea for entryTextarea
        if (this.entryTextarea) {
            this.entryTextarea.addEventListener('input', function() {
                this.style.height = 'auto';
                this.style.height = (this.scrollHeight) + 'px';
            });
        }
        
        // Setup auto-expandable textarea for conversationInput
        const conversationInput = document.getElementById('conversationInput');
        if (conversationInput) {
            conversationInput.addEventListener('input', function() {
                this.style.height = 'auto';
                this.style.height = (this.scrollHeight) + 'px';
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
                    if (src) this.showImageModal(src);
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
                    this.voteOnPoll(pollId, optionId);
                }
            });
        }
        this.headerMenuToggle.addEventListener('click', (e) => {
            e.stopPropagation();
            this.toggleHeaderMenu();
        });
        this.toggleThemeBtn.addEventListener('click', () => this.toggleTheme());
        document.getElementById('signInBtn').addEventListener('click', () => this.showSignIn());
        document.getElementById('footerSignInLink').addEventListener('click', () => this.showSignIn());
        document.getElementById('accountBtn').addEventListener('click', () => this.showAccountModal());
        document.getElementById('peopleBtn').addEventListener('click', () => this.showPeopleModal());
        this.signOutBtn.addEventListener('click', () => this.signOut());
        const conversationBackBtn = document.getElementById('conversationBackBtn');
        if (conversationBackBtn) {
            conversationBackBtn.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                this.goBackFromConversation();
            });
        }
        this.aiBtn.addEventListener('click', () => {
            if (!this.user && this.user.email !== 'kaydansky@gmail.com' && this.user.email !== 'info@kaydansky.ru') return alert(this.t('Куды?..'));
            this.showAiPromptForm();
        });
        this.clearPromptBtn.addEventListener('click', () => this.hideAiForm());
        this.savePromptBtn.addEventListener('click', () => this.generateAiEntry());
        
        // Setup auto-expandable textarea for aiTextarea
        if (this.aiTextarea) {
            this.aiTextarea.addEventListener('input', function() {
                this.style.height = 'auto';
                this.style.height = (this.scrollHeight) + 'px';
            });
        }
        
        document.getElementById('shareEntryModalBtn').addEventListener('click', () => this.handleEntryAction('share'));
        document.getElementById('copyEntryModalBtn').addEventListener('click', () => this.handleEntryAction('copy'));
        document.getElementById('imageEntryModalBtn').addEventListener('click', () => this.handleEntryAction('image'));
        document.getElementById('editEntryModalBtn').addEventListener('click', () => this.handleEntryAction('edit'));
        document.getElementById('deleteEntryModalBtn').addEventListener('click', () => this.handleEntryAction('delete'));
        document.getElementById('imagePollModalBtn').addEventListener('click', () => this.handleEntryAction('image'));
        document.getElementById('sharePollModalBtn').addEventListener('click', () => this.handleEntryAction('share'));
        document.getElementById('deletePollModalBtn').addEventListener('click', () => this.handleEntryAction('delete'));
        document.getElementById('cancelEntryActionsBtn').addEventListener('click', () => this.hideEntryActionsModal());
        document.getElementById('cancelPollActionsBtn').addEventListener('click', () => this.hidePollActionsModal());
        // document.getElementById('languageBtn').addEventListener('click', () => this.showLanguageModal());
        document.getElementById('cancelLanguageBtn').addEventListener('click', () => this.hideLanguageModal());
        document.querySelectorAll('#languageModal [data-lang]').forEach(btn => {
            btn.addEventListener('click', () => this.changeLanguage(btn.dataset.lang));
        });
        document.getElementById('deleteAllEntriesBtn').addEventListener('click', () => this.deleteAllEntries());
        document.getElementById('deleteAllImagesBtn').addEventListener('click', () => this.deleteAllImages());
        document.getElementById('deleteAccountBtn').addEventListener('click', () => this.deleteAccountConfirm());
        document.getElementById('cancelAccountBtn').addEventListener('click', () => this.hideAccountModal());
        document.getElementById('cancelPeopleBtn').addEventListener('click', () => this.hidePeopleModal());
        
        // User entries modal event listeners
        document.getElementById('backToPeopleBtn').addEventListener('click', () => {
            this.hideUserEntriesModal();
            this.showPeopleModal();
        });
        document.getElementById('closeUserEntriesBtn').addEventListener('click', () => this.hideUserEntriesModal());
        document.getElementById('loadMoreEntriesBtn').addEventListener('click', () => this.loadMoreUserEntries());
        
        // document.getElementById('clearCacheBtn').addEventListener('click', () => this.clearCache());
        document.addEventListener('click', () => this.hideHeaderMenu());
        this.yearSelect.addEventListener('change', () => this.resetMonthSelect());
        this.monthSelect.addEventListener('change', () => this.jumpToDate());
        this.populateDateSelects();
        document.getElementById('sendResetBtn').addEventListener('click', () => this.sendPasswordReset());
        document.getElementById('cancelResetBtn').addEventListener('click', () => this.hideResetPasswordModal());
        document.getElementById('updatePasswordBtn').addEventListener('click', () => this.updatePassword());
        document.getElementById('cancelUpdatePasswordBtn').addEventListener('click', () => this.hideUpdatePasswordModal());
        document.getElementById('changeUsernameBtn').addEventListener('click', () => this.showChangeUsernameModal());
        document.getElementById('updateUsernameBtn').addEventListener('click', () => this.updateUsername());
        document.getElementById('cancelUsernameBtn').addEventListener('click', () => this.hideChangeUsernameModal());
        document.getElementById('notificationsBtn').addEventListener('click', () => this.toggleNotifications());
        document.getElementById('shareAppBtn').addEventListener('click', () => this.shareApp());
        document.getElementById('howItWorksBtn').addEventListener('click', () => this.showHowItWorksModal());
        document.getElementById('closeHowItWorksBtn').addEventListener('click', () => this.hideHowItWorksModal());
        document.getElementById('replyButton').addEventListener('click', () => this.showEntryForm());
        document.getElementById('refreshButton').addEventListener('click', () => this.refreshDay());
        
        // Poll event listeners
        this.addPollBtn.addEventListener('click', () => {
            if (!this.user || this.user.is_anonymous === true) return alert(this.t('alertSignInToCreatePoll'));
            this.showPollForm();
        });
        
        this.savePollBtn.addEventListener('click', () => this.savePoll());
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

        // Initialize tab switching
        this.initTabs();
    }

    // Register all modals for centralized management
    registerModals() {
        // Entry/Poll actions modals (no special callbacks needed)
        this.modalManager.register('entryActions', 'entryActionsModal');
        this.modalManager.register('pollActions', 'pollActionsModal');
        this.modalManager.register('imageActions', 'imageActionsModal');
        this.modalManager.register('image', 'imageModal', null, () => {
            URL.revokeObjectURL(this.modalImage.src);
            this.removeModalCloseHandlers();
        });

        // Account & Auth modals
        this.modalManager.register('language', 'languageModal', () => this.hideHeaderMenu());
        this.modalManager.register('account', 'accountModal', () => this.hideHeaderMenu());
        this.modalManager.register('resetPassword', 'resetPasswordModal', null, () => {
            this.resetEmail.value = '';
        });
        this.modalManager.register('updatePassword', 'updatePasswordModal', null, () => {
            document.getElementById('newPassword').value = '';
            document.getElementById('confirmNewPassword').value = '';
            document.getElementById('newUsername').value = '';
        });
        this.modalManager.register('changeUsername', 'changeUsernameModal', () => {
            this.hideAccountModal();
            document.getElementById('newUsername').value = this.user?.user_metadata?.username || '';
            document.getElementById('newUsername').focus();
        }, () => {
            document.getElementById('newUsername').value = '';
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
            // Compute and return the last date that has a diary entry (or any entry as fallback)
            const cachedDates = Object.keys(this.entries).sort().reverse();
            for (const d of cachedDates) {
                const items = this.entries[d] || [];
                if (items.some(i => i.type === 'entry')) return d;
            }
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
                this._fetchDiaryEntries({ dateRange: [startDate, endDate] }),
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
            await this.broadcast();
        }

        // After loading, return the last date in the month that has a diary entry.
        const loadedDates = Object.keys(this.entries).sort().reverse();
        for (const d of loadedDates) {
            const items = this.entries[d] || [];
            if (items.some(i => i.type === 'entry')) return d;
        }
        // Fallback: return the last date that has any entries (including polls)
        for (const d of loadedDates) {
            if ((this.entries[d] || []).length > 0) return d;
        }
        return null;
    }

    async loadLikeDislikeData() {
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
    async _fetchDiaryEntries({ dateRange, userId, date, limit, offset } = {}) {
        let query = this.supabase
            .from('diary_entries')
            .select('*, parent_entry:parent_entry_id (id, username, created_at, text)')
            .or(`fire_time.is.null,fire_time.lte.now`);

        if (dateRange) {
            const [start, end] = dateRange;
            query = query.gte('date', start).lte('date', end);
        }
        if (userId) {
            query = query.eq('user_id', userId);
        }
        if (date) {
            query = query.eq('date', date);
        }

        // Apply ordering: if userId is provided, order descending (newest first);
        // otherwise order ascending (chronological)
        if (userId) {
            query = query.order('created_at', { ascending: false });
        } else {
            query = query.order('created_at', { ascending: true });
        }

        if (limit) {
            query = query.limit(limit);
        }
        if (offset) {
            query = query.range(offset, offset + (limit || 1) - 1);
        }

        const { data, error } = await query;
        if (error) {
            console.error('Error fetching diary entries:', error);
            return [];
        }
        return data || [];
    }

    // Helper to fetch polls with optional filters
    async _fetchPolls({ dateRange, userId, date, limit, offset } = {}) {
        let query = this.supabase
            .from('polls')
            .select(`
                id,
                user_id,
                question,
                date,
                created_at,
                username,
                images,
                poll_options (id, option_text, position)
            `);

        if (dateRange) {
            const [start, end] = dateRange;
            query = query.gte('date', start).lte('date', end);
        }
        if (userId) {
            query = query.eq('user_id', userId);
        }
        if (date) {
            query = query.eq('date', date);
        }

        // Apply ordering: if userId is provided, order descending (newest first);
        // otherwise order ascending (chronological)
        if (userId) {
            query = query.order('created_at', { ascending: false });
        } else {
            query = query.order('created_at', { ascending: true });
        }

        if (limit) {
            query = query.limit(limit);
        }
        if (offset) {
            query = query.range(offset, offset + (limit || 1) - 1);
        }

        const { data, error } = await query;
        if (error) {
            console.error('Error fetching polls:', error);
            return [];
        }
        return data || [];
    }

    // Process a raw diary entry into standardized format
    _processDiaryEntry(entry, usernameFallback = null) {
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
            originalText: entry.text,
            originalImages: [...(entry.images || [])],
            type: 'entry',
            date: entry.date,
            parentEntry: entry.parent_entry ? {
                id: entry.parent_entry.id,
                username: entry.parent_entry.username || null,
                text: this.truncateQuote(entry.parent_entry.text) || null,
                createdAt: entry.parent_entry.created_at
            } : null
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

        return {
            id: poll.id,
            user_id: poll.user_id,
            question: poll.question,
            options: options,
            createdAt: poll.created_at,
            username: poll.username || usernameFallback,
            images: poll.images || [],
            type: 'poll',
            date: poll.date
        };
    }

    // Load poll vote counts for given poll IDs and update entries
    async _loadPollVoteCounts(pollIds, targetEntries = null) {
        if (!pollIds || pollIds.length === 0) return;

        try {
            const { data: voteCounts } = await this.supabase
                .rpc('get_poll_vote_counts', { poll_ids: pollIds });

            if (!voteCounts) return;

            // Determine which entries to update
            const entriesToUpdate = targetEntries || this.entries;
            const isGroupedByDate = targetEntries === null ||
                (typeof entriesToUpdate === 'object' && !Array.isArray(entriesToUpdate));

            if (isGroupedByDate) {
                // Update vote counts in grouped entries (by date)
                voteCounts.forEach(voteCount => {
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
                voteCounts.forEach(voteCount => {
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
            const { data: userVotes } = await this.supabase
                .from('poll_votes')
                .select('poll_id, option_id, user_id')
                .in('poll_id', pollIds)
                .eq('user_id', this.user.id);

            if (!userVotes) return;

            // Determine which entries to update
            const entriesToUpdate = targetEntries || this.entries;
            const isGroupedByDate = targetEntries === null ||
                (typeof entriesToUpdate === 'object' && !Array.isArray(entriesToUpdate));

            if (isGroupedByDate) {
                // Update user votes in grouped entries (by date)
                userVotes.forEach(userVote => {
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
                userVotes.forEach(userVote => {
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
            
            const { data } = await this.supabase
                .from('diary_entries')
                .upsert(payload)
                .select();
            
            // Update the entry ID if it was a new entry
            if (data && data[0] && (!entry.id || !entry.id.includes('-'))) {
                entry.id = data[0].id;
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

    // Handle search input
    async handleSearch(query) {
        if (!query || !query.trim()) {
            this.searchResults.classList.add('hidden');
            return;
        }

        const q = query.trim();

        // Run both queries in parallel
        const [entriesResult, pollsResult] = await Promise.all([
            this.supabase
                .from('diary_entries')
                .select('*')
                .ilike('text', `%${q}%`)
                .limit(10),
            this.supabase
                .from('polls')
                .select('*')
                .ilike('question', `%${q}%`)
                .limit(10)
        ]);

        // Combine results from both queries
        const diaryEntries = entriesResult.data || [];
        const polls = pollsResult.data || [];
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
            await this.loadEntriesForMonth(year, month - 1);
            this.showEntries(date);
            this.scrollToEntry(entryId);
            this.searchInput.value = '';
            this.searchResults.classList.add('hidden');
        };
        this.searchResults.addEventListener('click', this._searchResultsClick);

        this.searchResults.classList.remove('hidden');
    }

    async handleLikeDislike(entryId, isLike) {
        if (!this.user) {
            alert(this.t('signInToLike'));
            return;
        }
        
        const entryEl = document.querySelector(`.entry-item[data-entry-id="${entryId}"]`);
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
                const entryEl = document.querySelector(`.entry-item[data-entry-id="${entryId}"]`);
                if (!entryEl) continue;

                const countData = counts.find(c => c.entry_id === entryId);
                const userStatus = userStatuses.find(s => s.entry_id === entryId);
                const entry = this.entries[this.selectedDate]?.find(e => e.id === entryId);
                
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
    async saveImage(blob) {
        const fileName = `${this.user.id}/${Date.now()}.jpg`;
        
        const { data, error } = await this.supabase.storage
            .from('diary-images')
            .upload(fileName, blob);

        if (error) {
            console.error('Supabase storage upload failed:', error);
            throw new Error(`Image upload failed: ${error.message}`);
        }

        const { data: { publicUrl } } = this.supabase.storage
            .from('diary-images')
            .getPublicUrl(fileName);

        return publicUrl;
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

    // Navigate to previous or next month
    async changeMonth(direction) {
        if (!this.canNavigateToFuture(direction)) return;
        
        this.currentDate.setMonth(this.currentDate.getMonth() + direction);
        const lastEntryDate = await this.loadEntriesForMonth(this.currentDate.getFullYear(), this.currentDate.getMonth());
        if (lastEntryDate) {
            this.selectedDate = lastEntryDate;
            this.renderEntries(this.selectedDate);
        }
        this.renderCalendar();
    }

    // Jump to today's date
    async goToToday() {
        this.currentDate = new Date();
        this.selectedDate = this.formatDateKey(new Date());
        await this.loadEntriesForMonth(this.currentDate.getFullYear(), this.currentDate.getMonth());
        this.renderCalendar();
        this.showEntries(this.selectedDate);
    }

    // Populate date selects
    populateDateSelects() {
        const now = new Date();
        const currentYear = now.getFullYear();
        const currentMonth = now.getMonth();
        
        for (let year = 1993; year <= currentYear; year++) {
            const option = document.createElement('option');
            option.value = year;
            option.textContent = year;
            this.yearSelect.appendChild(option);
        }
        this.yearSelect.value = currentYear;
        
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
        this.monthSelect.value = currentMonth;
    }

    // Update date selects
    updateDateSelects() {
        if (this.selectedDate) {
            const [year, month] = this.selectedDate.split('-').map(Number);
            this.yearSelect.value = year;
            this.monthSelect.value = month - 1;
        }
    }

    // Reset month select to placeholder
    resetMonthSelect() {
        this.monthSelect.value = '';
    }

    // Jump to selected date
    async jumpToDate() {
        if (this.monthSelect.value === '') return;
        const year = parseInt(this.yearSelect.value);
        const month = parseInt(this.monthSelect.value);
        this.currentDate = new Date(year, month, 1);
        await this.loadEntriesForMonth(year, month);
        this.renderCalendar();
        
        // Find the first entry in the month and focus on that date
        let firstEntryDate = null;
        const monthKey = `${year}-${String(month + 1).padStart(2, '0')}`;
        
        // Sort the dates to find the earliest one with entries
        const sortedDates = Object.keys(this.entries)
            .filter(date => date.startsWith(monthKey))
            .sort();
            
        if (sortedDates.length > 0) {
            firstEntryDate = sortedDates[0];
        } else {
            // If no entries, default to first day of month
            firstEntryDate = this.formatDateKey(new Date(year, month, 1));
        }
        
        this.selectedDate = firstEntryDate;
        this.showEntries(this.selectedDate);
    }

    // Render the calendar grid
    renderCalendar() {
        const year = this.currentDate.getFullYear();
        const month = this.currentDate.getMonth();

        this.currentMonthEl.textContent = `${this.t('months')[month]} ${year}`;
        this.nextMonthBtn.disabled = !this.canNavigateToFuture(1);

        const firstDay = new Date(year, month, 1).getDay();
        const daysInMonth = new Date(year, month + 1, 0).getDate();
        const daysInPrevMonth = new Date(year, month, 0).getDate();

        const frag = document.createDocumentFragment();
        const temp = document.createElement('div');
        const today = new Date();
        const todayStr = this.formatDateKey(today);

        for (let i = firstDay - 1; i >= 0; i--) {
            temp.innerHTML = `<div class="day other-month">${daysInPrevMonth - i}</div>`;
            frag.appendChild(temp.firstElementChild);
            temp.innerHTML = '';
        }

        for (let day = 1; day <= daysInMonth; day++) {
            const dateKey = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
            const isToday = dateKey === todayStr;
            const isSelected = dateKey === this.selectedDate;
            const hasEntries = this.entries[dateKey] && this.entries[dateKey].length > 0;
            const isFuture = dateKey > todayStr;

            let classes = 'day';
            if (isFuture) {
                classes += ' future';
            } else {
                if (isToday) classes += ' today';
                if (isSelected) classes += ' selected';
                if (hasEntries) classes += ' has-entries';
            }

            temp.innerHTML = `<div class="${classes}" data-date="${dateKey}">${day}</div>`;
            frag.appendChild(temp.firstElementChild);
            temp.innerHTML = '';
        }

        const remainingCells = 42 - (firstDay + daysInMonth);
        for (let day = 1; day <= remainingCells; day++) {
            temp.innerHTML = `<div class="day other-month">${day}</div>`;
            frag.appendChild(temp.firstElementChild);
            temp.innerHTML = '';
        }

        this.calendarDays.innerHTML = '';
        this.calendarDays.appendChild(frag);

        // Use delegated click handler on calendarDays to avoid re-adding listeners
        if (!this._calendarClickHandler) {
            this._calendarClickHandler = (e) => {
                const day = e.target.closest('.day:not(.other-month):not(.future)');
                if (!day) return;
                const date = day.dataset.date;
                this.selectedDate = date;
                this.renderCalendar();
                this.showEntries(date);
            };
            this.calendarDays.addEventListener('click', this._calendarClickHandler);
        }
    }

    // Convert Date object to YYYY-MM-DD string
    formatDateKey(date) {
        const year = date.getFullYear();
        const month = String(date.getMonth() + 1).padStart(2, '0');
        const day = String(date.getDate()).padStart(2, '0');
        return `${year}-${month}-${day}`;
    }

    // Convert YYYY-MM-DD string to readable date
    formatDate(dateKey) {
        const [year, month, day] = dateKey.split('-').map(Number);
        const date = new Date(year, month - 1, day);
        const weekday = this.t('weekdaysFull')[date.getDay()];
        const monthName = this.t('months')[month - 1];
        return `${weekday}, ${monthName} ${day}, ${year}`;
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
        this.entriesSection.classList.remove('hidden');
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
        this.toggleAddPollBtn();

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
            this.toggleReplyButton();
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
                this.loadEntryImages(entry.id, entry.images);
            }
        });

        this.searchQuery = '';

        // Initialize poll countdown timers and start updates (single update manager)
        this.updatePollCountdowns(entries);

        this.toggleReplyButton();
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

    toggleReplyButton() {
        if (!this.user || this.user.is_anonymous === true) return;

        // Hide reply button if entry form is shown
        if (!this.entryForm.classList.contains('hidden')) {
            this.replyButton.classList.add('hidden');
            this.replyBtnSeparator.classList.add('hidden');
            return;
        }
        
        if (document.activeElement === this.entryTextarea) {
            this.replyButton.classList.add('hidden');
            this.replyBtnSeparator.classList.add('hidden');
            return;
        }

        if (this.entries && this.entries[this.selectedDate] && this.entries[this.selectedDate].length > 0) {
            this.replyButton.classList.remove('hidden');
            this.replyBtnSeparator.classList.remove('hidden');
        } else {
            this.replyButton.classList.add('hidden');
            this.replyBtnSeparator.classList.add('hidden');
        }
    }

    toggleAddPollBtn() {
        if (!this.user || this.user.is_anonymous === true) return;

        if (this.isDateEarlierThanToday(this.selectedDate)) {
            this.addPollBtn.style.display = 'none';
        } else if (this.user) {
            this.addPollBtn.style.display = 'flex';
        }
    }

    // Update poll countdowns in real-time
    updatePollCountdowns(entries) {
        let pollCountdowns = new Map();
        const currentPollIds = new Set();
        entries.forEach(entry => {
            if (entry.type === 'poll' && entry.createdAt) {
                currentPollIds.add(entry.id);
            }
        });

        // Clear intervals for polls no longer displayed
        for (const [pollId, intervalId] of pollCountdowns.entries()) {
            if (!currentPollIds.has(pollId)) {
                clearInterval(intervalId);
                pollCountdowns.delete(pollId);
            }
        }

        // Set up intervals for visible polls
        entries.forEach(entry => {
            if (entry.type !== 'poll' || !entry.createdAt) return;

            const pollElement = document.querySelector(
            `.entry-item[data-poll-id="${entry.id}"]`
            );

            if (!pollElement) return;

            const countdownEl = pollElement.querySelector(
                `.poll-countdown[data-poll-id="${entry.id}"]`
            );

            if (!countdownEl) return;

            const isExpired = this.isPollExpired(entry);

            // Clear an old interval for already expired polls
            if (pollCountdowns.has(entry.id) && isExpired) {
                clearInterval(pollCountdowns.get(entry.id));
                pollCountdowns.delete(entry.id);
            }

            if (!isExpired && !pollCountdowns.has(entry.id)) {
                const intervalId = setInterval(() => {
                    const nowExpired = this.isPollExpired(entry);
                    if (nowExpired) {
                        countdownEl.textContent = this.t('pollExpired');
                        countdownEl.classList.add('poll-expired');
                        clearInterval(intervalId);
                        pollCountdowns.delete(entry.id);
                        return;
                    }

                    const pollCreationTime = new Date(entry.createdAt).getTime();
                    const expirationTime = pollCreationTime + POLL_LIFETIME_SECONDS * 1000;
                    const currentTime = Date.now();
                    const timeLeft = expirationTime - currentTime;
                    const timeRemaining = this.formatTimeRemaining(timeLeft);
                    countdownEl.textContent = timeRemaining;
                }, 1000);

                pollCountdowns.set(entry.id, intervalId);
            } else if (isExpired) {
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

            const date = entry.parentEntry.createdAt 
            ? new Date(entry.parentEntry.createdAt).toLocaleDateString('ru-Ru', { day: '2-digit', month: '2-digit', year: 'numeric' }) 
            + ' ' + new Date(entry.parentEntry.createdAt).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', hour12: false }) 
            : '';
            
            const author = document.createElement('span');
            author.className = 'reply-quote-author';
            author.innerHTML = `— ${this.escapeHtml(entry.parentEntry.username)}<br>${date}`;
            
            const text = document.createElement('div');
            text.className = 'reply-quote-text';
            
            // Strip footnote references like [1] from the text
            const cleanParentText = (entry.parentEntry.text || '').replace(/\[\d+\]/g, '');
            text.innerHTML = this.truncateText(cleanParentText);
            
            quote.appendChild(author);
            quote.appendChild(text);
            contentDiv.appendChild(quote);

            // Make quote clickable to navigate to parent entry
            quote.style.cursor = 'pointer';
            quote.addEventListener('click', () => {
                const parentDate = entry.parentEntry.createdAt 
                    ? new Date(entry.parentEntry.createdAt).toISOString().split('T')[0]
                    : null;
                if (parentDate && entry.parentEntry.id) {
                    // Navigate to parent entry using in-app routing (preserves mobile styles)
                    const [year, month, day] = parentDate.split('-').map(Number);
                    this.currentDate = new Date(year, month - 1, day);
                    this.selectedDate = parentDate;
                    this.loadEntriesForMonth(year, month - 1).then(() => {
                        this.renderCalendar();
                        this.showEntries(parentDate);
                        this.entriesSection.classList.remove('hidden');
                        this.scrollToEntry(entry.parentEntry.id);
                    });
                }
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
            usernameSpan.className = 'clickable-username';
            usernameSpan.setAttribute('title', this.t('viewUserEntries'));
            usernameSpan.textContent = entry.username;
            usernameSpan.addEventListener('click', () => {
                this.showUserEntriesModal(entry.user_id, entry.username);
            });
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

        // Add author and time if present
        if (poll.username) {
            const authorDiv = document.createElement('div');
            authorDiv.className = 'entry-author';

            // Dash and clickable username
            const dashText = document.createTextNode('— ');
            authorDiv.appendChild(dashText);
            
            const usernameSpan = document.createElement('span');
            usernameSpan.className = 'clickable-username';
            usernameSpan.setAttribute('title', this.t('viewUserEntries'));
            usernameSpan.textContent = poll.username;
            usernameSpan.addEventListener('click', () => {
                this.showUserEntriesModal(poll.user_id, poll.username);
            });

            const pollTime = poll.createdAt ? new Date(poll.createdAt).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false }) : '';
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

            if (this.user 
                && this.user.id === poll.user_id 
                && poll.userVote 
                && poll.userVote.option_id === option.id 
                && poll.userVote.user_id === this.user.id) {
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
        li.style.cursor = 'pointer';
        li.addEventListener('click', (e) => {
            // Don't trigger if clicking on interactive elements
            if (e.target.closest('input[type="radio"]') || e.target.closest('.menu-btn')) {
                return;
            }
            
            const pollDate = date; // date parameter is poll.date
            if (pollDate) {
                const [year, month, day] = pollDate.split('-').map(Number);
                this.currentDate = new Date(year, month - 1, day);
                this.selectedDate = pollDate;
                
                // Close the user entries modal if it's open
                if (this.modalManager.isVisible('userEntries')) {
                    this.hideUserEntriesModal();
                }

                if (this.modalManager.isVisible('people')) {
                    this.hidePeopleModal();
                }
                
                // Navigate to the poll's date
                this.loadEntriesForMonth(year, month - 1).then(() => {
                    this.renderCalendar();
                    this.showEntries(pollDate);
                    this.entriesSection.classList.remove('hidden');
                    this.scrollToEntry(poll.id);
                });
            }
        });

        return li;
    }

    // Vote on a poll
    async voteOnPoll(pollId, optionId) {
        // if (!this.user) {
        //     alert(this.t('alertSignInToVote'));
        //     this.renderEntries(this.selectedDate);
        //     return;
        // }

        if (!this.user) {
            try {
                // Attempt anonymous sign-in
                const { data, error } = await this.supabase.auth.signInAnonymously();
                if (error) throw error;
                
                // Update local user state
                this.user = data.user;
                
                // Refresh UI to reflect logged-in status
                this.updateAuthUI();
                
            } catch (err) {
                console.error('Anonymous auth failed:', err);
                alert(this.t('alertSignInToVote'));
                return;
            }
        }

        try {
            // Check if user has already voted
            const { data: existingVote } = await this.supabase
                .from('poll_votes')
                .select('id')
                .eq('poll_id', pollId)
                .eq('user_id', this.user.id)
                .maybeSingle();

            if (existingVote) {
                alert(this.t('alertAlreadyVoted'));
                // Re-render to show the current state
                this.renderEntries(this.selectedDate);
                return;
            }

            if (!confirm(this.t('confirmVote'))) {
                // Re-render to reset the selected radio button
                this.renderEntries(this.selectedDate);
                return;
            }

            // Insert the vote
            const { error } = await this.supabase
                .from('poll_votes')
                .insert({
                    poll_id: pollId,
                    option_id: optionId,
                    user_id: this.user.id
                });

            if (error) throw error;

            // Update local entries data with the user's vote
            const entries = this.entries[this.selectedDate] || [];
            const poll = entries.find(entry => entry.type === 'poll' && entry.id === pollId);
            
            if (poll) {
                // Add user vote to the poll object
                poll.userVote = {
                    poll_id: pollId,
                    option_id: optionId
                };

                // Update vote count for the selected option
                const option = poll.options.find(opt => opt.id === optionId);
                if (option) {
                    option.votes = (option.votes || 0) + 1;
                }
            }

            // Update the poll display with new vote count
            this.renderEntries(this.selectedDate);
        } catch (error) {
            console.error('Error voting on poll:', error);
            alert(this.t('alertFailedToVote'));
        }
    }

    // Show entry form
    async showEntryForm() {
        // Always navigate to today's page if not already there
        const todayKey = this.formatDateKey(new Date());
        if (this.selectedDate !== todayKey) {
            this.selectedDate = todayKey;
            this.goToToday();
        }

        await this.broadcast();
        this.originalText = this.entryTextarea.value;
        this.autoSaveEntryId = null;
        this.entryForm.classList.remove('hidden');
        this.entryTextarea.focus();
        this.pollForm.classList.add('hidden');
        this.replyButton.classList.add('hidden');
        this.replyBtnSeparator.classList.add('hidden');

        // Show parent entry quote if replying
        if (this.parentEntry) {
            this.replyQuoteAuthor.innerHTML = `— ${this.escapeHtml(this.parentEntry.username)}`;
            this.replyQuoteText.textContent = this.parentEntry.text;
            this.replyQuoteDisplay.classList.remove('hidden');
        } else {
            this.replyQuoteDisplay.classList.add('hidden');
        }
    }

    // Hide entry form
    clearEntryForm(hideForm = true) {
        if (hideForm) {
            this.entryForm.classList.add('hidden');
        }
        
        this.entryTextarea.value = '';
        this.editingEntryId = null;
        this.originalText = '';
        this.autoSaveEntryId = null;
    }

    cancelReply() {
        this.parentEntry = null;
        this.replyQuoteDisplay.classList.add('hidden');
    }
        
    // Show poll form
    showPollForm() {
        this.pollForm.classList.remove('hidden');
        this.pollQuestion.focus();
        this.entryForm.classList.add('hidden');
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
        this.entryForm.classList.add('hidden');
        this.entryTextarea.value = '';
        this.editingEntryId = null;
        this.originalText = '';
        this.autoSaveEntryId = null;
        this.toggleReplyButton();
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

    // Save poll to Supabase
    async savePoll() {
        const question = this.pollQuestion.value.trim();
        const optionInputs = this.pollOptionsContainer.querySelectorAll('.poll-option-input');
        
        // Validate question (max 300 characters)
        if (!question) {
            alert(this.t('alertNoQuestion'));
            return;
        }
        
        if (question.length > 300) {
            alert(this.t('alertTooLongQuestion'));
            return;
        }
        
        // Collect and validate options (max 100 characters each, at least 2 non-empty options)
        const options = [];
        for (const input of optionInputs) {
            const value = input.value.trim();
            if (value) {
                if (value.length > 100) {
                    alert(this.t('alertTooLongOption'));
                    return;
                }
                options.push(value);
            }
        }
        
        if (options.length < 2) {
            alert(this.t('alertMinOptions'));
            return;
        }
        
        // Disable save button and show loading state
        this.savePollBtn.disabled = true;
        this.savePollBtn.classList.add('spinning');
        const username = this.user.user_metadata?.username || null;
        
        try {
            // Insert poll into polls table
            const { data: pollData, error: pollError } = await this.supabase
                .from('polls')
                .insert({
                    question: question,
                    user_id: this.user.id,
                    date: this.selectedDate,
                    username: username,
                })
                .select()
                .single();
            
            if (pollError) throw pollError;
            
            // Insert options into poll_options table
            const optionsData = options.map((option, index) => ({
                poll_id: pollData.id,
                option_text: option,
                position: index + 1
            }));
            
            const { data: optionsInsertData, error: optionsError } = await this.supabase
                .from('poll_options')
                .insert(optionsData)
                .select();
            
            if (optionsError) throw optionsError;
            
            // Add the new poll to the entries object so it appears immediately
            const optionsSaved = optionsInsertData.map(optionData => ({
                    id: optionData.id, // Use actual database ID
                    text: optionData.option_text,
                    position: optionData.position,
                    votes: 0
                }));

            // Create options for AI vote (without position and votes)
            const optionsForAiVote = optionsInsertData.map(optionData => ({
                id: optionData.id,
                text: optionData.option_text
            }));

            const newPoll = {
                id: pollData.id,
                user_id: this.user.id,
                question: question,
                options: optionsSaved,
                createdAt: new Date().toISOString(),
                username: username,
                type: 'poll'
            };
            
            // Initialize the date array if it doesn't exist
            if (!this.entries[this.selectedDate]) {
                this.entries[this.selectedDate] = [];
            }

            // Add the new poll to the entries
            this.entries[this.selectedDate].push(newPoll);
            
            // Reset form and hide it
            this.hidePollForm();
            this.showToast(this.t('pollCreated'));
            // Render entries immediately - the poll is already in this.entries
            this.renderEntries(this.selectedDate);
            // await this.generateAiReply(question, username, pollData.id, null, true);
            // await this.voteAiPoll(question, pollData.id, optionsForAiVote);
            await this.sendPushNotification('poll', pollData.id, this.truncateMessage(question));
        } catch (error) {
            console.error('Error saving poll:', error);
            alert(this.t('alertFailedToCreatePoll'));
        } finally {
            // Re-enable save button and remove loading state
            this.savePollBtn.disabled = false;
            this.savePollBtn.classList.remove('spinning');
        }
    }

    // Finish editing entry
    doneEntry() {
        const text = this.entryTextarea.value.trim();
        if (text) {
            this.saveEntry();
        } else {
            this.clearEntryForm(false);
        }
    }

    // Save entry
    async saveEntry() {
        const text = this.entryTextarea.value.trim();
        if (!text) return;
        if (text.length > 1000) {
            alert(this.t('entryTextMaxLength'));
            return;
        }

        // Show spinner and disable buttons
        this.saveEntryBtn.disabled = true;
        this.clearEntryBtn.disabled = true;
        this.saveEntryBtn.classList.add('spinning');

        // Determine entry date:
        // - Admin users (kaydansky@gmail.com, info@kaydansky.ru): use selected date
        // - Regular users: always use today's date
        const isAdmin = this.user && (
            this.user.email === 'kaydansky@gmail.com' || 
            this.user.email === 'info@kaydansky.ru'
        );
        const entryDate = isAdmin ? this.selectedDate : this.formatDateKey(new Date());

        const payload = {
            user_id: this.user.id,
            username: this.user.user_metadata?.username || null,
            date: entryDate,
            text: text,
            parent_entry_id: this.parentEntry?.id || null // Include parent ID if replying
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

        try {
            const { data, error } = await this.supabase
                .from('diary_entries')
                .upsert(payload)
                .select()
                .single();

            if (error) throw error;

            // Only generate AI reply for new entries, not edits
            // if (!this.editingEntryId) {
            //     await this.generateAiReply(data.text, data.username, data.id, this.parentEntry?.id || null);
            // }

            // Add new entry to local state immediately
            if (!this.editingEntryId) {
                if (!this.entries[this.selectedDate]) this.entries[this.selectedDate] = [];
                this.entries[this.selectedDate].push({
                    id: data.id,
                    type: 'entry',
                    user_id: data.user_id,
                    username: data.username,
                    text: data.text,
                    createdAt: data.created_at,
                    updatedAt: data.updated_at,
                    isEdited: data.is_edited || false,
                    editDate: data.edit_date || null,
                    parentEntry: this.parentEntry || null,
                    originalText: data.text,
                    originalImages: [...(data.images || [])] // deep copy
                });
            }

            this.parentEntry = null; // Reset reply state
            this.showEntries(this.selectedDate);

            // Restore buttons
            this.saveEntryBtn.classList.remove('spinning');
            this.saveEntryBtn.disabled = false;
            this.clearEntryBtn.disabled = false;
            this.clearEntryForm(false);

            // Invalidate cached month for the selected date so next fetch reads fresh data
            try {
                const monthKey = this.selectedDate.slice(0,7); // YYYY-MM
                if (this._monthCache && this._monthCache.has(monthKey)) this._monthCache.delete(monthKey);
            } catch (e) {
                // ignore
            }

            // Focus on newly added entry
            this.scrollToEntry(data.id);
            this.replyQuoteDisplay.classList.add('hidden');
            await this.sendPushNotification('entry', data.id, this.truncateMessage(data.text)); // Send notification
        } catch (error) {
            console.error('Error saving entry:', error);
            this.showToast(this.t('errorSavingEntry'));
        }
    }

    // Clear entry
    async clearEntry() {
        if (this.entryTextarea.value.trim() && !confirm(this.t('undoConfirm'))) {
            return;
        }
        this.entryTextarea.value = this.originalText;
        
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
    showEntryActionsModal(entryId, date) {
        const entries = this.entries[date] || [];
        const entry = entries.find(e => e.id === entryId);
        
        // Only show edit/delete for own entries
        const isOwnEntry = this.user && entry && entry.user_id === this.user.id;
        const isToday = this.selectedDate === this.formatDateKey(new Date());
        document.getElementById('editEntryModalBtn').style.display = isOwnEntry && isToday ? '' : 'none';
        document.getElementById('deleteEntryModalBtn').style.display = isOwnEntry ? '' : 'none';
        document.getElementById('imageEntryModalBtn').style.display = isOwnEntry ? '' : 'none';
        document.getElementById('copyEntryModalBtn').style.display = this.user ? '' : 'none';
        document.getElementById('shareEntryModalBtn').style.display = this.user ? '' : 'none';

        document.getElementById('replyEntryModalBtn').addEventListener('click', () => {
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
            this.hideEntryActionsModal();
            this.showEntryForm();
        });
        
        this.currentEntryId = entryId;
        this.currentEntryDate = date;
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
    showPollActionsModal(pollId, date) {
        const entries = this.entries[date] || [];
        const poll = entries.find(e => e.id === pollId);
        
        // Only show delete for own polls
        const isOwnPoll = this.user && poll && poll.user_id === this.user.id;
        document.getElementById('deletePollModalBtn').style.display = isOwnPoll ? '' : 'none';
        document.getElementById('imagePollModalBtn').style.display = isOwnPoll ? '' : 'none';
        document.getElementById('sharePollModalBtn').style.display = isOwnPoll ? '' : 'none';
        
        this.currentEntryId = pollId;
        this.currentEntryDate = date;
        this.modalManager.show('pollActions');
    }

    // Show private message actions modal (delegated to modalManager)
    showPrivateMessageActionsModal(entryId, date) {
        // Find the private message in conversationMessages array
        const entry = this.conversationMessages.find(msg => msg.id === entryId);
        if (!entry) {
            console.warn('Private message not found:', entryId);
            return;
        }
        
        // Determine if the message is owned by the current user
        const isOwnMessage = this.user && entry.user_id === this.user.id;
        const isToday = this.selectedDate === this.formatDateKey(new Date());
        
        // Show/hide buttons based on ownership and permissions
        document.getElementById('editEntryModalBtn').style.display = isOwnMessage && isToday ? '' : 'none';
        document.getElementById('deleteEntryModalBtn').style.display = isOwnMessage ? '' : 'none';
        document.getElementById('imageEntryModalBtn').style.display = isOwnMessage ? '' : 'none';
        document.getElementById('copyEntryModalBtn').style.display = this.user ? '' : 'none';
        document.getElementById('shareEntryModalBtn').style.display = this.user ? '' : 'none';
        
        // Set up reply button for private message (quote reply in conversation)
        document.getElementById('replyEntryModalBtn').addEventListener('click', () => {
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
            this.hideEntryActionsModal();
            // Focus conversation input and prefill with quote?
            const conversationInput = document.getElementById('conversationInput');
            if (conversationInput) {
                conversationInput.focus();
                conversationInput.value = `> ${entry.text}\n\n`;
                conversationInput.dispatchEvent(new Event('input', { bubbles: true }));
            }
        });
        
        // Store current entry info with private flag
        this.currentEntryId = entryId;
        this.currentEntryDate = date;
        this.currentEntryIsPrivate = true;
        this.currentPrivateMessageContactId = entry.contact_id;
        
        this.modalManager.show('entryActions');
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
            entry = entries.find(e => e.id === this.currentEntryId);
        }
        
        if (action === 'share' && entry) {
            if (this.currentEntryIsPrivate) {
                this.sharePrivateMessage(entry);
            } else {
                this.shareEntry(entry, this.currentEntryDate);
            }
        } else if (action === 'copy' && entry) {
            this.copyEntryText(entry);
        } else if (action === 'edit') {
            if (this.currentEntryIsPrivate) {
                // Edit private message (not implemented, button hidden)
                console.warn('Editing private messages is not implemented');
            } else {
                this.editEntry(this.currentEntryId);
            }
        } else if (action === 'delete') {
            if (this.currentEntryIsPrivate) {
                this.deletePrivateMessage(this.currentEntryId);
            } else {
                this.deleteEntry(this.currentEntryId);
            }
        } else if (action === 'image') {
            if (this.currentEntryIsPrivate) {
                this.handlePrivateMessageImageUpload(this.currentPrivateMessageContactId);
            } else {
                this.handleImageUpload();
            }
        }
    }

    // Copy entry text
    async copyEntryText(entry) {
        if (!entry.text) {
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
    showToast(message) {
        const toast = document.createElement('div');
        toast.className = 'toast-notification';
        toast.textContent = message;
        document.body.appendChild(toast);
        
        setTimeout(() => toast.classList.add('show'), 10);
        
        setTimeout(() => {
            toast.classList.remove('show');
            setTimeout(() => document.body.removeChild(toast), 300);
        }, 3000);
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
        this.autoSaveEntryId = null;
        this.entryTextarea.value = entry.text;
        this.showEntryForm();
    }

    // Delete entry
    async deleteEntry(id) {
        if (!confirm(this.t('deleteEntryConfirm'))) return;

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
        
        if (!entry) {
            console.warn('Entry not found in local state, cannot delete');
            return;
        }
        
        if (entry.type === 'poll') {
            // Delete poll and related data
            await this.supabase
                .from('polls')
                .delete()
                .eq('id', id);
        } else {
            // Handle diary entry deletion (existing behavior)
            if (entry && entry.images) {
                for (const imageUrl of entry.images) {
                    await this.deleteImageFromStorage(imageUrl);
                }
            }

            await this.supabase
                .from('diary_entries')
                .delete()
                .eq('id', id);
        }

        await this.loadEntriesForMonth(this.currentDate.getFullYear(), this.currentDate.getMonth(), true);
        this.renderEntries(this.selectedDate);
        this.renderCalendar();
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

        // Delete from Supabase
        await this.supabase
            .from('private_messages')
            .delete()
            .eq('id', id);

        // Remove from local state
        const index = this.conversationMessages.findIndex(msg => msg.id === id);
        if (index !== -1) {
            this.conversationMessages.splice(index, 1);
        }

        // Re-render conversation messages
        if (this.conversationMessagesEl) {
            this.renderConversationMessages(this.conversationMessages, this.conversationMessagesEl);
        }

        this.showToast(this.t('entryDeleted'));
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

    // Handle image upload
    handleImageUpload() {
        const isMobile = /Android|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);
        
        if (isMobile) {
            this.showMobileOptions();
        } else {
            this.fileInput.click();
        }
    }

    // Handle image upload for private messages
    handlePrivateMessageImageUpload(contactUserId) {
        this.currentPrivateMessageContactId = contactUserId;
        const isMobile = /Android|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);
        
        if (isMobile) {
            this.showMobileOptions();
        } else {
            this.fileInput.click();
        }
    }

    // Show mobile options
    showMobileOptions() {
        this.mobileImageOptions.classList.add('show');
    }

    // Hide mobile options
    hideMobileOptions() {
        this.mobileImageOptions.classList.remove('show');
    }

    // Process image file
    async processImageFile(file) {
        if (!file) return;
        
        // If currentEntryDate is not set, try to use selectedDate
        if (!this.currentEntryDate) {
            this.currentEntryDate = this.selectedDate;
        }
        
        // If still not set, default to today
        if (!this.currentEntryDate) {
            this.currentEntryDate = this.formatDateKey(new Date());
        }
        
        this.hideMobileOptions();
        
        // Use currentEntryDate consistently for finding entries
        const entryDate = this.currentEntryDate;
        const entry = this.currentEntryId && this.entries[entryDate]
            ? this.entries[entryDate].find(e => e.id === this.currentEntryId)
            : null;
        
        if (file.size > 15 * 1024 * 1024) {
            alert(this.t('imageTooLarge'));
            return;
        }
        
        try {
            // Compress image before upload (main thread compression)
            const compressedBlob = await this.compressImage(file, 1920, 1920);
            
            // Log compression ratio for diagnostics
            const ratio = ((1 - compressedBlob.size / file.size) * 100).toFixed(1);
            // console.log(`Image compressed: ${(file.size / 1024).toFixed(0)}KB → ${(compressedBlob.size / 1024).toFixed(0)}KB (${ratio}% reduction)`);
            const imageUrl = await this.saveImage(compressedBlob);
            
            // Check if this is for a private message
            if (this.currentPrivateMessageContactId) {
                await this.attachImageToPrivateMessage(imageUrl, this.currentPrivateMessageContactId);
                this.currentPrivateMessageContactId = null;
            } else if (entry && entry.type === 'poll') {
                await this.attachImageToPoll(imageUrl, entry);
            } else {
                await this.attachImageToEntry(imageUrl);
            }
            
            // Reset file input to allow selecting the same file again
            this.fileInput.value = '';
            this.cameraInput.value = '';
        } catch (error) {
            console.error('Error processing image:', error);
            alert(this.t('alertImageProcessingFailed'));
        }
    }

    async attachImageToPoll(imageUrl, poll) {
        if (!poll.images) poll.images = [];
        poll.images.push(imageUrl);
        await this.supabase
            .from('polls')
            .update({ images: poll.images })
            .eq('id', poll.id);
        
        // Use currentEntryDate if available, otherwise use poll's date or selectedDate
        const targetDate = this.currentEntryDate || poll.date || this.selectedDate;
        
        this.loadEntriesForMonth(this.currentDate.getFullYear(), this.currentDate.getMonth(), true);
        this.renderEntries(targetDate);
        this.renderCalendar();
        // await this.sendPushNotification('image', poll.id);
        
        // Reset currentEntryDate after successful attachment
        this.currentEntryDate = null;
    }

    // Attach image to private message
    async attachImageToPrivateMessage(imageUrl, contactUserId) {
        if (!this.user || !contactUserId) return;
        
        // Create a private message with the image
        const payload = {
            sender_id: this.user.id,
            contact_id: contactUserId,
            message_text: '', // Empty text for image-only message
            images: [imageUrl],
            created_at: new Date().toISOString(),
            read: false,
            edited: false
        };
        
        try {
            const { data, error } = await this.supabase
                .from('private_messages')
                .insert(payload)
                .select()
                .single();
            
            if (error) throw error;
            
            // Add to local conversation state if we have a conversation container
            const conversationContainer = document.getElementById('conversationMessages');
            if (conversationContainer) {
                // Get sender username from user metadata
                const senderUsername = this.user.user_metadata?.username || null;
                // Create a temporary entry object for rendering (matching diary_entries format)
                const tempEntry = {
                    id: data.id,
                    user_id: data.sender_id,
                    username: senderUsername,
                    text: data.message_text,
                    images: data.images,
                    createdAt: data.created_at,
                    type: 'entry',
                    contact_id: contactUserId
                };
                
                // Render the new message immediately with date header if needed
                const messageDate = new Date(tempEntry.createdAt);
                const dateKey = this.formatDateKey(messageDate);
                
                // Determine if we need to add a date header
                let needDateHeader = false;
                const children = conversationContainer.children;
                if (children.length === 0) {
                    // No messages yet, we'll add a date header before the first message
                    needDateHeader = true;
                } else {
                    // Find the last element that has a data-date attribute (date header or message)
                    let lastDateElement = null;
                    for (let i = children.length - 1; i >= 0; i--) {
                        const child = children[i];
                        if (child.dataset.date) {
                            lastDateElement = child;
                            break;
                        }
                    }
                    if (!lastDateElement) {
                        // No element with data-date (should not happen), add header
                        needDateHeader = true;
                    } else if (lastDateElement.dataset.date !== dateKey) {
                        // Date changed, need a header
                        needDateHeader = true;
                    }
                }
                
                // Add date header if needed
                if (needDateHeader) {
                    const dateHeader = document.createElement('div');
                    dateHeader.className = 'conversation-date-header';
                    dateHeader.dataset.date = dateKey;
                    dateHeader.textContent = this.formatDate(dateKey);
                    conversationContainer.appendChild(dateHeader);
                }
                
                // Create and append the message
                const messageDiv = document.createElement('div');
                const isSent = tempEntry.user_id === this.user?.id;
                messageDiv.className = `conversation-message ${isSent ? 'sent' : 'received'}`;
                messageDiv.dataset.date = dateKey;
                
                const authorSpan = document.createElement('div');
                authorSpan.className = 'conversation-message-author';
                authorSpan.textContent = tempEntry.username || 'Unknown';
                
                const textSpan = document.createElement('div');
                textSpan.className = 'conversation-message-text';
                
                // If there's text, show it
                if (tempEntry.text && tempEntry.text.trim()) {
                    textSpan.textContent = tempEntry.text;
                }
                
                // If there are images, add them
                if (tempEntry.images && tempEntry.images.length > 0) {
                    tempEntry.images.forEach(imgUrl => {
                        const imgWrapper = document.createElement('div');
                        imgWrapper.className = 'conversation-image-wrapper';
                        const img = document.createElement('img');
                        img.src = imgUrl;
                        img.className = 'conversation-image-thumbnail';
                        img.loading = 'lazy';
                        img.addEventListener('click', () => this.showImageModal(imgUrl));
                        imgWrapper.appendChild(img);
                        textSpan.appendChild(imgWrapper);
                    });
                }
                
                const timeSpan = document.createElement('div');
                timeSpan.className = 'conversation-message-time';
                timeSpan.textContent = messageDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
                
                // messageDiv.appendChild(authorSpan);
                messageDiv.appendChild(textSpan);
                messageDiv.appendChild(timeSpan);
                
                conversationContainer.appendChild(messageDiv);
                conversationContainer.scrollTop = conversationContainer.scrollHeight;
            }
            
            // Send push notification for image
            await this.sendPushNotification('private_message', data.id, this.t('entryContainsImages'));
            
        } catch (error) {
            console.error('Error attaching image to private message:', error);
            alert(this.t('alertImageProcessingFailed'));
        }
    }

    // Attach image to entry
    async attachImageToEntry(imageUrl) {
        let entryRef;
        
        // Use currentEntryDate if available, otherwise fall back to selectedDate
        const targetDate = this.currentEntryDate || this.selectedDate;
        
        if (this.currentEntryId) {
            // Ensure entries array exists for the target date
            if (!this.entries[targetDate]) {
                this.entries[targetDate] = [];
            }
            
            const entry = this.entries[targetDate].find(e => e.id === this.currentEntryId);
            if (entry) {
                if (!entry.images) entry.images = [];
                entry.images.push(imageUrl);
                entryRef = entry;
            }
            this.currentEntryId = null;
        } else {
            if (!this.entries[targetDate]) {
                this.entries[targetDate] = [];
            }
            
            // Check if there's already an entry for today without text
            let existingEmptyEntry = this.entries[targetDate].find(e =>
                e.type === 'entry' && (!e.text || e.text.trim() === '') &&
                (!e.images || e.images.length === 0)
            );
            
            if (existingEmptyEntry) {
                // Use the existing empty entry
                if (!existingEmptyEntry.images) existingEmptyEntry.images = [];
                existingEmptyEntry.images.push(imageUrl);
                entryRef = existingEmptyEntry;
            } else {
                // Create a new entry
                const newEntry = {
                    id: Date.now().toString(),
                    user_id: this.user.id,
                    username: this.user.user_metadata?.username || null,
                    text: '',
                    images: [imageUrl],
                    type: 'entry',
                    createdAt: new Date().toISOString(),
                    updatedAt: new Date().toISOString()
                };
                this.entries[targetDate].push(newEntry);
                entryRef = newEntry;
            }
        }
        
        await this.saveEntries();
        this.renderEntries(targetDate);
        this.renderCalendar();
        
        // Send push notification for image
        if (entryRef && entryRef.id) {
            await this.sendPushNotification('image', entryRef.id, this.t('entryContainsImages'));
        }
        
        // Reset currentEntryDate after successful attachment
        this.currentEntryDate = null;
    }

    // Create entry for image upload
    createEntryForImageUpload() {
        // Only create a new entry if currentEntryId is not already set
        // (which happens when uploading from entry actions)
        if (this.currentEntryId) {
            return;
        }
        
        // Ensure selectedDate is set, default to today if not
        if (!this.selectedDate) {
            this.selectedDate = this.formatDateKey(new Date());
        }
        
        // Set currentEntryDate to selectedDate for image processing
        this.currentEntryDate = this.selectedDate;
        
        if (!this.entries[this.selectedDate]) {
            this.entries[this.selectedDate] = [];
        }
        
        // Check if there's already an entry for today without text or images
        let existingEmptyEntry = this.entries[this.selectedDate].find(e =>
            e.type === 'entry' && (!e.text || e.text.trim() === '') &&
            (!e.images || e.images.length === 0)
        );
        
        if (!existingEmptyEntry) {
            // Create a new empty entry for the image
            const newEntry = {
                id: Date.now().toString(),
                user_id: this.user.id,
                username: this.user.user_metadata?.username || null,
                text: '',
                images: [],
                type: 'entry',
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString()
            };
            this.entries[this.selectedDate].push(newEntry);
            this.currentEntryId = newEntry.id;
        } else {
            this.currentEntryId = existingEmptyEntry.id;
        }
    }
    
    // Show image modal
    async showImageModal(imageUrl) {
        this.modalImage.src = imageUrl;
        this.addModalCloseHandlers();
        this.modalManager.show('image');
    }

    // Close image modal
    closeImageModal() {
        this.modalManager.hide('image');
    }

    // Add modal close handlers
    addModalCloseHandlers() {
        this.handleEscKey = (e) => {
            if (e.key === 'Escape') this.closeImageModal();
        };
        this.handlePopState = () => {
            if (this.imageModal.classList.contains('show')) {
                this.closeImageModal();
                history.pushState(null, '', location.href);
            }
        };
        document.addEventListener('keydown', this.handleEscKey);
        window.addEventListener('popstate', this.handlePopState);
        history.pushState(null, '', location.href);
    }

    // Remove modal close handlers
    removeModalCloseHandlers() {
        if (this.handleEscKey) {
            document.removeEventListener('keydown', this.handleEscKey);
            this.handleEscKey = null;
        }
        if (this.handlePopState) {
            window.removeEventListener('popstate', this.handlePopState);
            this.handlePopState = null;
        }
    }

    // Load entry images
    async loadEntryImages(entryId, imageUrls) {
        const container = document.getElementById(`images-${entryId}`);
        if (!container) return;
        
        for (const imageUrl of imageUrls) {
            const img = document.createElement('img');
            img.className = 'image-thumbnail';
            img.dataset.src = imageUrl;
            img.loading = 'lazy';
            img.decoding = 'async';
            img.alt = this.t('image') || 'image';
            img.onclick = () => this.showImageModal(imageUrl);

            this.addImageDeleteHandlers(img, imageUrl, entryId);
            container.appendChild(img);

            // Create observer lazily
            if (!this._imgObserver && 'IntersectionObserver' in window) {
                this._imgObserver = new IntersectionObserver((entries, obs) => {
                    entries.forEach(en => {
                        if (en.isIntersecting) {
                            const i = en.target;
                            if (i.dataset && i.dataset.src) {
                                i.src = i.dataset.src;
                                i.removeAttribute('data-src');
                                obs.unobserve(i);
                            }
                        }
                    });
                }, { rootMargin: '200px' });
            }

            if (this._imgObserver) {
                this._imgObserver.observe(img);
            } else {
                // Fallback: set src immediately
                img.src = imageUrl;
            }
        }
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

    // Show image context menu
    showImageContextMenu(e, imageUrl, entryId) {
        this.currentImageUrl = imageUrl;
        this.currentImageEntryId = entryId;
        
        const menu = this.imageContextMenu;
        menu.style.left = `${e.pageX}px`;
        menu.style.top = `${e.pageY}px`;
        menu.classList.add('show');
        e.stopPropagation();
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

    // Confirm image deletion
    confirmImageDelete() {
        if (!this.currentImageUrl) return;
        
        this.hideImageContextMenu();
        this.hideImageActionsModal();
        if (confirm(this.t('deleteImageConfirm'))) {
            this.deleteImage(this.currentImageUrl, this.currentImageEntryId);
        }
    }

    // Delete image from storage
    async deleteImageFromStorage(imageUrl) {
        const urlParts = imageUrl.split('/object/public/diary-images/');
        if (urlParts.length > 1) {
            const filePath = decodeURIComponent(urlParts[1]);
            await this.supabase.storage
                .from('diary-images')
                .remove([filePath]);
        }
    }

    // Delete all user images from storage
    async deleteAllUserImages() {
        const { data: files } = await this.supabase.storage
            .from('diary-images')
            .list(this.user.id);
        
        if (files && files.length > 0) {
            const filePaths = files.map(file => `${this.user.id}/${file.name}`);
            await this.supabase.storage
                .from('diary-images')
                .remove(filePaths);
        }
    }

    // Delete image
    async deleteImage(imageUrl, entryId) {
        await this.deleteImageFromStorage(imageUrl);
        
        const entry = this.entries[this.selectedDate].find(e => e.id === entryId);
        const table = entry.type === 'poll' ? 'polls' : 'diary_entries';

        if (entry && entry.images) {
            entry.images = entry.images.filter(img => img !== imageUrl);
            if (entry.images.length === 0) {
                delete entry.images;
            }
            
            await this.supabase
                .from(table)
                .update({ 
                    images: entry.images || [],
                    updated_at: new Date().toISOString()
                })
                .eq('id', entryId);
            
            if ((!entry.text || entry.text.trim() === '') && !entry.images && entry.type !== 'poll') {
                await this.supabase
                    .from('diary_entries')
                    .delete()
                    .eq('id', entryId);
                    
                this.entries[this.selectedDate] = this.entries[this.selectedDate].filter(e => e.id !== entryId);
                if (this.entries[this.selectedDate].length === 0) {
                    delete this.entries[this.selectedDate];
                }
            }
        }
        
        this.loadEntriesForMonth(this.currentDate.getFullYear(), this.currentDate.getMonth(), true);
        this.renderEntries(this.selectedDate);
        this.renderCalendar();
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

        const { error } = await this.supabase.auth.resetPasswordForEmail(email, {
            redirectTo: `${window.location.origin}/`
        });

        if (error) {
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

        const { error } = await this.supabase.auth.updateUser({ password: newPassword });

        if (error) {
            alert(this.t('passwordUpdateError'));
        } else {
            alert(this.t('passwordUpdated'));
            this.hideUpdatePasswordModal();
        this.hideChangeUsernameModal();
            window.location.hash = '';
        }
    }

    // Show change username modal
    showChangeUsernameModal() {
        this.modalManager.show('changeUsername');
    }

    // Hide change username modal
    hideChangeUsernameModal() {
        this.modalManager.hide('changeUsername');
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
            const { data, error } = await this.supabase
                .from('users')
                .select('id, email, username, created_at')
                .not('username', 'is', null)
                // .neq('email', 'info@kaydansky.ru')
                .eq('ai_user', false)
                .order('created_at', { ascending: false });

            if (!error && data && data.length > 0) {
                users = data.map(u => ({
                    id: u.id,
                    username: u?.username || u.email || 'Unknown',
                    created_at: u.created_at
                }));
            }
        } catch (err) {
            // ignore and fallback
        }

        // Fallback: derive users from diary_entries if `users` table isn't available
        if (!users || users.length === 0) {
            try {
                const { data: entries } = await this.supabase
                    .from('diary_entries')
                    .select('user_id, username, created_at')
                    .not('username', 'is', null);

                const map = new Map();
                if (entries && entries.length) {
                    entries.forEach(e => {
                        const key = e.user_id || e.username || Date.now().toString();
                        const seen = map.get(key);
                        const created = e.created_at ? new Date(e.created_at) : null;
                        if (!seen) {
                            map.set(key, {
                                id: e.user_id,
                                username: e.username || 'Unknown',
                                created_at: e.created_at
                            });
                        } else if (created && new Date(seen.created_at) > created) {
                            // keep earliest seen date as registration proxy
                            map.set(key, {
                                id: e.user_id,
                                username: e.username || 'Unknown',
                                created_at: e.created_at
                            });
                        }
                    });
                }

                users = Array.from(map.values()).sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
            } catch (err) {
                console.error('Failed to load users:', err);
            }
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
            const { data, error } = await this.supabase
                .from('private_messages')
                .select('id, message_text, created_at, sender_id, contact_id')
                .or(`sender_id.eq.${userId},contact_id.eq.${userId}`)
                .order('created_at', { ascending: false });

            if (error) {
                console.error('Error fetching private messages:', error);
                return new Map();
            }

            // Group by the other user (contact)
            const contactMap = new Map();
            data.forEach(msg => {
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
                        created_at: msg.created_at,
                        user_id: msg.sender_id,
                        contact_id: msg.contact_id
                    });
                }
            });
            return contactMap;
        } catch (err) {
            console.error('Failed to fetch private messages:', err);
            return new Map();
        }
    }

    // Fetch private conversation between logged-in user and a specific contact user
    // Optional parameters for pagination:
    // - limit: number of messages to fetch (default: 20)
    // - beforeDate: fetch messages older than this date (ISO string)
    // - beforeId: if beforeDate matches multiple messages, use ID for exact cursor
    async fetchPrivateConversation(contactUserId, limit = 20, beforeDate = null, beforeId = null) {
        if (!this.user) {
            return [];
        }
        const userId = this.user.id;
        try {
            // Build query
            let query = this.supabase
                .from('private_messages')
                .select('*')
                .or(`and(sender_id.eq.${userId},contact_id.eq.${contactUserId}),and(sender_id.eq.${contactUserId},contact_id.eq.${userId})`);
            
            // If beforeDate is provided, fetch messages older than that date
            if (beforeDate) {
                if (beforeId) {
                    // Complex cursor: (created_at < beforeDate) OR (created_at = beforeDate AND id < beforeId)
                    // Supabase doesn't support OR with AND easily, so we'll use two filters
                    // Instead, we can use lt('created_at', beforeDate) and also handle equal timestamps separately
                    // For simplicity, we'll use lt('created_at', beforeDate) and then filter out duplicates client-side
                    query = query.lt('created_at', beforeDate);
                } else {
                    query = query.lt('created_at', beforeDate);
                }
            }
            
            // Fetch messages in descending order (newest first) with limit
            const { data, error } = await query
                .order('created_at', { ascending: false })
                .order('id', { ascending: false })
                .limit(limit);

            if (error) {
                console.error('Error fetching private conversation:', error);
                return [];
            }
            
            // Reverse to chronological order for display
            const chronologicalData = [...data].reverse();
            
            // Get usernames from cached users (excludes current user)
            const users = await this.fetchUsers();
            const userMap = new Map(users.map(u => [u.id, u.username]));
            // Add current user to map for sender username lookup
            if (this.user && this.user.id) {
                const currentUsername = this.user.user_metadata?.username || this.user.email || 'Unknown';
                userMap.set(this.user.id, currentUsername);
            }
            
            // Map private_messages entries to diary_entries-like format for compatibility
            const mappedData = chronologicalData.map(msg => {
                // Extract date from created_at (YYYY-MM-DD)
                const date = new Date(msg.created_at).toISOString().split('T')[0];
                // Determine if the message is edited
                const isEdited = msg.edited || false;
                const editDate = msg.edit_timestamp || null;
                // Get sender username from user map
                const senderUsername = userMap.get(msg.sender_id) || null;
                
                // For parent entry, we need to fetch its details if exists
                let parentEntry = null;
                if (msg.parent_entry_id) {
                    // Find parent message in the same data array (since we fetched all messages between these users)
                    const parentMsg = chronologicalData.find(m => m.id === msg.parent_entry_id);
                    if (parentMsg) {
                        const parentUsername = userMap.get(parentMsg.sender_id) || null;
                        parentEntry = {
                            id: parentMsg.id,
                            username: parentUsername,
                            text: this.truncateQuote(parentMsg.message_text) || null,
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
                    date: date,
                    contact_id: msg.contact_id,
                    parent_entry: parentEntry
                };
            });
            // Process entries using existing helper
            const processed = mappedData.map(entry => this._processDiaryEntry(entry, null));
            // Load like/dislike data for these entries
            const entryIds = processed.map(e => e.id).filter(id => id && id.includes('-'));
            if (entryIds.length > 0) {
                await this.loadLikeDislikeDataForEntries(entryIds, processed);
            }
            return processed;
        } catch (err) {
            console.error('Failed to fetch private conversation:', err);
            return [];
        }
    }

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

    // Load more conversation messages (for lazy loading)
    async loadMoreConversationMessages() {
        if (!this.currentViewingUserId || this.isLoadingMoreMessages || !this.conversationHasMoreMessages) {
            return;
        }
        
        const conversationMessagesEl = document.getElementById('conversationMessages');
        if (!conversationMessagesEl) return;
        
        // Show loading indicator at top
        const loadingIndicator = document.createElement('div');
        loadingIndicator.className = 'conversation-loading';
        loadingIndicator.textContent = 'Загрузка более старых сообщений...';
        conversationMessagesEl.insertBefore(loadingIndicator, conversationMessagesEl.firstChild);
        
        this.isLoadingMoreMessages = true;
        
        try {
            // Fetch older messages (before the oldest loaded message)
            const olderMessages = await this.fetchPrivateConversation(
                this.currentViewingUserId,
                20, // limit
                this.conversationOldestDate, // beforeDate
                this.conversationOldestId    // beforeId
            );
            
            // Remove loading indicator
            if (loadingIndicator.parentNode) {
                loadingIndicator.remove();
            }
            
            if (olderMessages.length === 0) {
                // No more messages to load
                this.conversationHasMoreMessages = false;
                return;
            }
            
            // Filter out any duplicates that might already be in conversationMessages
            const existingIds = new Set(this.conversationMessages.map(msg => msg.id));
            const newMessages = olderMessages.filter(msg => !existingIds.has(msg.id));
            
            if (newMessages.length === 0) {
                // All fetched messages are duplicates (should not happen with proper cursor)
                // Still update cursor to prevent infinite loop
                if (olderMessages.length > 0) {
                    const oldestMessage = olderMessages[0];
                    this.conversationOldestDate = oldestMessage.created_at;
                    this.conversationOldestId = oldestMessage.id;
                }
                return;
            }
            
            // Prepend new messages to conversationMessages array
            this.conversationMessages = [...newMessages, ...this.conversationMessages];
            
            // Update oldest date and id
            if (newMessages.length > 0) {
                const oldestMessage = newMessages[0]; // Already in chronological order
                this.conversationOldestDate = oldestMessage.created_at;
                this.conversationOldestId = oldestMessage.id;
            }
            
            // If we received fewer messages than the limit, likely no more messages
            if (olderMessages.length < 20) {
                this.conversationHasMoreMessages = false;
            }
            
            // Render older messages at the top
            this.renderConversationMessages(newMessages, conversationMessagesEl, true);
            
        } catch (error) {
            console.error('Failed to load more conversation messages:', error);
            // Remove loading indicator on error
            if (loadingIndicator.parentNode) {
                loadingIndicator.remove();
            }
        } finally {
            this.isLoadingMoreMessages = false;
        }
    }

    // Render users into a given list element
    renderUserList(users, listElement, privateMessagesMap = null) {
        if (!listElement) return;
        listElement.innerHTML = '';
        const dateOpts = { year: 'numeric', month: 'short', day: 'numeric' };
        users.forEach(u => {
            const li = document.createElement('li');
            li.className = 'clickable-user-item';
            li.dataset.userId = u.id || '';
            li.dataset.username = u.username || 'Unknown';
            
            // Create container for username and preview
            const container = document.createElement('div');
            container.className = 'user-item-container';
            
            const nameSpan = document.createElement('span');
            nameSpan.className = 'user-name';
            nameSpan.textContent = u.username;
            container.appendChild(nameSpan);
            
            // Add preview if private messages map is provided
            if (privateMessagesMap && u.id) {
                const previewSpan = document.createElement('span');
                previewSpan.className = 'message-preview';
                const entry = privateMessagesMap.get(u.id);
                if (entry && entry.text) {
                    // Extract first 5 words
                    const words = entry.text.trim().split(/\s+/);
                    const preview = words.slice(0, 5).join(' ');
                    previewSpan.textContent = preview;
                } else {
                    previewSpan.textContent = 'Нет сообщений';
                    previewSpan.classList.add('no-messages');
                }
                container.appendChild(previewSpan);
            }
            
            li.appendChild(container);
            
            // Add click handler to show user entries or private conversation
            li.addEventListener('click', () => {
                if (privateMessagesMap) {
                    // If we have a private messages map, show private conversation
                    this.showPrivateConversation(u.id, u.username);
                } else {
                    // Otherwise show public entries
                    this.showUserEntriesModal(u.id, u.username);
                }
            });
            
            listElement.appendChild(li);
        });
    }

    // Load contacts list (for contacts section)
    async loadContactsList(forceReload = false) {
        const contactsList = document.getElementById('contactsPeopleList');
        if (!contactsList) return;
        
        // Ensure contacts list section is visible, conversation section hidden
        const contactsListSection = document.getElementById('contactsListSection');
        const conversationSection = document.getElementById('conversationSection');
        
        // Deny access to contacts list for not authenticated users
        if (!this.user || this.user.is_anonymous === true) {
            // Keep contacts list section hidden
            if (contactsListSection) contactsListSection.classList.add('hidden');
            if (conversationSection) conversationSection.classList.add('hidden');
            // Optionally show a message (could be implemented later)
            return;
        }
        
        if (contactsListSection) contactsListSection.classList.remove('hidden');
        if (conversationSection) conversationSection.classList.add('hidden');
        
        // Reset current viewing contact
        this.currentViewingUserId = null;
        this.currentViewingUsername = null;
        
        // Only load once per session unless forced
        if (this.contactsLoaded && !forceReload) {
            return;
        }

        const users = await this.fetchUsers();
        const privateMessagesMap = await this.fetchPrivateMessages();
        this.renderUserList(users, contactsList, privateMessagesMap);
        this.contactsLoaded = true;
    }

    // Show people modal
    async showPeopleModal() {
        const users = await this.fetchUsers();
        const peopleList = document.getElementById('peopleList');
        this.renderUserList(users, peopleList);
        this.modalManager.show('people');
    }

    // Hide people modal
    hidePeopleModal() {
        this.modalManager.hide('people');
    }

    // Show user entries modal
    async showUserEntriesModal(userId, username) {
        // Store current viewing user
        this.currentViewingUserId = userId;
        this.currentViewingUsername = username;
        
        // Update modal title and user info
        const titleElement = document.getElementById('userEntriesTitle');
        const infoElement = document.getElementById('userEntriesInfo');
        
        if (titleElement) {
            titleElement.textContent = `${this.t('userEntriesTitle') || 'Записи пользователя'}: ${username}`;
        }
        
        if (infoElement) {
            infoElement.textContent = `${this.t('viewingUserEntries') || 'Просмотр записей пользователя'}: ${username}`;
        }
        
        // Show loading state
        const loadingElement = document.getElementById('userEntriesLoading');
        const emptyElement = document.getElementById('userEntriesEmpty');
        const listElement = document.getElementById('userEntriesList');
        const loadMoreBtn = document.getElementById('loadMoreEntriesBtn');
        
        if (loadingElement) loadingElement.classList.remove('hidden');
        if (emptyElement) emptyElement.classList.add('hidden');
        if (listElement) listElement.innerHTML = '';
        if (loadMoreBtn) loadMoreBtn.classList.add('hidden');
        
        // Reset pagination
        this.userEntriesOffset = 0;
        this.userEntriesHasMore = true;
        
        try {
            // Fetch user entries
            const entries = await this.getUserEntries(userId, username, 20, 0);
            
            // Hide loading
            if (loadingElement) loadingElement.classList.add('hidden');
            
            if (!entries || entries.length === 0) {
                // Show empty state
                if (emptyElement) emptyElement.classList.remove('hidden');
                return;
            }

            // Render entries
            this.renderUserEntries(entries, listElement);
            
            // Show load more button if there might be more entries
            if (entries.length >= 20 && loadMoreBtn) {
                loadMoreBtn.classList.remove('hidden');
                this.userEntriesHasMore = true;
            } else {
                this.userEntriesHasMore = false;
            }
            
            // Show the modal
            this.modalManager.show('userEntries');
            
        } catch (error) {
            console.error('Failed to load user entries:', error);
            if (loadingElement) loadingElement.classList.add('hidden');
            if (emptyElement) {
                emptyElement.textContent = this.t('loadError') || 'Ошибка загрузки';
                emptyElement.classList.remove('hidden');
            }
        }
    }

    // Show private conversation in contacts tab (not modal)
    async showPrivateConversation(contactUserId, contactUsername) {
        // Store current viewing contact
        this.currentViewingUserId = contactUserId;
        this.currentViewingUsername = contactUsername;
        
        // Reset conversation state
        this.conversationMessages = [];
        this.conversationOldestDate = null;
        this.conversationOldestId = null;
        this.isLoadingMoreMessages = false;
        this.conversationHasMoreMessages = true;
        
        // Get DOM elements
        const contactsListSection = document.getElementById('contactsListSection');
        const conversationSection = document.getElementById('conversationSection');
        const conversationContactName = document.getElementById('conversationContactName');
        const conversationMessages = document.getElementById('conversationMessages');
        const conversationInput = document.getElementById('conversationInput');
        const conversationSendBtn = document.getElementById('conversationSendBtn');
        
        // Remove previous scroll handler if exists
        if (this.conversationScrollHandler && conversationMessages) {
            conversationMessages.removeEventListener('scroll', this.conversationScrollHandler);
            this.conversationScrollHandler = null;
        }
        
        const setupConversationSendHandlers = () => {
            if (!conversationSendBtn || !conversationInput || !conversationSendBtn.parentNode || !conversationInput.parentNode) return;

            const newSendBtn = conversationSendBtn.cloneNode(true);
            conversationSendBtn.parentNode.replaceChild(newSendBtn, conversationSendBtn);
            const newInput = conversationInput.cloneNode(true);
            conversationInput.parentNode.replaceChild(newInput, conversationInput);
            // Also clone the image button if it exists
            const conversationImageBtn = document.getElementById('conversationImageBtn');
            if (conversationImageBtn && conversationImageBtn.parentNode) {
                const newImageBtn = conversationImageBtn.cloneNode(true);
                conversationImageBtn.parentNode.replaceChild(newImageBtn, conversationImageBtn);
            }

            const freshSendBtn = document.getElementById('conversationSendBtn');
            const freshInput = document.getElementById('conversationInput');
            const freshImageBtn = document.getElementById('conversationImageBtn');
            if (!freshSendBtn || !freshInput) return;

            freshInput.addEventListener('input', function() {
                this.style.height = 'auto';
                this.style.height = (this.scrollHeight) + 'px';
            });

            const sendMessage = async () => {
                const text = freshInput.value.trim();
                if (!text || !this.user) return;

                freshInput.disabled = true;
                freshSendBtn.disabled = true;
                if (freshImageBtn) freshImageBtn.disabled = true;

                try {
                    await this.saveConversationMessage(contactUserId, text);
                    freshInput.value = '';
                    freshInput.style.height = 'auto';
                } catch (error) {
                    console.error('Failed to send message:', error);
                    this.showToast(this.t('errorSavingEntry'));
                } finally {
                    freshInput.disabled = false;
                    freshSendBtn.disabled = false;
                    if (freshImageBtn) freshImageBtn.disabled = false;
                    freshInput.focus();
                }
            };

            freshSendBtn.addEventListener('click', sendMessage.bind(this));
            freshInput.addEventListener('keydown', (e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    sendMessage.call(this);
                }
            });

            // Add event listener for image button
            if (freshImageBtn) {
                freshImageBtn.addEventListener('click', () => {
                    this.handlePrivateMessageImageUpload(contactUserId);
                });
            }

            freshInput.focus();
        };
        
        if (contactsListSection) contactsListSection.classList.add('hidden');
        if (conversationSection) conversationSection.classList.remove('hidden');
        if (conversationContactName) conversationContactName.textContent = contactUsername;
        
        // Clear previous messages
        if (conversationMessages) conversationMessages.innerHTML = '';
        
        // Show loading state
        conversationMessages.innerHTML = '<div class="conversation-empty">Загрузка сообщений...</div>';
        
        try {
            // Fetch private conversation (last 20 messages)
            const entries = await this.fetchPrivateConversation(contactUserId, 20);
            
            // Clear loading
            conversationMessages.innerHTML = '';
            
            if (!entries || entries.length === 0) {
                conversationMessages.innerHTML = '<div class="conversation-empty">Нет сообщений. Начните диалог!</div>';
                // Focus input for new message
                if (conversationInput) {
                    conversationInput.focus();
                }
                setupConversationSendHandlers();
                return;
            }
            
            // Store loaded messages and oldest date/id
            this.conversationMessages = entries;
            if (entries.length > 0) {
                const oldestMessage = entries[0]; // Messages are in chronological order
                this.conversationOldestDate = oldestMessage.created_at;
                this.conversationOldestId = oldestMessage.id;
            }
            
            // Render conversation messages
            this.renderConversationMessages(entries, conversationMessages);
            
            // Scroll to bottom
            setTimeout(() => {
                conversationMessages.scrollTop = conversationMessages.scrollHeight;
            }, 100);
            
            // Add scroll event listener for lazy loading
            this.conversationScrollHandler = () => {
                // Load more messages when scrolled near the top
                if (conversationMessages.scrollTop < 100 && !this.isLoadingMoreMessages && this.conversationHasMoreMessages) {
                    this.loadMoreConversationMessages();
                }
            };
            conversationMessages.addEventListener('scroll', this.conversationScrollHandler);
            
            // Attach send and image button handlers after messages are rendered
            setupConversationSendHandlers();
        } catch (error) {
            console.error('Failed to load private conversation:', error);
            conversationMessages.innerHTML = '<div class="conversation-empty">Ошибка загрузки сообщений</div>';
            setupConversationSendHandlers();
        }
        
        // Setup back button using event delegation on conversation section
        const conversationSectionEl = document.getElementById('conversationSection');
        if (conversationSectionEl) {
            
            // Remove any previous delegation handler
            if (this._conversationDelegationHandler) {
                conversationSectionEl.removeEventListener('click', this._conversationDelegationHandler, true);
            }
            
            // Create new delegation handler
            this._conversationDelegationHandler = (e) => {
                const backBtn = e.target.closest('#conversationBackBtn');
                if (backBtn) {
                    e.preventDefault();
                    e.stopPropagation();
                    this._handleConversationBack();
                }
            };
            
            // Add event listener with capture phase to ensure we get the event first
            conversationSectionEl.addEventListener('click', this._conversationDelegationHandler, true);
        }
        
        // Setup browser/device back button handler using History API
        // Remove any previous popstate handler for conversation
        if (this._conversationPopStateHandler) {
            window.removeEventListener('popstate', this._conversationPopStateHandler);
        }
        
        // Create new popstate handler for conversation
        this._conversationPopStateHandler = () => {
            const conversationSection = document.getElementById('conversationSection');
            if (conversationSection && !conversationSection.classList.contains('hidden')) {
                this._handleConversationBack();
                history.pushState({ view: 'contacts' }, '', location.href);
            }
        };
        
        // Add popstate listener for browser/device back button
        window.addEventListener('popstate', this._conversationPopStateHandler);
        
        // Push state to history so back button will trigger popstate
        history.pushState({ view: 'conversation', contactUserId, contactUsername }, '', location.href);
        
        // Also set up direct button handler as backup
        const conversationBackBtn = document.getElementById('conversationBackBtn');
        if (conversationBackBtn) {
            conversationBackBtn.onclick = (e) => {
                e.preventDefault();
                e.stopPropagation();
                this._handleConversationBack();
                return false;
            };
            
            // Ensure button is clickable
            conversationBackBtn.style.pointerEvents = 'auto';
            conversationBackBtn.style.cursor = 'pointer';
        }

        // Make sure buttons are initialized with fresh handlers
        setupConversationSendHandlers();
    }

    // Render conversation messages
    // prepend: if true, messages are inserted at the beginning; otherwise appended at the end
    renderConversationMessages(entries, container, prepend = false) {
        if (!container) return;
        
        // Create document fragment for better performance
        const fragment = document.createDocumentFragment();
        
        const existingBoundaryDateKey = (() => {
            if (!container || !container.children || container.children.length === 0) {
                return null;
            }
            if (prepend) {
                for (let i = 0; i < container.children.length; i++) {
                    const child = container.children[i];
                    if (child.dataset.date) {
                        return child.dataset.date;
                    }
                }
            } else {
                for (let i = container.children.length - 1; i >= 0; i--) {
                    const child = container.children[i];
                    if (child.dataset.date) {
                        return child.dataset.date;
                    }
                }
            }
            return null;
        })();
        
        let lastDateKey = existingBoundaryDateKey;
        
        entries.forEach(entry => {
            // Extract date key (YYYY-MM-DD) from createdAt
            const messageDate = new Date(entry.createdAt);
            const dateKey = this.formatDateKey(messageDate);
            
            // If date changed, add a date header
            if (dateKey !== lastDateKey) {
                const dateHeader = document.createElement('div');
                dateHeader.className = 'conversation-date-header';
                dateHeader.dataset.date = dateKey; // Store date for reference
                // Format date for display
                dateHeader.textContent = this.formatDate(dateKey);
                fragment.appendChild(dateHeader);
                lastDateKey = dateKey;
            }
            
            const messageDiv = document.createElement('div');
            const isSent = entry.user_id === this.user?.id;
            messageDiv.className = `conversation-message ${isSent ? 'sent' : 'received'}`;
            messageDiv.dataset.date = dateKey; // Store date for later reference
            messageDiv.dataset.entryId = entry.id; // Store entry ID for actions
            
            // Long press and right click handlers for private message actions
            let longPressTimer;
            messageDiv.addEventListener('touchstart', (e) => {
                longPressTimer = setTimeout(() => {
                    e.preventDefault();
                    this.showPrivateMessageActionsModal(entry.id, dateKey);
                }, 600);
            });
            
            messageDiv.addEventListener('touchend', () => {
                clearTimeout(longPressTimer);
            });
            
            messageDiv.addEventListener('touchmove', () => {
                clearTimeout(longPressTimer);
            });
            
            messageDiv.addEventListener('contextmenu', (e) => {
                e.preventDefault();
                this.showPrivateMessageActionsModal(entry.id, dateKey);
            });
            
            const authorSpan = document.createElement('div');
            authorSpan.className = 'conversation-message-author';
            authorSpan.textContent = entry.username || 'Unknown';
            
            const textSpan = document.createElement('div');
            textSpan.className = 'conversation-message-text';
            
            // If there's text, show it
            if (entry.text && entry.text.trim()) {
                textSpan.textContent = entry.text;
            }
            
            // If there are images, add them
            if (entry.images && entry.images.length > 0) {
                entry.images.forEach(imgUrl => {
                    const imgWrapper = document.createElement('div');
                    imgWrapper.className = 'conversation-image-wrapper';
                    const img = document.createElement('img');
                    img.src = imgUrl;
                    img.className = 'conversation-image-thumbnail';
                    img.loading = 'lazy';
                    img.addEventListener('click', () => this.showImageModal(imgUrl));
                    imgWrapper.appendChild(img);
                    textSpan.appendChild(imgWrapper);
                });
            }
            
            const timeSpan = document.createElement('div');
            timeSpan.className = 'conversation-message-time';
            timeSpan.textContent = messageDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
            
            // messageDiv.appendChild(authorSpan);
            messageDiv.appendChild(textSpan);
            messageDiv.appendChild(timeSpan);
            
            fragment.appendChild(messageDiv);
        });
        
        if (prepend && container.firstChild) {
            container.insertBefore(fragment, container.firstChild);
        } else {
            container.appendChild(fragment);
        }
    }

    // Save conversation message (similar to saveEntry but with contact_id)
    async saveConversationMessage(contactUserId, text) {
        if (!text) return;
        if (text.length > 1000) {
            alert(this.t('entryTextMaxLength'));
            return;
        }

        // Get conversation send button and input
        const conversationSendBtn = document.getElementById('conversationSendBtn');
        const conversationInput = document.getElementById('conversationInput');
        
        // Show spinner and disable buttons if elements exist
        if (conversationSendBtn) {
            conversationSendBtn.disabled = true;
            conversationSendBtn.classList.add('spinning');
        }
        if (conversationInput) {
            conversationInput.disabled = true;
        }

        const payload = {
            sender_id: this.user.id,
            contact_id: contactUserId,
            message_text: text,
            images: [],
            created_at: new Date().toISOString(),
            read: false,
            edited: false
        };

        try {
            const { data, error } = await this.supabase
                .from('private_messages')
                .insert(payload)
                .select()
                .single();

            if (error) throw error;

            // Add to local conversation state if we have a conversation container
            const conversationContainer = document.getElementById('conversationMessages');
            if (conversationContainer) {
                // Get sender username from user metadata
                const senderUsername = this.user.user_metadata?.username || null;
                // Create a temporary entry object for rendering (matching diary_entries format)
                const tempEntry = {
                    id: data.id,
                    user_id: data.sender_id,
                    username: senderUsername,
                    text: data.message_text,
                    createdAt: data.created_at,
                    type: 'entry',
                    contact_id: contactUserId
                };

                // Keep local conversation state in sync
                if (!Array.isArray(this.conversationMessages)) {
                    this.conversationMessages = [];
                }
                this.conversationMessages.push(tempEntry);

                // Use the shared conversation renderer so the long-press/right-click handlers attach properly
                this.renderConversationMessages([tempEntry], conversationContainer);
                conversationContainer.scrollTop = conversationContainer.scrollHeight;
            }

            // Send push notification (using message_text for truncation)
            await this.sendPushNotification('private_message', data.id, this.truncateMessage(data.message_text));
            
            return data;
        } catch (error) {
            console.error('Error saving conversation message:', error);
            this.showToast(this.t('errorSavingEntry'));
            throw error;
        } finally {
            // Restore buttons
            if (conversationSendBtn) {
                conversationSendBtn.classList.remove('spinning');
                conversationSendBtn.disabled = false;
            }
            if (conversationInput) {
                conversationInput.disabled = false;
            }
        }
    }

    // Render user entries to the list
    renderUserEntries(entries, listElement) {
        if (!listElement) return;
        
        entries.forEach(entry => {
            let element;
            if (entry.type === 'entry') {
                element = this.createEntryElementModal(entry, entry.date);
            } else if (entry.type === 'poll') {
                element = this.createPollElement(entry, entry.date);
            } else {
                return;
            }
            
            listElement.appendChild(element);
        });

        // Load images for entries that have them
        entries.forEach(entry => {
            if (entry.images && entry.images.length > 0) {
                this.loadEntryImages(entry.id, entry.images);
            }
        });
        
        // Update like/dislike counts for diary entries
        const diaryEntryIds = entries
            .filter(e => e.type === 'entry')
            .map(e => e.id);
            
        if (diaryEntryIds.length > 0) {
            this.refreshLikeDislikeCounts(diaryEntryIds);
        }
        
        // Update poll countdowns
        const polls = entries.filter(e => e.type === 'poll');
        if (polls.length > 0) {
            this.updatePollCountdowns(polls);
        }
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

            const date = entry.parentEntry.createdAt 
            ? new Date(entry.parentEntry.createdAt).toLocaleDateString('ru-Ru', { day: '2-digit', month: '2-digit', year: 'numeric' }) 
            + ' ' + new Date(entry.parentEntry.createdAt).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', hour12: false }) 
            : '';
            
            const author = document.createElement('span');
            author.className = 'reply-quote-author';
            author.innerHTML = `— ${this.escapeHtml(entry.parentEntry.username)}<br>${date}`;
            
            const text = document.createElement('div');
            text.className = 'reply-quote-text';
            
            // Strip footnote references like [1] from the text
            const cleanParentText = (entry.parentEntry.text || '').replace(/\[\d+\]/g, '');
            text.innerHTML = this.truncateText(cleanParentText);
            
            quote.appendChild(author);
            quote.appendChild(text);
            contentDiv.appendChild(quote);

            // Make quote clickable to navigate to parent entry
            quote.style.cursor = 'pointer';
            quote.addEventListener('click', () => {
                const parentDate = entry.parentEntry.createdAt 
                    ? new Date(entry.parentEntry.createdAt).toISOString().split('T')[0]
                    : null;
                if (parentDate && entry.parentEntry.id) {
                    // Navigate to parent entry using in-app routing (preserves mobile styles)
                    const [year, month, day] = parentDate.split('-').map(Number);
                    this.currentDate = new Date(year, month - 1, day);
                    this.selectedDate = parentDate;
                    this.loadEntriesForMonth(year, month - 1).then(() => {
                        this.renderCalendar();
                        this.showEntries(parentDate);
                        this.entriesSection.classList.remove('hidden');
                        this.scrollToEntry(entry.parentEntry.id);
                    });
                }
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

    // Share app
    async shareApp() {
        this.hideHeaderMenu();
        if (navigator.share) {
            try {
                await navigator.share({
                    title: this.t('appTitle'),
                    text: this.t('appSubtitle'),
                    url: APP_SHARE_URL
                });
            } catch (err) {
                if (err.name !== 'AbortError') {
                    console.log('Share failed:', err);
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
            const { data: existingUsers } = await this.supabase
                .from('diary_entries')
                .select('username')
                .ilike('username', newUsername)
                .limit(1);
            
            if (existingUsers && existingUsers.length > 0) {
                alert(this.t('usernameTaken'));
                return;
            }
            
            const { error } = await this.supabase.auth.updateUser({
                data: { username: newUsername }
            });
            
            if (error) throw error;
            
            this.user.user_metadata.username = newUsername;
            this.updateAuthUI();
            alert(this.t('alertUsernameChanged'));
            this.hideChangeUsernameModal();
            
            if (this.selectedDate) {
                this.renderEntries(this.selectedDate);
            }
        } catch (error) {
            console.error('Error updating username:', error);
            alert(this.t('alertUsernameChangeFailed') + error.message);
        }
    }

    // Delete all entries
    async deleteAllEntries() {
        if (!confirm(this.t('deleteAllEntriesConfirm'))) return;
        
        this.hideAccountModal();
        
        const { error } = await this.supabase
            .from('diary_entries')
            .delete()
            .eq('user_id', this.user.id);
        
        if (error) {
            alert(this.t('errorDeletingEntries') + error.message);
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
        
        await this.deleteAllUserImages();
        
        await this.supabase
            .from('diary_entries')
            .update({ images: [] })
            .eq('user_id', this.user.id);
        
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
            const { data: { session } } = await this.supabase.auth.getSession();
            
            await fetch(`${SUPABASE_URL}/functions/v1/delete-account`, {
                method: 'POST',
                headers: {
                    'Authorization': `Bearer ${session.access_token}`,
                    'Content-Type': 'application/json'
                }
            });
            
            await this.supabase.auth.signOut();
            this.showToast(this.t('accountDeleted'));
        } catch (error) {
            // console.error('Failed to delete account:', error);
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

    // Clear cache and reload
    async clearCache() {
        this.hideHeaderMenu();
        if ('serviceWorker' in navigator) {
            const registrations = await navigator.serviceWorker.getRegistrations();
            for (const registration of registrations) {
                await registration.unregister();
            }
        }
        if ('caches' in window) {
            const cacheNames = await caches.keys();
            await Promise.all(cacheNames.map(name => caches.delete(name)));
        }
        window.location.reload();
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

    // Initialize swipe and wheel navigation for calendar
    initSwipeAndWheelNavigation() {
        let startX = 0;
        let startY = 0;
        
        // Touch events for swipe navigation
        this.calendarDays.addEventListener('touchstart', (e) => {
            startX = e.touches[0].clientX;
            startY = e.touches[0].clientY;
            this.calendarDays.style.transition = 'none';
        }, { passive: true });
        
        this.calendarDays.addEventListener('touchmove', (e) => {
            if (!startX) return;
            
            const currentX = e.touches[0].clientX;
            const diffX = currentX - startX;
            
            // Only move if horizontal movement is dominant
            if (Math.abs(diffX) > 10) {
                const translateX = Math.max(-100, Math.min(100, diffX * 0.3));
                this.calendarDays.style.transform = `translateX(${translateX}px)`;
            }
        }, { passive: true });
        
        this.calendarDays.addEventListener('touchend', (e) => {
            if (!startX || !startY) return;
            
            const endX = e.changedTouches[0].clientX;
            const endY = e.changedTouches[0].clientY;
            const diffX = startX - endX;
            const diffY = startY - endY;
            
            this.calendarDays.style.transition = '';
            this.calendarDays.style.transform = '';
            
            // Only trigger if horizontal swipe is dominant and significant
            if (Math.abs(diffX) > Math.abs(diffY) && Math.abs(diffX) > 50) {
                const direction = diffX > 0 ? 1 : -1;
                
                // Prevent swipe to future months
                if (!this.canNavigateToFuture(direction)) return;
                
                this.animatePageTurn(direction);
            }
            
            startX = 0;
            startY = 0;
        }, { passive: true });
        
        // Mouse wheel navigation for desktop
        // this.calendarDays.addEventListener('wheel', (e) => {
        //     e.preventDefault();
        //     const direction = e.deltaY > 0 ? 1 : -1;
            
        //     // Prevent wheel navigation to future months
        //     if (!this.canNavigateToFuture(direction)) return;
            
        //     this.changeMonth(direction);
        // }, { passive: false });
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
        const { data: entryData } = await this.supabase
            .from('diary_entries')
            .select('date')
            .or(`fire_time.is.null,fire_time.lte.now`)
            .order('date', { ascending: true });
        
        // Get dates from polls
        const { data: pollData } = await this.supabase
            .from('polls')
            .select('date')
            .order('date', { ascending: true });
        
        // Combine dates from both sources
        const allDates = [];
        
        if (entryData && entryData.length > 0) {
            allDates.push(...entryData.map(entry => entry.date));
        }
        
        if (pollData && pollData.length > 0) {
            allDates.push(...pollData.map(poll => poll.date));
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
        
        this.entryNavigation.classList.remove('hidden');
        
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
        this.entryForm.classList.add('hidden');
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
                this._fetchDiaryEntries({ userId, limit, offset }),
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
                this._fetchDiaryEntries({ date: this.selectedDate }),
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
    _handleConversationBack() {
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
        
        // Clean up conversation-specific popstate handler
        if (this._conversationPopStateHandler) {
            window.removeEventListener('popstate', this._conversationPopStateHandler);
            this._conversationPopStateHandler = null;
        }
        
        // Refresh the contacts list to update last message preview
        this.loadContactsList(true).catch(err => console.error('Failed to refresh contacts list:', err));
    }

    goBackFromConversation() {
        this._handleConversationBack();
    }

    truncateMessage(text, maxLength = 50) {
        if (!text) return '';
        if (text.length <= maxLength) {
            return text;
        }
        return text.substring(0, maxLength) + '...';
    }
}
// Initialize app
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => new DiaryApp());
} else {
    new DiaryApp();
}