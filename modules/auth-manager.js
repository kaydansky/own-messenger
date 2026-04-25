import { LikeDislikeManager } from './like-dislike-manager.js';

export class AuthManager {
    constructor(app) {
        this.app = app;
        this.urlParams = new URLSearchParams(window.location.search);
        this.initAuthEventListeners();
    }

    async callAuthAPI(action, params = {}) {
        const response = await fetch(VERCEL_URL + '/api/rpc/auth', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action, ...params })
        });

        return await response.json();
    }

    async initAuth() {
        const app = this.app;
        const authStateChange = await this.callAuthAPI('get_auth_state_change');
        console.log(authStateChange);
        return;

        // Handle auth state changes via storage events (cross-tab sync)
        window.addEventListener('storage', async (e) => {
            if (e.key === 'sb-gduihiagukipudtpiiip-auth-token') {
                const sessionResult = await this.callAuthAPI('get_session');
                const newUser = sessionResult.data?.session?.user || null;
                
                if (newUser && !app.user) {
                    // User signed in
                    app.user = newUser;
                    app.cachedUsers = null;
                    document.getElementById('authContainer').classList.add('hidden');
                    document.getElementById('mainContainer').classList.remove('hidden');
                    app.updateAuthUI();
                    if (app.selectedDate) {
                        app.renderEntries(app.selectedDate);
                    }
                } else if (!newUser && app.user) {
                    // User signed out
                    app.user = null;
                    app.cachedUsers = null;
                    if (app.broadcastChannel) {
                        await this.callAuthAPI('remove_channel');
                        app.broadcastChannel = null;
                    }
                    app.updateAuthUI();
                }
            } else {
                // Get session from Vercel API
                const sessionResult = await this.callAuthAPI('get_session');
                app.user = sessionResult.data?.session?.user || null;
            }
        });

        if (this.urlParams.has('code')) {
            if (app.user) {
                app.showMainApp();
            }

            const valid = await this.checkRegistrationLink(this.urlParams.get('code'));

            if (!valid) {
                document.getElementById('subtitleLinkExpired').classList.remove('hidden');
                this.showSignIn();
            } else {
                this.showSignUp();
            }
        } else {
            app.showMainApp();
        }

        // await app.init();
    }

    async checkRegistrationLink(code) {
        const cutoff = new Date(Date.now() - REGISTER_LINK_LIFETIME_SECONDS * 1000).toISOString();
        const response = await this.callAuthAPI('check_signup_code', { code, cutoff });
        
        if (response.error) throw new Error(response.error.message);

        return response.data;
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
        const subtitleSignUp = document.getElementById('subtitleSignUp');
        const subtitleSignIn = document.getElementById('subtitleSignIn');
        const loginTab = document.getElementById('loginTab');
        const authForm = document.getElementById('authForm');
        const authSubmit = document.getElementById('authSubmit');
        const passwordRepeat = document.getElementById('authPasswordRepeat');
        const togglePassword = document.getElementById('togglePassword');
        const togglePasswordRepeat = document.getElementById('togglePasswordRepeat');
        const authPassword = document.getElementById('authPassword');
        const forgotPasswordLink = document.getElementById('forgotPasswordLink');
        const authSubmitSignIn = document.getElementById('authSubmitSignIn');
        const authSubmitSignUp = document.getElementById('authSubmitSignUp');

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

        authForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            const oldUsers = ['kaydansky@gmail.com', 'info@kaydansky.ru', 'sidorin73@yandex.ru', 'yul.rom.vk@gmail.com', 'youra@snt-tishinka.ru'];
            const username = document.getElementById('authUsername').value;
            const password = document.getElementById('authPassword').value;
            const email = oldUsers.includes(username) ? username : this.compileEmailFromUsername(username);

            if (authSubmitSignUp.hasAttribute('active')) {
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
                if (authSubmitSignIn.hasAttribute('active')) {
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

    generateRandomColor() {
        return '#' + Math.floor(Math.random() * 16777215).toString(16).padStart(6, '0');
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
        const result = await this.callAuthAPI('sign_in', { email, password });
        if (result.error) throw new Error(result.error.message);
    }

    async signUp(email, password, username) {
        const valid = await this.checkRegistrationLink(this.urlParams.get('code'));
        if (!valid) {
            throw new Error(this.app.t('linkExpired'));
        }

        const avatarColor = this.generateRandomColor();

        const result = await this.callAuthAPI('sign_up', { 
            email,
            password,
            username, 
            avatarColor,
            code: this.urlParams.get('code')
        });
        
        if (result.error) throw new Error(result.error.message);

        if (result.data?.user) {
            location.href = '/';
        }
    }

    showSignIn() {
        const subtitleSignUp = document.getElementById('subtitleSignUp');
        const subtitleSignIn = document.getElementById('subtitleSignIn');
        const passwordRepeat = document.getElementById('authPasswordRepeat');
        const authSubmit = document.getElementById('authSubmit');
        const authSubmitSignIn = document.getElementById('authSubmitSignIn');
        const authSubmitSignUp = document.getElementById('authSubmitSignUp');

        subtitleSignUp.classList.add('hidden');
        subtitleSignIn.classList.remove('hidden');
        passwordRepeat.removeAttribute('required');
        passwordRepeat.parentElement.classList.add('hidden');
        authSubmitSignIn.classList.remove('hidden');
        authSubmitSignIn.setAttribute('active', '');
        authSubmitSignUp.classList.add('hidden');
        document.getElementById('mainContainer').classList.add('hidden');
        this.showAuthForm();
    }

    showSignUp() {
        const subtitleSignUp = document.getElementById('subtitleSignUp');
        const subtitleSignIn = document.getElementById('subtitleSignIn');
        const passwordRepeat = document.getElementById('authPasswordRepeat');
        const authSubmitSignIn = document.getElementById('authSubmitSignIn');
        const authSubmitSignUp = document.getElementById('authSubmitSignUp');
        const forgotPasswordLink = document.getElementById('forgotPasswordLink');
        
        subtitleSignIn.classList.remove('hidden');
        subtitleSignUp.classList.remove('hidden');
        authSubmitSignIn.classList.add('hidden');
        authSubmitSignUp.classList.remove('hidden');
        authSubmitSignUp.setAttribute('active', '');
        forgotPasswordLink.classList.add('hidden');
        passwordRepeat.parentElement.classList.remove('hidden');
        passwordRepeat.setAttribute('required', '');
        document.getElementById('mainContainer').classList.add('hidden');
        this.showAuthForm();
    }

    async signOut() {
        const app = this.app;
        try {
            const result = await this.callAuthAPI('sign_out');
            if (result.error) {
                if (result.error.code === 'session_not_found') {
                    localStorage.removeItem('supabase.auth.token');
                    sessionStorage.clear();
                } else {
                    console.error('Logout error:', result.error);
                }
            }
        } catch (error) {
            console.error('Logout error:', error);
        }
        app.user = null;
        app.updateAuthUI();
        this.showSignIn();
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
