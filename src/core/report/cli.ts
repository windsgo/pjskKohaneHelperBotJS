import { basename, resolve } from 'node:path';
import { decodeFile } from '../decode/index.js';
import { buildReportModel } from './model.js';
import { renderReport } from './render.js';

const input = process.argv[2];
if (!input) {
  console.error('Usage: npm run report -- <capture.bin> [--output DIR] [--mode 1+4] [--format png] [--dpi 144] [--quality 95] [--assets DIR] [--sender-qq QQ] [--sender-name NAME] [--filename NAME]');
  process.exit(2);
}
const args = new Map<string, string>();
for (let index = 3; index < process.argv.length; index += 2) {
  const flag = process.argv[index], value = process.argv[index + 1];
  if (!flag?.startsWith('--') || !value) throw new Error(`Invalid option ${flag ?? ''}`);
  args.set(flag, value);
}
for (const flag of args.keys()) if (!['--assets', '--output', '--mode', '--format', '--dpi', '--quality', '--sender-qq', '--sender-name', '--filename'].includes(flag)) throw new Error(`Unknown option ${flag}`);
if (args.has('--mode') && !['1+1', '1+4', 'stitched'].includes(args.get('--mode')!)) throw new Error('Invalid --mode');
if (args.has('--format') && !['png', 'jpg', 'webp'].includes(args.get('--format')!)) throw new Error('Invalid --format');
if (args.has('--sender-qq') && !/^\d{5,12}$/.test(args.get('--sender-qq')!)) throw new Error('Invalid --sender-qq');
const assets = resolve(args.get('--assets') ?? '.');
const output = resolve(args.get('--output') ?? 'private/runtime/report-preview');
const decoded = await decodeFile(resolve(input));
const model = buildReportModel(decoded.data, assets);
const result = await renderReport(model, assets, output, {
  mode: (args.get('--mode') ?? '1+4') as '1+1' | '1+4' | 'stitched',
  format: (args.get('--format') ?? 'png') as 'png' | 'jpg' | 'webp',
  dpi: Number(args.get('--dpi') ?? 144), quality: Number(args.get('--quality') ?? 95),
  source: { senderQq: args.has('--sender-qq') ? Number(args.get('--sender-qq')) : undefined,
    senderName: args.get('--sender-name'), filename: args.get('--filename') ?? basename(input) },
});
console.log(JSON.stringify({ keyset: decoded.keyset, output, ...result, visitors: model.visitors.length, weather: model.weather, specialTotals: model.specialTotals }, null, 2));
