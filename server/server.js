// ---------------------------------------------------------------------------
// server.js — Express server tying the whole RAG pipeline together.
//
//   Browser  ->  our endpoints  ->  Pinecone / Gemini / Supabase
//
// API keys live only here (in .env). The browser never sees them.
// ---------------------------------------------------------------------------

import 'dotenv/config';
import express from 'express';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import { retrieveProducts, PINECONE_LOCAL } from './pinecone.js';
import { generateReply, GEMINI_LOCAL } from './gemini.js';
import {
  findOrCreateUser,
  createConversation,
  getConversation,
  touchConversation,
  endConversation,
  saveMessage,
  getRecentMessages,
  listUsers,
  getUserConversations,
  SUPABASE_LOCAL,
} from './supabase.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = join(__dirname, '..', 'public');

const PORT = Number(process.env.PORT) || 3000;
const SESSION_TIMEOUT_MINUTES = Number(process.env.SESSION_TIMEOUT_MINUTES) || 5;

// Local keyword scores live on a different scale than Pinecone's cosine scores,
// so use a lower gate when retrieval is running in LOCAL MODE.
const SIMILARITY_THRESHOLD = PINECONE_LOCAL
  ? Number(process.env.LOCAL_SIMILARITY_THRESHOLD) || 0.15
  : Number(process.env.SIMILARITY_THRESHOLD) || 0.8;

// Where customers go to actually buy a product (the "order" link on each card).
const ORDER_BASE_URL = process.env.ORDER_BASE_URL || 'https://alibaii.com';

const app = express();
app.use(express.json());
app.use(express.static(PUBLIC_DIR));

// Small helper to keep route handlers clean.
const wrap = (fn) => (req, res) => fn(req, res).catch((err) => {
  console.error(`✗ ${req.method} ${req.path}:`, err.message);
  res.status(500).json({ error: err.message || 'Something went wrong.' });
});

/** Build the external order link for a product (e.g. alibaii.com search). */
function orderUrl(name) {
  return `${ORDER_BASE_URL}/search?q=${encodeURIComponent(name)}`;
}

/**
 * Given the product names Gemini chose to recommend, return the matching
 * retrieved hits (so we render cards only for genuinely recommended products).
 * Matches case-insensitively, tolerant of minor punctuation/spacing differences.
 */
function matchRecommended(recommendedNames, hits) {
  if (!recommendedNames || !recommendedNames.length) return [];
  const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const wanted = recommendedNames.map(norm);

  const matched = [];
  const seen = new Set();
  for (const want of wanted) {
    const hit = hits.find((h) => {
      const hn = norm(h.fields?.name);
      return hn === want || hn.includes(want) || want.includes(hn);
    });
    if (hit && !seen.has(hit.id)) {
      seen.add(hit.id);
      matched.push(hit);
    }
  }
  return matched;
}

// --- Health / config -------------------------------------------------------

app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    timeoutMinutes: SESSION_TIMEOUT_MINUTES,
    modes: {
      retrieval: PINECONE_LOCAL ? 'local' : 'pinecone',
      llm: GEMINI_LOCAL ? 'local' : 'gemini',
      storage: SUPABASE_LOCAL ? 'local' : 'supabase',
    },
  });
});

// --- Start a session (name/email gate -> user + conversation) --------------

app.post('/api/session', wrap(async (req, res) => {
  const { name, email } = req.body || {};
  if (!name || !email) {
    return res.status(400).json({ error: 'Name and email are required.' });
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email))) {
    return res.status(400).json({ error: 'Please enter a valid email address.' });
  }

  const user = await findOrCreateUser(name, email);
  const conversation = await createConversation(user.id);

  res.json({
    userId: user.id,
    conversationId: conversation.id,
    name: user.name,
    timeoutMinutes: SESSION_TIMEOUT_MINUTES,
  });
}));

// --- Chat (the full RAG pipeline) ------------------------------------------

