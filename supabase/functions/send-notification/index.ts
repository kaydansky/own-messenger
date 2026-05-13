import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import webpush from 'npm:web-push@3.6.6'

serve(async (req) => {
  // CORS
  const siteUrl = (Deno.env.get('SITE_URL') || 'https://snt-tishinka.vercel.app').replace(/\/$/, '')
  const requestOrigin = req.headers.get('origin') || ''
  const allowAllOrigins = Deno.env.get('CORS_ALLOW_ALL') === 'true'
  const allowedOrigins = new Set([
    siteUrl,
    'http://localhost:3000',
    'http://127.0.0.1:3000',
    'http://localhost:5173',
    'http://127.0.0.1:5173',
    'http://192.168.1.100:8080'
  ])

  const allowOrigin = allowAllOrigins
    ? '*'
    : requestOrigin && allowedOrigins.has(requestOrigin)
      ? requestOrigin
      : siteUrl

  const corsHeaders: Record<string, string> = {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, apikey, x-client-info',
    'Vary': 'Origin',
  }

  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json', ...corsHeaders },
    })

  // Handle preflight
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders })
  }

  // Only accept POST requests
  if (req.method !== 'POST') {
    return json({ error: 'Method not allowed' }, 405)
  }

  try {
    // Validate environment variables
    const supabaseUrl = Deno.env.get('SUPABASE_URL')
    const supabaseKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
    const vapidPublic = Deno.env.get('VAPID_PUBLIC_KEY')
    const vapidPrivate = Deno.env.get('VAPID_PRIVATE_KEY')

    if (!supabaseUrl || !supabaseKey || !vapidPublic || !vapidPrivate) {
      console.error('Missing required environment variables')
      return json({ error: 'Server configuration error' }, 500)
    }

    // Parse and validate request body
    let body
    try {
      body = await req.json()
    } catch {
      return json({ error: 'Invalid JSON in request body' }, 400)
    }

    const { username, userId, type, date, entryId, message, contactId } = body

    // Validate required fields
    if (!username || !userId || !type || !date) {
      console.warn('Missing required fields:', { username, userId, type, date })
      return json({ error: 'Missing required fields: username, userId, type, date' }, 400)
    }

    if (type !== 'entry' && type !== 'image' && type !== 'poll' && type !== 'private_message') {
      console.warn('Invalid type:', type)
      return json({ error: 'Invalid type. Must be: entry, image, poll, or private_message' }, 400)
    }

    // For private messages, contactId is required
    if (type === 'private_message' && !contactId) {
      console.warn('Missing contactId for private message:', { username, userId, type, date })
      return json({ error: 'Missing contactId for private message' }, 400)
    }

    const supabaseClient = createClient(supabaseUrl, supabaseKey)

    let subscriptionsData
    let subError
    if (type === 'private_message') {
      // Fetch subscription only for the contact user
      const result = await supabaseClient
        .from('push_subscriptions')
        .select('subscription, user_id, endpoint, p256dh, auth')
        .eq('user_id', contactId)
      subscriptionsData = result.data
      subError = result.error
    } else {
      // Fetch subscriptions for all users except author
      const result = await supabaseClient
        .from('push_subscriptions')
        .select('subscription, user_id, endpoint, p256dh, auth')
        .neq('user_id', userId)
      subscriptionsData = result.data
      subError = result.error
    }

    if (subError) {
      console.error('Failed to fetch subscriptions:', subError)
      throw subError
    }

    if (!subscriptionsData || subscriptionsData.length === 0) {
      console.log('No subscriptions found for notification')
      return json({ message: 'No subscriptions' }, 200)
    }

    // === DEDUPLICATION: Remove duplicate subscriptions by endpoint ===
    const uniqueSubs = new Map<string, { subscription: any; user_id: string; endpoint: string }>()
    for (const row of subscriptionsData) {
      const endpoint = row.endpoint || row.subscription?.endpoint
      if (endpoint && !uniqueSubs.has(endpoint)) {
        uniqueSubs.set(endpoint, {
          subscription: row.subscription,
          user_id: row.user_id,
          endpoint: endpoint
        })
      }
    }

    const subscriptions = Array.from(uniqueSubs.values())

    console.log(`Sending notification to ${subscriptions.length} unique subscribers (deduplicated from ${subscriptionsData.length} rows)`)

    // Set VAPID details for web push
    webpush.setVapidDetails(
      'mailto:kaydansky@gmail.com',
      vapidPublic,
      vapidPrivate
    )

    // function getRandomItem(arr: string[]): string {
    //   const index = Math.floor(Math.random() * arr.length);
    //   return arr[index];
    // }
    // const titles = ["цинкует в чат", "тусует маляву", "пускает прогон по СНТ", "дает раскладку", "прикалывает", "разводит бадягу", "травит баланду", "крутит варганку", "базаргу толкает"];
    // const randomTitle = getRandomItem(titles);

    const notificationTitle = type === 'entry' 
      ? `${username} сообщает: `
      : type === 'poll'
      ? `${username} добавляет опрос: `
      : type === 'private_message'
      ? `${username} пишет: `
      : `${username} добавляет картинку`
    console.log(`Preparing notification message: ${message}`);
    const payload = JSON.stringify({
      title: notificationTitle,
      body: message,
      icon: `${siteUrl}/assets/icons/android-chrome-192x192.png`,
      badge: `${siteUrl}/assets/icons/badge-96x96.png`,
      data: {
        url: '/',
        date: date,
        entryId: entryId,
        type: type,       // sender id for suppression matching
        senderUserId: userId,    // optional alias for SW compatibility
        contactId: contactId
      }
    })

    const results = await Promise.allSettled(
      subscriptions.map(async ({ subscription, user_id }) => {
        try {
          return await webpush.sendNotification(subscription, payload)
        } catch (error: any) {
          // === IMPROVED DETAILED LOGGING ===
          const statusCode = error.statusCode || error.code
          const endpointPreview = subscription?.endpoint
            ? subscription.endpoint.substring(0, 80) + '...'
            : 'unknown'

          console.warn(`Push notification failed for user ${user_id}:`, {
            statusCode,
            body: error.body || error.message,
            endpoint: endpointPreview,
          })

          // === CRITICAL: Auto-clean dead subscriptions (410 = expired/unsubscribed) ===
          if (statusCode === 410 || statusCode === 404) {
            console.log(`🗑️ Deleting expired subscription for user ${user_id}`)

            const { error: deleteError } = await supabaseClient
              .from('push_subscriptions')
              .delete()
              .eq('user_id', user_id)
              .eq('endpoint', subscription.endpoint)

            if (deleteError) {
              console.error(`Failed to delete expired subscription for user ${user_id}:`, deleteError)
            }
          }

          throw error // keep it as rejected in Promise.allSettled
        }
      })
    )

    const successful = results.filter(r => r.status === 'fulfilled').length
    const failed = results.filter(r => r.status === 'rejected').length

    if (failed > 0) {
      console.warn(`Notification delivery: ${successful} succeeded, ${failed} failed`)
    } else {
      console.log(`✅ All ${successful} notifications delivered successfully`)
    }

    return json({
      message: 'Notifications sent',
      sent: successful,
      failed: failed,
      totalUnique: subscriptions.length
    }, 200)

  } catch (error) {
    console.error('Critical error in send-notification:', error)
    return json({ error: error.message }, 500)
  }
})