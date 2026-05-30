# Skincare AI Chatbot — Project Spec & Build Plan

**The project in one line:** a chatbot that talks to a store's own product catalog — a customer asks something in plain language ("something gentle for redness under $40"), and the bot recommends real products from the catalog, grounded in actual data, never made up — while capturing the customer's details and saving every conversation for the store owner to review.

**Why this is the flagship project:** "An AI chatbot trained on a business's own data" is the single most in-demand thing an AI automation agency sells. By the end, a student hasn't built a toy — they've built the exact deliverable they can set up for a paying client: a lead-capturing, conversation-logging product assistant with an owner dashboard. Every concept here (embeddings, vector search, retrieval, grounding, guardrails, generation tuning, a real cloud database, an admin panel) is a billable skill.

---

## 1. What we're building (plain English)

A web-based chat app for a skincare store. Behind the scenes it uses **RAG** (Retrieval-Augmented Generation):

1. The products are turned into **embeddings** and stored in **Pinecone** (a vector database).
2. Before chatting, the user enters their **name and email** (captured together up front) — this creates their record and doubles as lead capture.
3. When the user asks a question, we embed the question, search Pinecone for the closest-matching products, and pull them out.
4. We hand those products plus the question to **Gemini**, which writes a natural, helpful reply — but is only allowed to talk about the products we gave it.
5. Every message, plus the user's details, is saved to **Supabase** (a proper cloud database) so the whole conversation history is stored and the owner can review it.
6. A **settings panel with sliders** lets you tune Gemini's generation parameters live and watch the bot's behavior change.
7. A **reset button** clears the session instantly for fast testing, and an **inactivity timeout** ends a user's session automatically after 5 minutes of silence.

---

## 2. The two databases — and why we use both

This is the key architecture decision, so it's worth being clear:

- **Pinecone = the brain that finds relevant products.** It's a *vector* database. Its one talent is "given a meaning, find the most similar things." Perfect for matching a question to products.
- **Supabase = the filing cabinet that stores who talked to the bot and what was said.** It's a *relational* (SQL) database. It holds exact, structured, ordered records and lets you ask relational questions like "list all customers" or "show me everything user X said, oldest first."

**Why Pinecone can't store the chats:** it has no real concept of ordered, relational records; its metadata is capped at 40KB per item; and it's priced and built for search, not record-keeping. Building an owner dashboard on top of it would mean fighting the tool the whole way.

**Why not just use Supabase for everything?** Supabase does have a vector extension (pgvector), so technically one tool *could* do both. But the whole course is built to teach **Pinecone** as the vector-database skill — a real agency/resume credential — so collapsing it into pgvector would quietly delete one of the project's main lessons. So: keep Pinecone for products, Supabase for users and chats. Two tools, each doing the one thing it's best at. They never overlap.

---

## 3. The big picture — request lifecycle

```
User opens the chat → enters NAME + EMAIL (one form, both fields)
        │
        ▼
Backend creates/looks up the user in Supabase + starts a conversation
        │
        ▼
User types a question → frontend sends it to backend (/chat)
        │
        ▼
Backend sends the question text to Pinecone
        │
        ▼
Pinecone embeds the question + returns the top matching products (with scores)
        │
        ▼
Backend checks the similarity score → GUARDRAIL GATE
   • Nothing scores high enough → "I don't carry anything like that"
   • Off-topic (not skincare/products) → politely refuse
        │
        ▼
Backend builds a prompt: grounding rules + retrieved products + question
        │
        ▼
Backend calls Gemini with the current generation settings (temperature, etc.)
        │
        ▼
Gemini returns a grounded answer referencing real products
        │
        ▼
Backend saves BOTH messages to Supabase (linked to this user + conversation)
        │
        ▼
Frontend displays the answer + product cards
        │
        ▼
Inactivity timer resets. After 5 min of silence → session ends automatically.
```

**Key teaching point:** the AI never "knows" the products. It only sees the handful we retrieved for that one question. That's what makes it accurate and impossible to outdate — change the catalog, the bot's knowledge changes.

