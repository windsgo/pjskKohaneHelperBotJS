import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { decodeFile } from './index.js';

const input = process.argv[2];
if (!input) {
  console.error('Usage: npm run decode -- <capture.bin> [output-directory]');
  process.exit(2);
}
const out = resolve(process.argv[3] ?? 'private/runtime/decoded');
const result = await decodeFile(resolve(input));
await mkdir(out, { recursive: true });
await writeFile(resolve(out, 'response.json'), JSON.stringify(result.data, null, 2));
await writeFile(resolve(out, 'summary.json'), JSON.stringify({ ...result, data: undefined, fields: Object.keys(result.data) }, null, 2));
console.log(`Decoded ${result.inputBytes} bytes (${result.keyset}); ${Object.keys(result.data).length} top-level fields -> ${out}`);
