import type { OneBotEvent } from './onebot/bridge.js';
import type { StateStore } from '../db/store.js';

const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const name = (value: unknown): string => typeof value === 'string' ? value.trim() : '';
export function identity(store: StateStore, event: OneBotEvent): { qq: number; userName: string | null; groupId: number | null; groupName: string | null } {
  const qq = Number(event.user_id ?? 0), groupId = event.group_id ? Number(event.group_id) : null;
  const sender = record(event.sender);
  return {
    qq,
    userName: name(sender.card) || name(sender.nickname) || name(event.nickname) || store.userName(qq),
    groupId,
    groupName: name(event.group_name) || name(record(event.group).group_name) || store.groupName(groupId),
  };
}
export function messageSummary(event: OneBotEvent): string {
  const message = event.message ?? event.raw_message;
  if (typeof message === 'string') return message.replace(/\[CQ:at,qq=\d+[^\]]*\]/g, '@').replace(/\[CQ:file,([^\]]*)\]/g, '[文件]').slice(0, 500);
  if (Array.isArray(message)) return message.map(part => {
    const item = record(part), data = record(item.data);
    if (item.type === 'text') return String(data.text ?? '');
    if (item.type === 'file') return `[文件：${name(data.name) || name(data.file_name) || '未提供文件名'}]`;
    if (item.type === 'at') return `@${String(data.qq ?? '')}`;
    return `[${String(item.type ?? '消息')}]`;
  }).join('').slice(0, 500);
  return '';
}
