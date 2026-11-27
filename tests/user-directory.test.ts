import { strict as assert } from 'node:assert';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { StateStore } from '../src/db/store.js';

test('user first-seen survives restart and last interaction excludes bot reminders', async () => {
  const root = await mkdtemp(join(tmpdir(), 'sekai-user-directory-'));
  const path = join(root, 'state.sqlite3');
  try {
    let store = new StateStore(path);
    store.saveStamina(123, 50, null, null, null, 1000);
    store.addPersonAction(123, null, 'command', '火 查询', null, 1100);
    store.addPersonAction(123, null, 'converter_reminder', '转换器提醒', null, 1200);
    store.saveConverter(123, 2, null, 2000);
    assert.equal(store.listUsers()[0]?.firstSeenAt, 1000);
    assert.equal(store.listUsers()[0]?.lastInteractionAt, 1100);
    store.close();
    store = new StateStore(path);
    assert.equal(store.listUsers()[0]?.firstSeenAt, 1000);
    assert.equal(store.listUsers()[0]?.lastInteractionAt, 1100);
    store.close();

    const db = new DatabaseSync(path);
    db.prepare('INSERT INTO user_profiles(qq,name,updated_at) VALUES(?,?,?)').run(456, '旧用户', 1500);
    db.prepare('INSERT INTO jobs(id,state,filename,qq,created_at,updated_at) VALUES(?,?,?,?,?,?)').run('legacy-job', 'completed', 'old.bin', 456, 1400, 1450);
    db.close();
    store = new StateStore(path);
    const legacy = store.listUsers().find(user => user.qq === 456);
    assert.equal(legacy?.firstSeenAt, 1400);
    assert.equal(legacy?.lastInteractionAt, null);
    store.close();
  } finally { await rm(root, { recursive: true, force: true }); }
});
