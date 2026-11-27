import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import type { ReportModel, ResourceKey } from './model.js';

const ICON_OVERRIDES: Record<string, string> = {
  'mysekai_material:94': 'item_junk_15.png',
  'mysekai_item:7': 'item_blueprint_fragment.png',
  'mysekai_music_record:182': 'item_surplus_music_record.png',
};

export class ReportAssets {
  private iconCache = new Map<ResourceKey, Promise<string>>();
  private csvMaterial = new Map<number, Buffer>();
  constructor(readonly root: string, readonly model: ReportModel) {}

  private async loadCsv(): Promise<void> {
    if (this.csvMaterial.size) return;
    const csv = await readFile(join(this.root, 'assets/resourceId.csv'), 'utf8');
    for (const row of csv.replace(/^\uFEFF/, '').split(/\r?\n/).slice(1)) {
      const first = row.indexOf(','), second = row.indexOf(',', first + 1);
      if (first < 0 || second < 0) continue;
      const id = Number(row.slice(0, first)), encoded = row.slice(second + 1).trim();
      if (Number.isInteger(id) && encoded) this.csvMaterial.set(id, Buffer.from(encoded, 'base64'));
    }
  }

  private async fileIfPresent(path: string): Promise<Buffer | undefined> {
    try { return await readFile(path); } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      throw error;
    }
  }

  private async iconBuffer(key: ResourceKey): Promise<Buffer | undefined> {
    const [kind, idText] = key.split(':');
    const id = Number(idText);
    await this.loadCsv();
    if (kind === 'mysekai_material' && this.csvMaterial.has(id)) return this.csvMaterial.get(id);
    const override = ICON_OVERRIDES[key];
    if (override) return this.fileIfPresent(join(this.root, 'assets/report_icons', override));
    if (kind === 'mysekai_fixture' && [118, 119, 120, 129, 480].includes(id)) {
      const files = await readdir(join(this.root, 'assets/report_icons'));
      const match = files.find(file => file.endsWith(`_${id}.png`));
      if (match) return this.fileIfPresent(join(this.root, 'assets/report_icons', match));
    }
    if (kind === 'mysekai_music_record') {
      const externalId = this.model.recordExternalIds[id];
      if (externalId) {
        const cover = await this.fileIfPresent(join(this.root, 'assets/catalog/music', `${externalId}.png`));
        if (cover) return cover;
      }
    }
    return this.fileIfPresent(join(this.root, 'assets/catalog', kind ?? '', `${id}.png`));
  }

  icon(key: ResourceKey): Promise<string> {
    const cached = this.iconCache.get(key);
    if (cached) return cached;
    const promise = this.iconBuffer(key).then(async buffer => {
      if (!buffer) return this.placeholder(key);
      try { return `data:image/png;base64,${(await sharp(buffer).resize(96, 96, { fit: 'inside', withoutEnlargement: true }).png().toBuffer()).toString('base64')}`; }
      catch { return this.placeholder(key); }
    });
    this.iconCache.set(key, promise);
    return promise;
  }

  private placeholder(key: ResourceKey): string {
    const id = key.split(':')[1] ?? '?';
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" rx="6" fill="#dfe9ef"/><text x="32" y="39" text-anchor="middle" font-size="17" font-family="sans-serif" fill="#476273">${id}</text></svg>`;
    return `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
  }

  async visitor(unitId: number): Promise<string | undefined> {
    const catalog = join(this.root, 'assets/catalog/visitors', `${unitId}.png`);
    const buffer = await this.fileIfPresent(catalog) ?? await this.fileIfPresent(join(this.root, 'assets/visitors', `chibi_${unitId}.png`));
    return buffer ? `data:image/png;base64,${buffer.toString('base64')}` : undefined;
  }

  async map(site: number, transforms: Record<string, { image: string }>): Promise<Buffer> {
    const name = transforms[String(site)]?.image;
    if (!name) throw new Error(`No map transform for site ${site}`);
    return readFile(join(this.root, 'assets/maps', `${name}.png`));
  }
}
