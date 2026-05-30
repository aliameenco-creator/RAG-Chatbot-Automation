// ---------------------------------------------------------------------------
// local-retrieval.js — keyword-based product search used in LOCAL MODE.
//
// Activates automatically when PINECONE_API_KEY is missing. It is NOT real
// vector search — it scores products by how many of the question's meaningful
// words appear in each product's searchable fields. Good enough to demo the
// retrieval + grounding flow with zero cloud accounts.
// ---------------------------------------------------------------------------

import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PRODUCTS_PATH = join(__dirname, '..', 'data', 'skincare-products.json');

// Common words that carry no skincare meaning — ignored when matching.
const STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'you', 'your', 'something', 'that', 'this',
  'what', 'have', 'has', 'need', 'want', 'looking', 'under', 'over', 'less',
  'than', 'recommend', 'good', 'best', 'please', 'help', 'can', 'are', 'any',
  'some', 'get', 'got', 'use', 'using', 'would', 'could', 'should', 'about',
  'from', 'into', 'out', 'will', 'just', 'like', 'give', 'show', 'find', 'one',
  'product', 'products', 'thing', 'things', 'buy', 'sell', 'price', 'cost',
]);

let products = null;

async function loadProducts() {
  if (!products) {
    products = JSON.parse(await readFile(PRODUCTS_PATH, 'utf-8'));
  }
  return products;
}

function tokenize(str) {
  return String(str)
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 3 && !STOPWORDS.has(t));
}

/** Parse a price cap from phrases like "under $40", "below 30", "less than $25". */
function parsePriceCap(question) {
  const m = String(question).match(/(?:under|below|less than|cheaper than|max|up to)\s*\$?\s*(\d+)/i);
  return m ? Number(m[1]) : null;
}

/** Build the weighted text we match against, per product field. */
function productFields(p) {
  const arr = (x) => (Array.isArray(x) ? x.join(' ') : String(x || ''));
  return {
    strong: tokenize([p.name, arr(p.concerns), arr(p.key_ingredients)].join(' ')), // weight 1.0
    weak: tokenize([p.text, p.category, arr(p.skin_type)].join(' ')),               // weight 0.6
  };
}

/**
 * Score every product against the question and return the top hits in the same
 * shape as Pinecone's retrieveProducts: { id, score (0-1), fields }.
 */
export async function localRetrieve(question, topK = 4) {
  const items = await loadProducts();
  const qTokens = [...new Set(tokenize(question))];
  const priceCap = parsePriceCap(question);

  if (qTokens.length === 0) return [];

  const scored = items
    .filter((p) => priceCap == null || p.price <= priceCap)
    .map((p) => {
      const { strong, weak } = productFields(p);
      const strongSet = new Set(strong);
      const weakSet = new Set(weak);

      // Per-token best weight: 1.0 if in name/concerns/ingredients, 0.6 if elsewhere.
      let total = 0;
      for (const t of qTokens) {
        if (strongSet.has(t)) total += 1.0;
        else if (weakSet.has(t)) total += 0.6;
      }
      const score = total / qTokens.length; // 0..1

      return { id: p.id, score, fields: toFields(p) };
    })
    .filter((h) => h.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);

  return scored;
}

/** Match the field shape Pinecone returns (so gemini.js/server.js are unchanged). */
function toFields(p) {
  return {
    name: p.name,
    brand: p.brand,
    price: p.price,
    category: p.category,
    skin_type: p.skin_type,
    concerns: p.concerns,
    key_ingredients: p.key_ingredients,
    size: p.size,
    image_url: p.image_url,
    text: p.text,
  };
}
