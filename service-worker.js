const CACHE_NAME = 'diary-cloud-v1.12.11';
const CDN_CACHE_NAME = 'diary-cloud-cdn-v1';
const IMAGE_CACHE_NAME = 'diary-cloud-images-v1';

// Add explicit notification asset defaults
const DEFAULT_NOTIFICATION_ICON = '/assets/icons/favicon-32x32.png';
const DEFAULT_NOTIFICATION_BADGE = '/assets/icons/favicon-32x32.png';

// Only critical app files — fail gracefully if unavailable
const CRITICAL_ASSETS = [
    './',
    './index.html',
    './manifest.json'
];

// 3rd-party assets to cache at runtime (stale-while-revalidate)
const CDN_URLS = [
    'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2',
    'https://cdn.jsdelivr.net/npm/bootstrap-icons@1.11.0/font/bootstrap-icons.css'
];

self.addEventListener('install', event => {
    event.waitUntil(
        caches.open(CACHE_NAME)
            .then(cache => {
                // Cache only critical assets; don't block install if CDN fails
                return cache.addAll(CRITICAL_ASSETS)
                    .catch(err => console.warn('Install: failed to cache some critical assets', err));
            })
            .then(() => self.skipWaiting())
    );
});

// Remove all old caches when this SW activates
self.addEventListener('activate', event => {
    event.waitUntil(
        caches.keys().then(cacheNames => {
            return Promise.all(
                cacheNames
                    .filter(name => name !== CACHE_NAME && name !== CDN_CACHE_NAME && name !== IMAGE_CACHE_NAME)
                    .map(name => {
                        // console.log('Deleting old cache:', name);
                        return caches.delete(name);
                    })
            );
        }).then(() => self.clients.claim())
    );
});

self.addEventListener('fetch', event => {
    const url = new URL(event.request.url);
    
    // Skip non-GET requests
    if (event.request.method !== 'GET') {
        return;
    }
    
    // Skip cross-origin requests except known CDNs
    if (url.origin !== self.location.origin && !CDN_URLS.some(cdn => url.href.startsWith(cdn))) {
        return;
    }

    // Handle Supabase API calls - network first
    if (url.origin.includes('supabase')) {
        event.respondWith(
            fetch(event.request).catch(() => {
                return caches.match(event.request).then(cached => {
                    return cached || new Response('Offline', { status: 503 });
                });
            })
        );
        return;
    }

    // Handle CDN assets - cache first with network fallback
    if (CDN_URLS.some(cdn => url.href.startsWith(cdn))) {
        event.respondWith(
            caches.match(event.request).then(cached => {
                return cached || fetch(event.request).then(response => {
                    if (response && response.status === 200) {
                        const clone = response.clone();
                        caches.open(CDN_CACHE_NAME).then(cache => cache.put(event.request, clone));
                    }
                    return response;
                }).catch(() => new Response('Not available', { status: 503 }));
            })
        );
        return;
    }

    // Handle app assets - cache first
    event.respondWith(
        caches.match(event.request).then(cached => {
            return cached || fetch(event.request).catch(() => {
                return new Response('Offline', { status: 503 });
            });
        })
    );

    // Cache image proxy responses to avoid re-requesting same /api/rpc/image?url=...
    if (url.origin === self.location.origin && url.pathname === '/api/rpc/image') {
        event.respondWith((async () => {
            const cache = await caches.open(IMAGE_CACHE_NAME);
            const cached = await cache.match(event.request);

            if (cached) {
                // refresh in background (stale-while-revalidate)
                event.waitUntil(
                    fetch(event.request).then(response => {
                        if (response && response.ok) {
                            return cache.put(event.request, response.clone());
                        }
                    }).catch(() => {})
                );
                return cached;
            }

            const response = await fetch(event.request);
            if (response && response.ok) {
                await cache.put(event.request, response.clone());
            }
            return response;
        })());
        return;
    }
});

// Per-client state for conversation view.
// This avoids stale/global mismatches when multiple tabs are open.
const CONVERSATION_STATE_MAX_AGE_MS = 60000;
const conversationStateByClient = new Map();

function normalizeId(value) {
    if (value === null || value === undefined) return null;
    const str = String(value).trim();
    return str.length > 0 ? str : null;
}

function setConversationStateForClient(clientId, nextState) {
    if (!clientId) return;

    conversationStateByClient.set(clientId, {
        isViewingConversation: nextState.isViewingConversation === true,
        viewingUserId: normalizeId(nextState.viewingUserId),
        isAppFocused: nextState.isAppFocused === true,
        lastUpdated: Date.now()
    });

    const now = Date.now();
    for (const [id, state] of conversationStateByClient.entries()) {
        if (!state || (now - (state.lastUpdated || 0)) > (CONVERSATION_STATE_MAX_AGE_MS * 2)) {
            conversationStateByClient.delete(id);
        }
    }
}

