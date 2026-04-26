export async function getLikeDislikeCounts(supabase, entryIds) {
    const { data, error } = await supabase.rpc('get_like_dislike_counts', { entry_ids: entryIds });
    return { data, error };
}

export async function getUserLikeDislikeStatus(supabase, entryIds) {
    const { data, error } = await supabase.rpc('get_user_like_dislike_status', { entry_ids: entryIds });
    return { data, error };
}