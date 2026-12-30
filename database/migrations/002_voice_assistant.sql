-- ============================================================================
-- Migration 002: PennyWise Phase 2 — Voice Assistant Idempotency Table
-- Privacy-first: NO raw audio or transcripts are stored in the database.
-- Idempotent: safe to run multiple times.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.voice_batches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  idempotency_key TEXT NOT NULL CHECK (char_length(trim(idempotency_key)) > 0),
  status TEXT NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed', 'cancelled')),
  created_count INTEGER NOT NULL DEFAULT 0 CHECK (created_count >= 0),
  expense_ids UUID[] NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT uq_voice_batches_user_key UNIQUE (user_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_voice_batches_user_created
  ON public.voice_batches (user_id, created_at DESC);

ALTER TABLE public.voice_batches ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS voice_batches_manage_own ON public.voice_batches;
CREATE POLICY voice_batches_manage_own ON public.voice_batches
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
