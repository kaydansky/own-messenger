import { createUserClient, createAdminClient } from '../../lib/supabase-server.js';
import { setHeaders } from '../../lib/headers.js';
import { 
    getUser,
    getSession,
    refreshSession,
    checkSignupCode,
    signIn,
    signUp,
    updateAvatarColor,
    cleanSignUpCode,
    signOut,
    removeChannel,
    resetPassword,
    updatePassword,
    cleanUpRegistrationCodes,
    addRegistrationCode,
    updateUsername,
    deleteAccount
} from '../../lib/auth-service.js';

export default async function handler(req, res) {
    setHeaders(req, res);

    if (req.method === 'OPTIONS') {
        return res.status(200).end();
    }
    
    const token = req.headers.authorization?.replace(/^Bearer\s+/i, '') || '';
    const supabase = createUserClient(token);

    const { action, code, cutoff, email, password, username, newUsername, avatarColor, refreshToken, redirectTo } = req.body || {};

    switch (action) {
        case 'get_user': {
            const result = await getUser(supabase, token);
            return res.status(200).json(result);
        }
        case 'get_session': {
            const result = await getSession(supabase, token);
            return res.status(200).json(result);
        }
        case 'refresh_session': {
            const result = await refreshSession(supabase, refreshToken);
            return res.status(200).json(result);
        }
        case 'check_signup_code': {
            const result = await checkSignupCode(supabase, code, cutoff);
            return res.status(200).json({ data: result });
        }
        case 'sign_in': {
            const result = await signIn(supabase, email, password);
            return res.status(200).json(result);
        }
        case 'sign_up': {
            const { data, error } = await signUp(supabase, email, password, username, avatarColor);
            
            if (error) {
                return res.status(400).json({ error });
            }
            
            if (data?.user) {
                await updateAvatarColor(supabase, avatarColor, data.user.id);
                await cleanSignUpCode(supabase, code);
            }
            
            return res.status(200).json({ data, error });
        }
        case 'sign_out': {
            const result = await signOut(supabase, token);
            return res.status(200).json(result);
        }
        case 'remove_channel': {
            const result = await removeChannel();
            return res.status(200).json(result);
        }
        case 'reset_password': {
            const result = await resetPassword(supabase, email, redirectTo);
            return res.status(200).json(result);
        }
        case 'update_password': {
            const supabaseAdmin = createAdminClient();
            const result = await updatePassword(supabase, supabaseAdmin, token, password);
            return res.status(200).json(result);
        }
        case 'update_username': {
            const supabaseAdmin = createAdminClient();
            const nextUsername =
+                (typeof newUsername === 'string' && newUsername.trim()) ||
+                (typeof username === 'string' && username.trim()) || '';
            const result = await updateUsername(supabase, supabaseAdmin, token, nextUsername);
            return res.status(200).json(result);
        }
        case 'clean_up_registration_codes': {
            const result = await cleanUpRegistrationCodes(supabase, cutoff);
            return res.status(200).json(result);
        }
        case 'add_registration_code': {
            const result = await addRegistrationCode(supabase, code);
            return res.status(200).json(result);
        }
        case 'delete_account': {
            const supabaseAdmin = createAdminClient();
            const result = await deleteAccount(supabase, supabaseAdmin, token);
            return res.status(200).json(result);
        }
        default: {
            return res.status(400).json({ error: { message: 'Unknown action' } });
        }
    }
}
