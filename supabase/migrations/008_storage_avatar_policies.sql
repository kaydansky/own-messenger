-- Storage policies for diary-images bucket to allow avatar uploads
-- This fixes the "StorageApiError: new row violates row-level security policy" error

-- First, drop any existing policies with the same names to avoid conflicts
DROP POLICY IF EXISTS "Users can upload avatars to their own folder" ON storage.objects;
DROP POLICY IF EXISTS "Users can update their own avatars" ON storage.objects;
DROP POLICY IF EXISTS "Users can read avatars" ON storage.objects;
DROP POLICY IF EXISTS "Public can read avatars" ON storage.objects;
DROP POLICY IF EXISTS "Users can delete their own avatars" ON storage.objects;

-- Policy 1: Allow authenticated users to upload avatars to their own folder
CREATE POLICY "Users can upload avatars to their own folder"
ON storage.objects
FOR INSERT
TO authenticated
WITH CHECK (
    bucket_id = 'diary-images' AND
    (storage.foldername(name))[1] = 'avatars' AND
    (storage.foldername(name))[2] = auth.uid()::text
);

-- Policy 2: Allow authenticated users to update their own avatars
CREATE POLICY "Users can update their own avatars"
ON storage.objects
FOR UPDATE
TO authenticated
USING (
    bucket_id = 'diary-images' AND
    (storage.foldername(name))[1] = 'avatars' AND
    (storage.foldername(name))[2] = auth.uid()::text
);

-- Policy 3: Allow authenticated users to select (read) avatars
CREATE POLICY "Users can read avatars"
ON storage.objects
FOR SELECT
TO authenticated
USING (
    bucket_id = 'diary-images' AND
    (storage.foldername(name))[1] = 'avatars'
);

-- Policy 4: Allow public to read avatars (so avatars are publicly accessible)
CREATE POLICY "Public can read avatars"
ON storage.objects
FOR SELECT
TO public
USING (
    bucket_id = 'diary-images' AND
    (storage.foldername(name))[1] = 'avatars'
);

-- Policy 5: Allow authenticated users to delete their own avatars
CREATE POLICY "Users can delete their own avatars"
ON storage.objects
FOR DELETE
TO authenticated
USING (
    bucket_id = 'diary-images' AND
    (storage.foldername(name))[1] = 'avatars' AND
    (storage.foldername(name))[2] = auth.uid()::text
);

-- Note: These policies assume the bucket 'diary-images' exists and RLS is enabled.
-- If you encounter issues, check that the bucket exists via Supabase Dashboard > Storage.