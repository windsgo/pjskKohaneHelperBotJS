import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import { ReportAssets } from './assets.js';
import { IMPORTANT_KEYS, SECONDARY_KEYS } from './highlights.js';
import { placeMapLabels, shouldAvoidMapLabelOverlap } from './layout.js';
import type { Drop, ReportModel, Site } from './model.js';

type Transform = { image: string; scale: number; offset_x: number; offset_y: number; x_sign: number; z_sign: number; swap_axes: boolean };
type Transforms = Record<string, Transform>;
const PALETTE: Record<string, [string, string]> = { wood: ['#158158', '#e6f6ec'], mineral: ['#7b56b6', '#f0eafa'], junk: ['#267db1', '#e7f1fb'], plant: ['#b28720', '#fff6d9'], other: ['#69758a', '#edf0f5'], extra: ['#4a69ad', '#e9edff'] };
const FONT = 'Microsoft YaHei,微软雅黑,sans-serif';
const esc = (value: unknown) => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[char] ?? char);
const svg = (width: number, height: number, content: string) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><style>text{font-family:${FONT}}</style>${content}</svg>`);
const rect = (x: number, y: number, width: number, height: number, radius: number, fill: string, stroke = 'none', strokeWidth = 1) => `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="${radius}" fill="${fill}" stroke="${stroke}" stroke-width="${strokeWidth}"/>`;
const txt = (x: number, y: number, value: unknown, size = 20, color = '#334155', bold = false, anchor = 'start') => `<text x="${x}" y="${y}" font-size="${size}" fill="${color}" font-weight="${bold ? 700 : 400}" text-anchor="${anchor}">${esc(value)}</text>`;
const image = (x: number, y: number, width: number, height: number, data: string) => `<image x="${x}" y="${y}" width="${width}" height="${height}" href="${data}" preserveAspectRatio="xMidYMid meet"/>`;
const key = (drop: Drop) => drop.key;
const sizeOf = (drop: Drop, model: ReportModel) => drop.kind === 'mysekai_music_record' ? 48 : drop.kind === 'mysekai_fixture' && (model.resourceNames[drop.key] ?? '').includes('唱片') ? 40 : drop.kind === 'mysekai_material' ? 36 : 24;
const colors = (drop: Drop, model: ReportModel): [string, string] => IMPORTANT_KEYS.has(drop.key) ? ['#e22e47', '#fff0f0']
  : SECONDARY_KEYS.has(drop.key) ? ['#e6ac00', '#fff9df']
  : PALETTE[drop.kind === 'mysekai_material' ? model.materialTypes[drop.id] ?? 'other' : 'extra'] ?? PALETTE.other!;
const abundant = (drop: Drop, model: ReportModel) => drop.kind === 'mysekai_material' && drop.quantity >= 2 && (['wood', 'mineral'].includes(model.materialTypes[drop.id] ?? '') || /亚麻|棉花/.test(model.resourceNames[drop.key] ?? ''));
const short = (value: string, n: number) => value.length <= n ? value : `${value.slice(0, n - 1)}…`;

function crop(width: number, height: number, site: number) {
  const cropWidth = Math.min(width, Math.round(height * 32 / 27));
  const cropHeight = Math.min(height, Math.round(cropWidth * 27 / 32));
  let left = Math.max(0, Math.floor((width - cropWidth) / 2));
  if (site === 8) left = Math.max(0, left - 48);
  return { left, top: Math.max(0, Math.floor((height - cropHeight) / 2)), width: cropWidth, height: cropHeight };
}

async function renderMap(site: Site, model: ReportModel, assets: ReportAssets, transforms: Transforms): Promise<Buffer> {
  const transform = transforms[String(site.id)];
  if (!transform) throw new Error(`Missing transform for site ${site.id}`);
  const original = await assets.map(site.id, transforms);
  const meta = await sharp(original).metadata();
  if (!meta.width || !meta.height) throw new Error(`Invalid map for site ${site.id}`);
  const region = crop(meta.width, meta.height, site.id);
  const background = await sharp(original).extract(region).png().toBuffer();
  const xy = (x: number, z: number): [number, number] => {
    if (transform.swap_axes) [x, z] = [z, x];
    return [meta.width! / 2 + transform.offset_x + transform.x_sign * x * transform.scale - region.left,
      meta.height! / 2 + transform.offset_y + transform.z_sign * z * transform.scale - region.top];
  };
  const parts: string[] = [];
  const anchors: string[] = [];
  const visible = [] as Array<{ drops: Drop[]; sizes: number[]; width: number; height: number; px: number; py: number }>;
  for (const point of site.points) {
    const drops = point.drops.filter(drop => !['mysekai_material:1', 'mysekai_material:6'].includes(key(drop)))
      .sort((a, b) => Number(IMPORTANT_KEYS.has(b.key)) - Number(IMPORTANT_KEYS.has(a.key)) || Number(SECONDARY_KEYS.has(b.key)) - Number(SECONDARY_KEYS.has(a.key)) || Number(a.kind !== 'mysekai_material') - Number(b.kind !== 'mysekai_material') || a.id - b.id);
    if (!drops.length) continue;
    const [px, py] = xy(point.x, point.z);
    if (px < -20 || px > region.width + 20 || py < -20 || py > region.height + 20) continue;
    const sizes = drops.map(drop => sizeOf(drop, model));
    const width = sizes.reduce((n, size) => n + size + 5, 6);
    const height = Math.max(48, ...sizes.map(size => size + 8));
    visible.push({ drops, sizes, width, height, px, py });
  }
  const placements = placeMapLabels(visible.map(item => ({ x: item.px, y: item.py, width: item.width, height: item.height,
    movable: shouldAvoidMapLabelOverlap(site.id, item.px, item.py, region.width, region.height) })), region.width, region.height);
  const connectors: string[] = [];
  for (const [itemIndex, item] of visible.entries()) {
    const { drops, sizes, width, height, px, py } = item;
    const { left, top, displaced } = placements[itemIndex]!;
    if (displaced) {
      const endX = Math.min(Math.max(px, left + 5), left + width - 5);
      const endY = top + height;
      connectors.push(`<path d="M ${px} ${py} L ${endX} ${endY}" fill="none" stroke="white" stroke-width="3"/><path d="M ${px} ${py} L ${endX} ${endY}" fill="none" stroke="#334155" stroke-width="1.2"/>`);
    }
    let cx = left + 3;
    for (const [index, drop] of drops.entries()) {
      const size = sizes[index]!;
      const cy = top + height - size - 3;
      const [border, fill] = colors(drop, model);
      parts.push(rect(cx - 2, cy - 2, size + 4, size + 4, 4, fill, border, IMPORTANT_KEYS.has(drop.key) ? 3 : SECONDARY_KEYS.has(drop.key) ? 2.5 : 1));
      parts.push(image(cx, cy, size, size, await assets.icon(drop.key)));
      const label = `${drop.quantity}${IMPORTANT_KEYS.has(drop.key) ? '★' : ''}`;
      parts.push(rect(cx - 2, cy - 14, Math.max(15, label.length * 9 + 5), 17, 3, abundant(drop, model) || IMPORTANT_KEYS.has(drop.key) ? '#fff2f2' : 'white'));
      parts.push(txt(cx, cy, label, 14, abundant(drop, model) ? '#d3263d' : SECONDARY_KEYS.has(drop.key) ? '#334155' : border, true));
      cx += size + 5;
    }
    anchors.push(`<circle cx="${px}" cy="${py}" r="3.5" fill="white" stroke="#334155" stroke-width="2"/>`);
  }
  const overlay = svg(region.width, region.height, `${connectors.join('')}${parts.join('')}${anchors.join('')}`);
  return sharp(background).composite([{ input: overlay }]).png().toBuffer();
}

export interface ReportSource { senderQq?: number; senderName?: string; filename?: string }
async function renderOverview(model: ReportModel, assets: ReportAssets, maps: Map<number, Buffer>, source?: ReportSource): Promise<Buffer> {
  const heights = model.sites.map(site => Math.max(286, 108 + Math.ceil(site.counts.length / 5) * 63));
  const sourceHeight = source ? 70 : 0;
  const totalHeight = 339 + sourceHeight + heights.reduce((a, b) => a + b, 0) + 18 * 3 + 90;
  const parts = [rect(0, 0, 1400, totalHeight, 0, '#edf2fc'), rect(18, 18, 1364, totalHeight - 36, 28, 'none', '#b8c6de', 2), rect(34, 34, 1332, 286 + sourceHeight, 24, '#7186b1')];
  parts.push(txt(60, 88, 'MySekai · 今日采集总览', 32, 'white', true));
  parts.push(txt(60, 126, `Lv.${model.rank}  ·  数据时间 ${model.snapshotTime}（北京时间）`, 18, '#edf3ff'));
  parts.push(txt(60, 177, `${model.gateName}  Lv.${model.gateLevel}`, 24, 'white', true));
  parts.push(txt(620, 177, `到访 ${model.visitors.length} 位`, 16, '#edf3ff'));
  for (const [i, visitor] of model.visitors.entries()) {
    const step = Math.min(139, 720 / Math.max(1, model.visitors.length)), x = 60 + Math.trunc(i * step), cell = Math.trunc(step) - 8;
    const avatar = await assets.visitor(visitor.unitId);
    if (avatar) parts.push(image(x, 183, Math.min(96, cell), 78, avatar));
    parts.push(txt(x + cell / 2, 275, visitor.name, 15, 'white', false, 'middle'));
  }
  for (const [i, weather] of model.weather.entries()) {
    const x = 800 + (i % 2) * 268, y = 58 + Math.floor(i / 2) * 91;
    parts.push(rect(x, y, 250, 77, 15, '#e4ecff', 'white', 2));
    parts.push(txt(x + 16, y + 31, weather.time, 18, '#334155', true));
    parts.push(txt(x + 16, y + 61, weather.name, 20));
  }
  parts.push(txt(60, 308, `★ 特殊掉落：${Object.entries(model.specialTotals).map(([name, q]) => `${name} ×${q}`).join('  ·  ')}`, 17, 'white'));
  if (source) {
    const sender = source.senderName?.trim() || '未获取名称';
    parts.push(txt(60, 342, `发送者：${short(sender, 35)}${source.senderQq ? `  ·  QQ ${source.senderQq}` : ''}`, 17, 'white', true));
    parts.push(txt(60, 370, `文件名：${short(source.filename?.trim() || '未提供文件名', 105)}`, 16, '#edf3ff'));
  }
  let y = 339 + sourceHeight;
  for (const [index, site] of model.sites.entries()) {
    const cardHeight = heights[index]!;
    parts.push(rect(34, y, 1332, cardHeight, 22, '#f9fbff', '#b8c6de', 2));
    const map = maps.get(site.id)!;
    const thumbnail = await sharp(map).resize(240, 140, { fit: 'inside' }).png().toBuffer();
    parts.push(image(57, y + 38, 240, 140, `data:image/png;base64,${thumbnail.toString('base64')}`));
    parts.push(txt(57, y + 208, `${site.points.length} 个掉落点位`, 16));
    parts.push(txt(327, y + 45, `${site.name}  #${site.id}`, 25, '#334155', true));
    parts.push(txt(327, y + 76, `总量 ${site.total} · 种类 ${site.counts.length}`, 17, '#64748b'));
    for (const [i, drop] of site.counts.entries()) {
      const x = 327 + (i % 5) * 199, cy = y + 88 + Math.floor(i / 5) * 63;
      const [border] = colors(drop, model);
      const fill = IMPORTANT_KEYS.has(drop.key) ? '#fff0f0' : SECONDARY_KEYS.has(drop.key) ? '#fff9df' : '#e7effb';
      parts.push(rect(x, cy, 188, 57, 12, fill, border, IMPORTANT_KEYS.has(drop.key) ? 4 : SECONDARY_KEYS.has(drop.key) ? 3 : 1));
      parts.push(image(x + 7, cy + 8, 40, 40, await assets.icon(drop.key)));
      parts.push(txt(x + 54, cy + 23, short(model.resourceNames[drop.key] ?? `${drop.kind} #${drop.id}`, 9), 15));
      parts.push(txt(x + 54, cy + 47, `×${drop.quantity}${IMPORTANT_KEYS.has(drop.key) ? ' ★' : ''}`, 21, IMPORTANT_KEYS.has(drop.key) ? '#c43648' : SECONDARY_KEYS.has(drop.key) ? '#334155' : border, true));
    }
    y += cardHeight + 18;
  }
  parts.push(txt(48, totalHeight - 39, '总览含全部掉落；地图省略心愿木材/石块。天气来自本次响应，非实时预报。', 16, '#64748b'));
  return sharp(svg(1400, totalHeight, parts.join(''))).png().toBuffer();
}

