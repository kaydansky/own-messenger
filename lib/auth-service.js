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

export async function updatePassword(supabase, password) {
    const { error } = await supabase.auth.updateUser({ password: password });
    return { error };
}

export async function updateUsername(supabase, username) {
    const { error } = await supabase.auth.updateUser({ username: username });
    return { error };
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