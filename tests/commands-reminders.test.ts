import { strict as assert } from 'node:assert';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { CommandService } from '../src/bot/commands.js';
import { ReminderService } from '../src/bot/reminders.js';
import type { OneBotBridge, OneBotEvent } from '../src/bot/onebot/bridge.js';
import { StateStore } from '../src/db/store.js';
import { Logger } from '../src/observability/logger.js';

test('commands persist per-user timers and owner-only global settings', async () => {
  const root = await mkdtemp(join(tmpdir(), 'sekai-commands-'));
  const store = new StateStore(join(root, 'state.sqlite3'), { heartbeatGroup: 0, heartbeatMinutes: 5, owners: [123] }), logger = new Logger(join(root, 'logs'), 'error');
  let listener: ((event: OneBotEvent) => void) | undefined;
  const sent: string[] = [];
  const bridge = {
    connected: true,
    onEvent(fn: (event: OneBotEvent) => void) { listener = fn; return () => { listener = undefined; }; },
    async call(action: string, params: Record<string, unknown>) {
      if (action === 'send_group_msg' || action === 'send_private_msg') { sent.push(String(params.message)); return {}; }
      if (action === 'get_status') return { online: true, good: true };
      if (action === 'get_version_info') return { app_version: 'test' };
      throw new Error(action);
    },
  } as OneBotBridge;
  const commands = new CommandService(bridge, store, logger);
  const send = async (qq: number, content: string) => {
    const count = sent.length;
    listener!({ post_type: 'message', message_type: 'group', group_id: 456, user_id: qq, self_id: 999, message: [{ type: 'text', data: { text: content } }] });
    const deadline = Date.now() + 1000;
    while (sent.length === count && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 5));
    assert(sent.length > count, `No reply for ${content}`);
    return sent.at(-1)!;
  };
  try {
    assert.match(await send(123, '/火'), /【体力提醒帮助】/);
    assert.match(await send(123, '/khn 火 记录'), /参数错误：用法/);
    assert.match(await send(123, '/火 不存在'), /参数错误：体力指令无法识别/);
    assert.match(await send(123, '/转换器'), /【转换器计时帮助】/);
    assert.match(await send(123, '/khn 转换器 -time'), /参数错误：用法/);
    assert.match(await send(123, '/khn 火 最大值 50'), /上限 50/);
    assert.match(await send(123, '火 记录 23 12'), /23\/50/);
    assert.match(await send(123, '转换器 -time 22'), /22 小时/);
    assert.match(await send(123, '火 记录 -cur 23 -min 12:34'), /23\/50/);
    const nextIn = store.listUsers().find(item => item.qq === 123)!.nextAt! - Math.floor(Date.now() / 1000);
    assert(nextIn >= 753 && nextIn <= 755);
    assert.match(await send(123, '转换器 -计时 21:59:08'), /21 小时 59 分钟 8 秒/);
    const converterIn = store.listUsers().find(item => item.qq === 123)!.converterDueAt! - Math.floor(Date.now() / 1000);
    assert(converterIn >= 79147 && converterIn <= 79149);
    assert.match(await send(123, '转换器 21:59'), /21 小时 59 分钟/);
    assert.match(await send(123, '火 记录 23 12:60'), /参数错误/);
    assert.match(await send(123, '转换器 21:60'), /参数错误/);
    assert.match(await send(123, '火 查询'), /23\/50/);
    assert.match(await send(321, '烤森群抓包解析 关闭'), /只有指定管理 QQ/);
    assert(store.globalEnabled('group_decode'));
    assert.match(await send(123, '烤森群抓包解析 关闭'), /关闭/);
    assert(!store.globalEnabled('group_decode'));
    store.setGlobalConfig({ heartbeatGroup: 456, heartbeatMinutes: 10, owners: [123] });
    assert.match(await send(123, '烤森群抓包解析 开启'), /开启/);
    assert(store.globalEnabled('group_decode'));
    assert.match(await send(123, '烤森解析回复模式 私聊'), /私聊/);
    assert.equal(store.groupSettings(456).reply, 'private');
    assert.match(await send(123, '状态'), /khn_bot v1\.0\.0[\s\S]*Bot 运行时间：[\s\S]*版本：test[\s\S]*平台：[\s\S]*连续连接：[\s\S]*在线：是/);
    const reminders = new ReminderService(bridge, store, logger);
    await reminders.heartbeat();
    assert(sent.some(message => /OneBot 在线报告[\s\S]*khn_bot v1\.0\.0[\s\S]*Bot 运行：[\s\S]*连续连接：/.test(message)));
    store.saveConverter(321, 0.01, 456);
    await reminders.tick();
    assert(sent.some(message => message.includes('转换器提醒')));
    assert.equal(store.dueConverter().find(item => item.qq === 321), undefined);
    assert(store.listPersonActions(123).some(item => item.action === 'command' && item.detail === '火 查询'));
    assert(!store.listPersonActions(123).some(item => item.detail === '火 不存在'));
    assert(store.listPersonActions(321).some(item => item.action === 'converter_reminder'));
  } finally { commands.close(); store.close(); logger.close(); await rm(root, { recursive: true, force: true }); }
});
