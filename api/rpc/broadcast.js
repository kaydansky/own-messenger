import { createUserClient } from '../../lib/supabase-server.js';
import { setHeaders } from '../../lib/headers.js';
import { getDiaryEntries } from '../../lib/diary-entries.js';
import { getPrivateMessagesForUserId } from '../../lib/private-messages.js';

export default async function handler(req, res) {
    setHeaders(req, res);

    if (req.method === 'OPTIONS') {
        return res.status(200).end();
    }

    const token = req.headers.authorization?.replace(/^Bearer\s+/i, '') || '';
    const { action, date, userId } = req.body || {};
    const supabase = createUserClient(token);

    switch (action) {
        case 'get_public_broadcast_entries': {
            const result = await getDiaryEntries(supabase, null, null, date, null, null);
            return res.status(200).json(result);
        }
        case 'get_private_broadcast_messages': {
            const result = await getPrivateMessagesForUserId(supabase, userId);
            return res.status(200).json(result);
        }
        default:
            return res.status(400).json({
                error: { message: `Unsupported action: ${action}` }
            });
    }
}