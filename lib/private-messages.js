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
        .order('created_at', { ascending: false });

    return { data, error };
}