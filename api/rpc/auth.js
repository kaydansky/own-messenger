import { createUserClient } from '../../lib/supabase-server';
import { getSession } from '../../lib/auth-service';

export default async function handler(req, res) {
    const token = req.headers.authorization?.replace('Bearer ', '');
    const supabase = createUserClient(token);
    const { action, code } = req.body;

    switch (action) {
        case 'get_session': {
            const result = await getSession(supabase);
            break;
        }
    }

    res.json(result);
}