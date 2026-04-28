export async function getPrivateMessageById(supabase, messageId) {
    const { message, error } = await supabase
        .from('private_messages')
        .select('id, message_text, images, created_at, sender_id, contact_id')
        .eq('id', messageId)
        .single();

    return { message, error };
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