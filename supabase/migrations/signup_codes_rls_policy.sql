-- Enable RLS on signup_codes table
ALTER TABLE signup_codes ENABLE ROW LEVEL SECURITY;

-- Create restrictive policy that denies all access to users
-- (Only service role can bypass RLS)
CREATE POLICY "deny_all_access" ON signup_codes
FOR ALL
TO public
USING (false)
WITH CHECK (false);