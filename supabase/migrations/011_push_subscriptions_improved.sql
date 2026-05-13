-- Improve push_subscriptions table structure
-- Add separate columns for subscription data and enforce uniqueness

-- First, add new columns (nullable for migration)
ALTER TABLE push_subscriptions 
ADD COLUMN IF NOT EXISTS endpoint TEXT,
ADD COLUMN IF NOT EXISTS p256dh TEXT,
ADD COLUMN IF NOT EXISTS auth TEXT,
ADD COLUMN IF NOT EXISTS user_agent TEXT,
ADD COLUMN IF NOT EXISTS last_success_at TIMESTAMP WITH TIME ZONE,
ADD COLUMN IF NOT EXISTS last_failure_at TIMESTAMP WITH TIME ZONE,
ADD COLUMN IF NOT EXISTS failure_count INTEGER DEFAULT 0;

-- Update existing rows to extract data from JSON subscription column
UPDATE push_subscriptions 
SET 
    endpoint = (subscription->>'endpoint')::TEXT,
    p256dh = (subscription->'keys'->>'p256dh')::TEXT,
    auth = (subscription->'keys'->>'auth')::TEXT
WHERE endpoint IS NULL AND subscription IS NOT NULL;

-- Create a unique constraint on endpoint to prevent duplicates
-- Remove the old unique constraint on (user_id, subscription) which doesn't work well with JSON
ALTER TABLE push_subscriptions 
DROP CONSTRAINT IF EXISTS push_subscriptions_user_id_subscription_key;

-- Add new unique constraint on endpoint
ALTER TABLE push_subscriptions 
ADD CONSTRAINT push_subscriptions_endpoint_unique UNIQUE (endpoint);

-- Add index on user_id for faster lookups
CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user_id ON push_subscriptions(user_id);

-- Add index on endpoint for faster deletion operations
CREATE INDEX IF NOT EXISTS idx_push_subscriptions_endpoint ON push_subscriptions(endpoint);

-- Add index on last_success_at for cleanup of old subscriptions
CREATE INDEX IF NOT EXISTS idx_push_subscriptions_last_success ON push_subscriptions(last_success_at);

-- Create a function to update last_success_at timestamp
CREATE OR REPLACE FUNCTION update_push_subscription_success(subscription_endpoint TEXT)
RETURNS void AS $$
BEGIN
    UPDATE push_subscriptions 
    SET last_success_at = NOW(),
        failure_count = 0
    WHERE endpoint = subscription_endpoint;
END;
$$ LANGUAGE plpgsql;

-- Create a function to update last_failure_at timestamp and increment failure count
CREATE OR REPLACE FUNCTION update_push_subscription_failure(subscription_endpoint TEXT, status_code INTEGER)
RETURNS void AS $$
BEGIN
    UPDATE push_subscriptions 
    SET last_failure_at = NOW(),
        failure_count = failure_count + 1
    WHERE endpoint = subscription_endpoint;
    
    -- Auto-delete subscriptions with too many failures (e.g., > 5)
    DELETE FROM push_subscriptions 
    WHERE endpoint = subscription_endpoint 
    AND failure_count > 5;
END;
$$ LANGUAGE plpgsql;

-- Create a view for active subscriptions (successful in last 30 days)
CREATE OR REPLACE VIEW active_push_subscriptions AS
SELECT * FROM push_subscriptions 
WHERE last_success_at > NOW() - INTERVAL '30 days'
   OR (last_success_at IS NULL AND created_at > NOW() - INTERVAL '30 days');

-- Add comment explaining the improved schema
COMMENT ON TABLE push_subscriptions IS 'Stores web push subscriptions with improved schema for better management and deduplication';
COMMENT ON COLUMN push_subscriptions.endpoint IS 'Unique push subscription endpoint URL';
COMMENT ON COLUMN push_subscriptions.p256dh IS 'Public key for push encryption';
COMMENT ON COLUMN push_subscriptions.auth IS 'Authentication secret for push encryption';
COMMENT ON COLUMN push_subscriptions.user_agent IS 'Browser user agent when subscription was created';
COMMENT ON COLUMN push_subscriptions.last_success_at IS 'Timestamp of last successful push delivery';
COMMENT ON COLUMN push_subscriptions.last_failure_at IS 'Timestamp of last failed push delivery';
COMMENT ON COLUMN push_subscriptions.failure_count IS 'Number of consecutive failures';