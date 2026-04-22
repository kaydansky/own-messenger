const CACHE_NAME = 'diary-cloud-v1.10.2';
const CDN_CACHE_NAME = 'diary-cloud-cdn-v1';
const IMAGE_CACHE_NAME = 'diary-cloud-images-v1';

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
                        console.log('Deleting old cache:', name);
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
});

// Global state for conversation view
let conversationState = {
    isViewingConversation: false,
    viewingUserId: null,
    lastUpdated: 0
};

self.addEventListener('message', event => {
    if (event.data && event.data.type === 'SKIP_WAITING') {
        self.skipWaiting();
    }
    
    // Update conversation state from client
    if (event.data && event.data.type === 'CONVERSATION_STATE_UPDATE') {
        conversationState = {
            isViewingConversation: event.data.isViewingConversation || false,
            viewingUserId: event.data.viewingUserId || null,
            lastUpdated: Date.now()
        };
        // console.log('[Service Worker] Conversation state updated:', conversationState);
    }
});

// Push notification handler
self.addEventListener('push', event => {
    const data = event.data ? event.data.json() : {};
    const notificationType = data.data?.type;
    // console.log(conversationState);
    
    // Check if we should suppress this notification
    // console.log('[Service Worker] Conversation state in service worker:', conversationState.isViewingConversation);
    if (notificationType === 'private_message' && conversationState.isViewingConversation) {
        // User is viewing a conversation, suppress private message notification
        // console.log('[Service Worker] Suppressing private message notification - user is viewing conversation');
        return;
    }
    
    const options = {
        body: data.body || 'Новое сообщение | Тишинка',
        icon: data.icon || 'assets/icons/favicon-16x16.png',
        badge: data.badge || 'assets/icons/favicon-32x32.png',
        vibrate: [200, 100, 200],
        tag: 'diary-entry-update',
        renotify: true,
        data: data.data || {}
    };
    event.waitUntil(
        self.registration.showNotification(data.title || 'PWA Чат', options)
    );
});

// Notification click handler
self.addEventListener('notificationclick', event => {
    event.notification.close();
    
    const data = event.notification.data || {};
    let url = '/';
    
    if (data.date && data.entryId && data.type) {
        url = `/?date=${data.date}&entryId=${data.entryId}&type=${data.type}`;
    }
    
    event.waitUntil(
        clients.openWindow(url)
    );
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
            console.log('New subscription:', newSubscription);
        })
        .catch(function(err) {
            console.error('Failed to resubscribe:', err);
        })
    );
});
