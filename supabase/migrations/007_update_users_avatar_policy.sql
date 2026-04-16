-- Add avatar_url column to users table and RLS policies for avatar updates
-- This migration ensures users can upload and update their avatar images

-- Add avatar_url column if it doesn't exist
ALTER TABLE users
ADD COLUMN IF NOT EXISTS avatar_url TEXT;

-- Enable RLS if not already enabled (idempotent)
ALTER TABLE users ENABLE ROW LEVEL SECURITY;

-- Drop existing policies if they exist (to avoid conflicts)
DROP POLICY IF EXISTS "Users can update own avatar" ON users;
DROP POLICY IF EXISTS "Users can select own row" ON users;
DROP POLICY IF EXISTS "Users can insert own row" ON users;
DROP POLICY IF EXISTS "Users can delete own row" ON users;

-- Policy: Users can insert their own row (for new user registration)
CREATE POLICY "Users can insert own row" ON users
    FOR INSERT WITH CHECK (auth.uid() = id);

-- Policy: Users can select their own row (for reading avatar_url)
CREATE POLICY "Users can select own row" ON users
    FOR SELECT USING (auth.uid() = id);

-- Policy: Users can update their own row (for avatar_url updates)
CREATE POLICY "Users can update own avatar" ON users
    FOR UPDATE USING (auth.uid() = id);

-- Policy: Users can delete their own row (account deletion)
CREATE POLICY "Users can delete own row" ON users
    FOR DELETE USING (auth.uid() = id);