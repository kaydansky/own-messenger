export async function getUsers(supabase) {
    const { data, error } = await supabase
        .from('users')
        .select('id, email, username, created_at, avatar_url, avatar_color')
        .not('username', 'is', null)
        // .neq('email', 'info@kaydansky.ru')
        .eq('ai_user', false)
        .order('created_at', { ascending: false });

    return { data, error };
}

export async function getUser(supabase, userId) {
    const { data, error } = await supabase
        .from('users')
        .select('*')
        .eq('id', userId)
        .single();

    return { data, error };
}

export async function updatreAvatar(supabase, userId, avatarUrl = null) {
    const { error } = await supabase
        .from('users')
        .update({ avatar_url: avatarUrl })
        .eq('id', userId);

    return { error };
}