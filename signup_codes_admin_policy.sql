-- Enable RLS on signup_codes table
ALTER TABLE signup_codes ENABLE ROW LEVEL SECURITY;

-- Allow specific users to insert signup codes
-- Option 1: Allow users with specific email addresses
CREATE POLICY "allow_admin_insert" ON signup_codes
FOR INSERT
TO authenticated
WITH CHECK (auth.email() IN ('admin@example.com', 'moderator@example.com'));

-- Option 2: Allow users with admin role in user metadata
-- CREATE POLICY "allow_admin_insert" ON signup_codes
-- FOR INSERT
-- TO authenticated
-- WITH CHECK ((auth.jwt() ->> 'user_role') = 'admin');

-- Option 3: Allow users listed in a separate admins table
-- CREATE POLICY "allow_admin_insert" ON signup_codes
-- FOR INSERT
-- TO authenticated
-- WITH CHECK (
--     EXISTS (
--         SELECT 1 FROM admins 
--         WHERE user_id = auth.uid()
--     )
-- );

-- Deny all other operations (SELECT, UPDATE, DELETE)
CREATE POLICY "deny_all_other_operations" ON signup_codes
FOR ALL
TO public
USING (false);