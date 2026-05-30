// ---------------------------------------------------------------------------
// local-store.js — a tiny JSON-file database used in LOCAL MODE (no Supabase).
//
// Activates automatically when SUPABASE_URL / SUPABASE_SERVICE_KEY are missing.
// Stores users, conversations, and messages in data/local-db.json so the owner
// dashboard and chat logging work with zero cloud accounts.
// ---------------------------------------------------------------------------

import { readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DB_PATH = join(__dirname, '..', 'data', 'local-db.json');

let cache = null;

async function load() {
  if (cache) return cache;
  if (existsSync(DB_PATH)) {
    cache = JSON.parse(await readFile(DB_PATH, 'utf-8'));
  } else {
    cache = { users: [], conversations: [], messages: [] };
  }
  return cache;
}

async function save() {
  await writeFile(DB_PATH, JSON.stringify(cache, null, 2));
}

const now = () => new Date().toISOString();

// --- Users -----------------------------------------------------------------

export async function findOrCreateUser(name, email) {
  const db = await load();
  const cleanEmail = String(email).trim().toLowerCase();
  let user = db.users.find((u) => u.email === cleanEmail);
  if (user) return user;

  user = { id: randomUUID(), name: String(name).trim(), email: cleanEmail, created_at: now() };
  db.users.push(user);
  await save();
  return user;
}

// --- Conversations ---------------------------------------------------------

export async function createConversation(userId) {
  const db = await load();
  const convo = {
    id: randomUUID(),
    user_id: userId,
    status: 'active',
    started_at: now(),
    last_activity: now(),
  };
  db.conversations.push(convo);
  await save();
  return convo;
}

export async function getConversation(conversationId) {
  const db = await load();
  return db.conversations.find((c) => c.id === conversationId) || null;
}

export async function touchConversation(conversationId) {
  const db = await load();
  const c = db.conversations.find((x) => x.id === conversationId);
  if (c) { c.last_activity = now(); await save(); }
}

export async function endConversation(conversationId) {
  const db = await load();
  const c = db.conversations.find((x) => x.id === conversationId);
  if (c) { c.status = 'ended'; await save(); }
}

// --- Messages --------------------------------------------------------------

export async function saveMessage({ conversationId, role, content, retrievedIds = null, settingsUsed = null }) {
  const db = await load();
  const msg = {
    id: db.messages.length + 1,
    conversation_id: conversationId,
    role,
    content,
    retrieved_ids: retrievedIds,
    settings_used: settingsUsed,
    created_at: now(),
  };
  db.messages.push(msg);
  await save();
  return msg;
}

/** Get recent messages for a conversation (for sending history to Gemini). */
export async function getRecentMessages(conversationId, limit = 10) {
  const db = await load();
  return db.messages
    .filter((m) => m.conversation_id === conversationId)
    .sort((a, b) => new Date(a.created_at) - new Date(b.created_at))
    .slice(-limit);
}

// --- Owner dashboard queries ----------------------------------------------

export async function listUsers() {
  const db = await load();
  return [...db.users].sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
}

export async function getUserConversations(userId) {
  const db = await load();
  const convos = db.conversations
    .filter((c) => c.user_id === userId)
    .sort((a, b) => new Date(a.started_at) - new Date(b.started_at));

  return convos.map((c) => ({
    ...c,
    messages: db.messages
      .filter((m) => m.conversation_id === c.id)
      .sort((a, b) => new Date(a.created_at) - new Date(b.created_at)),
  }));
}
