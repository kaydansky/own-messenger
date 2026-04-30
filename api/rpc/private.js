import { createUserClient } from '../../lib/supabase-server.js';
import { setHeaders } from '../../lib/headers.js';
import { 
    getPrivateMessageById,
    getPrivateMessagesForUserId,
    deleteMessage,
    savePrivateMessage,
    getPrivateConversation,
    markMessagesAsRead,
    updatePrivateMessage,
    assignEmojiToMessage
} from '../../lib/private-messages.js';

export default async function handler(req, res) {
    setHeaders(req, res);

    if (req.method === 'OPTIONS') {
        return res.status(200).end();
    }

    const token = req.headers.authorization?.replace(/^Bearer\s+/i, '') || '';
    const { action, userId, messageId, payload, contactId, limit, beforeDate, idsToMarkRead, date, emoji } = req.body || {};
    const supabase = createUserClient(token);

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
        case 'get_private_conversation': {
            const result = await getPrivateConversation(supabase, userId, contactId, limit, beforeDate);
            return res.status(200).json(result);
        }
        case 'mark_messages_as_read': {
            const result = await markMessagesAsRead(supabase, idsToMarkRead, date);
            if (result?.error) console.error('Failed to mark messages as read:', result.error);
            return res.status(200).json(result);
        }
        case 'update_private_message': {
            const result = await updatePrivateMessage(supabase, payload, messageId);
            return res.status(200).json(result);
        }
        case 'assign_emoji_to_message': {
            const result = await assignEmojiToMessage(supabase, messageId, emoji);
            return res.status(200).json(result);
        }
    }
}