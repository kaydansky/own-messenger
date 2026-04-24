import { createUserClient } from '../../lib/supabase-server.js';
import { getSession } from '../../lib/auth-service.js';

export default async function handler(req, res) {
    const token = req.headers.authorization?.replace('Bearer ', '');
    console.log(token);
    const supabase = createUserClient(token);
    const { action, code } = req.body;

    switch (action) {
        case 'get_session': {
            const result = await getSession(supabase);
            return res.status(200).json(result);
            break;
        }
    }
}