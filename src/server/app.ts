import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { OneBotBridge } from '../bot/onebot/bridge.js';
import { JobProcessor } from '../bot/jobs.js';
import { CommandService } from '../bot/commands.js';
import { ReminderService } from '../bot/reminders.js';
import { ProfileService } from '../bot/profiles.js';
import { StateStore, type DefaultGlobalConfig } from '../db/store.js';
import { Logger } from '../observability/logger.js';

export interface AppOptions { root: string; assetsRoot?: string; host?: string; port?: number; token?: string; logLevel?: 'debug' | 'info' | 'warn' | 'error'; defaultGlobal?: DefaultGlobalConfig }
const json = (response: ServerResponse, status: number, body: unknown) => {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  response.end(JSON.stringify(body));
};
const positiveId = (value: string | undefined) => {
  const id = Number(value);
  if (!value || !/^\d+$/.test(value) || !Number.isSafeInteger(id) || id <= 0) throw new Error('Invalid QQ number');
  return id;
};
async function body(request: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = Buffer.from(chunk as Buffer); size += buffer.length;
    if (size > 65536) throw new Error('Request too large');
    chunks.push(buffer);
  }
  const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Expected JSON object');
  return parsed as Record<string, unknown>;
}

export function createApp(options: AppOptions) {
  const host = options.host ?? '127.0.0.1', port = options.port ?? 8765;
  const webRoot = join(dirname(fileURLToPath(import.meta.url)), '../web');
  if (!['127.0.0.1', '::1', 'localhost'].includes(host)) throw new Error('Admin UI is restricted to loopback in this migration build');
  const logger = new Logger(join(options.root, 'private/logs'), options.logLevel ?? 'info');
  const store = new StateStore(join(options.root, 'private/runtime/state/bot.sqlite3'), options.defaultGlobal);
  const started = Date.now();
  const streams = new Set<ServerResponse>();
  const publish = (kind: string) => {
    for (const stream of streams) stream.write(`data: ${JSON.stringify({ kind })}\n\n`);
  };
  const stopLogEvents = logger.onEntry(component => { publish('log'); if (['admin', 'profiles', 'commands', 'reminders', 'jobs'].includes(component)) publish('data'); });
  const stopJobEvents = store.onJobChange(() => publish('jobs'));
  const keepAlive = setInterval(() => { for (const stream of streams) stream.write(': heartbeat\n\n'); }, 25000);
  keepAlive.unref();
  let bridge: OneBotBridge;
  let jobs: JobProcessor;
  let commands: CommandService;
  let reminders: ReminderService;
  let profiles: ProfileService;
  const server = createServer(async (request, response) => {
    const route = new URL(request.url ?? '/', `http://${host}:${port}`);
    try {
      if (request.method === 'GET' && route.pathname === '/') {
        const html = await readFile(join(webRoot, 'index.html'));
        response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'X-Content-Type-Options': 'nosniff' }); response.end(html); return;
      }
      if (request.method === 'GET' && /^\/web\/(styles\.css|app\.js)$/.test(route.pathname)) {
        const filename = route.pathname.endsWith('.css') ? 'styles.css' : 'app.js';
        const data = await readFile(join(webRoot, filename));
        response.writeHead(200, { 'Content-Type': filename.endsWith('.css') ? 'text/css; charset=utf-8' : 'text/javascript; charset=utf-8', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-cache' });
        response.end(data); return;
      }
      if (request.method === 'GET' && route.pathname === '/api/health') { json(response, 200, { connected: bridge.connected, uptimeSeconds: Math.floor((Date.now() - started) / 1000), migration: true, queueLength: jobs.queueLength }); return; }
      if (request.method === 'GET' && route.pathname === '/api/events') {
        response.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Content-Type-Options': 'nosniff' });
        response.write('retry: 3000\n\n');
        streams.add(response);
        response.on('close', () => streams.delete(response));
        return;
      }
      if (request.method === 'GET' && route.pathname === '/api/users') { json(response, 200, store.listUsers()); return; }
      if (request.method === 'GET' && route.pathname === '/api/people') { json(response, 200, store.listPersonActivity()); return; }
      const personMatch = /^\/api\/people\/(\d+)\/actions$/.exec(route.pathname);
      if (request.method === 'GET' && personMatch) { json(response, 200, store.listPersonActions(positiveId(personMatch[1]))); return; }
      if (request.method === 'GET' && route.pathname === '/api/groups') { json(response, 200, store.listGroups()); return; }
      if (request.method === 'GET' && route.pathname === '/api/settings') { json(response, 200, { groupDecode: store.globalEnabled('group_decode'), heartbeat: store.globalEnabled('heartbeat_enabled'), ...store.globalConfig(), groups: store.listGroups() }); return; }
      if (request.method === 'GET' && route.pathname === '/api/jobs') {
        const task = (route.searchParams.get('task') ?? '').trim();
        const qqText = (route.searchParams.get('qq') ?? '').trim();
        if (task.length > 200 || qqText && (!/^\d+$/.test(qqText) || !Number.isSafeInteger(Number(qqText)) || Number(qqText) <= 0)) throw new Error('Invalid job filter');
        json(response, 200, store.listJobs(qqText || task ? 500 : 100, task, qqText ? Number(qqText) : null)); return;
      }
      const jobMatch = /^\/api\/jobs\/([a-f0-9]{32})$/.exec(route.pathname);
      if (request.method === 'GET' && jobMatch) { const job = store.getJob(jobMatch[1]!); json(response, job ? 200 : 404, job ?? { error: 'Job not found' }); return; }
      const imageMatch = /^\/api\/jobs\/([a-f0-9]{32})\/images\/(overview|site_5|site_6|site_7|site_8)\.png$/.exec(route.pathname);
      if ((request.method === 'GET' || request.method === 'HEAD') && imageMatch) {
        if (!store.getJob(imageMatch[1]!)) { json(response, 404, { error: 'Job not found' }); return; }
        try { const image = await readFile(join(options.root, 'private/runtime/jobs', imageMatch[1]!, 'result', `${imageMatch[2]}.png`)); response.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }); response.end(request.method === 'HEAD' ? undefined : image); }
        catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; json(response, 404, { error: 'Image cache not found' }); }
        return;
      }
      if (request.method === 'GET' && route.pathname === '/api/logs') {
        const day = new Date().toISOString().slice(0, 10);
        let lines: string[] = [];
        try { lines = (await readFile(join(options.root, 'private/logs', `${day}.jsonl`), 'utf8')).trim().split('\n').slice(-150); }
        catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
        const level = route.searchParams.get('level');
        const entries = lines.filter(Boolean).map(line => {
          const entry = JSON.parse(line) as Record<string, unknown>;
          if (typeof entry.qq === 'number' && !entry.userName) entry.userName = store.userName(entry.qq);
          if (typeof entry.groupId === 'number' && !entry.groupName) entry.groupName = store.groupName(entry.groupId);
          return entry;
        });
        json(response, 200, level ? entries.filter(entry => entry.level === level) : entries); return;
      }
      if (request.method === 'POST') {
        const origin = request.headers.origin;
        if (origin && ![`http://127.0.0.1:${port}`, `http://localhost:${port}`, `http://[::1]:${port}`].includes(origin)) { json(response, 403, { error: 'Invalid origin' }); return; }
        const payload = await body(request);
        if (route.pathname === '/api/settings/global') {
          const key = String(payload.key ?? ''), enabled = payload.enabled;
          if (typeof enabled !== 'boolean') throw new Error('enabled must be boolean');
          store.setGlobalEnabled(key, enabled);
          logger.info('admin', 'global_setting', `Changed ${key}`, { key, enabled });
          json(response, 200, { ok: true }); return;
        }
        if (route.pathname === '/api/settings/config') {
          const heartbeatGroup = Number(payload.heartbeatGroup), heartbeatMinutes = Number(payload.heartbeatMinutes);
          const owners = payload.owners;
          if (!Array.isArray(owners)) throw new Error('owners must be an array');
          store.setGlobalConfig({ heartbeatGroup, heartbeatMinutes, owners: owners.map(Number) });
          reminders.scheduleHeartbeat();
          logger.info('admin', 'global_config', 'Updated heartbeat target and owners', { heartbeatGroup, heartbeatMinutes, ownerCount: owners.length });
          json(response, 200, { ok: true, ...store.globalConfig() }); return;
        }
        const userRefresh = /^\/api\/users\/(\d+)\/refresh-name$/.exec(route.pathname);
        if (userRefresh) { const qq = positiveId(userRefresh[1]); json(response, 200, { name: await profiles.refreshUser(qq) }); return; }
        const groupRefresh = /^\/api\/groups\/(\d+)\/refresh-name$/.exec(route.pathname);
        if (groupRefresh) { const groupId = positiveId(groupRefresh[1]); json(response, 200, { name: await profiles.refreshGroup(groupId) }); return; }
        const groupMatch = /^\/api\/settings\/groups\/(\d+)$/.exec(route.pathname);
        if (groupMatch) {
          const groupId = positiveId(groupMatch[1]);
          if (payload.reply !== undefined) store.setGroupReply(groupId, payload.reply as 'group' | 'private');
          if (payload.autoRecall !== undefined) {
            if (typeof payload.autoRecall !== 'boolean') throw new Error('autoRecall must be boolean');
            store.setGroupRecall(groupId, payload.autoRecall);
          }
          logger.info('admin', 'group_setting', `已更新群 ${groupId} 的设置`, { groupId, groupName: store.groupName(groupId) });
          json(response, 200, { ok: true, settings: store.groupSettings(groupId) }); return;
        }
        const match = /^\/api\/users\/(\d+)\/(stamina|converter)$/.exec(route.pathname);
        if (match) {
          const qq = positiveId(match[1]), kind = match[2];
          const groupId = payload.groupId === null || payload.groupId === undefined || payload.groupId === '' ? null : Number(payload.groupId);
          if (kind === 'stamina') {
            store.saveStamina(qq, Number(payload.capacity), payload.current === null || payload.current === '' ? null : Number(payload.current), payload.minutes === null || payload.minutes === '' ? null : Number(payload.minutes), groupId);
          } else store.saveConverter(qq, Number(payload.hours), groupId);
          logger.info('admin', 'user_updated', `已更新 QQ ${qq} 的${kind === 'stamina' ? '体力' : '转换器'}数据`, { qq, userName: store.userName(qq), groupId, groupName: store.groupName(groupId) });
          json(response, 200, { ok: true, user: store.listUsers().find(user => user.qq === qq) }); return;
        }
        if (route.pathname === '/api/onebot/action') {
          const action = String(payload.action ?? '');
          if (!/^[a-zA-Z][a-zA-Z0-9_.]{0,79}$/.test(action)) throw new Error('Invalid OneBot action');
          const params = payload.params;
          if (!params || typeof params !== 'object' || Array.isArray(params)) throw new Error('Params must be an object');
          const actionParams = params as Record<string, unknown>;
          const qq = Number(actionParams.user_id ?? 0), groupId = Number(actionParams.group_id ?? 0);
          const actionFields = {
            action, qq: qq || null, userName: qq ? store.userName(qq) : null,
            groupId: groupId || null, groupName: groupId ? store.groupName(groupId) : null,
            content: typeof actionParams.message === 'string' ? actionParams.message.slice(0, 500) : null,
          };
          const start = Date.now();
          try {
            const result = await bridge.call(action, actionParams);
            logger.info('debug', 'action_ok', `${action} succeeded`, { ...actionFields, durationMs: Date.now() - start });
            json(response, 200, { ok: true, data: result, durationMs: Date.now() - start });
          } catch (error) {
            logger.warn('debug', 'action_failed', `${action} failed`, { ...actionFields, durationMs: Date.now() - start, error: String(error) });
            json(response, 502, { ok: false, error: String(error), durationMs: Date.now() - start });
          }
          return;
        }
      }
      json(response, 404, { error: 'Not found' });
    } catch (error) {
      logger.warn('http', 'request_failed', error instanceof Error ? error.message : String(error));
      json(response, 400, { error: error instanceof Error ? error.message : String(error) });
    }
  });
  bridge = new OneBotBridge(server, logger, options.token ?? '');
  jobs = new JobProcessor(options.root, bridge, store, logger, 20, options.assetsRoot ?? options.root);
  commands = new CommandService(bridge, store, logger);
  reminders = new ReminderService(bridge, store, logger);
  profiles = new ProfileService(bridge, store, logger);
  return {
    server, bridge, store, logger, jobs,
    async start() { await new Promise<void>(resolve => server.listen(port, host, resolve)); reminders.start(); logger.info('server', 'listening', `Admin UI listening on http://${host}:${port}`); },
    async close() { reminders.stop(); commands.close(); profiles.close(); jobs.requestStop(); await bridge.close(); await jobs.waitStopped(); clearInterval(keepAlive); stopLogEvents(); stopJobEvents(); for (const stream of streams) stream.end(); streams.clear(); await new Promise<void>(resolve => server.close(() => resolve())); store.close(); logger.close(); },
  };
}
