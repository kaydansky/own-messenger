import { createUserClient } from '../../lib/supabase-server.js';
import { setHeaders } from '../../lib/headers.js';
import { 
    getDiaryEntries,
    getDatesFromDiaryEntries
} from '../../lib/diary-entries.js';

export default async function handler(req, res) {
    setHeaders(req, res);

    if (req.method === 'OPTIONS') {
        return res.status(200).end();
    }

    const { action, dateRange, userId, date, limit, offset } = req.body;
    const supabase = createUserClient();

    switch (action) {
        case 'get_diary_entries': {
            const result = await getDiaryEntries(supabase, dateRange, userId, date, limit, offset);
            return res.status(200).json(result);
        }
        case 'get_dates_from_diary_entries': {
            const result = await getDatesFromDiaryEntries(supabase);
            return res.status(200).json(result);
        }
    }
}