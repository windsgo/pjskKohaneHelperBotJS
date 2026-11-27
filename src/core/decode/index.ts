import { createDecipheriv, createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { unpack } from 'msgpackr';

export type Keyset = 'auto' | 'cn' | 'legacy';
const KEYSETS = {
  cn: ['PFSeUG9v6MpohZKO', 'rJn6VC6vJhEX2xLO'],
  legacy: ['g2fcC0ZczN9MTJ61', 'msx3IV0i9XE5uYZ1'],
} as const;

export interface DecodedCapture {
  keyset: 'cn' | 'legacy';
  data: Record<string, unknown>;
  sha256: string;
  inputBytes: number;
  plaintextBytes: number;
}

export function jsonSafe(value: unknown): unknown {
  if (typeof value === 'bigint') return value <= BigInt(Number.MAX_SAFE_INTEGER) && value >= BigInt(Number.MIN_SAFE_INTEGER) ? Number(value) : value.toString();
  if (Buffer.isBuffer(value) || value instanceof Uint8Array) return { $base64: Buffer.from(value).toString('base64') };
  if (Array.isArray(value)) return value.map(jsonSafe);
  if (value instanceof Map) return Object.fromEntries([...value].map(([key, item]) => [String(key), jsonSafe(item)]));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, jsonSafe(item)]));
  return value;
}

export function decodeCapture(raw: Buffer, selection: Keyset = 'auto'): DecodedCapture {
  if (!raw.length || raw.length % 16) throw new Error('AES ciphertext length must be a positive multiple of 16');
  const choices: Array<'cn' | 'legacy'> = selection === 'auto' ? ['cn', 'legacy'] : [selection];
  const errors: string[] = [];
  for (const name of choices) {
    try {
      const [key, iv] = KEYSETS[name];
      const decipher = createDecipheriv('aes-128-cbc', Buffer.from(key), Buffer.from(iv));
      const plain = Buffer.concat([decipher.update(raw), decipher.final()]);
      const data: unknown = unpack(plain);
      if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Expected response dictionary');
      return {
        keyset: name,
        data: jsonSafe(data) as Record<string, unknown>,
        sha256: createHash('sha256').update(raw).digest('hex'),
        inputBytes: raw.length,
        plaintextBytes: plain.length,
      };
    } catch (error) {
      errors.push(`${name}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  throw new Error(`Cannot decode input. ${errors.join('; ')}`);
}

export async function decodeFile(path: string, selection: Keyset = 'auto'): Promise<DecodedCapture> {
  return decodeCapture(await readFile(path), selection);
}
