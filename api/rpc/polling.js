import { createUserClient } from '../../lib/supabase-server.js';
import { setHeaders } from '../../lib/headers.js';
import { 
    getPolls,
    getPollVoteCounts,
    getUserVotesForPolls,
    getDatesFromPolls,
    checkUserVoted,
    insertVote,
    savePoll,
    savePollOptions,
    deletePoll,
    attachImagesToPoll
} from '../../lib/polls.js';

export default async function handler(req, res) {
    setHeaders(req, res);

    if (req.method === 'OPTIONS') {
        return res.status(200).end();
    }

    try {
        const token = req.headers.authorization?.replace(/^Bearer\s+/i, '') || '';
        const { action, dateRange, userId, date, limit, offset, pollIds, pollId, optionId, question, username, options, images } = req.body || {};
        const supabase = createUserClient(token);

        switch (action) {
            case 'get_polls': {
                const result = await getPolls(supabase, dateRange, userId, date, limit, offset);
                return res.status(200).json(result);
            }
            case 'get_poll_vote_counts': {
                const result = await getPollVoteCounts(supabase, pollIds);
                return res.status(200).json(result);
            }
            case 'get_user_votes_for_polls': {
                const result = await getUserVotesForPolls(supabase, pollIds, userId);
                return res.status(200).json(result);
            }
            case 'get_dates_from_polls': {
                const result = await getDatesFromPolls(supabase);
                return res.status(200).json(result);
            }
            case 'check_user_voted': {
                const result = await checkUserVoted(supabase, pollId, userId);
                return res.status(200).json(result);
            }
            case 'insert_vote': {
                const result = await insertVote(supabase, pollId, userId, optionId);
                return res.status(200).json(result);
            }
            case 'save_poll': {
                const result = await savePoll(supabase, question, userId, date, username);
                return res.status(200).json(result);
            }
            case 'save_poll_options': {
                const result = await savePollOptions(supabase, options);
                return res.status(200).json(result);
            }
            case 'delete_poll': {
                const result = await deletePoll(supabase, pollId);
                return res.status(200).json(result);
            }
            case 'attach_images_to_poll': {
                const result = await attachImagesToPoll(supabase, pollId, images);
                return res.status(200).json({ error: result?.error || null });
            }
            default:
                return res.status(400).json({ error: 'Invalid action requested' });
        }
    } catch (err) {
        console.error('Polling API error:', err);
        return res.status(500).json({ error: err.message || 'Internal server error' });
    }
}