---

## 4. Tech stack

| Layer | Choice | Why |
|---|---|---|
| Frontend | Plain HTML / CSS / JS | Consistent with the course; no frameworks |
| Backend | Node.js + Express | One language across the stack; holds the API keys safely |
| Vector database | Pinecone (integrated embedding) | Matches questions to products; embeds text for us automatically |
| LLM | Google Gemini | Writes the grounded replies; fully tunable parameters |
| Users + chat database | **Supabase (hosted Postgres)** | A proper *cloud* database (not a local file); free tier, JS client, built-in dashboard |
| Product source of truth | `skincare-products.json` | The 20 products; seeded into Pinecone once |

**Departure to flag for students:** this project is *not* browser-only. It needs a small backend, because Pinecone, Gemini, and Supabase service keys must never sit in front-end code. This is a real, professional reason — and a good lesson in itself.

---

## 5. Folder structure

```
skincare-chatbot/
├── data/
│   └── skincare-products.json     # the catalog (source of truth)
├── server/
│   ├── server.js                  # Express server + endpoints
│   ├── pinecone.js                # connect, retrieve
│   ├── gemini.js                  # build prompt, call Gemini
│   ├── supabase.js                # save/load users, conversations, messages
│   └── seed.js                    # one-time: push products into Pinecone
├── public/
│   ├── index.html                 # chat UI (name/email gate, reset, timeout)
│   ├── style.css
│   ├── app.js                     # chat logic + slider panel
│   ├── admin.html                 # OWNER dashboard
│   └── admin.js
└── .env                           # API keys (never committed)
```

---

## 6. How the products & embeddings work

Each product is a record with three jobs (see `skincare-products.json`):

- **`id`** — unique identifier.
- **`text`** — the only part that gets embedded. Natural language packed with the *searchable* meaning: what it is, who it's for, the concerns it addresses, the key ingredients.
- **Metadata** (`name`, `brand`, `price`, `category`, `skin_type`, `concerns`, `key_ingredients`, `size`, `image_url`) — structured fields for **filtering** and **display**.

**The core lesson — what to embed vs. keep as metadata:** price never gets embedded — "$39" has no useful meaning in vector space, so it lives in metadata where we can *filter* on it ("under $40"). Concerns, benefits, and ingredients get embedded, because matching the *meaning* of those is the entire point.

With **Pinecone integrated embedding**, we never run an embedding step ourselves. We create an index tied to a hosted embedding model and tell it which field to embed. From then on Pinecone embeds both the products (on upload) and the user's questions (when they ask) — automatically, same model.

- **Embedding model:** `multilingual-e5-large` (solid default; swappable).
- **Field map:** points the index at our `text` field.

---

## 7. How we use Pinecone (current implementation)

**Index name:** `products` (`PINECONE_INDEX=products` in `.env`).

**Namespace:** `products`. Records are intentionally written to the `products` namespace inside the `products` index. In the Pinecone console, select index `products`, then select namespace `products` in the Namespaces tab. The default namespace view can show 0 even when the 20 records are present.

**A - Detect LIVE vs LOCAL mode.** `.env` is loaded by `dotenv/config`. `server/env.js` treats empty values and placeholder-shaped values like `your-pinecone-api-key` as not real. A real Pinecone key must make startup print:

```text
[Pinecone] API key detected: true; mode: LIVE; index: products; namespace: products
```

If it prints `mode: LOCAL`, Pinecone writes are skipped and the app falls back to local keyword search.

**B - Create the index "for a model" (once).** An index with the embedding model attached and a field map pointing at `text`. It now vectorizes text on its own.

**C - Seed the products (once).** Run `npm run seed`: it reads the JSON and upserts the records with the Pinecone SDK integrated-records API:

```js
await namespace.upsertRecords({ records });
```

Do not call `upsertRecords(records)` with the array directly; this SDK expects an options object with a `records` property. Pinecone embeds each `text` field and stores the vector; other fields become metadata. The current seed has 20 records, which fit in one batch.

