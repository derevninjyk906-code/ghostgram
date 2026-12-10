#!/usr/bin/env node
/**
 * Syncs public Telegram collectible gift model animations into Ghostgram assets.
 *
 * Source API: https://api.changes.tg
 * The API exposes model document IDs; /document/:id.tgs returns the matching
 * TGS/Lottie animation. These are vector animations, not GLB mesh files.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const API = "https://api.changes.tg";
const OUTPUT = path.resolve("TMessagesProj/src/main/assets/ghostgram/gifts/models");
const GIFT_SLUGS = [
  "Plush Pepe",
  "Durov's Cap",
  "Artisan Brick",
  "Jelly Bunny",
  "Santa Hat",
  "Genie Lamp",
];

function safeName(value) {
  return String(value)
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 80) || "unnamed";
}

async function getJson(url) {
  const response = await fetch(url, {
    headers: { "user-agent": "Ghostgram-GiftAsset-Sync/1.0", accept: "application/json" },
    signal: AbortSignal.timeout(30000),
  });
  if (!response.ok) throw new Error(`GET ${url} failed: HTTP ${response.status}`);
  return response.json();
}

async function downloadTgs(documentId, destination) {
  const url = `${API}/document/${encodeURIComponent(documentId)}.tgs`;
  const response = await fetch(url, {
    headers: { "user-agent": "Ghostgram-GiftAsset-Sync/1.0", accept: "application/octet-stream" },
    signal: AbortSignal.timeout(30000),
  });
  if (!response.ok) throw new Error(`GET ${url} failed: HTTP ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length < 32 || bytes[0] !== 0x1f || bytes[1] !== 0x8b) {
    throw new Error(`Document ${documentId} is not a valid gzip-compressed TGS file`);
  }
  await writeFile(destination, bytes);
  return bytes.length;
}

await mkdir(OUTPUT, { recursive: true });
let total = 0;
const index = {
  source: "Gift Changes API (https://api.changes.tg)",
  format: "TGS/Lottie vector animation; not a GLB 3D mesh",
  generatedAt: new Date().toISOString(),
  gifts: [],
};

for (const giftSlug of GIFT_SLUGS) {
  const models = await getJson(`${API}/models/${encodeURIComponent(giftSlug)}`);
  const list = Array.isArray(models) ? models : models.models;
  if (!Array.isArray(list)) {
    throw new Error(`Unexpected model list response for ${giftSlug}`);
  }

  const giftDir = path.join(OUTPUT, safeName(giftSlug));
  await mkdir(giftDir, { recursive: true });
  const savedModels = [];

  for (const model of list) {
    const documentId = model.documentId;
    if (documentId === undefined || documentId === null || String(documentId) === "") continue;
    const modelName = model.name ?? model.telegramName ?? String(documentId);
    const fileName = `${safeName(modelName)}-${String(documentId)}.tgs`;
    const destination = path.join(giftDir, fileName);
    const bytes = await downloadTgs(documentId, destination);
    total += bytes;
    savedModels.push({
      name: modelName,
      telegramName: model.telegramName ?? modelName,
      documentId: String(documentId),
      rarity: model.rarity ?? null,
      rarityTier: model.rarityTier ?? null,
      crafted: Boolean(model.crafted),
      file: fileName,
      bytes,
    });
  }

  await writeFile(
    path.join(giftDir, "models.json"),
    JSON.stringify({ gift: giftSlug, source: API, models: savedModels }, null, 2) + "\n",
  );
  index.gifts.push({ gift: giftSlug, modelCount: savedModels.length, directory: safeName(giftSlug) });
  console.log(`${giftSlug}: ${savedModels.length} model animations`);
}

if (index.gifts.every((gift) => gift.modelCount === 0)) {
  throw new Error("No model assets were downloaded; refusing to produce an empty asset pack");
}
await writeFile(path.join(OUTPUT, "index.json"), JSON.stringify(index, null, 2) + "\n");
console.log(`Downloaded ${index.gifts.reduce((sum, gift) => sum + gift.modelCount, 0)} model animations (${total} bytes)`);
