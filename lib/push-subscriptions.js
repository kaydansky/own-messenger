export async function initPushNotifications(supabase, userId) {
    const { data, error } = await supabase
        .from('push_subscriptions')
        .select('id')
        .eq('user_id', userId);

    if (error) {
        console.error('initPushNotifications query error:', error);
        return { error };
    }

    // Return a real boolean instead of a row object or null
    return { data: Array.isArray(data) && data.length > 0 };
}

export async function subscribeUser(supabase, subscription, userId) {
    const { error } = await supabase
        .from('push_subscriptions')
        .insert({
            user_id: userId,
            subscription: subscription
        });

    return { error };
}

export async function unSubscribeUser(supabase, userId) {
    const { error } = await supabase
        .from('push_subscriptions')
        .delete()
        .eq('user_id', userId);

    return { error };
}