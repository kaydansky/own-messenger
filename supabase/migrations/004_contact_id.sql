-- Add contact_id column to diary_entries table for private messages between users
-- This allows separating private messages (having both user_id and contact_id) from public entries

-- Add the contact_id column as UUID, nullable, with no default (NULL by default)
ALTER TABLE diary_entries 
ADD COLUMN IF NOT EXISTS contact_id UUID;

-- Add foreign key constraint to auth.users table (same as user_id)
-- This ensures contact_id references a valid user
ALTER TABLE diary_entries
ADD CONSTRAINT diary_entries_contact_id_fkey 
FOREIGN KEY (contact_id) 
REFERENCES auth.users (id) 
ON DELETE SET NULL;

-- Create index for querying by contact_id (useful for finding messages to/from a specific contact)
CREATE INDEX IF NOT EXISTS idx_diary_entries_contact_id 
ON diary_entries(contact_id);

-- Create composite index for efficient querying of private messages between two users
-- This index will speed up queries that filter by both user_id and contact_id
CREATE INDEX IF NOT EXISTS idx_diary_entries_user_contact 
ON diary_entries(user_id, contact_id);

-- Create composite index for the reverse direction (contact_id, user_id)
-- This helps with queries that search from the contact's perspective
CREATE INDEX IF NOT EXISTS idx_diary_entries_contact_user 
ON diary_entries(contact_id, user_id);

-- Optional: Create index for querying entries that are private (where contact_id IS NOT NULL)
-- This can help filter private vs public entries quickly
CREATE INDEX IF NOT EXISTS idx_diary_entries_is_private 
ON diary_entries((contact_id IS NOT NULL));