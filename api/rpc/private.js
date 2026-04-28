import { createUserClient } from '../../lib/supabase-server.js';
import { setHeaders } from '../../lib/headers.js';
import { 
    getPrivateMessageById,
    getPrivateMessagesForUserId,
    deleteMessage,
    savePrivateMessage
} from '../../lib/private-messages.js';

export default async function handler(req, res) {
    setHeaders(req, res);

    if (req.method === 'OPTIONS') {
        return res.status(200).end();
    }

    const { action, userId, messageId, payload } = req.body || {};
    const supabase = createUserClient();

    switch (action) {
        case 'get_private_message_by_id': {
            const result = await getPrivateMessageById(supabase, messageId);
            return res.status(200).json(result);
        }
        case 'get_private_messages_for_user_id': {
            const result = await getPrivateMessagesForUserId(supabase, userId);
            return res.status(200).json(result);
        }
        case 'delete_message': {
            const result = await deleteMessage(supabase, messageId);
            return res.status(200).json(result);
        }
        case 'save_private_message': {
            const result = await savePrivateMessage(supabase, payload);
            return res.status(200).json(result);
        }
    }
}