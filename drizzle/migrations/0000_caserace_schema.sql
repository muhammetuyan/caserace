CREATE TABLE public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  name text NOT NULL DEFAULT 'Doktor',
  email text,
  google boolean NOT NULL DEFAULT false,
  avatar text,
  premium_until bigint NOT NULL DEFAULT 0,
  premium_tier integer NOT NULL DEFAULT 0,
  used_free_trial boolean NOT NULL DEFAULT false,
  stats jsonb,
  legacy_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.profiles TO service_role;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.legacy_users (
  legacy_id uuid PRIMARY KEY,
  email text NOT NULL UNIQUE,
  name text NOT NULL,
  avatar text,
  premium_until bigint NOT NULL DEFAULT 0,
  premium_tier integer NOT NULL DEFAULT 0,
  used_free_trial boolean NOT NULL DEFAULT false,
  stats jsonb,
  created_ms bigint,
  claimed_by uuid,
  claimed_at timestamptz
);
GRANT ALL ON public.legacy_users TO service_role;
ALTER TABLE public.legacy_users ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.leaderboard (
  name_key text PRIMARY KEY,
  name text NOT NULL,
  score integer NOT NULL DEFAULT 0,
  wins integer NOT NULL DEFAULT 0,
  games integer NOT NULL DEFAULT 0,
  premium_tier integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX leaderboard_score_idx ON public.leaderboard (score DESC);
GRANT ALL ON public.leaderboard TO service_role;
ALTER TABLE public.leaderboard ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.game_matches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  state jsonb NOT NULL,
  version integer NOT NULL DEFAULT 0,
  finished boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX game_matches_updated_idx ON public.game_matches (updated_at);
GRANT ALL ON public.game_matches TO service_role;
ALTER TABLE public.game_matches ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.game_sessions (
  user_id uuid PRIMARY KEY,
  name text NOT NULL DEFAULT '',
  match_id uuid,
  queued_at timestamptz,
  room_code text,
  recent_case_keys jsonb NOT NULL DEFAULT '[]'::jsonb,
  last_seen timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX game_sessions_queue_idx ON public.game_sessions (queued_at) WHERE queued_at IS NOT NULL;
CREATE INDEX game_sessions_room_idx ON public.game_sessions (room_code) WHERE room_code IS NOT NULL;
CREATE INDEX game_sessions_seen_idx ON public.game_sessions (last_seen);
GRANT ALL ON public.game_sessions TO service_role;
ALTER TABLE public.game_sessions ENABLE ROW LEVEL SECURITY;

-- Atomically take the longest-waiting opponent out of the queue.
CREATE FUNCTION public.claim_queue_opponent(_me uuid)
RETURNS SETOF public.game_sessions
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  UPDATE public.game_sessions s
     SET queued_at = NULL
   WHERE s.user_id = (
     SELECT q.user_id FROM public.game_sessions q
      WHERE q.queued_at IS NOT NULL
        AND q.user_id <> _me
        AND q.match_id IS NULL
        AND q.last_seen > now() - interval '12 seconds'
      ORDER BY q.queued_at
      LIMIT 1
      FOR UPDATE SKIP LOCKED
   )
  RETURNING s.*;
$$;
REVOKE EXECUTE ON FUNCTION public.claim_queue_opponent(uuid) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_queue_opponent(uuid) TO service_role;

-- Atomically take the host of a private room.
CREATE FUNCTION public.claim_room_host(_me uuid, _code text)
RETURNS SETOF public.game_sessions
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  UPDATE public.game_sessions s
     SET room_code = NULL
   WHERE s.user_id = (
     SELECT q.user_id FROM public.game_sessions q
      WHERE q.room_code = _code
        AND q.user_id <> _me
        AND q.match_id IS NULL
        AND q.last_seen > now() - interval '15 seconds'
      LIMIT 1
      FOR UPDATE SKIP LOCKED
   )
  RETURNING s.*;
$$;
REVOKE EXECUTE ON FUNCTION public.claim_room_host(uuid, text) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_room_host(uuid, text) TO service_role;

-- Add one finished match to a player's leaderboard row.
CREATE FUNCTION public.record_leaderboard(_name text, _score integer, _won boolean, _tier integer)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  INSERT INTO public.leaderboard (name_key, name, score, wins, games, premium_tier)
  VALUES (lower(_name), _name, greatest(0, _score), CASE WHEN _won THEN 1 ELSE 0 END, 1, greatest(0, _tier))
  ON CONFLICT (name_key) DO UPDATE
    SET name = excluded.name,
        score = greatest(0, public.leaderboard.score + excluded.score),
        wins = public.leaderboard.wins + excluded.wins,
        games = public.leaderboard.games + 1,
        premium_tier = excluded.premium_tier,
        updated_at = now();
$$;
REVOKE EXECUTE ON FUNCTION public.record_leaderboard(text, integer, boolean, integer) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_leaderboard(text, integer, boolean, integer) TO service_role;