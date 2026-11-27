import { createWriteStream, mkdirSync, type WriteStream } from 'node:fs';
import { join } from 'node:path';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';
type Fields = Record<string, unknown>;
const ORDER: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };
const COLOR: Record<LogLevel, string> = { debug: '\x1b[90m', info: '\x1b[36m', warn: '\x1b[33m', error: '\x1b[31m' };
const RESET = '\x1b[0m';

function redact(value: unknown, key = ''): unknown {
  if (/token|authorization|password|secret|base64/i.test(key)) return '[redacted]';
  if (typeof value === 'string' && value.length > 1000) return `${value.slice(0, 400)}…[${value.length} chars]`;
  if (Array.isArray(value)) return value.map(item => redact(item));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, redact(item, name)]));
  return value;
}

export class Logger {
  private stream?: WriteStream;
  private day = '';
  private listeners = new Set<(component: string) => void>();
  constructor(readonly directory: string, readonly level: LogLevel = 'info') { mkdirSync(directory, { recursive: true }); }
  onEntry(listener: (component: string) => void): () => void { this.listeners.add(listener); return () => this.listeners.delete(listener); }
  private file(date: Date): WriteStream {
    const day = date.toISOString().slice(0, 10);
    if (!this.stream || this.day !== day) {
      this.stream?.end();
      this.day = day;
      this.stream = createWriteStream(join(this.directory, `${day}.jsonl`), { flags: 'a' });
    }
    return this.stream;
  }
  log(level: LogLevel, component: string, event: string, message: string, fields: Fields = {}): void {
    if (ORDER[level] < ORDER[this.level]) return;
    const now = new Date();
    const safe = redact(fields) as Fields;
    const record = { time: now.toISOString(), level, component, event, message, ...safe };
    this.file(now).write(`${JSON.stringify(record)}\n`);
    for (const listener of this.listeners) listener(component);
    const who = safe.qq ? ` | QQ ${safe.qq}${safe.userName ? ` ${safe.userName}` : ''}` : '';
    const where = safe.groupId ? ` | 群 ${safe.groupId}${safe.groupName ? ` ${safe.groupName}` : ''}` : '';
    const line = `${now.toLocaleString('sv-SE')} ${level.toUpperCase().padEnd(5)} [${component}] ${message}${who}${where}`;
    console.log(process.stdout.isTTY ? `${COLOR[level]}${line}${RESET}` : line);
  }
  debug(component: string, event: string, message: string, fields?: Fields): void { this.log('debug', component, event, message, fields); }
  info(component: string, event: string, message: string, fields?: Fields): void { this.log('info', component, event, message, fields); }
  warn(component: string, event: string, message: string, fields?: Fields): void { this.log('warn', component, event, message, fields); }
  error(component: string, event: string, message: string, fields?: Fields): void { this.log('error', component, event, message, fields); }
  close(): void { this.stream?.end(); this.stream = undefined; }
}
