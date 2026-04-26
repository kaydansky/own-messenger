import { createUserClient } from '../../lib/supabase-server.js';
import { setHeaders } from '../../lib/headers.js';
import { 
    getLikeDislikeCounts,
    getUserLikeDislikeStatus
} from '../../lib/likes-dislikes.js';

export default async function handler(req, res) {
    setHeaders(req, res);

    if (req.method === 'OPTIONS') {
        return res.status(200).end();
    }

    const { action, entryIds } = req.body;
    const supabase = createUserClient();

    switch (action) {
        case 'get_like_dislike_counts': {
            const result = await getLikeDislikeCounts(supabase, entryIds);
            return res.status(200).json(result);
        }
        case 'get_user_like_dislike_status': {
            const result = await getUserLikeDislikeStatus(supabase, entryIds);
            return res.status(200).json(result);
        }
    }
}