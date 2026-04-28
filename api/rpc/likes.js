import { createUserClient } from '../../lib/supabase-server.js';
import { setHeaders } from '../../lib/headers.js';
import { 
    getLikeDislikeCounts,
    getUserLikeDislikeStatus,
    vote,
    removeVote
} from '../../lib/likes-dislikes.js';

export default async function handler(req, res) {
    setHeaders(req, res);

    if (req.method === 'OPTIONS') {
        return res.status(200).end();
    }

    const token = req.headers.authorization?.replace(/^Bearer\s+/i, '') || '';
    const { action, entryIds, entryId, userId, isLike } = req.body || {};
    const supabase = createUserClient(token);

    switch (action) {
        case 'get_like_dislike_counts': {
            const result = await getLikeDislikeCounts(supabase, entryIds);
            return res.status(200).json(result);
        }
        case 'get_user_like_dislike_status': {
            const result = await getUserLikeDislikeStatus(supabase, entryIds);
            return res.status(200).json(result);
        }
        case 'vote': {
            const result = await vote(supabase, entryId, userId, isLike);
            return res.status(200).json(result);
        }
        case 'remove_vote': {
            const result = await removeVote(supabase, entryId, userId);
            return res.status(200).json(result);
        }
    }
}