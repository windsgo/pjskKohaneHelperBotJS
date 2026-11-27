import type { OneBotBridge, OneBotEvent } from './onebot/bridge.js';
import type { StateStore } from '../db/store.js';
import type { Logger } from '../observability/logger.js';
import { identity, messageSummary } from './identity.js';

const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const name = (value: unknown): string => typeof value === 'string' ? value.trim() : '';

export class ProfileService {
  private unsubscribe: () => void;
  private groupLookupAt = new Map<number, number>();
  constructor(readonly bridge: OneBotBridge, readonly store: StateStore, readonly logger: Logger) {
    this.unsubscribe = bridge.onEvent(event => this.observe(event));
  }
  close(): void { this.unsubscribe(); }

  observe(event: OneBotEvent): void {
    const qq = Number(event.user_id ?? 0), groupId = Number(event.group_id ?? 0);
    const sender = record(event.sender);
    const userName = name(sender.nickname) || name(sender.card) || name(event.nickname);
    if (qq && userName && this.store.setUserName(qq, userName)) this.logger.info('profiles', 'user_name_changed', `Updated name for QQ ${qq}`, { qq, userName, groupId: groupId || null, groupName: this.store.groupName(groupId) });
    const groupName = name(event.group_name) || name(record(event.group).group_name);
    if (groupId && groupName && this.store.setGroupName(groupId, groupName)) this.logger.info('profiles', 'group_name_changed', `Updated name for group ${groupId}`, { qq: qq || null, userName: qq ? this.store.userName(qq) : null, groupId, groupName });
    if (event.post_type === 'message' && qq && qq !== Number(event.self_id ?? 0)) {
      const content = messageSummary(event);
      this.logger.info('messages', 'received', `收到${groupId ? '群聊' : '私聊'}消息：${content || '[无文本]'}`, { ...identity(this.store, event), content, messageType: event.message_type ?? (groupId ? 'group' : 'private') });
    }
    if (groupId && !groupName && Date.now() - (this.groupLookupAt.get(groupId) ?? 0) > 10 * 60000) {
      this.groupLookupAt.set(groupId, Date.now());
      void this.refreshGroup(groupId).catch(error => this.logger.debug('profiles', 'group_lookup_failed', String(error), { groupId }));
    }
  }

  async refreshUser(qq: number): Promise<string | null> {
    const result = record(await this.bridge.call('get_stranger_info', { user_id: qq, no_cache: true }));
    const value = name(result.nickname) || name(result.nick);
    if (value) this.store.setUserName(qq, value);
    return value || null;
  }
  async refreshGroup(groupId: number): Promise<string | null> {
    const result = record(await this.bridge.call('get_group_info', { group_id: groupId, no_cache: true }));
    const value = name(result.group_name) || name(result.name);
    if (value) this.store.setGroupName(groupId, value);
    this.groupLookupAt.set(groupId, Date.now());
    return value || null;
  }
}
