import { createUserClient } from '../../lib/supabase-server.js';
import { setHeaders } from '../../lib/headers.js';
import { 
    getDiaryEntries,
    getUnifiedFeed,
    getDatesFromDiaryEntries,
    saveEntries,
    saveEntry,
    searchEntriesPolls,
    deleteEntry,
    deleteUserEntries,
    deleteUserImages,
    updateEntryImages
} from '../../lib/diary-entries.js';

export default async function handler(req, res) {
    setHeaders(req, res);

    if (req.method === 'OPTIONS') {
        return res.status(200).end();
    }

    const token = req.headers.authorization?.replace(/^Bearer\s+/i, '') || '';
    const {
        action,
        dateRange,
        userId,
        date,
        limit,
        offset,
        sort,
        payload,
        query,
        id,
        images,
        table
    } = req.body || {};

    const supabase = createUserClient(token);

    switch (action) {
        case 'get_diary_entries': {
            const result = await getDiaryEntries(
                supabase, 
                dateRange,
                userId,
                date,
                limit,
                offset,
                sort);
            return res.status(200).json(result);
        }

        case 'get_unified_feed': {
            const result = await getUnifiedFeed(
                supabase,
                dateRange,
                userId,
                date,
                limit,
                offset,
                sort
            );
            return res.status(200).json(result);
        }

        case 'get_dates_from_diary_entries': {
            const result = await getDatesFromDiaryEntries(supabase);
            return res.status(200).json(result);
        }

        case 'save_entries': {
            const result = await saveEntries(supabase, payload);
            return res.status(200).json(result);
        }

        case 'save_entry': {
            const result = await saveEntry(supabase, payload);
            return res.status(200).json(result);
        }

        case 'search_entries_polls': {
            const result = await searchEntriesPolls(supabase, query);
            return res.status(200).json(result);
        }

        case 'delete_entry': {
            const result = await deleteEntry(supabase, id);
            return res.status(200).json(result);
        }

        case 'delete_user_entries': {
            const result = await deleteUserEntries(supabase, userId);
            return res.status(200).json(result);
        }

        case 'delete_user_images': {
            const result = await deleteUserImages(supabase, userId);
            return res.status(200).json(result);
        }

        case 'update_entry_images': {
            const result = await updateEntryImages(supabase, table, images, id);
            return res.status(200).json(result);
        }

        default:
            return res.status(400).json({
                error: {
                    message: `Unknown diary action: ${action}`
                }
            });
    }
}