After a successful seed, the script prints the namespace count:

```text
Pinecone records in namespace "products": 20
```

**D - Retrieve at chat time (every message).** Send the question as plain text. Pinecone embeds it and returns the `top_k` closest products (e.g., top 4) each with a **similarity score**. We can also apply a **metadata filter** here - e.g., only `price` under 40, or `skin_type` includes "sensitive."

---

## 8. How we use Gemini

Gemini turns the retrieved products into a natural reply. It receives:

1. **A system instruction** (the grounding rules — see §10).
2. **The retrieved products** injected as context.
3. **The user's question.**

We call it with a `generationConfig` holding the tunable parameters — exactly what the slider panel controls.

---

## 9. The slider / settings panel (a headline feature)

A panel with live sliders for Gemini's parameters. The payoff: crank the settings up and **watch the bot hallucinate products that don't exist** — making "why grounding and low temperature matter" something students *feel*.

| Parameter | Range | What it does | Good value for this bot |
|---|---|---|---|
| `temperature` | 0 – 2 | Randomness / creativity | **Low (~0.2)** for accuracy |
| `topP` | 0 – 1 | How wide a pool of words | ~0.9 |
| `topK` | 1 – 40 | How many top tokens to consider | ~40 |
| `maxOutputTokens` | 50 – 1024 | Max reply length | ~512 |
| `frequencyPenalty` | -2 – 2 | Discourages repeating words | 0 |
| `presencePenalty` | -2 – 2 | Encourages variety | 0 |

Default "safe" preset = the low-temperature grounded config. A "chaos" preset (high temperature) is the live demo of what goes wrong.

---

## 10. Guardrails — hallucination check + "bot check"

The layer that makes it agency-grade. Six parts:

1. **Strict grounding prompt** — bot may only use retrieved products; if no fit, it says so.
2. **Similarity threshold gate** — before calling Gemini, check the top score; if below threshold, return a clean "no match" reply instead of passing junk to the model.
3. **Source citation** — the reply names the actual product(s) it used.
4. **Low temperature** — precision over creativity.
5. **Off-topic guard ("bot check")** — refuses non-product questions and stays on the catalog.
6. **Gemini safety settings** — built-in harm filters as a backstop.

**Sample grounding system instruction:**
> You are a skincare shopping assistant for [Store]. Recommend products ONLY from the product list provided below. Never invent products, prices, or ingredients. If none fit, say you don't currently carry a match and suggest the closest option. If the question is not about skincare or the store's products, politely say that's outside what you can help with. Always mention the product by name and price.

**Advanced (optional) lesson — a verification pass:** a second Gemini call that checks "is this answer actually supported by the retrieved products?" before showing it.

---

## 11. The database & how every chat is stored (Supabase)

Products live in Pinecone. **Users and conversations live in Supabase** — hosted Postgres in the cloud, with a dashboard you can open in the browser to show students records landing in real time.

**Why store chats?** (1) The owner can review what customers ask and what the bot recommended — analytics gold for a client. (2) Lead capture — every chat leaves a name + email behind. (3) Debugging — see exactly what was retrieved and which settings produced a bad answer.

**Schema:**

```sql
-- One row per customer
CREATE TABLE users (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name        TEXT NOT NULL,
  email       TEXT NOT NULL,
  created_at  TIMESTAMPTZ DEFAULT now()
);

-- One row per conversation
CREATE TABLE conversations (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       UUID REFERENCES users(id),
  status        TEXT DEFAULT 'active',     -- 'active' or 'ended'
  started_at    TIMESTAMPTZ DEFAULT now(),
  last_activity TIMESTAMPTZ DEFAULT now()  -- updated each message; drives timeout
);

-- One row per message (user or bot)
CREATE TABLE messages (
  id               BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  conversation_id  UUID REFERENCES conversations(id),
  role             TEXT NOT NULL,          -- 'user' or 'assistant'
  content          TEXT NOT NULL,
  retrieved_ids    TEXT,                   -- product IDs returned (bot messages)
  settings_used    JSONB,                  -- temp/topP/etc. used for this reply
  created_at       TIMESTAMPTZ DEFAULT now()
);
```

