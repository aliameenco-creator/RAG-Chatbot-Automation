// ---------------------------------------------------------------------------
// seed.js - ONE-TIME script: create the Pinecone index (if needed) and push
// all products from data/skincare-products.json into it.
//
//   npm run seed
//
// Pinecone embeds each product's `text` field on upload; the remaining fields
// become metadata used for filtering and display.
// ---------------------------------------------------------------------------

import 'dotenv/config';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { ensureIndex, upsertProducts, config, PINECONE_LOCAL } from './pinecone.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PRODUCTS_PATH = join(__dirname, '..', 'data', 'skincare-products.json');

async function main() {
  console.log('=== Seeding products into Pinecone ===\n');

  // 1) Read the catalog (source of truth)
  const raw = await readFile(PRODUCTS_PATH, 'utf-8');
  const products = JSON.parse(raw);
  console.log(`Loaded ${products.length} products from skincare-products.json`);

  // 2) Make sure the index exists (created "for a model")
  await ensureIndex();

  // 3) Shape records for the integrated-embedding API.
  //    `_id` + `text` (embedded) + everything else as metadata.
  const records = products.map((p) => ({
    _id: p.id,
    text: p.text,
    name: p.name,
    brand: p.brand,
    price: p.price,
    category: p.category,
    skin_type: p.skin_type,
    concerns: p.concerns,
    key_ingredients: p.key_ingredients,
    size: p.size,
    image_url: p.image_url,
  }));

  // 4) Upsert. (Integrated embedding limit is 96 records/batch; our 20 fit.)
  console.log(`Upserting ${records.length} records into "${config.INDEX_NAME}" (namespace "${config.NAMESPACE}")...`);
  await upsertProducts(records);

  if (PINECONE_LOCAL) {
    console.log('\nDone in LOCAL mode. No records were sent to Pinecone.');
    console.log('  Add a real PINECONE_API_KEY to .env, then run npm run seed again.');
  } else {
    console.log('\nDone. Products are embedded and stored in Pinecone.');
    console.log(`  Verify them in the Pinecone console under index "${config.INDEX_NAME}", namespace "${config.NAMESPACE}".`);
    console.log('  Vectors can take a few seconds to appear in stats/search.');
  }
  process.exit(0);
}

main().catch((err) => {
  console.error('\nSeeding failed:');
  console.error(err);
  process.exit(1);
});
