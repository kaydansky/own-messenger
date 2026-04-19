CREATE TABLE signup_codes (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    hash_code TEXT NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW()
);