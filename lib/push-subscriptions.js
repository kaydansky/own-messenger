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
    const endpoint = subscription?.endpoint;
    const p256dh = subscription?.keys?.p256dh;
    const auth = subscription?.keys?.auth;
    
    if (!endpoint) {
        return { error: new Error('Subscription missing endpoint') };
    }

    // First, check if a subscription with this endpoint already exists
    const { data: existing, error: fetchError } = await supabase
        .from('push_subscriptions')
        .select('id, user_id')
        .eq('endpoint', endpoint)
        .maybeSingle();

    if (fetchError) {
        console.error('Error checking existing subscription:', fetchError);
        return { error: fetchError };
    }

    if (existing) {
        // Update existing subscription (same endpoint, possibly different user)
        // Note: endpoint column is a generated column, so we don't include it in UPDATE
        // p256dh and auth might be regular columns, so we include them
        const { error: updateError } = await supabase
            .from('push_subscriptions')
            .update({
                user_id: userId,
                subscription: subscription,
                p256dh: p256dh,
                auth: auth,
                last_success_at: new Date().toISOString(),
                failure_count: 0
            })
            .eq('endpoint', endpoint);

        return { error: updateError };
    } else {
        // Insert new subscription
        // Note: endpoint column is a generated column, so we don't include it in INSERT
        // p256dh and auth might be regular columns, so we include them
        const { error: insertError } = await supabase
            .from('push_subscriptions')
            .insert({
                user_id: userId,
                subscription: subscription,
                // endpoint is a generated column, excluded
                p256dh: p256dh,
                auth: auth,
                user_agent: typeof navigator !== 'undefined' ? navigator.userAgent : null,
                last_success_at: new Date().toISOString(),
                failure_count: 0
            });

        return { error: insertError };
    }
}

export async function unSubscribeUser(supabase, userId, endpoint = null) {
    if (endpoint) {
        // Delete specific subscription by endpoint
        const { error } = await supabase
            .from('push_subscriptions')
            .delete()
            .eq('user_id', userId)
            .eq('endpoint', endpoint);
            
        return { error };
    } else {
        // Delete all subscriptions for user (fallback)
        const { error } = await supabase
            .from('push_subscriptions')
            .delete()
            .eq('user_id', userId);

        return { error };
    }
}