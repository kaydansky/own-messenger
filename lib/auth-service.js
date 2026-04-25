export async function getSession(supabase) {
    return await supabase.auth.getSession();
}

export async function getAuthStateChange(supabase) {
    await supabase.auth.onAuthStateChange((event, session) => {
        return { event, session };
    });
}

export async function removeChannel(supabase) {
    return await supabase.auth.removeChannel();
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
    return await supabase.auth.signInWithPassword({ email, password });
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

    return { data, error };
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

export async function signOut(supabase) {
    return await supabase.auth.signOut();
}