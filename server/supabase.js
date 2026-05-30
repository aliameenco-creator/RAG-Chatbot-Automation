// ---------------------------------------------------------------------------
// supabase.js — all reads/writes for users, conversations, and messages.
//
// Uses the SERVICE ROLE key (server-only). The browser never touches Supabase
// directly; it only talks to our Express endpoints.
//
// LOCAL MODE: with no real Supabase URL/key, everything is delegated to a local
// JSON file store (server/local-store.js) so the app works with zero accounts.
// ---------------------------------------------------------------------------

import { createClient } from '@supabase/supabase-js';
import { isReal } from './env.js';
import * as local from './local-store.js';

export const SUPABASE_LOCAL =
  !(isReal(process.env.SUPABASE_URL) && isReal(process.env.SUPABASE_SERVICE_KEY));

let supabase = null;

function client() {
  if (!supabase) {
    supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY, {
      auth: { persistSession: false },
    });
  }
  return supabase;
}

// --- Users -----------------------------------------------------------------

export async function findOrCreateUser(name, email) {
  if (SUPABASE_LOCAL) return local.findOrCreateUser(name, email);

  const db = client();
  const cleanEmail = String(email).trim().toLowerCase();

  const { data: existing, error: findErr } = await db
    .from('users')
    .select('*')
    .eq('email', cleanEmail)
    .limit(1)
    .maybeSingle();

  if (findErr) throw findErr;
  if (existing) return existing;

  const { data: created, error: insErr } = await db
    .from('users')
    .insert({ name: String(name).trim(), email: cleanEmail })
    .select()
    .single();

  if (insErr) throw insErr;
  return created;
}

// --- Conversations ---------------------------------------------------------

export async function createConversation(userId) {
  if (SUPABASE_LOCAL) return local.createConversation(userId);

  const db = client();
  const { data, error } = await db
    .from('conversations')
    .insert({ user_id: userId, status: 'active' })
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function getConversation(conversationId) {
  if (SUPABASE_LOCAL) return local.getConversation(conversationId);

  const db = client();
  const { data, error } = await db
    .from('conversations')
    .select('*')
    .eq('id', conversationId)
    .maybeSingle();
  if (error) throw error;
  return data;
}

/** Bump last_activity to now (resets the inactivity timeout window). */
export async function touchConversation(conversationId) {
  if (SUPABASE_LOCAL) return local.touchConversation(conversationId);

  const db = client();
  const { error } = await db
    .from('conversations')
    .update({ last_activity: new Date().toISOString() })
    .eq('id', conversationId);
  if (error) throw error;
}

export async function endConversation(conversationId) {
  if (SUPABASE_LOCAL) return local.endConversation(conversationId);

  const db = client();
  const { error } = await db
    .from('conversations')
    .update({ status: 'ended' })
    .eq('id', conversationId);
  if (error) throw error;
}

// --- Messages --------------------------------------------------------------

/**
 * Save one message. For bot messages, pass retrievedIds + settingsUsed so the
 * answer is fully traceable to what the bot saw and how it was tuned.
 */
export async function saveMessage({ conversationId, role, content, retrievedIds = null, settingsUsed = null }) {
  if (SUPABASE_LOCAL) {
    return local.saveMessage({ conversationId, role, content, retrievedIds, settingsUsed });
  }

  const db = client();
  const { data, error } = await db
    .from('messages')
    .insert({
      conversation_id: conversationId,
      role,
      content,
      retrieved_ids: retrievedIds,
      settings_used: settingsUsed,
    })
    .select()
    .single();
  if (error) throw error;
  return data;
}

/** Get recent messages for a conversation (for sending history to Gemini). */
export async function getRecentMessages(conversationId, limit = 10) {
  if (SUPABASE_LOCAL) return local.getRecentMessages(conversationId, limit);

  const db = client();
  const { data, error } = await db
    .from('messages')
    .select('role, content')
    .eq('conversation_id', conversationId)
    .order('created_at', { ascending: true })
    .limit(limit);
  if (error) throw error;
  return data || [];
}

// --- Owner dashboard queries ----------------------------------------------

/** List all customers, newest first. */
export async function listUsers() {
  if (SUPABASE_LOCAL) return local.listUsers();

  const db = client();
  const { data, error } = await db
    .from('users')
    .select('*')
    .order('created_at', { ascending: false });
  if (error) throw error;
  return data;
}

/** Full conversation history for one user, oldest message first. */
export async function getUserConversations(userId) {
  if (SUPABASE_LOCAL) return local.getUserConversations(userId);

  const db = client();

  const { data: convos, error: cErr } = await db
    .from('conversations')
    .select('*')
    .eq('user_id', userId)
    .order('started_at', { ascending: true });
  if (cErr) throw cErr;

  if (!convos || convos.length === 0) return [];

  const convoIds = convos.map((c) => c.id);
  const { data: msgs, error: mErr } = await db
    .from('messages')
    .select('*')
    .in('conversation_id', convoIds)
    .order('created_at', { ascending: true });
  if (mErr) throw mErr;

  // Group messages under their conversation
  return convos.map((c) => ({
    ...c,
    messages: (msgs || []).filter((m) => m.conversation_id === c.id),
  }));
}
