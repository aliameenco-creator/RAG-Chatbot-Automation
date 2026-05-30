// ---------------------------------------------------------------------------
// gemini.js — build the grounding prompt and call Google Gemini.
//
// Gemini only ever sees the handful of products we retrieved for THIS question.
// That is what keeps answers accurate and impossible to outdate.
//
// Gemini also DECIDES which products to actually recommend (via a parsed
// [[RECOMMENDED: ...]] tag), so product cards only show when it truly suggests
// something — not on greetings, "nah", or clarifying questions.
// ---------------------------------------------------------------------------

import { GoogleGenAI } from '@google/genai';
import { isReal } from './env.js';

const MODEL = process.env.GEMINI_MODEL || 'gemini-2.0-flash';
const STORE_NAME = 'PureGlow Skincare';

// LOCAL MODE: with no real Gemini key, build a grounded templated reply instead.
export const GEMINI_LOCAL = !isReal(process.env.GEMINI_API_KEY);

let ai = null;

function client() {
  if (!process.env.GEMINI_API_KEY) {
    throw new Error('GEMINI_API_KEY is missing. Add it to your .env file.');
  }
  if (!ai) {
    ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
  }
  return ai;
}

// The grounding + behavior rules (guardrails: grounding + off-topic guard).
const SYSTEM_INSTRUCTION = `You are a friendly, knowledgeable skincare shopping assistant for ${STORE_NAME}.

HOW TO BEHAVE:
- Talk like a helpful human shop assistant. Have a real conversation FIRST.
- Do NOT push products in every message. Only recommend a product when the customer has given you enough to genuinely match (a concern, skin type, goal, or budget), or when they clearly ask to see products.
- For greetings, vague messages, "nah" / "show me something else" / "no", or when you need more info: ASK a friendly clarifying question and recommend NOTHING.
- When the customer picks or shows interest in a product, acknowledge it warmly, then UPSELL: suggest exactly ONE complementary product that pairs well with it (e.g. a moisturizer to go with a cleanser, or an SPF to protect a retinol routine) and explain why it pairs well.

STRICT GROUNDING RULES:
1. Recommend products ONLY from the "AVAILABLE PRODUCTS" list provided. Those are the only products the store carries.
2. NEVER invent products, brands, prices, ingredients, or claims. Every detail must come from the provided product data.
3. Refer to products by their exact name and price (e.g., "Gentle Hydrating Cleanser ($16)").
4. Briefly explain WHY each product fits, using its listed concerns/ingredients.
5. If none of the provided products fit, say you don't currently carry a match and suggest the closest option.
6. If the question is not about skincare or the store's products, politely steer back to skincare.
7. Keep replies warm, concise, and easy to scan. Recommend at most 2-3 products at once.

OUTPUT FORMAT — VERY IMPORTANT:
End EVERY reply with a single line listing the exact product names you actually recommended in THIS message:
[[RECOMMENDED: Exact Product Name 1 | Exact Product Name 2]]
If you recommended NO products in this message (a greeting, a question, small talk), end with exactly:
[[RECOMMENDED: none]]
Use product names EXACTLY as written in the list. This line is parsed by software and removed before the customer sees it.`;

// Default Gemini safety settings (guardrail: built-in harm filters).
const SAFETY_SETTINGS = [
  { category: 'HARM_CATEGORY_HARASSMENT', threshold: 'BLOCK_MEDIUM_AND_ABOVE' },
  { category: 'HARM_CATEGORY_HATE_SPEECH', threshold: 'BLOCK_MEDIUM_AND_ABOVE' },
  { category: 'HARM_CATEGORY_SEXUALLY_EXPLICIT', threshold: 'BLOCK_MEDIUM_AND_ABOVE' },
  { category: 'HARM_CATEGORY_DANGEROUS_CONTENT', threshold: 'BLOCK_MEDIUM_AND_ABOVE' },
];

/** Format the retrieved products into a clean block for the prompt. */
function formatProducts(products) {
  return products
    .map((p, i) => {
      const f = p.fields || {};
      const concerns = Array.isArray(f.concerns) ? f.concerns.join(', ') : f.concerns;
      const ingredients = Array.isArray(f.key_ingredients)
        ? f.key_ingredients.join(', ')
        : f.key_ingredients;
      const skin = Array.isArray(f.skin_type) ? f.skin_type.join(', ') : f.skin_type;
      return [
        `${i + 1}. ${f.name} — $${f.price} (${f.brand}, ${f.size})`,
        `   Category: ${f.category}`,
        `   Good for skin types: ${skin}`,
        `   Helps with: ${concerns}`,
        `   Key ingredients: ${ingredients}`,
        `   Description: ${f.text}`,
      ].join('\n');
    })
    .join('\n\n');
}

