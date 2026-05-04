export async function getDiaryEntries(supabase, dateRange, userId, date, limit, offset) {
    let query = supabase
        .from('diary_entries')
        .select('*, parent_entry:parent_entry_id (id, username, created_at, text, images), parent_poll:parent_poll_id (id, username, created_at, question, images)')
        .or(`fire_time.is.null, fire_time.lte.now`);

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

    if (userId) {
        query = query.order('created_at', { ascending: false });
    } else {
        query = query.order('created_at', { ascending: true });
    }

    if (limit) {
        query = query.limit(limit);
    }
    if (offset) {
        query = query.range(offset, offset + (limit || 1) - 1);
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