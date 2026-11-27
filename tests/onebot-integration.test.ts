import { strict as assert } from 'node:assert';
import { existsSync } from 'node:fs';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import WebSocket from 'ws';
import { createApp } from '../src/server/app.js';

const capture = process.env.SEKAI_TEST_CAPTURE ?? join(process.cwd(), 'private/runtime/fixtures/demo.bin');
test('real reverse WS transport runs private capture through Node renderer and five sends', { skip: !existsSync(capture) }, async () => {
  const assetsRoot = process.cwd(), root = await mkdtemp(join(tmpdir(), 'sekai-e2e-'));
  const app = createApp({ root, assetsRoot, port: 0, logLevel: 'error' });
  await app.start();
  const address = app.server.address();
  assert(address && typeof address !== 'string');
  const client = new WebSocket(`ws://127.0.0.1:${address.port}/onebot/v11/ws`);
  await new Promise<void>((resolve, reject) => client.on('open', resolve).on('error', reject));
  const sends: unknown[] = [];
  client.on('message', raw => {
    const request = JSON.parse(raw.toString()) as { action: string; params: Record<string, unknown>; echo: string };
    if (request.action === 'send_private_msg') sends.push(request.params.message);
    const data = request.action === 'get_file' ? { file: capture } : { message_id: sends.length };
    client.send(JSON.stringify({ status: 'ok', retcode: 0, data, echo: request.echo }));
  });
  try {
    client.send(JSON.stringify({ post_type: 'message', message_type: 'private', user_id: 123, self_id: 999,
      message: [{ type: 'file', data: { name: '[428] response_mkcn.bin', file_id: 'sample' } }] }));
    const deadline = Date.now() + 10000;
    while (Date.now() < deadline && app.store.listJobs()[0]?.state !== 'completed') await new Promise(resolve => setTimeout(resolve, 50));
    const job = app.store.listJobs()[0];
    assert.equal(job?.state, 'completed', JSON.stringify(job));
    assert.equal(sends.length, 6);
    assert.equal((sends.slice(1) as Array<Array<{ type: string }>>).every(parts => parts.length === 1 && parts[0]?.type === 'image'), true);
    assert((await stat(join(root, 'private/runtime/jobs', String(job.id), 'result/site_5.png'))).size > 1000);
  } finally {
    const closed = new Promise<void>(resolve => client.on('close', () => resolve()));
    await app.close(); await closed; await rm(root, { recursive: true, force: true });
  }
});
