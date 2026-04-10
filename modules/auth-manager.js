import { LikeDislikeManager } from './like-dislike-manager.js';

export class AuthManager {
    constructor(app) {
        this.app = app;
    }

    async initAuth() {
        const app = this.app;
        if (window.supabase?.createClient) {
            app.supabase = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
        }
        if (!app.supabase) {
            console.error('Supabase failed to initialize');
            return;
        }

        app.likeDislikeManager = new LikeDislikeManager(app.supabase);

        const { data: { session } } = await app.supabase.auth.getSession();
        app.user = session?.user || null;

        app.supabase.auth.onAuthStateChange(async (event, session) => {
            if (event === 'PASSWORD_RECOVERY') {
                app.user = session.user;
                app.cachedUsers = null;
                app.showUpdatePasswordModal();
            } else if (event === 'SIGNED_IN') {
                app.user = session.user;
                app.cachedUsers = null;
                document.getElementById('authContainer').classList.add('hidden');
                document.getElementById('mainContainer').classList.remove('hidden');
                app.updateAuthUI();
                if (app.selectedDate) {
                    app.renderEntries(app.selectedDate);
                }
            } else if (event === 'SIGNED_OUT') {
                app.user = null;
                app.cachedUsers = null;
                if (app.broadcastChannel) {
                    app.supabase.removeChannel(app.broadcastChannel);
                    app.broadcastChannel = null;
                }
                app.updateAuthUI();
            }
        });

        const urlParams = new URLSearchParams(window.location.search);
        if (urlParams.has('register')) {
            app.showSignIn();
        } else {
            app.showMainApp();
        }
        await app.init();
    }

    async broadcast() {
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

    async updateAuthUI() {
        const app = this.app;
        const signInBtn = document.getElementById('signInBtn');
        const signOutBtn = document.getElementById('signOutBtn');
        const accountBtn = document.getElementById('accountBtn');
        const notificationsBtn = document.getElementById('notificationsBtn');
        const addEntryBtn = document.getElementById('addEntryBtn');
        const addPollBtn = document.getElementById('addPollBtn');
        const addImageBtn = document.getElementById('addImageBtn');
        const peopleBtn = document.getElementById('peopleBtn');
        const aiBtn = document.getElementById('aiBtn');

        if (app.user && (app.user.email === 'kaydansky@gmail.com' || app.user.email === 'info@kaydansky.ru')) {
            if (aiBtn) aiBtn.style.display = 'block';
        } else {
            if (aiBtn) aiBtn.style.display = 'none';
        }

        if (app.user && app.user.is_anonymous === false) {
            if (signInBtn) signInBtn.style.display = 'none';
            if (footerText) footerText.style.display = 'none';
            if (signOutBtn) signOutBtn.style.display = 'block';
            if (accountBtn) accountBtn.style.display = 'block';
            if (peopleBtn) peopleBtn.style.display = 'block';
            if (notificationsBtn) notificationsBtn.style.display = 'block';
            if (addEntryBtn) addEntryBtn.style.display = 'flex';
            if (addPollBtn) addPollBtn.style.display = 'flex';
            if (addImageBtn) addImageBtn.style.display = 'flex';
            if (notificationsBtn) await app.updateNotificationButtonState();

            let username = app.user.user_metadata?.username;
            if (!username) {
                const { data } = await app.supabase
                    .from('diary_entries')
                    .select('username')
                    .eq('user_id', app.user.id)
                    .limit(1)
                    .single();
                username = data?.username || 'User';
            }

            if (accountBtn) {
                const accountSpan = accountBtn.querySelector('span');
                if (accountSpan) accountSpan.textContent = `${app.t('account')} | ${username}`;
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

        app.toggleAddPollBtn();
    }

    showAuthForm() {
        const app = this.app;
        document.getElementById('authContainer').classList.remove('hidden');
        document.querySelector('.auth-card:first-child').classList.remove('hidden');
        document.getElementById('confirmationCard').classList.add('hidden');
        app.initAuthEventListeners();

        const urlParams = new URLSearchParams(window.location.search);
        if (urlParams.has('register')) {
            const signupTab = document.getElementById('signupTab');
            const authSubmit = document.getElementById('authSubmit');
            if (signupTab) {
                signupTab.click();
                signupTab.classList.add('active');
                setTimeout(() => {
                    authSubmit.textContent = app.t('signUp');
                }, 0);
            }
        }
    }

    showConfirmation() {
        document.querySelector('.auth-card:first-child').classList.add('hidden');
        document.getElementById('confirmationCard').classList.remove('hidden');
        document.getElementById('backToLoginBtn').addEventListener('click', () => {
            this.showAuthForm();
            document.getElementById('loginTab').click();
        }, { once: true });
    }

    showMainApp() {
        document.getElementById('authContainer').classList.add('hidden');
        document.getElementById('mainContainer').classList.remove('hidden');
        this.app.isAuthMode = false;
        this.app.updateAuthUI();
    }

    initAuthEventListeners() {
        const app = this.app;
        const loginTab = document.getElementById('loginTab');
        const signupTab = document.getElementById('signupTab');
        const authForm = document.getElementById('authForm');
        const authSubmit = document.getElementById('authSubmit');
        const usernameInput = document.getElementById('authUsername');
        const passwordRepeat = document.getElementById('authPasswordRepeat');
        const togglePassword = document.getElementById('togglePassword');
        const togglePasswordRepeat = document.getElementById('togglePasswordRepeat');
        const authPassword = document.getElementById('authPassword');
        const forgotPasswordLink = document.getElementById('forgotPasswordLink');

        if (forgotPasswordLink) {
            forgotPasswordLink.addEventListener('click', () => app.showResetPasswordModal());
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
            authSubmit.textContent = app.t('signIn');
            passwordRepeat.removeAttribute('required');
            passwordRepeat.parentElement.classList.add('hidden');
        });

        signupTab.addEventListener('click', () => {
            signupTab.classList.add('active');
            loginTab.classList.remove('active');
            authSubmit.textContent = app.t('signUp');
            usernameInput.classList.remove('hidden');
            usernameInput.setAttribute('required', '');
            passwordRepeat.parentElement.classList.remove('hidden');
            passwordRepeat.setAttribute('required', '');
        });

        authForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            const oldUsers = ['kaydansky@gmail.com', 'info@kaydansky.ru', 'sidorin73@yandex.ru'];
            const password = document.getElementById('authPassword').value;
            const username = usernameInput.value.trim();
            const email = oldUsers.includes(username) ? username : this.compileEmailFromUsername(username);
            const isLogin = loginTab.classList.contains('active');

            if (!isLogin) {
                const passwordRepeatValue = passwordRepeat.value;
                if (password !== passwordRepeatValue) {
                    app.showAuthError(app.t('passwordsDoNotMatch'));
                    return;
                }
                if (!/^[a-zA-Zа-яА-Я0-9 ]+$/.test(username) || username.length < 3) {
                    app.showAuthError(app.t('usernameInvalid'));
                    return;
                }
                if (username.length > 20) {
                    app.showAuthError(app.t('usernameTooLong'));
                    return;
                }
            }

            try {
                if (isLogin) {
                    await this.signIn(email, password);
                } else {
                    await this.signUp(email, password, username);
                }
                app.hideAuthError();
            } catch (error) {
                app.showAuthError(error.message);
            }
        });
    }

