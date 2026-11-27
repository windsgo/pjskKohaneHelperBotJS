import { strict as assert } from 'node:assert';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { JobProcessor, uploadedFiles } from '../src/bot/jobs.js';
import type { OneBotBridge, OneBotEvent } from '../src/bot/onebot/bridge.js';
import { StateStore } from '../src/db/store.js';
import { Logger } from '../src/observability/logger.js';
const capture = process.env.SEKAI_TEST_CAPTURE ?? join(process.cwd(), 'private/runtime/fixtures/demo.bin');

test('file event extraction and Node-only private job delivery', { skip: !existsSync(capture) }, async () => {
  const root = process.cwd();
  const fromCq = uploadedFiles({ post_type: 'message', message_type: 'private', message: '[CQ:file,file=&#91;428&#93; response_mkcn.bin]' });
  assert.equal(fromCq[0]?.name, '[428] response_mkcn.bin');
  const temp = await mkdtemp(join(tmpdir(), 'sekai-jobs-'));
  const store = new StateStore(join(temp, 'state.sqlite3'));
  const logger = new Logger(join(temp, 'logs'), 'error');
  let listener: ((event: OneBotEvent) => void) | undefined;
  const actions: string[] = [];
  const bridge = {
    onEvent(fn: (event: OneBotEvent) => void) { listener = fn; return () => { listener = undefined; }; },
    async call(action: string, params: Record<string, unknown>) {
      actions.push(action);
      if (action === 'get_file') return { file: capture };
      if (action === 'send_private_msg') return { message_id: actions.length };
      throw new Error(`Unexpected action ${action}: ${JSON.stringify(params)}`);
    },
  } as OneBotBridge;
  const jobs = new JobProcessor(temp, bridge, store, logger, 20, root);
  try {
    listener!({ post_type: 'message', message_type: 'private', user_id: 123, self_id: 999, message: [{ type: 'file', data: { file: '[428] response_mkcn.bin', file_id: 'sample' } }] });
    const deadline = Date.now() + 10000;
    while (jobs.queueLength && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 50));
    assert.equal(jobs.queueLength, 0);
    assert.equal(store.listJobs()[0]?.state, 'completed');
    assert.equal(actions.filter(action => action === 'send_private_msg').length, 6); // receipt + five images
    assert.equal(actions.filter(action => action === 'get_file').length, 1);
  } finally { await jobs.close(); store.close(); logger.close(); await rm(temp, { recursive: true, force: true }); }
});

test('group job sends one five-image message and recalls source when authorized', { skip: !existsSync(capture) }, async () => {
  const root = process.cwd(), temp = await mkdtemp(join(tmpdir(), 'sekai-group-'));
  const store = new StateStore(join(temp, 'state.sqlite3')), logger = new Logger(join(temp, 'logs'), 'error');
  let listener: ((event: OneBotEvent) => void) | undefined;
  const sent: unknown[] = [], actions: string[] = [];
  const bridge = {
    onEvent(fn: (event: OneBotEvent) => void) { listener = fn; return () => { listener = undefined; }; },
    async call(action: string, params: Record<string, unknown>) {
      actions.push(action);
      if (action === 'get_group_file_url') return { file: capture };
      if (action === 'get_group_member_info') return { role: 'admin' };
      if (action === 'send_group_msg') { sent.push(params.message); return { message_id: actions.length }; }
      if (action === 'delete_msg') { assert.equal(params.message_id, 55); return {}; }
      throw new Error(action);
    },
  } as OneBotBridge;
  const jobs = new JobProcessor(temp, bridge, store, logger, 20, root);
  try {
    const event: OneBotEvent = { post_type: 'message', message_type: 'group', group_id: 456, user_id: 123, self_id: 999, message_id: 55, message: [{ type: 'file', data: { name: '[428] response_mkcn.bin', file_id: 'sample', busid: 102 } }] };
    listener!({ post_type: 'notice', notice_type: 'group_upload', group_id: 456, user_id: 123, self_id: 999, file: { name: '[428] response_mkcn.bin', id: 'sample', busid: 102 } });
    listener!(event);
    const deadline = Date.now() + 10000;
    while (jobs.queueLength && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 50));
    assert.equal(store.listJobs().length, 1);
    assert.equal(store.listJobs()[0]?.state, 'completed');
    assert.equal(actions.filter(action => action === 'get_group_file_url').length, 1);
    assert.equal(actions.filter(action => action === 'delete_msg').length, 1);
    assert.equal(sent.filter(message => Array.isArray(message) && message.length === 5).length, 1);
  } finally { await jobs.close(); store.close(); logger.close(); await rm(temp, { recursive: true, force: true }); }
});
