import { strict as assert } from 'node:assert';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import WebSocket from 'ws';
import { OneBotBridge } from '../src/bot/onebot/bridge.js';
import { Logger } from '../src/observability/logger.js';

test('OneBot reverse WS: auth, event, API correlation and failure', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'sekai-onebot-'));
  const logger = new Logger(dir, 'error');
  const server = createServer((_request, response) => { response.writeHead(404); response.end(); });
  const bridge = new OneBotBridge(server, logger, '中文令牌');
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert(address && typeof address !== 'string');
  const url = `ws://127.0.0.1:${address.port}/onebot/v11/ws`;
  try {
    await assert.rejects(new Promise((resolve, reject) => {
      const unauthorized = new WebSocket(url);
      unauthorized.on('open', resolve).on('error', reject);
    }), /401/);
    const client = new WebSocket(`${url}?access_token=${encodeURIComponent('中文令牌')}`);
    await new Promise<void>((resolve, reject) => client.on('open', resolve).on('error', reject));
    assert(bridge.connected);
    const event = new Promise<number>(resolve => bridge.onEvent(packet => resolve(Number(packet.group_id))));
    client.send(JSON.stringify({ post_type: 'message', message_type: 'group', group_id: 123, user_id: 456 }));
    assert.equal(await event, 123);
    client.on('message', raw => {
      const request = JSON.parse(raw.toString()) as { action: string; echo: string };
      client.send(JSON.stringify({ status: request.action === 'get_status' ? 'ok' : 'failed', retcode: request.action === 'get_status' ? 0 : 1501, data: { online: true }, message: 'timeout', echo: request.echo }));
    });
    assert.deepEqual(await bridge.call('get_status'), { online: true });
    await assert.rejects(bridge.call('get_group_file_url'), /1501.*timeout/);
    const closing = new Promise<void>(resolve => client.on('close', () => resolve()));
    await bridge.close(); await closing;
    assert(!bridge.connected);
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    logger.close(); await rm(dir, { recursive: true, force: true });
  }
});
