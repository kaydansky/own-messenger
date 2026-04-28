export class LikeDislikeManager {
    constructor(app) {
        this.app = app;
    }

    async vote(entryId, isLike) {
        if (!this.app.user) {
            throw new Error('Authorization required');
        }

        const result = await this.app.authManager.callDbAPI('vote', { entryId, userId: this.app.user.id, isLike }, '/api/rpc/likes');

        if (result?.error) throw result.error;
    }

    async removeVote(entryId) {
        if (!this.app.user) return;

        const result = await this.app.authManager.callDbAPI('remove_vote', { entryId, userId: this.app.user.id }, '/api/rpc/likes');

        if (result?.error) console.error('Error removing vote:', result.error);
    }

    async getCounts(entryIds) {
        if (!entryIds || !entryIds.length) return [];
        const result = await this.app.authManager.callDbAPI('get_like_dislike_counts', { entryIds }, '/api/rpc/likes');

        if (result.error) {
            console.error('Error fetching counters:', result.error);
            return [];
        }

        return result.data || [];
    }

    async getUserStatus(entryIds) {
        if (!entryIds || !entryIds.length) return [];
        const result = await this.app.authManager.callDbAPI('get_user_like_dislike_status', { entryIds }, '/api/rpc/likes');

        if (result.error) {
            console.error('Error fetching user status:', result.error);
            return [];
        }

        return result.data || [];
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
