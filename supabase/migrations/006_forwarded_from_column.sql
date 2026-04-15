-- Add forwarded_from column to private_messages table
ALTER TABLE private_messages
ADD COLUMN IF NOT EXISTS forwarded_from UUID;

-- Add foreign key constraint to auth.users
ALTER TABLE private_messages
ADD CONSTRAINT private_messages_forwarded_from_fkey
FOREIGN KEY (forwarded_from) REFERENCES auth.users (id) ON DELETE SET NULL;

-- Index for forwarded_from column
CREATE INDEX IF NOT EXISTS idx_private_messages_forwarded_from ON private_messages(forwarded_from);