-- Ensure private_messages table is in supabase_realtime publication for DELETE events
DO $$
BEGIN
    -- Check if table is already in publication
    IF NOT EXISTS (
        SELECT 1 FROM pg_publication_tables
        WHERE pubname = 'supabase_realtime'
        AND tablename = 'private_messages'
        AND schemaname = 'public'
    ) THEN
        ALTER PUBLICATION supabase_realtime ADD TABLE private_messages;
        RAISE NOTICE 'Added private_messages to supabase_realtime publication';
    ELSE
        RAISE NOTICE 'private_messages already in supabase_realtime publication';
    END IF;
END
$$;