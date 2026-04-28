import { createUserClient } from '../../lib/supabase-server.js';
import { setHeaders } from '../../lib/headers.js';
import { 
    getUsers,
    getUser,
    updatreAvatar
} from '../../lib/users.js';

export default async function handler(req, res) {
    setHeaders(req, res);

    if (req.method === 'OPTIONS') {
        return res.status(200).end();
    }

    const token = req.headers.authorization?.replace(/^Bearer\s+/i, '') || '';
    const { action, userId, avatarUrl } = req.body || {};
    const supabase = createUserClient(token);

    switch (action) {
        case 'get_users': {
            const result = await getUsers(supabase);
            return res.status(200).json(result);
        }
        case 'get_user': {
            const result = await getUser(supabase, userId);
            return res.status(200).json(result);
        }
        case 'update_avatar': {
            const result = await updatreAvatar(supabase, userId, avatarUrl);
            return res.status(200).json(result);
        }
    }
}