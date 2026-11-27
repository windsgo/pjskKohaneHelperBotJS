import type { OneBotBridge, OneBotEvent } from './onebot/bridge.js';
import type { StateStore } from '../db/store.js';
import type { Logger } from '../observability/logger.js';
import { statusText } from './status.js';
import { identity } from './identity.js';

const normal = (event: OneBotEvent): string => {
  const message = event.message ?? event.raw_message;
  const raw = typeof message === 'string' ? message.replace(/\[CQ:[^\]]*\]/g, '')
    : Array.isArray(message) ? message.filter(item => item?.type === 'text').map(item => String(item.data?.text ?? '')).join('') : '';
  return raw.trim().replace(/^[\/\\]khn(?:\s+|$)/i, '').replace(/^[\/\\]/, '').trim();
};
const help = `【MySekai Bot 帮助】
1. 烤森抓包：上传名称以 [数字] response_mkcn 开头的文件。
2. 体力：火 最大值 50；火 记录 23 12；火 查询。
3. 转换器：转换器 -time 22；转换器 查询。
4. 群设置：烤森解析回复模式 群组/私聊；自动撤回用户烤森抓包消息 开启/关闭。
5. 全局设置：烤森群抓包解析 开启/关闭/查询；定时在线报告 开启/关闭/查询（修改仅管理员 QQ）。
6. 状态：状态。每项后加 help 查看用法。
抓包教程：https://upload.sakura-bot.cn/about`;
const int = (value: string | undefined) => value && /^\d+$/.test(value) ? Number(value) : NaN;
const staminaMinutes = (value: string): number => {
  if (/^\d+$/.test(value)) return Number(value);
  const match = /^(\d{1,2}):([0-5]\d)$/.exec(value);
  return match ? Number(match[1]) + Number(match[2]) / 60 : NaN;
};
const converterHours = (value: string): number => {
  if (/^\d+(?:\.\d+)?$/.test(value)) return Number(value);
  const match = /^(\d+):([0-5]\d)(?::([0-5]\d))?$/.exec(value);
  return match ? Number(match[1]) + Number(match[2]) / 60 + Number(match[3] ?? 0) / 3600 : NaN;
};
const toggle = (value: string) => value === '开启' ? true : value === '关闭' ? false : null;
const time = (epoch: number, seconds = false) => new Date(epoch * 1000).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', ...(seconds ? { second: '2-digit' } : {}), hour12: false });
const footer = '命令前缀 /、\\ 可以省略；也可写 /khn。';
const staminaHelp = `【体力提醒帮助】\n1. 设置体力上限\n  火 最大值 50\n  火 最大值 -v 50\n\n2. 记录当前体力\n  火 记录 -cur 23 -min 12\n  火 记录 23 12:34\n  -min 表示距下一点体力恢复的时间，可写分钟数或 分钟:秒（大于 0 且不超过 30 分钟）。\n\n3. 查询\n  火 查询\n\n4. 提醒规则\n  每 30 分钟恢复 1 点；满体力前半小时和满时各提醒一次；Bot 关闭期间时间照常流逝。\n\n5. 发送方式\n  优先私聊；群聊记录若私聊失败，会在原群 @ 你。\n\n${footer}`;
const converterHelp = `【转换器计时帮助】\n1. 设置完成时间\n  转换器 -time 22\n  转换器 -计时 21:59\n  转换器 21:59:08\n  可写小时数、小时:分钟或小时:分钟:秒；再次设置会覆盖上次时间。\n\n2. 查询\n  转换器 查询\n\n3. 提醒规则\n  完成前半小时和完成时各提醒一次；Bot 关闭期间时间照常流逝。\n\n4. 发送方式\n  优先私聊；群聊记录若私聊失败，会在原群 @ 你。\n\n${footer}`;

