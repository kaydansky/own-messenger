export async function getLikeDislikeCounts(supabase, entryIds) {
    const { data, error } = await supabase.rpc('get_like_dislike_counts', { entry_ids: entryIds });
    return { data, error };
}

export async function getUserLikeDislikeStatus(supabase, entryIds) {
    const { data, error } = await supabase.rpc('get_user_like_dislike_status', { entry_ids: entryIds });
    return { data, error };
}

export async function vote(supabase, entryId, userId, isLike) {
    const { error } = await supabase
        .from('likes_dislikes')
        .upsert({
            entry_id: entryId,
            user_id: userId,
            is_like: isLike
        }, {
            onConflict: 'entry_id, user_id'
        });

    return { error };
}

export async function removeVote(supabase, entryId, userId) {
    const { error } = await supabase
        .from('likes_dislikes')
        .delete()
        .match({ entry_id: entryId, user_id: userId });

    return { error };
}