export interface ReportOptions { mode?: '1+1' | '1+4' | 'stitched'; format?: 'png' | 'jpg' | 'webp'; dpi?: number; quality?: number; source?: ReportSource }
export interface RenderResult { outputs: string[]; width: number; height: number; totals: Record<number, number> }
export async function renderReport(model: ReportModel, assetsRoot: string, outputDir: string, options: ReportOptions = {}): Promise<RenderResult> {
  const mode = options.mode ?? '1+4', format = options.format ?? 'png', dpi = options.dpi ?? 144, quality = options.quality ?? 95;
  if (!Number.isFinite(dpi) || dpi <= 0 || !Number.isFinite(quality) || quality < 1 || quality > 100) throw new Error('Invalid DPI or quality');
  const transforms = JSON.parse(await readFile(join(assetsRoot, 'assets/map_transforms.json'), 'utf8')) as Transforms;
  const assets = new ReportAssets(assetsRoot, model);
  const maps = new Map<number, Buffer>();
  for (const site of model.sites) maps.set(site.id, await renderMap(site, model, assets, transforms));
  const overview = await renderOverview(model, assets, maps, options.source);
  await mkdir(outputDir, { recursive: true });
  const images = new Map<string, Buffer>([['overview', overview]]);
  if (mode === '1+4') for (const [site, png] of maps) images.set(`site_${site}`, png);
  if (mode === '1+1') {
    const previews = [...maps.values()];
    const contact = await sharp({ create: { width: 2560, height: 2160, channels: 3, background: 'white' } })
      .composite(previews.map((input, index) => ({ input, left: (index % 2) * 1280, top: Math.floor(index / 2) * 1080 }))).png().toBuffer();
    images.set('maps', contact);
  }
  if (mode === 'stitched') {
    images.clear();
    const scaledOverview = await sharp(overview).resize({ width: 1280 }).png().toBuffer();
    const meta = await sharp(scaledOverview).metadata();
    const overviewHeight = meta.height ?? 0;
    const joined = await sharp({ create: { width: 1280, height: overviewHeight + maps.size * 1080, channels: 3, background: 'white' } })
      .composite([{ input: scaledOverview, left: 0, top: 0 }, ...[...maps.values()].map((input, index) => ({ input, left: 0, top: overviewHeight + index * 1080 }))]).png().toBuffer();
    images.set('report', joined);
  }
  const outputs: string[] = [];
  for (const [name, png] of images) {
    const filename = `${name}.${format}`;
    let pipeline = sharp(png).withMetadata({ density: dpi });
    const encoded = format === 'jpg' ? await pipeline.jpeg({ quality }).toBuffer()
      : format === 'webp' ? await pipeline.webp({ quality }).toBuffer()
      : await pipeline.png().toBuffer();
    await writeFile(join(outputDir, filename), encoded);
    outputs.push(filename);
  }
  const overviewMeta = await sharp(overview).metadata();
  return { outputs, width: overviewMeta.width ?? 0, height: overviewMeta.height ?? 0, totals: Object.fromEntries(model.sites.map(site => [site.id, site.total])) };
}
