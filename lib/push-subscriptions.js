export async function initPushNotifications(supabase, userId) {
    const { data } = await supabase
        .from('push_subscriptions')
        .select('id')
        .eq('user_id', userId)
        .maybeSingle();
    
        return data;
}