    compileEmailFromUsername(username) {
        let hash = 5381;
        const str = username.toLowerCase();
        for (let i = 0; i < str.length; i++) {
            hash = (hash * 33) ^ str.charCodeAt(i);
        }
        const hashHex = (hash >>> 0).toString(16);
        return `${hashHex}@snt-tishinka.ru`;
    }

    async signIn(email, password) {
        const app = this.app;
        const { error } = await app.supabase.auth.signInWithPassword({ email, password });
        if (error) throw error;
    }

    async signUp(email, password, username) {
        const app = this.app;
        const { data: existingUsers } = await app.supabase
            .from('diary_entries')
            .select('username')
            .ilike('username', username)
            .limit(1);

        if (existingUsers && existingUsers.length > 0) {
            throw new Error(app.t('usernameTaken'));
        }

        const { data, error } = await app.supabase.auth.signUp({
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
    }

    showSignIn() {
        document.getElementById('mainContainer').classList.add('hidden');
        this.showAuthForm();
    }

    async signOut() {
        const app = this.app;
        try {
            await app.supabase.auth.signOut();
        } catch (error) {
            if (error.code === 'session_not_found') {
                localStorage.removeItem('supabase.auth.token');
                sessionStorage.clear();
            } else {
                console.error('Logout error:', error);
            }
        }
        app.user = null;
        app.updateAuthUI();
        document.getElementById('authContainer').classList.remove('hidden');
        document.getElementById('mainContainer').classList.add('hidden');
        app.hideHeaderMenu();
        app.showToast(app.t('loggedOut'));
    }

    showAuthError(message) {
        const errorEl = document.getElementById('authError');
        errorEl.textContent = message;
        errorEl.classList.remove('hidden');
    }

    hideAuthError() {
        document.getElementById('authError').classList.add('hidden');
    }
}
