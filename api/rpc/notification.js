import { createUserClient } from '../../lib/supabase-server.js';
import { setHeaders } from '../../lib/headers.js';
import { 
    getPrivateMessageById
} from '../../lib/private-messages.js';

export default async function handler(req, res) {
    setHeaders(req, res);

    if (req.method === 'OPTIONS') {
        return res.status(200).end();
    }

    const { action, messageId } = req.query;
    const supabase = createUserClient();

    switch (action) {
        case 'get_private_message_by_id': {
            const result = await getPrivateMessageById(supabase, messageId);
            return res.status(200).json(result);
        }
    }
}