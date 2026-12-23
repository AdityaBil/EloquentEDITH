// Exports the single source of truth for offline CEFR ladders
// (frontend/src/data/cefrLexicon.js) to the Android assets and iOS bundle.
// Run: node scripts/export-cefr-lexicon.mjs
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const { CEFR_LADDERS } = await import("../frontend/src/data/cefrLexicon.js");

const payload = JSON.stringify({ ladders: CEFR_LADDERS }, null, 2);
const targets = [
  resolve(root, "frontend/android/app/src/main/assets/cefr_lexicon.json"),
  resolve(root, "frontend/ios/App/App/EdithCore/cefr_lexicon.json"),
  resolve(root, "frontend/ios/App/EdithShareExtension/cefr_lexicon.json"),
];

for (const target of targets) {
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, payload, "utf8");
  console.log(`wrote ${target} (${CEFR_LADDERS.length} ladders, ${CEFR_LADDERS.reduce((n, l) => n + l.entries.length, 0)} words)`);
}
