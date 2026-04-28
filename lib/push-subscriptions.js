export async function initPushNotifications(supabase, userId) {
    const { data } = await supabase
        .from('push_subscriptions')
        .select('id')
        .eq('user_id', userId)
        .maybeSingle();
    
    return { data };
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