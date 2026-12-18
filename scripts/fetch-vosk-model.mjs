import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * alphacephei.com serves the model without Access-Control-Allow-Origin, so a page
 * on https://vibedb.github.io cannot fetch it. Download the official zip while
 * building, and Vite copies it into dist/. The site then serves it same-origin.
 * It is not committed; the browser caches it after the user turns voice on.
 */
const MODEL_URL = 'https://alphacephei.com/vosk/models/vosk-model-small-fr-0.22.zip';
const SHA256 = 'cabf6180e177eb9b3a9a9d43a437bd5e549f3a7d09525e5d69a3fed787be12ad';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const destination = join(root, 'public', 'models', 'vosk-model-small-fr-0.22.zip');

await mkdir(dirname(destination), { recursive: true });
if (await hashMatches(destination)) {
  console.log('French Vosk model already present.');
  process.exit(0);
}

console.log('Downloading vosk-model-small-fr-0.22.zip');
const response = await fetch(MODEL_URL);
if (!response.ok) throw new Error(`Model download failed: ${response.status}`);
const temporary = `${destination}.partial`;
await rm(temporary, { force: true });
const bytes = Buffer.from(await response.arrayBuffer());
const digest = createHash('sha256').update(bytes).digest('hex');
if (digest !== SHA256) throw new Error(`Model checksum mismatch: ${digest}`);
await writeFile(temporary, bytes);
await rename(temporary, destination);
console.log(`Saved ${destination}`);

async function hashMatches(path) {
  try {
    const info = await stat(path);
    if (!info.isFile() || info.size === 0) return false;
  } catch {
    return false;
  }
  const digest = await new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    createReadStream(path)
      .on('data', (chunk) => hash.update(chunk))
      .on('error', reject)
      .on('end', () => resolve(hash.digest('hex')));
  });
  return digest === SHA256;
}
