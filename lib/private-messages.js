export async function getPrivateMessageById(supabase, messageId) {
    const { data, error } = await supabase
        .from('private_messages')
        .select('id, message_text, images, created_at, sender_id, contact_id')
        .eq('id', messageId)
        .single();

    return { data, error };
}

export async function getPrivateMessagesForUserId(supabase, userId) {
    const { data, error } = await supabase
        .from('private_messages')
        .select('id, message_text, images, created_at, sender_id, contact_id, read, read_timestamp, edited, edit_timestamp, parent_entry_id, forwarded_from')
        .or(`sender_id.eq.${userId}, contact_id.eq.${userId}`)
        .order('created_at', { ascending: false })
        .limit(300);

    // Filter to last 10 records per contact_id client-side
    const messagesByContact = {};
    data?.forEach(msg => {
        const contactId = msg.contact_id;
        if (!messagesByContact[contactId]) {
            messagesByContact[contactId] = [];
        }
        if (messagesByContact[contactId].length < 10) {
            messagesByContact[contactId].push(msg);
        }
    });

    const filteredData = Object.values(messagesByContact).flat();

    return { data: filteredData, error };
}

export async function deleteMessage(supabase, messageId) {
    const { error } = await supabase
        .from('private_messages')
        .delete()
        .eq('id', messageId);

    return { error };
}

export async function savePrivateMessage(supabase, payload) {
    const { data, error } = await supabase
        .from('private_messages')
        .insert(payload)
        .select()
        .single();

    return { data, error };
}

export async function updatePrivateMessage(supabase, payload, messageId) {
    const { data, error } = await supabase
        .from('private_messages')
        .update(payload)
        .eq('id', messageId)
        .select()
        .single();

    return { data, error };
}

export async function getPrivateConversation(supabase, userId, contactId, limit, beforeDate = null) {
    let query = supabase
        .from('private_messages')
        .select('*')
        .or(`and(sender_id.eq.${userId},contact_id.eq.${contactId}),and(sender_id.eq.${contactId},contact_id.eq.${userId})`);

    if (beforeDate) {
        query = query.lt('created_at', beforeDate);
    }

    const { data, error } = await query
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .limit(limit);

    return { data, error };
}

export async function markMessagesAsRead(supabase, idsToMarkRead, date) {
    const { error } = await supabase
        .from('private_messages')
        .update({ read: true, read_timestamp: date })
        .in('id', idsToMarkRead);

    return { error };
}

export async function assignEmojiToMessage(supabase, messageId, emoji) {
    const { error } = await supabase
        .from('private_messages')
        .update({ emoji: emoji })
        .eq('id', messageId);

    return { error };
}