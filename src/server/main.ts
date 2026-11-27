import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { createApp } from './app.js';

const root = resolve(fileURLToPath(new URL('../../', import.meta.url)));
type LocalConfig = { listenPort?: number; botToken?: string; logLevel?: 'debug' | 'info' | 'warn' | 'error'; defaultOwners?: number[]; defaultHeartbeatGroup?: number; defaultHeartbeatMinutes?: number };
let local: LocalConfig = {};
try { local = JSON.parse(readFileSync(join(root, 'private/local.json'), 'utf8')) as LocalConfig; }
catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
const port = Number(process.env.SEKAI_PORT ?? local.listenPort ?? 8765);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid SEKAI_PORT');
const defaultGlobal = { heartbeatGroup: local.defaultHeartbeatGroup ?? 0, heartbeatMinutes: local.defaultHeartbeatMinutes ?? 5, owners: local.defaultOwners ?? [] };
if (!Number.isSafeInteger(defaultGlobal.heartbeatGroup) || defaultGlobal.heartbeatGroup < 0 || !Number.isInteger(defaultGlobal.heartbeatMinutes) || defaultGlobal.heartbeatMinutes < 1 || defaultGlobal.heartbeatMinutes > 1440 || !Array.isArray(defaultGlobal.owners) || defaultGlobal.owners.some(id => !Number.isSafeInteger(id) || id <= 0)) throw new Error('Invalid private/local.json defaults');
const app = createApp({ root, port, token: process.env.SEKAI_BOT_TOKEN ?? local.botToken ?? '', logLevel: process.env.SEKAI_LOG_LEVEL === 'debug' ? 'debug' : local.logLevel ?? 'info', defaultGlobal });
await app.start();
let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  await app.close();
  process.exitCode = 0;
}
process.on('SIGINT', () => { void stop(); });
process.on('SIGTERM', () => { void stop(); });
