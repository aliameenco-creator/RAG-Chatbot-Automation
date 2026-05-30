# 🧴 Skincare AI Chatbot (RAG)

A web chatbot that talks to a skincare store's **own product catalog**. A customer
asks in plain language ("something gentle for redness under $40") and the bot
recommends **real products from the catalog** — grounded in actual data, never
made up — while capturing the customer's name + email and saving every
conversation for the store owner to review.

Built with **Retrieval-Augmented Generation (RAG)**:

- **Pinecone** (vector DB) — finds the products that match the question's *meaning*.
- **Google Gemini** (LLM) — writes a natural, grounded reply using only the retrieved products.
- **Supabase** (Postgres) — stores users, conversations, and every message.

```
Browser  →  Express backend  →  Pinecone (retrieve) → Gemini (generate) → Supabase (log)
```

The backend exists for one reason: **API keys must never live in the browser.**

---

## Features

- 🔍 RAG retrieval with integrated Pinecone embeddings (no manual embedding step)
- 🛡️ Guardrails: similarity-threshold gate, strict grounding prompt, off-topic guard, citations, safety settings
- 🎛️ Live **slider panel** for Gemini's generation params (with a "Chaos" preset to demo hallucination)
- 📝 Name + email **lead capture** before chat
- 💾 Every message logged to Supabase with `retrieved_ids` + `settings_used` for full traceability
- 👤 **Owner dashboard** — customer list → click → full conversation
- ↻ Session **reset button** + **5-minute inactivity timeout**

---

## 🟢 Local mode (run with zero cloud accounts)

You don't need any keys to try the app. Each service **auto-detects** whether a
real key is set in `.env` — anything left as a `your-...` placeholder runs in
**LOCAL MODE** instead:

| Service | With a real key | Without (local mode) |
|---|---|---|
| Pinecone | real vector search | local keyword search over the 20 products |
| Gemini | real LLM replies | grounded templated reply (lists matched products) |
| Supabase | hosted Postgres | local JSON DB at `data/local-db.json` |

So you can mix and match — e.g. **real Gemini + local everything else** (just
put your Gemini key in `.env`). To run fully offline:

```bash
npm install
cp .env.example .env   # leave the placeholders as-is
npm start              # no seed step needed in local mode
```

Open http://localhost:3000/ . The startup banner tells you which mode each
service is in. Add real keys later to switch any service to its cloud version —
no code changes.

---

## Prerequisites

- **Node.js 18+** (uses native ESM + `fetch`)
- A **Pinecone** account → API key
- A **Google Gemini** API key (Google AI Studio)
- A **Supabase** project → URL + service role key

---

## Setup

### 1. Install dependencies

```bash
npm install
```

### 2. Configure environment

```bash
cp .env.example .env
```

Then open `.env` and fill in your real keys (Pinecone, Gemini, Supabase). See the
comments in `.env.example` for where to find each one.

### 3. Create the Supabase tables

In your Supabase project: **SQL Editor → New query**, paste the contents of
[`supabase-schema.sql`](supabase-schema.sql), and run it. This creates the
`users`, `conversations`, and `messages` tables.

### 4. Seed the product catalog into Pinecone (one time)

```bash
npm run seed
```

This creates the Pinecone index "for a model" (`multilingual-e5-large`) and
uploads the 20 products from [`data/skincare-products.json`](data/skincare-products.json).
Pinecone embeds each product's `text` field automatically. (Vectors take a few
seconds to become searchable.)

### 5. Run the server

```bash
npm start        # or: npm run dev  (auto-restart on file changes)
```

- Chat UI: **http://localhost:3000/**
- Owner dashboard: **http://localhost:3000/admin.html**

---

## How it works (the teaching points)

| Concept | Where |
|---|---|
| Embed *meaning* (concerns/ingredients), filter on *facts* (price) | `data/skincare-products.json`, `server/seed.js` |
| Integrated embedding — same model embeds products + questions | `server/pinecone.js` |
| Similarity-threshold gate (skip Gemini when nothing fits) | `server/server.js` (`/api/chat`) |
| Strict grounding prompt + off-topic guard + safety settings | `server/gemini.js` |
| Generation params tuned live | `public/app.js` sliders → `server/gemini.js` |
| Two databases, each doing its job | Pinecone (products) vs Supabase (chats) |
| Full traceability | `retrieved_ids` + `settings_used` per bot message |

**Demo idea:** open the ⚙️ panel, switch to the 🔥 **Chaos** preset (temperature
1.8), and ask for a product — watch grounding degrade. Switch back to ✅ **Safe**
to restore precise, catalog-only answers.

---

## Project structure

```
├── data/skincare-products.json   # the catalog (source of truth)
├── server/
│   ├── server.js                 # Express server + endpoints
│   ├── pinecone.js               # index + retrieval
│   ├── gemini.js                 # prompt + generation
│   ├── supabase.js               # users / conversations / messages
│   └── seed.js                   # one-time Pinecone seed
├── public/
│   ├── index.html / style.css / app.js   # chat UI + slider panel
│   └── admin.html / admin.js             # owner dashboard
├── supabase-schema.sql           # run once in Supabase
└── .env                          # API keys (never committed)
```

---

## Tuning

All adjustable via `.env`:

- `SIMILARITY_THRESHOLD` (default `0.80`) — raise for stricter matching, lower if
  the bot says "no match" too often. Note: `multilingual-e5-large` scores tend to
  sit in the 0.8–0.9 range for good matches, so tune this to your data.
- `TOP_K` (default `4`) — how many products to retrieve.
- `SESSION_TIMEOUT_MINUTES` (default `5`) — inactivity window.

---

## Security

Pinecone, Gemini, and the Supabase **service role** keys live in `.env` on the
server only. The browser talks exclusively to our endpoints; secrets never reach
the client. `.env` is git-ignored.
