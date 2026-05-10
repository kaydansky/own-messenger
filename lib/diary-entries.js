export async function getDiaryEntries(
    supabase, 
    dateRange,
    userId,
    date,
    limit,
    offset = 0,
    sort) {

    const parsedLimit = Number.parseInt(limit, 10);
    const parsedOffset = Number.parseInt(offset, 10);

    const hasLimit = Number.isFinite(parsedLimit) && parsedLimit > 0;
    const safeOffset = Number.isFinite(parsedOffset) && parsedOffset >= 0
        ? parsedOffset
        : 0;

    /*
      Sorting rules:
      - Feed explicitly passes sort: 'desc' to get latest entries first.
      - User entries default to desc because user profile/history usually needs newest first.
      - Calendar/date/month views default to asc so messages appear oldest -> newest.
    */
    const sortDirection = sort === 'desc' || sort === 'asc'
        ? sort
        : userId
            ? 'desc'
            : 'asc';

    let query = supabase
        .from('diary_entries')
        .select(`
            *,
            parent_entry:parent_entry_id (
                id,
                username,
                created_at,
                text,
                images
            ),
            parent_poll:parent_poll_id (
                id,
                username,
                created_at,
                question,
                images
            )
        `)
        .order('created_at', { ascending: sortDirection === 'asc' });

    if (dateRange) {
        const [start, end] = dateRange;
        query = query.gte('date', start).lte('date', end);
    }

    if (userId) {
        query = query.eq('user_id', userId);
    }

    if (date) {
        query = query.eq('date', date);
    }

    if (hasLimit) {
        if (safeOffset === 0) {
            query = query.limit(parsedLimit);
        } else {
            query = query.range(safeOffset, safeOffset + parsedLimit - 1);
        }
    }

    const { data, error } = await query;

    return { data, error };
}

/**
 * Unified feed query from public.unified_feed view.
 * Supports consistent pagination + deterministic ordering.
 */
export async function getUnifiedFeed(
    supabase,
    dateRange,
    userId,
    date,
    limit,
    offset = 0,
    sort
) {
    const parsedLimit = Number.parseInt(limit, 10);
    const parsedOffset = Number.parseInt(offset, 10);

    const hasLimit = Number.isFinite(parsedLimit) && parsedLimit > 0;
    const safeOffset = Number.isFinite(parsedOffset) && parsedOffset >= 0
        ? parsedOffset
        : 0;

    const sortDirection = sort === 'asc' || sort === 'desc' ? sort : 'desc';
    const ascending = sortDirection === 'asc';

    let query = supabase
        .from('unified_feed')
        .select(`
            id,
            type,
            created_at,
            date,
            user_id,
            username,
            text,
            question,
            images,
            parent_entry_id,
            parent_poll_id,
            poll_entry_id,
            parent_entry,
            parent_poll
        `)
        .order('created_at', { ascending })
        .order('id', { ascending });

    if (dateRange) {
        const [start, end] = dateRange;
        query = query.gte('date', start).lte('date', end);
    }

    if (userId) {
        query = query.eq('user_id', userId);
    }

    if (date) {
        query = query.eq('date', date);
    }

    if (hasLimit) {
        if (safeOffset === 0) {
            query = query.limit(parsedLimit);
        } else {
            query = query.range(safeOffset, safeOffset + parsedLimit - 1);
        }
    }

    const { data, error } = await query;
    return { data, error };
}

export async function getDatesFromDiaryEntries(supabase) {
    const { data, error } = await supabase
        .from('diary_entries')
        .select('date')
        .or(`fire_time.is.null, fire_time.lte.now`)
        .order('date', { ascending: true });

    return { data, error };
}

export async function saveEntries(supabase, payload) {
    const { data, error } = await supabase
        .from('diary_entries')
        .upsert(payload)
        .select();

    return { data, error };
}

export async function saveEntry(supabase, payload) {
    const { data, error } = await supabase
        .from('diary_entries')
        .upsert(payload)
        .select()
        .single();

    return { data, error };
}

export async function searchEntriesPolls(supabase, query) {
    const [entriesResult, pollsResult] = await Promise.all([
        supabase
            .from('diary_entries')
            .select('*')
            .ilike('text', `%${query}%`)
            .limit(10),
        supabase
            .from('polls')
            .select('*')
            .ilike('question', `%${query}%`)
            .limit(10)
    ]);

    return { entriesResult, pollsResult };
}

export async function deleteEntry(supabase, id) {
    const { error } = await supabase
        .from('diary_entries')
        .delete()
        .eq('id', id);

    return { error };
}

export async function deleteUserEntries(supabase, userId) {
    const { error } = await supabase
        .from('diary_entries')
        .delete()
        .eq('user_id', userId);

    return { error };
}

export async function deleteUserImages(supabase, userId) {
    const { error } = await supabase
        .from('diary_entries')
        .update({ images: null })
        .eq('user_id', userId);

    return { error };
}

export async function updateEntryImages(supabase, table, images, id) {
    const { error } = await supabase
        .from(table)
        .update({ images: images })
        .eq('id', id);

    return { error };
}