/**
 * Generate a grounded reply.
 * @param {string} question         the user's question
 * @param {Array<object>} products  retrieved hits (with .fields) — candidates
 * @param {object} settings         generation parameters from the slider panel
 * @param {Array<object>} history   previous messages [{role, content}, ...]
 * @returns {Promise<{text:string, recommendedNames:string[]}>}
 */
export async function generateReply(question, products, settings = {}, history = []) {
  // LOCAL MODE: no Gemini key — assemble a grounded reply straight from the
  // retrieved products (grounded by construction, never invents anything).
  if (GEMINI_LOCAL) {
    const text = localReply(products);
    const recommendedNames = products.slice(0, 3).map((p) => p.fields?.name).filter(Boolean);
    return { text, recommendedNames };
  }

  // Build the product block (may be empty for greetings / off-topic).
  const productBlock = products.length
    ? `AVAILABLE PRODUCTS (the ONLY products you may recommend):\n\n${formatProducts(products)}\n\n---`
    : '(No products were retrieved for this message — likely a greeting, small talk, or a vague message. Respond conversationally and ask what they need. Recommend nothing.)';

  // Build conversation history so Gemini understands follow-ups.
  const historyBlock = history.length
    ? 'CONVERSATION SO FAR:\n' +
      history.map((m) => `${m.role === 'user' ? 'Customer' : 'You'}: ${m.content}`).join('\n') +
      '\n\n---'
    : '';

  const prompt = [
    productBlock,
    historyBlock,
    `CUSTOMER'S LATEST MESSAGE: ${question}`,
    '',
    'Reply per your behavior rules. Remember to end with the [[RECOMMENDED: ...]] line.',
  ].join('\n');

  const generationConfig = {
    temperature: clamp(settings.temperature, 0, 2, 0.2),
    topP: clamp(settings.topP, 0, 1, 0.9),
    topK: clamp(settings.topK, 1, 40, 40),
    maxOutputTokens: clamp(settings.maxOutputTokens, 50, 1024, 512),
    frequencyPenalty: clamp(settings.frequencyPenalty, -2, 2, 0),
    presencePenalty: clamp(settings.presencePenalty, -2, 2, 0),
  };

  const response = await client().models.generateContent({
    model: MODEL,
    contents: prompt,
    config: {
      systemInstruction: SYSTEM_INSTRUCTION,
      safetySettings: SAFETY_SETTINGS,
      ...generationConfig,
    },
  });

  const raw = response?.text;
  if (!raw) {
    return {
      text: "I'm sorry, I couldn't put together a reply just now. Could you rephrase what you're looking for?",
      recommendedNames: [],
    };
  }
  return parseReply(raw.trim());
}

/**
 * Split the [[RECOMMENDED: ...]] tag off the reply. Returns the clean text the
 * customer sees plus the exact product names Gemini chose to recommend.
 */
function parseReply(raw) {
  const m = raw.match(/\[\[\s*RECOMMENDED\s*:\s*([^\]]*)\]\]/i);
  let recommendedNames = [];
  if (m) {
    const list = m[1].trim();
    if (list && list.toLowerCase() !== 'none') {
      recommendedNames = list.split('|').map((s) => s.trim()).filter(Boolean);
    }
  }
  // Remove the tag (and any trailing whitespace/newlines it left behind).
  const text = raw.replace(/\[\[\s*RECOMMENDED\s*:[^\]]*\]\]/i, '').trim();
  return { text, recommendedNames };
}

/** Grounded reply without an LLM: list the retrieved products by name + price. */
function localReply(products) {
  if (!products || !products.length) {
    return "I don't currently carry a match for that. Tell me your skin concern and budget and I'll find the closest option.";
  }
  const lines = products.slice(0, 3).map((p) => {
    const f = p.fields || {};
    const concerns = Array.isArray(f.concerns) ? f.concerns.slice(0, 3).join(', ') : f.concerns;
    return `• ${f.name} ($${f.price}) — helps with ${concerns}.`;
  });
  return (
    `Here are the best matches from our catalog:\n\n${lines.join('\n')}\n\n` +
    `Each is shown below with details. Want me to narrow it down by budget or skin type?`
  );
}

/** Keep a slider value within range; fall back to a default if missing/invalid. */
function clamp(value, min, max, fallback) {
  const n = Number(value);
  if (Number.isNaN(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export const geminiConfig = { MODEL, STORE_NAME };
