// ---------------------------------------------------------------------------
// pinecone.js — connect to Pinecone, create the index "for a model",
// and retrieve the closest-matching products at chat time.
//
// We use Pinecone INTEGRATED EMBEDDING: the index is tied to a hosted embedding
// model, so Pinecone embeds both the products (on upload) and the user's
// questions (on search) for us — we never run an embedding step ourselves.
// ---------------------------------------------------------------------------

import { Pinecone } from '@pinecone-database/pinecone';
import { localRetrieve } from './local-retrieval.js';
import { isReal } from './env.js';

// LOCAL MODE: when there's no real Pinecone key, fall back to local keyword search.
const PINECONE_KEY_DETECTED = isReal(process.env.PINECONE_API_KEY);
export const PINECONE_LOCAL = !PINECONE_KEY_DETECTED;

const INDEX_NAME = process.env.PINECONE_INDEX || 'products';
const CLOUD = process.env.PINECONE_CLOUD || 'aws';
const REGION = process.env.PINECONE_REGION || 'us-east-1';
const EMBED_MODEL = process.env.PINECONE_EMBED_MODEL || 'multilingual-e5-large';

// Records get stored in this namespace inside the index.
const NAMESPACE = 'products';

console.log(
  `[Pinecone] API key detected: ${PINECONE_KEY_DETECTED}; ` +
  `mode: ${PINECONE_LOCAL ? 'LOCAL' : 'LIVE'}; ` +
  `index: ${INDEX_NAME}; namespace: ${NAMESPACE}`
);

let pc = null;

/** Lazily create the Pinecone client (so we get a clear error if the key is missing). */
function client() {
  if (!process.env.PINECONE_API_KEY) {
    throw new Error('PINECONE_API_KEY is missing. Add it to your .env file.');
  }
  if (!pc) {
    pc = new Pinecone({ apiKey: process.env.PINECONE_API_KEY });
  }
  return pc;
}

/**
 * Create the index "for a model" if it doesn't already exist.
 * The field map points the embedding model at our `text` field.
 */
export async function ensureIndex() {
  if (PINECONE_LOCAL) {
    console.log('• LOCAL MODE: skipping Pinecone index creation (using local keyword search).');
    return;
  }
  const pinecone = client();
  const existing = await pinecone.listIndexes();
  const found = (existing.indexes || []).some((i) => i.name === INDEX_NAME);

  if (found) {
    console.log(`✓ Pinecone index "${INDEX_NAME}" already exists.`);
    return;
  }

  console.log(`Creating Pinecone index "${INDEX_NAME}" for model "${EMBED_MODEL}"...`);
  await pinecone.createIndexForModel({
    name: INDEX_NAME,
    cloud: CLOUD,
    region: REGION,
    embed: {
      model: EMBED_MODEL,
      fieldMap: { text: 'text' }, // embed the `text` field of each record
    },
    waitUntilReady: true,
  });
  console.log(`✓ Index "${INDEX_NAME}" created and ready.`);
}

/** Handle to the integrated-embedding namespace we read/write. */
function ns() {
  return client().index(INDEX_NAME).namespace(NAMESPACE);
}

/**
 * Upsert product records. Pinecone embeds each record's `text` field
 * automatically; all other fields are stored as metadata.
 * @param {Array<object>} records  records shaped with `_id`, `text`, + metadata
 */
export async function upsertProducts(records) {
  if (PINECONE_LOCAL) {
    console.log('• LOCAL MODE: nothing to upsert — products are read live from skincare-products.json.');
    return;
  }
  await ns().upsertRecords({ records });
  const stats = await client().index(INDEX_NAME).describeIndexStats();
  const namespaceCount = stats.namespaces?.[NAMESPACE]?.recordCount ?? 0;
  console.log(`Pinecone records in namespace "${NAMESPACE}": ${namespaceCount}`);
}

/**
 * Retrieve the top matching products for a plain-text question.
 * Pinecone embeds the query and returns hits with similarity scores.
 *
 * @param {string} question
 * @param {object} [opts]
 * @param {number} [opts.topK]   how many results to return
 * @param {object} [opts.filter] optional Pinecone metadata filter (e.g. price)
 * @returns {Promise<Array<{id:string, score:number, fields:object}>>}
 */
export async function retrieveProducts(question, opts = {}) {
  const topK = opts.topK || Number(process.env.TOP_K) || 4;

  if (PINECONE_LOCAL) {
    return localRetrieve(question, topK);
  }

  const query = { topK, inputs: { text: question } };
  if (opts.filter) query.filter = opts.filter;

  const response = await ns().searchRecords({
    query,
    fields: [
      'name', 'brand', 'price', 'category', 'skin_type',
      'concerns', 'key_ingredients', 'size', 'image_url', 'text',
    ],
  });

  const hits = response?.result?.hits || [];
  return hits.map((h) => ({
    id: h._id,
    score: h._score,
    fields: h.fields || {},
  }));
}

export const config = { INDEX_NAME, NAMESPACE, EMBED_MODEL };
