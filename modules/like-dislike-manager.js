export class LikeDislikeManager {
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