Storing `retrieved_ids` and `settings_used` on each bot message makes every answer fully traceable back to what the bot saw and how it was tuned — that's what makes it look professionally built.

---

## 12. Name + email capture (lead capture)

The chat opens with a small form — **name and email together, before the conversation starts**. On submit, the backend creates (or finds) the user in Supabase and opens a conversation; everything links to that user. Teaching angle: this turns the bot from "support widget" into a **lead-generation tool** — a strong selling point for an agency client.

---

## 13. The owner dashboard

A separate page (`admin.html`) for the store owner:

- A **list of customers** (name, email, when they first chatted).
- **Click a name → that user's full conversation**, in order, with timestamps.
- Built directly on Supabase queries — trivial here, and basically impossible cleanly on Pinecone (the clincher for using two databases).

---

## 14. Reset button & inactivity timeout

- **Reset button (for testing):** clears the *current session* in the UI and starts fresh **without reloading**, so you can re-test in seconds on camera. It resets the session only — it does **not** wipe the database.
- **Inactivity timeout:** a timer that **resets on every message**. After **5 minutes** of silence, the user's session ends automatically (conversation marked `ended`, UI shows a "session ended — start again" state). Window is adjustable.

---

## 15. The chat UI

Plain HTML/CSS/JS:
- The name/email gate (shown first).
- A message thread (user right, bot left).
- Input box + send button.
- **Product cards** in bot replies — name, price, image, short reason — not a wall of text.
- The collapsible **settings/slider panel**.
- The **reset button**.
- Graceful empty / no-match / session-ended states.

---

## 16. Security — why the backend exists

API keys for Pinecone, Gemini, and the Supabase service role live in `.env` on the **server only**. The browser talks to *our* endpoints; the server talks to the external services. Keys never reach the browser.

---

## 17. Suggested lesson build order (video sequence)

1. **Why this matters** — the "chatbot on a business's own data" pitch + lead capture angle.
2. **Concepts** — embeddings, vector search, RAG, explained simply.
3. **The catalog** — the product JSON; the embed-vs-metadata decision.
4. **Pinecone setup** — create the index for a model; the field map.
5. **Seeding** — run the seed script; verify records in the Pinecone console.
6. **Retrieval** — query Pinecone, look at scores, add the threshold gate.
7. **Gemini generation** — the grounding prompt; injecting products; first real answer.
8. **The slider panel** — wire up parameters; the live hallucination demo.
9. **Guardrails** — off-topic guard, citations, no-match path.
10. **Supabase setup** — create the project; the three tables.
11. **Name/email capture** — the gate form; creating the user + conversation.
12. **Saving chats** — write every message to Supabase.
13. **The owner dashboard** — customer list → click a name → full thread.
14. **Reset button + inactivity timeout.**
15. **UI polish** — product cards, states, the settings panel.
16. **(Optional advanced)** — the verification pass.

---

## 18. Locked decisions

- **Products:** Pinecone, integrated embedding, index `products`, namespace `products`, model `multilingual-e5-large` (default - swappable).
- **Pinecone fallback:** keep LOCAL mode for missing/placeholder keys, but any real `PINECONE_API_KEY` must run in LIVE mode and call `upsertRecords({ records })`.
- **Users + chats:** Supabase (hosted Postgres). Not local.
- **Capture:** name + email up front; doubles as lead capture.
- **Owner dashboard:** customer list → click name → full conversation.
- **Reset button:** session-only reset, no reload, for fast testing.
- **Inactivity timeout:** 5 minutes (adjustable).
- **Bot scope:** recommender + support hybrid.

**Next step on your go:** build the seed script first (Pinecone index + upsert), then the backend, then Supabase wiring, then the UI and dashboard.