export class CommandService {
  private unsubscribe: () => void;
  constructor(readonly bridge: OneBotBridge, readonly store: StateStore, readonly logger: Logger) {
    this.unsubscribe = bridge.onEvent(event => { if (event.post_type === 'message') void this.handle(event); });
  }
  close(): void { this.unsubscribe(); }
  private async send(event: OneBotEvent, message: string): Promise<void> {
    if (event.group_id) await this.bridge.call('send_group_msg', { group_id: Number(event.group_id), message });
    else await this.bridge.call('send_private_msg', { user_id: Number(event.user_id), message });
  }
  private async handle(event: OneBotEvent): Promise<void> {
    const command = normal(event), qq = Number(event.user_id ?? 0), groupId = event.group_id ? Number(event.group_id) : null;
    if (!command || !qq || qq === Number(event.self_id ?? 0)) return;
    let answer: string | null = null;
    try {
      if (/^(?:-?help|帮助)$/i.test(command)) answer = help;
      else if (/^火(?:\s+(?:-?help|帮助))?$/i.test(command)) answer = staminaHelp;
      else if (command === '火 查询') {
        const user = this.store.listUsers().find(item => item.qq === qq);
        if (!user?.capacity) answer = '尚未设置体力上限。请发送 火 最大值 50。';
        else if (!user.fullAt) answer = `体力上限：${user.capacity}；暂无有效记录。请发送 火 记录 -cur 23 -min 12。`;
        else { const left = Math.max(0, user.fullAt - Math.floor(Date.now() / 1000)); answer = `体力：约 ${user.estimated}/${user.capacity}；预计 ${time(user.fullAt)} 回满。` + (left ? ` 距回满约 ${Math.floor(left / 3600)}小时${Math.floor(left % 3600 / 60)}分钟。` : ' 已到满体力时间。'); }
      }
      else if (/^火\s+最大值(?:\s|$)/.test(command)) {
        const match = /^火\s+最大值\s+(?:-v\s+)?(\d+)$/.exec(command);
        if (!match) answer = '参数错误：用法：火 最大值 50（也可以写 火 最大值 -v 50）\n\n' + staminaHelp;
        else { this.store.saveStamina(qq, int(match[1]), null, null, groupId); answer = `已设置体力上限 ${match[1]}。请再发送 火 记录 -cur 23 -min 12。`; }
      }
      else if (/^火\s+记录(?:\s|$)/.test(command)) {
        const match = /^火\s+记录\s+(?:-cur\s+)?(\d+)\s+(?:-min\s+)?(\S+)$/.exec(command);
        const minutes = match ? staminaMinutes(match[2]!) : NaN;
        if (!match || !Number.isFinite(minutes) || minutes <= 0 || minutes > 30) answer = '参数错误：用法：火 记录 -cur 23 -min 12（或 火 记录 23 12:34）。\n\n' + staminaHelp;
        else {
          const capacity = this.store.listUsers().find(item => item.qq === qq)?.capacity;
          if (!capacity) answer = '请先设置上限：火 最大值 50（或 火 最大值 -v 50）；再用 火 记录 -cur 23 -min 12。';
          else {
            this.store.saveStamina(qq, capacity, int(match[1]), minutes, groupId);
            const row = this.store.listUsers().find(item => item.qq === qq)!;
            answer = `已记录 ${match[1]}/${capacity}；预计 ${time(row.fullAt!, match[2]!.includes(':'))} 回满。` + (Number(match[1]) === capacity ? ' 已满体力，无需提醒。' : ' 届时和提前半小时各提醒一次。');
          }
        }
      }
      else if (/^火(?:\s|$)/.test(command)) answer = '参数错误：体力指令无法识别。\n\n' + staminaHelp;
      else if (/^转换器(?:\s+(?:-?help|帮助))?$/i.test(command)) answer = converterHelp;
      else if (command === '转换器 查询') {
        const user = this.store.listUsers().find(item => item.qq === qq);
        if (!user?.converterDueAt || Math.floor(Date.now() / 1000) - user.converterDueAt > 6 * 3600) answer = '暂无有效转换器计时。请发送 转换器 -time 22。';
        else { const left = Math.max(0, user.converterDueAt - Math.floor(Date.now() / 1000)); answer = `转换器预计 ${time(user.converterDueAt)} 完成。` + (left ? ` 还剩约 ${Math.floor(left / 3600)}小时${Math.floor(left % 3600 / 60)}分钟。` : ' 已到时间。'); }
      }
      else if (/^转换器(?:\s|$)/.test(command)) {
        const match = /^转换器\s+(?:(?:-time|-计时)\s+)?(\S+)$/i.exec(command);
        const hours = match ? converterHours(match[1]!) : NaN;
        if (!match || !Number.isFinite(hours) || Math.round(hours * 3600) < 1 || hours > 24 * 30) answer = '参数错误：用法：转换器 (-计时/-time) 22、21:59 或 21:59:08。\n\n' + converterHelp;
        else { this.store.saveConverter(qq, hours, groupId); const due = this.store.listUsers().find(item => item.qq === qq)!.converterDueAt!; const duration = match[1]!.includes(':') ? match[1]!.split(':').map((part, index) => `${Number(part)}${[' 小时', ' 分钟', ' 秒'][index]}`).join(' ') : `${match[1]} 小时`; answer = `转换器已记录：约 ${duration}后完成（${time(due, match[1]!.split(':').length === 3)}）。完成前半小时和完成时各提醒一次。`; }
      }
      else if (command === '状态') {
        try {
          const status = await this.bridge.call<Record<string, unknown>>('get_status');
          let version: Record<string, unknown> = {};
          try { version = await this.bridge.call('get_version_info'); } catch { /* optional API */ }
          answer = statusText(status && typeof status === 'object' ? status : {}, version && typeof version === 'object' ? version : {}, this.bridge.connectedSeconds, this.bridge.clientUserAgent);
        } catch { answer = 'OneBot v11 状态查询失败，请查看 Bot 与协议端的连接日志。'; }
      }
      else if (/^状态\s+(?:-?help|帮助)$/i.test(command)) answer = `【状态帮助】\n  状态        查询协议端名称、版本、在线状态\n  状态 help   显示本帮助\n\n${footer}`;
      else if (command.startsWith('状态 ')) answer = `参数错误：状态不接受参数。\n\n【状态帮助】\n  状态        查询协议端名称、版本、在线状态\n  状态 help   显示本帮助\n\n${footer}`;
      else if (/^(烤森群抓包解析|定时在线报告|烤森解析回复模式|自动撤回用户烤森抓包消息)\s+(?:-?help|帮助)$/i.test(command)) {
        const name = command.split(/\s+/)[0];
        if (name === '烤森群抓包解析') answer = `【烤森群抓包解析帮助】\n  烤森群抓包解析 开启|关闭|查询\n  只有指定管理 QQ 可以修改全局开关；所有人可查询。\n  关闭后不再接收群聊抓包文件，已排队但尚未开始的任务会跳过。\n\n${footer}`;
        else if (name === '定时在线报告') answer = `【定时在线报告帮助】\n  定时在线报告 开启|关闭|查询（当前：${this.store.globalEnabled('heartbeat_enabled')?'开启':'关闭'}）\n  只有指定管理 QQ 可以修改全局开关；所有人可查询。\n  关闭后不再向上报群发送定期在线报告，Bot 仍保持连接。\n\n${footer}`;
        else if (name === '烤森解析回复模式') answer = `【烤森解析回复模式帮助】\n  烤森解析回复模式 群组|私聊|查询（当前：${groupId&&this.store.groupSettings(groupId).reply==='private'?'私聊上传者':'群组'}）\n  群组：五张图发到群里\n  私聊：五张图私聊发给上传者\n\n${footer}`;
        else answer = `【自动撤回用户烤森抓包消息帮助】\n  自动撤回用户烤森抓包消息 开启|关闭|查询（当前：${groupId&&this.store.groupSettings(groupId).autoRecall?'开启':'关闭'}）\n  仅在机器人有群管理权限时生效。\n\n${footer}`;
      }
      else if (/^(烤森群抓包解析|定时在线报告)(?:\s+|$)/.test(command)) {
        const match = /^(烤森群抓包解析|定时在线报告)\s+(开启|关闭|查询)$/.exec(command);
        const target = command.startsWith('烤森群抓包解析') ? '烤森群抓包解析' : '定时在线报告';
        if (!match) answer = command === target ? `【${target}帮助】\n  ${target} 开启|关闭|查询\n  只有指定管理 QQ 可以修改；所有人可查询。\n\n${footer}` : `参数错误：${target}只接受 开启/关闭/查询。\n\n${target} 开启|关闭|查询`;
        else {
          const key = match[1] === '烤森群抓包解析' ? 'group_decode' : 'heartbeat_enabled';
          if (match[2] !== '查询' && !this.store.isOwner(qq)) answer = `只有指定管理 QQ 可以修改全局${match[1]}设置。`;
          else { if (match[2] !== '查询') this.store.setGlobalEnabled(key, toggle(match[2]!)!); answer = `全局${match[1]}${match[2] === '查询'?'：':'已'}${this.store.globalEnabled(key) ? '开启' : '关闭'}。`; }
        }
      }
      else if (/^(烤森解析回复模式|自动撤回用户烤森抓包消息)(?:\s+|$)/.test(command)) {
        if (!groupId) answer = '请在群聊中设置/查询此项。';
        else if (command.startsWith('烤森解析回复模式')) {
          const value = command.slice('烤森解析回复模式'.length).trim();
          if (!value) answer = `【烤森解析回复模式帮助】\n  烤森解析回复模式 群组|私聊|查询（当前：${this.store.groupSettings(groupId).reply === 'private' ? '私聊上传者' : '群组'}）\n  群组：五张图发到群里\n  私聊：五张图私聊发给上传者\n\n${footer}`;
          if (value === '群组' || value === '私聊') this.store.setGroupReply(groupId, value === '群组' ? 'group' : 'private');
          else if (value && value !== '查询') answer = '参数错误：烤森解析回复模式只接受 群组/私聊/查询。\n\n' + `烤森解析回复模式 群组|私聊|查询`;
          answer ??= `本群烤森解析回复模式${value === '查询'?'：':'已改为'}${this.store.groupSettings(groupId).reply === 'group' ? '群组' : '私聊上传者'}。`;
        } else {
          const value = command.slice('自动撤回用户烤森抓包消息'.length).trim();
          if (!value) answer = `【自动撤回用户烤森抓包消息帮助】\n  自动撤回用户烤森抓包消息 开启|关闭|查询（当前：${this.store.groupSettings(groupId).autoRecall ? '开启' : '关闭'}）\n  仅在机器人有群管理权限时生效。\n\n${footer}`;
          if (toggle(value) !== null) this.store.setGroupRecall(groupId, toggle(value)!);
          else if (value && value !== '查询') answer = '参数错误：自动撤回只接受 开启/关闭/查询。\n\n自动撤回用户烤森抓包消息 开启|关闭|查询';
          answer ??= `本群自动撤回用户烤森抓包消息${value === '查询'?'：':'已'}${this.store.groupSettings(groupId).autoRecall ? '开启' : '关闭'}。`;
        }
      }
      if (answer) {
        const fields = identity(this.store, event);
        this.logger.info('commands', 'handled', `处理指令：${command}`, { ...fields, content: command, reply: answer.slice(0, 500) });
        if (!/^(参数错误|只有指定管理|请在群聊中)/.test(answer)) this.store.addPersonAction(qq, groupId, 'command', command);
        await this.send(event, answer);
      }
    } catch (error) {
      this.logger.warn('commands', 'failed', error instanceof Error ? error.message : String(error), { ...identity(this.store, event), command });
      if (answer === null) await this.send(event, '参数无效，请发送 help 查看用法。').catch(() => {});
    }
  }
}
