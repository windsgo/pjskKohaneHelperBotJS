import { strict as assert } from 'node:assert';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import WebSocket from 'ws';
import { createApp } from '../src/server/app.js';

test('local admin API stores user records and relays OneBot debug action', async () => {
  const root = await mkdtemp(join(tmpdir(), 'sekai-admin-'));
  const app = createApp({ root, port: 0, logLevel: 'info' });
  await app.start();
  const address = app.server.address();
  assert(address && typeof address !== 'string');
  const base = `http://127.0.0.1:${address.port}`;
  try {
    const put = async (url: string, body: unknown) => fetch(`${base}${url}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    assert.equal((await (await fetch(`${base}/api/health`)).json()).connected, false);
    assert.equal((await put('/api/users/12345/stamina', { capacity: 50, current: 23, minutes: 12 })).status, 200);
    assert.equal((await put('/api/users/12345/converter', { hours: 22 })).status, 200);
    const users = await (await fetch(`${base}/api/users`)).json() as Array<{ qq: number; estimated: number; converterDueAt: number }>;
    assert.equal(users.length, 1); assert.equal(users[0]!.qq, 12345); assert.equal(users[0]!.estimated, 23); assert(users[0]!.converterDueAt > Date.now() / 1000);
    assert.equal((await put('/api/users/12345/stamina', { capacity: 50, current: 90, minutes: 12 })).status, 400);
    assert.equal((await put('/api/settings/global', { key: 'group_decode', enabled: false })).status, 200);
    assert.equal((await put('/api/settings/groups/456', { reply: 'private', autoRecall: false })).status, 200);
    assert.equal((await put('/api/settings/config', { heartbeatGroup: 456, heartbeatMinutes: 7, owners: [67890, 12345] })).status, 200);
    assert.equal((await put('/api/settings/config', { heartbeatGroup: 456, heartbeatMinutes: 7, owners: [] })).status, 400);
    app.store.setUserName(12345, '测试用户'); app.store.setGroupName(456, '测试群');
    const eventAbort = new AbortController();
    const eventStream = await fetch(`${base}/api/events`, { signal: eventAbort.signal });
    assert.equal(eventStream.headers.get('content-type'), 'text/event-stream; charset=utf-8');
    const eventReader = eventStream.body!.getReader();
    await eventReader.read();
    const jobId = '0123456789abcdef0123456789abcdef';
    app.store.createJob(jobId, 'response_mkcn.com_mysekai', 12345, 456);
    assert.match(new TextDecoder().decode((await eventReader.read()).value), /"kind":"jobs"/);
    eventAbort.abort();
    app.store.createJob('fedcba9876543210fedcba9876543210', 'other.com_mysekai', 54321, null);
    const jobRows = await (await fetch(`${base}/api/jobs?task=456789&qq=12345`)).json() as Array<{ id: string; user_name: string; group_name: string }>;
    assert.deepEqual(jobRows.map(job => [job.id, job.user_name, job.group_name]), [[jobId, '测试用户', '测试群']]);
    assert.equal((await (await fetch(`${base}/api/jobs/${jobId}`)).json() as { id: string }).id, jobId);
    assert.equal((await fetch(`${base}/api/jobs?qq=abc`)).status, 400);
    const settings = await (await fetch(`${base}/api/settings`)).json() as { groupDecode: boolean; heartbeatGroup: number; heartbeatMinutes: number; owners: number[]; groups: Array<{ group_id: number; reply: string; auto_recall: number }> };
    assert.equal(settings.groupDecode, false);
    assert.equal(settings.heartbeatGroup, 456); assert.equal(settings.heartbeatMinutes, 7); assert.deepEqual(settings.owners, [67890, 12345]);
    assert.deepEqual(settings.groups.map(group => [group.group_id, group.reply, group.auto_recall]), [[456, 'private', 0]]);
    assert.equal((await (await fetch(`${base}/api/users`)).json() as Array<{name:string}>)[0]?.name, '测试用户');
    assert.equal((await (await fetch(`${base}/api/groups`)).json() as Array<{name:string}>)[0]?.name, '测试群');
    assert.equal((await fetch(`${base}/web/styles.css`)).status, 200);
    assert.equal((await fetch(`${base}/web/app.js`)).status, 200);
    const client = new WebSocket(base.replace('http', 'ws') + '/onebot/v11/ws');
    await new Promise<void>((resolve, reject) => client.on('open', resolve).on('error', reject));
    client.on('message', raw => { const request = JSON.parse(raw.toString()) as { echo: string }; client.send(JSON.stringify({ status: 'ok', retcode: 0, data: { online: true }, echo: request.echo })); });
    const result = await (await put('/api/onebot/action', { action: 'get_status', params: {} })).json() as { data: { online: boolean } };
    assert.equal(result.data.online, true);
    client.send(JSON.stringify({ post_type: 'message', message_type: 'group', group_id: 456, group_name: '测试群', user_id: 12345, self_id: 999, sender: { nickname: '测试用户' }, message: [{ type: 'text', data: { text: '/火 查询' } }] }));
    let people: Array<{ qq: number; name: string; actions: number }> = [];
    for (let attempt = 0; attempt < 20; attempt++) {
      people = await (await fetch(`${base}/api/people`)).json() as typeof people;
      if (people.length) break;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.deepEqual(people.map(person => [person.qq, person.name, person.actions]), [[12345, '测试用户', 1]]);
    const actions = await (await fetch(`${base}/api/people/12345/actions`)).json() as Array<{ action: string; detail: string; group_name: string }>;
    assert.equal(actions[0]?.action, 'command'); assert.equal(actions[0]?.detail, '火 查询'); assert.equal(actions[0]?.group_name, '测试群');
    let messageLog: { qq: number; userName: string; groupId: number; groupName: string; content: string } | undefined;
    for (let attempt = 0; attempt < 20; attempt++) {
      const logs = await (await fetch(`${base}/api/logs`)).json() as Array<{ event: string; qq: number; userName: string; groupId: number; groupName: string; content: string }>;
      messageLog = logs.find(entry => entry.event === 'received');
      if (messageLog) break;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.deepEqual([messageLog?.qq, messageLog?.userName, messageLog?.groupId, messageLog?.groupName, messageLog?.content], [12345, '测试用户', 456, '测试群', '/火 查询']);
    const closed = new Promise<void>(resolve => client.on('close', () => resolve()));
    await app.close(); await closed;
  } finally { await rm(root, { recursive: true, force: true }); }
});
