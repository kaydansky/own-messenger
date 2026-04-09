-- Create private_messages table for private messaging between users
CREATE TABLE IF NOT EXISTS private_messages (
  id UUID NOT NULL DEFAULT gen_random_uuid(),
  sender_id UUID NOT NULL,
  contact_id UUID NOT NULL,
  message_text TEXT,
  images JSONB DEFAULT '[]'::jsonb,
  parent_entry_id UUID,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  read BOOLEAN DEFAULT FALSE,
  read_timestamp TIMESTAMP WITH TIME ZONE,
  edited BOOLEAN DEFAULT FALSE,
  edit_timestamp TIMESTAMP WITH TIME ZONE,
  CONSTRAINT private_messages_pkey PRIMARY KEY (id),
  CONSTRAINT private_messages_sender_id_fkey FOREIGN KEY (sender_id) REFERENCES auth.users (id) ON DELETE CASCADE,
  CONSTRAINT private_messages_contact_id_fkey FOREIGN KEY (contact_id) REFERENCES auth.users (id) ON DELETE CASCADE,
  CONSTRAINT private_messages_parent_entry_id_fkey FOREIGN KEY (parent_entry_id) REFERENCES private_messages (id) ON DELETE SET NULL,
  CONSTRAINT private_messages_sender_contact_check CHECK (sender_id != contact_id)
);

-- Index for sender lookups
CREATE INDEX IF NOT EXISTS idx_private_messages_sender ON private_messages(sender_id);

-- Index for recipient lookups
CREATE INDEX IF NOT EXISTS idx_private_messages_contact ON private_messages(contact_id);

-- Composite index for conversation queries (sender -> contact)
CREATE INDEX IF NOT EXISTS idx_private_messages_sender_contact ON private_messages(sender_id, contact_id);

-- Composite index for reverse conversation queries (contact -> sender)
CREATE INDEX IF NOT EXISTS idx_private_messages_contact_sender ON private_messages(contact_id, sender_id);

-- Index for parent message threading
CREATE INDEX IF NOT EXISTS idx_private_messages_parent ON private_messages(parent_entry_id);

-- Index for chronological sorting
CREATE INDEX IF NOT EXISTS idx_private_messages_created_at ON private_messages(created_at);

-- Index for filtering unread messages
CREATE INDEX IF NOT EXISTS idx_private_messages_read ON private_messages(read);

-- Composite index for conversation history with sorting
CREATE INDEX IF NOT EXISTS idx_private_messages_conversation_chrono ON private_messages(sender_id, contact_id, created_at);

-- Create broadcast trigger function for realtime updates
CREATE OR REPLACE FUNCTION private_messages_broadcast_trigger()
RETURNS TRIGGER AS $$
BEGIN
  -- Notify via PostgreSQL NOTIFY for realtime updates
  PERFORM pg_notify('private_messages_changed', json_build_object(
    'operation', TG_OP,
    'record', CASE
      WHEN TG_OP = 'DELETE' THEN row_to_json(OLD)
      ELSE row_to_json(NEW)
    END
  )::text);
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

-- Create trigger to call broadcast function on changes
CREATE TRIGGER private_messages_broadcast_trigger
AFTER INSERT OR DELETE OR UPDATE ON private_messages
FOR EACH ROW
EXECUTE FUNCTION private_messages_broadcast_trigger();

-- Enable Row Level Security
ALTER TABLE private_messages ENABLE ROW LEVEL SECURITY;

-- Policy: Users can view messages where they are sender or recipient
CREATE POLICY "Users can view their own messages" ON private_messages
    FOR SELECT USING (auth.uid() = sender_id OR auth.uid() = contact_id);

-- Policy: Users can insert messages as sender
CREATE POLICY "Users can send messages" ON private_messages
    FOR INSERT WITH CHECK (auth.uid() = sender_id);

-- Policy: Users can update messages they sent (for editing, marking as read)
CREATE POLICY "Users can update messages they sent" ON private_messages
    FOR UPDATE USING (auth.uid() = sender_id);

-- Policy: Users can delete messages they sent
CREATE POLICY "Users can delete messages they sent" ON private_messages
    FOR DELETE USING (auth.uid() = sender_id);

-- Policy: Service role can read all messages (for notifications, etc.)
CREATE POLICY "Service role can read all messages" ON private_messages
    FOR SELECT USING (true);