async function shouldSuppressPrivateMessageNotification(senderUserId) {
    const normalizedSenderUserId = normalizeId(senderUserId);
    if (!normalizedSenderUserId) return false;

    const windowClients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    if (!windowClients || windowClients.length === 0) return false;

    const now = Date.now();

    for (const client of windowClients) {
        const isClientVisibleAndFocused = client.visibilityState === 'visible' && client.focused === true;
        if (!isClientVisibleAndFocused) continue;

        const state = conversationStateByClient.get(client.id);
        if (!state) continue;

        const stateIsFresh = (now - (state.lastUpdated || 0)) < CONVERSATION_STATE_MAX_AGE_MS;
        const isMatchingConversation =
            normalizeId(state.viewingUserId) === normalizedSenderUserId;

        if (stateIsFresh && state.isViewingConversation && state.isAppFocused && isMatchingConversation) {
            return true;
        }
    }

    return false;
}

self.addEventListener('message', event => {
    if (event.data && event.data.type === 'SKIP_WAITING') {
        self.skipWaiting();
    }

    if (event.data && event.data.type === 'CONVERSATION_STATE_UPDATE') {
        const clientId = event.source && event.source.id ? event.source.id : null;
        setConversationStateForClient(clientId, {
            isViewingConversation: event.data.isViewingConversation,
            viewingUserId: event.data.viewingUserId,
            isAppFocused: event.data.isAppFocused
        });

        // if (clientId) {
        //     console.log('[Service Worker] Conversation state updated:', {
        //         clientId,
        //         state: conversationStateByClient.get(clientId)
        //     });
        // }
    }
});

// Helper function to set app badge
async function setAppBadge(count = 1) {
    if ('setAppBadge' in navigator) {
        try {
            await navigator.setAppBadge(count);
            // console.log('[Service Worker] App badge set to', count);
        } catch (error) {
            // console.error('[Service Worker] Failed to set app badge:', error);
        }
    }
}

// Helper function to clear app badge
async function clearAppBadge() {
    if ('clearAppBadge' in navigator) {
        try {
            await navigator.clearAppBadge();
            // console.log('[Service Worker] App badge cleared');
        } catch (error) {
            // console.error('[Service Worker] Failed to clear app badge:', error);
        }
    }
}

// Push notification handler
self.addEventListener('push', event => {
    event.waitUntil((async () => {
        let payload = {};

        try {
            payload = event.data ? event.data.json() : {};
        } catch (error) {
            // console.error('[Service Worker] Failed to parse push payload as JSON:', error);
            payload = {};
        }

        const pushData = payload.data || {};
        const notificationType = pushData.type;

        if (notificationType === 'private_message') {
            const senderUserId = pushData.senderUserId;
            const suppressNotification = await shouldSuppressPrivateMessageNotification(senderUserId);

            if (suppressNotification) {
                // console.log('[Service Worker] Suppressing private message notification for active focused conversation', {
                //     senderUserId
                // });
                return;
            }
        }

        const options = {
            body: payload.body || 'Новое сообщение | Тишинка',
            icon: DEFAULT_NOTIFICATION_ICON,
            badge: DEFAULT_NOTIFICATION_BADGE,
            vibrate: [200, 100, 200],
            tag: 'snt-tishinka',
            renotify: true,
            data: pushData
        };

        await self.registration.showNotification(payload.title || 'PWA Чат', options);
        
        // Set app badge when notification is shown
        await setAppBadge();
    })());
});

// Notification click handler
self.addEventListener('notificationclick', event => {
    event.notification.close();
    
    event.waitUntil((async () => {
        // Clear app badge when notification is clicked
        await clearAppBadge();
        
        const data = event.notification?.data || {};
        const targetUrl = new URL('/', self.location.origin);

        if (data.type) targetUrl.searchParams.set('type', data.type);
        if (data.entryId) targetUrl.searchParams.set('entryId', data.entryId);
        if (data.date) targetUrl.searchParams.set('date', data.date);
        if (data.contactId) targetUrl.searchParams.set('contactId', data.contactId);

        const windowClients = await clients.matchAll({ type: 'window', includeUncontrolled: true });
        const appClient = windowClients.find(client => {
            try {
                return new URL(client.url).origin === self.location.origin;
            } catch {
                return false;
            }
        });

        if (appClient) {
            if (typeof appClient.navigate === 'function') {
                await appClient.navigate(targetUrl.toString());
            }
            await appClient.focus();
            return;
        }

        await clients.openWindow(targetUrl.toString());
    })());
});

// Handle push subscription change (e.g., when the browser refreshes the subscription)
self.addEventListener('pushsubscriptionchange', function(event) {
    // console.log('[Service Worker]: "pushsubscriptionchange" event fired.');
    event.waitUntil(
        self.registration.pushManager.subscribe({
            userVisibleOnly: true,
            // ApplicationServerKey should be set here if using VAPID
            // applicationServerKey: urlBase64ToUint8Array('<YOUR_PUBLIC_VAPID_KEY>')
        })
        .then(function(newSubscription) {
            // TODO: Send newSubscription to application server
            // console.log('New subscription:', newSubscription);
        })
        .catch(function(err) {
            // console.error('Failed to resubscribe:', err);
        })
    );
});
