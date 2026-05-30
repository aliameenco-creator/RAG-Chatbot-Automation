-- ===========================================================================
-- Skincare Chatbot — Supabase schema
-- Run this once in your Supabase project: Dashboard -> SQL Editor -> New query
-- ===========================================================================

-- One row per customer (created from the name/email gate; doubles as lead capture)
CREATE TABLE IF NOT EXISTS users (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name        TEXT NOT NULL,
  email       TEXT NOT NULL,
  created_at  TIMESTAMPTZ DEFAULT now()
);

-- One row per conversation
CREATE TABLE IF NOT EXISTS conversations (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       UUID REFERENCES users(id),
  status        TEXT DEFAULT 'active',      -- 'active' or 'ended'
  started_at    TIMESTAMPTZ DEFAULT now(),
  last_activity TIMESTAMPTZ DEFAULT now()   -- updated each message; drives timeout
);

-- One row per message (user or bot)
CREATE TABLE IF NOT EXISTS messages (
  id               BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  conversation_id  UUID REFERENCES conversations(id),
  role             TEXT NOT NULL,           -- 'user' or 'assistant'
  content          TEXT NOT NULL,
  retrieved_ids    TEXT,                    -- product IDs returned (bot messages)
  settings_used    JSONB,                   -- temp/topP/etc. used for this reply
  created_at       TIMESTAMPTZ DEFAULT now()
);

-- Helpful indexes for the owner dashboard queries
CREATE INDEX IF NOT EXISTS idx_conversations_user_id ON conversations(user_id);
CREATE INDEX IF NOT EXISTS idx_messages_conversation_id ON messages(conversation_id);
CREATE INDEX IF NOT EXISTS idx_messages_created_at ON messages(created_at);

-- NOTE on security:
-- The backend uses the SERVICE ROLE key, which bypasses Row Level Security (RLS).
-- The browser never talks to Supabase directly, so we intentionally do NOT enable
-- public anon access. Keep the service key on the server only (see .env).
