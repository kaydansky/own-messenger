function isLikelyJwt(token) {
    return typeof token === 'string' && /^[A-Za-z0-9-_]+\.[A-Za-z0-9-_]+\.[A-Za-z0-9-_]+$/.test(token);
}

export async function getUser(supabase, token) {
    if (!isLikelyJwt(token)) {
        return { data: { user: null }, error: null };
    }

    const { data, error } = await supabase.auth.getUser(token);

    if (error?.code === 'bad_jwt') {
        return { data: { user: null }, error: null };
    }

    return { data, error };
}

export async function getSession(supabase, token) {
    const userResult = await getUser(supabase, token);

    if (userResult.error) {
        return { data: { session: null }, error: userResult.error };
    }

    return {
        data: {
            session: userResult.data?.user
                ? {
                    access_token: token,
                    user: userResult.data.user
                }
                : null
        },
        error: null
    };
}

export async function refreshSession(supabase, refreshToken) {
    const { data, error } = await supabase.auth.refreshSession({
        refresh_token: refreshToken
    });

    return {
        data: {
            session: data?.session || null,
            user: data?.user || data?.session?.user || null
        },
        error
    };
}

export async function removeChannel() {
    return { data: null, error: null };
}

export async function checkSignupCode(supabase, code, cutoff) {
    const { data, error } = await supabase
        .from('signup_codes')
        .select('id')
        .eq('hash_code', code)
        .gt('created_at', cutoff)
        .maybeSingle();

    if (error) return error;

    return !!data;
}

export async function signIn(supabase, email, password) {
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });

    return {
        data: {
            session: data?.session || null,
            user: data?.user || data?.session?.user || null
        },
        error
    };
}

export async function signUp(supabase, email, password, username, avatarColor) {
    const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: {
            data: {
                username: username,
                avatar_color: avatarColor
            }
        }
    });

    return {
        data: {
            session: data?.session || null,
            user: data?.user || data?.session?.user || null
        },
        error
    };
}

export async function updateAvatarColor(supabase, avatarColor, userId) {
    return await supabase
        .from('users')
        .update({ avatar_color: avatarColor })
        .eq('id', userId);
}

export async function cleanSignUpCode(supabase, code) {
    return await supabase
        .from('signup_codes')
        .delete()
        .eq('hash_code', code);
}

export async function signOut(supabase, token) {
    if (!isLikelyJwt(token)) {
        return { data: null, error: null };
    }

    return await supabase.auth.admin.signOut(token);
}

export async function resetPassword(supabase, email, redirectTo) {
    const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo });
    return { error };
}

export async function updatePassword(supabase, supabaseAdmin, token, password) {
    const userResult = await getUser(supabase, token);

    if (userResult.error || !userResult.data?.user) {
        return { error: { message: 'Unauthorized' } };
    }

    const userId = userResult.data.user.id;
    const { error } = await supabaseAdmin.auth.admin.updateUserById(userId, { password });

    return { error };
}

export async function updateUsername(supabase, supabaseAdmin, token, username) {
    const normalizedUsername = typeof username === 'string' ? username.trim() : '';
    if (!normalizedUsername) {
        return { error: { message: 'Username is required' } };
    }
    
    const userResult = await getUser(supabase, token);

    if (userResult.error || !userResult.data?.user) {
        return { error: { message: 'Unauthorized' } };
    }

    const user = userResult.data.user;
    const userId = user.id;
    const currentMeta = userResult.data.user.user_metadata || {};

    // 1) Update public.users
    const { error: usersError } = await supabaseAdmin
        .from('users')
        .update({ username: normalizedUsername })
        .eq('id', userId);
    
    if (usersError) return { error: usersError };

    // 2) Update diary_entries.username for all user entries
    const { error: diaryError } = await supabaseAdmin
        .from('diary_entries')
        .update({ username: normalizedUsername })
        .eq('user_id', userId);
    
    if (diaryError) return { error: diaryError };

    // 3) Update polls.username for all user polls
    const { error: pollsError } = await supabaseAdmin
        .from('polls')
        .update({ username: normalizedUsername })
        .eq('user_id', userId);
    
    if (pollsError) return { error: pollsError };

    // 4) Update auth.users user_metadata.username
    const { error: authError } = await supabaseAdmin.auth.admin.updateUserById(userId, {
        user_metadata: {
            ...currentMeta,
        username: normalizedUsername
        }
    });

    if (authError) return { error: authError };
 
    return {
        data: { userId, username: normalizedUsername },
        error: null
    };
}

export async function cleanUpRegistrationCodes(supabase, cutoff) {
    const { error } = await supabase
        .from('signup_codes')
        .delete()
        .lt('created_at', cutoff);

    return { error }
}

export async function addRegistrationCode(supabase, code) {
    const { error } = await supabase
        .from('signup_codes')
        .insert({hash_code: code});

    return { error }
}

export async function deleteAccount(supabase, supabaseAdmin, token) {
    const userResult = await getUser(supabase, token);

    if (userResult.error || !userResult.data?.user) {
        return { error: { message: 'Unauthorized' } };
    }

    const userId = userResult.data.user.id;

    // Delete diary entries
    await supabaseAdmin
        .from('diary_entries')
        .delete()
        .eq('user_id', userId);

    // Delete images from storage
    const { data: files } = await supabaseAdmin.storage
        .from('diary-images')
        .list(userId);

    if (files && files.length > 0) {
        const filePaths = files.map(file => `${userId}/${file.name}`);
        await supabaseAdmin.storage
            .from('diary-images')
            .remove(filePaths);
    }

    // Delete push subscriptions
    await supabaseAdmin
        .from('push_subscriptions')
        .delete()
        .eq('user_id', userId);

    // Delete user account
    const { error: deleteError } = await supabaseAdmin.auth.admin.deleteUser(userId);
    if (deleteError) return { error: deleteError };

    return { data: { message: 'Account deleted successfully' }, error: null };
}