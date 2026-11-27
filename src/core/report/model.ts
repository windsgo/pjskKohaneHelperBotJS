import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { IMPORTANT_MATERIAL_IDS } from './highlights.js';

type Row = Record<string, any>;
export type ResourceKey = `${string}:${number}`;
export interface Drop { key: ResourceKey; kind: string; id: number; quantity: number }
export interface Point { x: number; z: number; drops: Drop[] }
export interface Site { id: number; name: string; total: number; counts: Drop[]; points: Point[] }
export interface Visitor { unitId: number; name: string; color: string }
export interface Weather { time: string; name: string; id: number }
export interface ReportModel {
  rank: number; snapshotTime: string; gateName: string; gateLevel: number | string;
  visitors: Visitor[]; weather: Weather[]; sites: Site[]; specialTotals: Record<string, number>;
  resourceNames: Record<ResourceKey, string>; materialTypes: Record<number, string>;
  recordExternalIds: Record<number, number>;
}

const SITE_NAMES: Record<number, string> = { 5: '初始空地', 6: '心愿沙滩', 7: '烂漫花田', 8: '忘却之所' };
const key = (kind: string, id: number): ResourceKey => `${kind}:${id}`;
const table = (root: string, name: string): Row[] => JSON.parse(readFileSync(join(root, 'masterdata', `${name}.json`), 'utf8'));
const byId = (rows: Row[]) => new Map<number, Row>(rows.map(row => [Number(row.id), row]));
const chinaTime = (milliseconds: number) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).format(new Date(milliseconds));
const weatherTime = (milliseconds: number) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(milliseconds)).replace(' ', ' ');

export function buildReportModel(response: Row, assetsRoot: string): ReportModel {
  const updated = response.updatedResources as Row;
  if (!updated || !Array.isArray(updated.userMysekaiHarvestMaps)) throw new Error('Capture lacks harvest maps');
  const materials = byId(table(assetsRoot, 'materials_cn'));
  const items = byId(table(assetsRoot, 'mysekaiItems'));
  const fixtures = byId(table(assetsRoot, 'mysekaiFixtures'));
  const records = byId(table(assetsRoot, 'mysekaiMusicRecords'));
  const musics = byId(table(assetsRoot, 'musics'));
  const resourceNames = {} as Record<ResourceKey, string>;
  const materialTypes: Record<number, string> = {};
  const recordExternalIds: Record<number, number> = {};
  for (const [kind, rows] of [['mysekai_material', materials], ['mysekai_item', items], ['mysekai_fixture', fixtures]] as const) {
    for (const [id, row] of rows) {
      resourceNames[key(kind, id)] = String(row.name ?? `${kind} #${id}`);
      if (kind === 'mysekai_material') materialTypes[id] = String(row.mysekaiMaterialType ?? 'other');
    }
  }
  for (const [id, row] of records) {
    const externalId = Number(row.externalId ?? 0);
    recordExternalIds[id] = externalId;
    const music = musics.get(externalId);
    resourceNames[key('mysekai_music_record', id)] = `唱片·${music?.infos?.[0]?.title ?? music?.title ?? id}`;
  }
  const specialTotals: Record<string, number> = {};
  for (const id of IMPORTANT_MATERIAL_IDS) specialTotals[resourceNames[key('mysekai_material', id)] ?? `#${id}`] = 0;
  const sites: Site[] = [];
  for (const [siteId, , drops] of updated.userMysekaiHarvestMaps as [number, unknown, unknown[]][]) {
    const totals = new Map<ResourceKey, Drop>();
    const points = new Map<string, Point>();
    for (const entry of drops as any[][]) {
      const [kind, rawId, x, z, , , status, rawQuantity] = entry;
      if (status !== 'before_drop') continue;
      const id = Number(rawId), quantity = Number(rawQuantity), resourceKey = key(String(kind), id);
      const pointKey = `${x},${z}`;
      let point = points.get(pointKey);
      if (!point) { point = { x: Number(x), z: Number(z), drops: [] }; points.set(pointKey, point); }
      const existing = point.drops.find(drop => drop.key === resourceKey);
      if (existing) existing.quantity += quantity;
      else point.drops.push({ key: resourceKey, kind: String(kind), id, quantity });
      const total = totals.get(resourceKey);
      if (total) total.quantity += quantity;
      else totals.set(resourceKey, { key: resourceKey, kind: String(kind), id, quantity });
      if (kind === 'mysekai_material' && IMPORTANT_MATERIAL_IDS.some(importantId => importantId === id)) {
        const name = resourceNames[resourceKey] ?? `#${id}`;
        specialTotals[name] = (specialTotals[name] ?? 0) + quantity;
      }
    }
    sites.push({ id: siteId, name: SITE_NAMES[siteId] ?? `地图 ${siteId}`, total: [...totals.values()].reduce((n, drop) => n + drop.quantity, 0), counts: [...totals.values()].sort((a, b) => b.quantity - a.quantity || a.key.localeCompare(b.key)), points: [...points.values()] });
  }
  const groups = byId(table(assetsRoot, 'mysekaiGameCharacterUnitGroups'));
  const units = byId(table(assetsRoot, 'gameCharacterUnits'));
  const chars = byId(table(assetsRoot, 'gameCharacters'));
  const unitIds = new Set<number>();
  for (const visit of response.userMysekaiGateCharacterVisit?.userMysekaiGateCharacters ?? []) {
    const group = groups.get(Number(visit.mysekaiGameCharacterUnitGroupId));
    if (group) for (const [name, id] of Object.entries(group)) if (name.startsWith('gameCharacterUnitId')) unitIds.add(Number(id));
  }
  const visitors = [...unitIds].sort((a, b) => a - b).map(unitId => {
    const unit = units.get(unitId) ?? {}, character = chars.get(Number(unit.gameCharacterId)) ?? {};
    return { unitId, name: `${character.firstName ?? ''}${character.givenName ?? ''}`, color: String(unit.colorCode ?? '#ffffff') };
  });
  const gate = (updated.userMysekaiGates ?? []).find((row: Row) => row.isSettingAtHomeSite)
    ?? response.userMysekaiGateCharacterVisit?.userMysekaiGate
    ?? (updated.userMysekaiGates ?? []).find((row: Row) => row.mysekaiGateId)
    ?? {};
  const gateMaster = byId(table(assetsRoot, 'mysekaiGates')).get(Number(gate.mysekaiGateId));
  const phenomena = byId(table(assetsRoot, 'mysekaiPhenomenas'));
  const periods = byId(table(assetsRoot, 'mysekaiRefreshTimePeriods'));
  const weather = (response.mysekaiPhenomenaSchedules ?? []).map((row: Row) => {
    const period = periods.get(Number(row.mysekaiRefreshTimePeriodId));
    const date = new Date(Number(row.scheduleDate) + 8 * 3600000);
    const start = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), Number(period?.startHour ?? 0)) - 8 * 3600000;
    return { time: weatherTime(start), name: String(phenomena.get(Number(row.mysekaiPhenomenaId))?.name ?? '未知'), id: Number(row.mysekaiPhenomenaId) };
  });
  return {
    rank: Number(updated.userMysekaiGamedata?.mysekaiRank ?? 0),
    snapshotTime: chinaTime(Number(updated.now)),
    gateName: String(gateMaster?.name ?? '大门信息未知'), gateLevel: gate.mysekaiGateLevel ?? '?',
    visitors, weather, sites, specialTotals, resourceNames, materialTypes, recordExternalIds,
  };
}
