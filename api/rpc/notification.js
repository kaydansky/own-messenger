import { createUserClient } from '../../lib/supabase-server.js';
import { setHeaders } from '../../lib/headers.js';
import { getPrivateMessageById } from '../../lib/private-messages.js';
import { initPushNotifications, subscribeUser, unSubscribeUser } from '../../lib/push-subscriptions.js';

export default async function handler(req, res) {
    setHeaders(req, res);

    if (req.method === 'OPTIONS') {
        return res.status(200).end();
    }

    const token = req.headers.authorization?.replace(/^Bearer\s+/i, '') || '';
    const { action, messageId, userId, subscription } = req.body || {};
    const supabase = createUserClient(token);

    switch (action) {
        case 'get_private_message_by_id': {
            const result = await getPrivateMessageById(supabase, messageId);
            return res.status(200).json(result);
        }
        case 'init_push_notifications': {
            const result = await initPushNotifications(supabase, userId);
            return res.status(200).json(result);
        }
        case 'subscribe_user': {
            const result = await subscribeUser(supabase, subscription, userId);
            return res.status(200).json(result);
        }
        case 'un_subscribe_user': {
            const { endpoint } = req.body;
            const result = await unSubscribeUser(supabase, userId, endpoint);
            return res.status(200).json(result);
        }
    }
}