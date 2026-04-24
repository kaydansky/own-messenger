import { createUserClient } from '../../lib/supabase-server.js';
import { getSession } from '../../lib/auth-service.js';
import { getAuthStateChange } from '../../lib/auth-service.js';

export default async function handler(req, res) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

    if (req.method === 'OPTIONS') {
        return res.status(200).end();
    }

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
        case 'get_auth_state_change': {
            const result = await getAuthStateChange(supabase);
            return res.status(200).json(result);
            break;
        }
    }
}