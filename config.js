// Supabase configuration
const SUPABASE_URL = 'https://gduihiagukipudtpiiip.supabase.co';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImdkdWloaWFndWtpcHVkdHBpaWlwIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjUzODIxMTIsImV4cCI6MjA4MDk1ODExMn0.H7_imM24MB3A3cFYPTMA-2hrxsHm3zrbBxKvPv2wkME';
const AUTH_TOKEN_KEY = 'sb-gduihiagukipudtpiiip-auth-token';

// VAPID public key for push notifications (generate with: npx web-push generate-vapid-keys)
const VAPID_PUBLIC_KEY = 'BCLXLvNmnL-Zs6JsqSm5D0nDU_ZZH4BfKXEne06bPrDNfbXEUdMdZ-pXWDM2GQvPj6s32Da7szWWDehbM88AOOk';

// App URL
const APP_URL = 'https://snt-tishinka.vercel.app';

const VERCEL_URL = 'https://snt-tishinka.vercel.app';

// Poll lifetime in seconds (e.g., 10 days)
const POLL_LIFETIME_SECONDS = 10 * 24 * 60 * 60;

const REGISTER_LINK_LIFETIME_SECONDS = 3 * 24 * 60 * 60; // 3 days

const MAX_IMAGE_FILE_SIZE = 15 * 1024 * 1024; // in bytes