app.post('/api/chat', wrap(async (req, res) => {
  const { conversationId, message, settings } = req.body || {};
  if (!conversationId || !message) {
    return res.status(400).json({ error: 'conversationId and message are required.' });
  }

  // 1) Guard: conversation must exist and still be active.
  const convo = await getConversation(conversationId);
  if (!convo) return res.status(404).json({ error: 'Conversation not found.' });
  if (convo.status === 'ended') {
    return res.status(409).json({ error: 'session_ended', message: 'This session has ended. Please start again.' });
  }

  // 2) Load conversation history BEFORE saving the new message (so we don't
  //    include the current question twice).
  const history = await getRecentMessages(conversationId, 10);

  // 3) Save the user's message + refresh activity.
  await saveMessage({ conversationId, role: 'user', content: message });
  await touchConversation(conversationId);

  // 4) Retrieve candidate products from Pinecone / local search.
  let hits = await retrieveProducts(message);
  let goodHits = hits.filter((h) => h.score >= SIMILARITY_THRESHOLD);

  // 5) Follow-up boost: if the current message got < 2 product matches but
  //    there IS conversation history, re-search using context from the last
  //    few user messages combined. This makes "show me something else" or
  //    "anything cheaper?" work — the earlier keywords get re-searched.
  if (goodHits.length < 2 && history.length > 0) {
    const recentUserMsgs = history
      .filter((m) => m.role === 'user')
      .slice(-3)
      .map((m) => m.content)
      .join(' ');
    const contextQuery = recentUserMsgs + ' ' + message;
    const contextHits = await retrieveProducts(contextQuery);
    const contextGood = contextHits.filter((h) => h.score >= SIMILARITY_THRESHOLD);
    if (contextGood.length > goodHits.length) {
      hits = contextHits;
      goodHits = contextGood;
    }
  }
  const topScore = hits.length ? hits[0].score : 0;

  // 6) Always call Gemini with conversation history (it handles greetings,
  //    follow-ups, off-topic, and product recs intelligently). Gemini returns
  //    the clean text PLUS the exact product names it chose to recommend.
  const { text: reply, recommendedNames } = await generateReply(
    message, goodHits, settings || {}, history
  );

  // 7) Build product cards ONLY for what Gemini actually recommended in this
  //    message. This is the fix for "cards on every message" — a greeting or a
  //    "nah" recommends nothing, so no cards show.
  const products = matchRecommended(recommendedNames, goodHits).map((h) => ({
    id: h.id,
    score: Number(h.score?.toFixed(3)),
    name: h.fields.name,
    brand: h.fields.brand,
    price: h.fields.price,
    category: h.fields.category,
    size: h.fields.size,
    image_url: h.fields.image_url,
    concerns: h.fields.concerns,
    key_ingredients: h.fields.key_ingredients,
    order_url: orderUrl(h.fields.name),
  }));

  // 8) Save the bot message with full traceability (what it recommended + tune).
  await saveMessage({
    conversationId,
    role: 'assistant',
    content: reply,
    retrievedIds: products.map((p) => p.id).join(',') || null,
    settingsUsed: settings || null,
  });
  await touchConversation(conversationId);

  res.json({ reply, products, noMatch: products.length === 0, topScore });
}));

// --- End a session manually (reset button / timeout) -----------------------

app.post('/api/session/end', wrap(async (req, res) => {
  const { conversationId } = req.body || {};
  if (conversationId) {
    await endConversation(conversationId).catch(() => {});
  }
  res.json({ ok: true });
}));

// --- Owner dashboard API ---------------------------------------------------

app.get('/api/admin/users', wrap(async (req, res) => {
  const users = await listUsers();
  res.json({ users });
}));

app.get('/api/admin/users/:userId/conversations', wrap(async (req, res) => {
  const conversations = await getUserConversations(req.params.userId);
  res.json({ conversations });
}));

// --- Start ------------------------------------------------------------------

app.listen(PORT, () => {
  console.log(`\n🧴 Skincare chatbot running at http://localhost:${PORT}`);
  console.log(`   Chat UI:   http://localhost:${PORT}/`);
  console.log(`   Dashboard: http://localhost:${PORT}/admin.html`);
  console.log('   ─────────────────────────────────────────────');
  console.log(`   Retrieval: ${PINECONE_LOCAL ? 'LOCAL keyword search' : 'Pinecone'}`);
  console.log(`   LLM:       ${GEMINI_LOCAL ? 'LOCAL templated reply' : 'Gemini (' + (process.env.GEMINI_MODEL || 'gemini-2.0-flash') + ')'}`);
  console.log(`   Storage:   ${SUPABASE_LOCAL ? 'LOCAL data/local-db.json' : 'Supabase'}`);
  console.log(`   Threshold: ${SIMILARITY_THRESHOLD} | Timeout: ${SESSION_TIMEOUT_MINUTES} min`);
  if (PINECONE_LOCAL || GEMINI_LOCAL || SUPABASE_LOCAL) {
    console.log('   (Add real keys to .env to switch any service to its cloud version.)');
  }
  console.log('');
});
