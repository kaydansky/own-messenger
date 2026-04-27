export async function getPolls(supabase, dateRange, userId, date, limit, offset) {
    let query = supabase
        .from('polls')
        .select(`
            id,
            user_id,
            question,
            date,
            created_at,
            username,
            images,
            poll_options (id, option_text, position)
        `);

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

export async function getPollVoteCounts(supabase, pollIds) {
    const { data: voteCounts } = await supabase.rpc('get_poll_vote_counts', { poll_ids: pollIds });
    return voteCounts;
}

export async function getUserVotesForPolls(supabase, pollIds, userId) {
    const { data: userVotes } = await supabase
        .from('poll_votes')
        .select('poll_id, option_id, user_id')
        .in('poll_id', pollIds)
        .eq('user_id', userId);
    
        return userVotes;
}

export async function getDatesFromPolls(supabase) {
    const { data, error } = await supabase
        .from('polls')
        .select('date')
        .order('date', { ascending: true });

    return { data, error };
}