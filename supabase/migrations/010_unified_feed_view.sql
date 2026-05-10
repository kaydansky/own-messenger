-- Unified feed source for entries + polls, sorted later by created_at/id.
-- This is a regular VIEW (dynamic), not materialized.

-- 1) Helpful indexes for feed ordering/pagination
CREATE INDEX IF NOT EXISTS idx_diary_entries_created_at_id
    ON public.diary_entries (created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_polls_created_at_id
    ON public.polls (created_at DESC, id DESC);

-- 2) Unified view
CREATE OR REPLACE VIEW public.unified_feed
WITH (security_invoker = true) AS
SELECT
    e.id,
    'entry'::text AS type,
    e.created_at,
    e.date,
    e.user_id,
    e.username,
    e.text,
    NULL::text AS question,
    e.images
FROM public.diary_entries e

UNION ALL

SELECT
    p.id,
    'poll'::text AS type,
    p.created_at,
    p.date,
    p.user_id,
    p.username,
    NULL::text AS text,
    p.question,
    p.images
FROM public.polls p;

-- 3) Access grants for API roles
GRANT SELECT ON public.unified_feed TO anon, authenticated, service_role;