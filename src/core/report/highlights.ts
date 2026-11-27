import type { ResourceKey } from './model.js';

// Master data calls the blank note material “空白的音色” (ID 24).
export const IMPORTANT_MATERIAL_IDS = [17, 12, 20, 5, 24] as const;
export const IMPORTANT_KEYS = new Set<ResourceKey>(IMPORTANT_MATERIAL_IDS.map(id => `mysekai_material:${id}` as ResourceKey));
export const SECONDARY_KEYS = new Set<ResourceKey>([32, 33, 34, 61, 94].map(id => `mysekai_material:${id}` as ResourceKey));
