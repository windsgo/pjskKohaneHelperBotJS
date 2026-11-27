import type { OneBotBridge } from './onebot/bridge.js';
import type { StateStore } from '../db/store.js';
import type { Logger } from '../observability/logger.js';
import { BOT_VERSION, botUptimeSeconds } from './runtime.js';
import { duration } from './status.js';

export class ReminderService {
  private timer?: NodeJS.Timeout;
  private heartbeatTimer?: NodeJS.Timeout;
  private running = false;
  constructor(readonly bridge: OneBotBridge, readonly store: StateStore, readonly logger: Logger) {}

  start(): void {
    this.timer = setInterval(() => { void this.tick(); }, 30000);
    void this.tick();
    this.scheduleHeartbeat();
  }
  scheduleHeartbeat(): void {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = setInterval(() => { void this.heartbeat(); }, this.store.globalConfig().heartbeatMinutes * 60000);
  }
  stop(): void { if (this.timer) clearInterval(this.timer); if (this.heartbeatTimer) clearInterval(this.heartbeatTimer); }

  async tick(): Promise<void> {
    if (this.running || !this.bridge.connected) return;
    this.running = true;
    try {
      for (const item of this.store.dueStamina()) {
        const message = item.phase === 'half' ? `体力提醒：你的体力将在约半小时后达到 ${item.capacity}，记得使用。` : `体力提醒：你的体力已达到上限 ${item.capacity}，记得使用。`;
        if (await this.deliver(item.qq, item.groupId, message)) { this.store.markStamina(item.qq, item.phase); this.store.addPersonAction(item.qq, item.groupId, 'stamina_reminder', message); }
      }
      for (const item of this.store.dueConverter()) {
        const message = item.phase === 'half' ? '转换器提醒：距离完成约半小时。' : '转换器提醒：转换器已到完成时间。';
        if (await this.deliver(item.qq, item.groupId, message)) { this.store.markConverter(item.qq, item.phase); this.store.addPersonAction(item.qq, item.groupId, 'converter_reminder', message); }
      }
    } catch (error) { this.logger.error('reminders', 'tick_failed', error instanceof Error ? error.message : String(error)); }
    finally { this.running = false; }
  }

  private async deliver(qq: number, groupId: number | null, message: string): Promise<boolean> {
    const fields = { qq, userName: this.store.userName(qq), groupId, groupName: this.store.groupName(groupId) };
    try { await this.bridge.call('send_private_msg', { user_id: qq, message }); this.logger.info('reminders', 'delivered', `私聊提醒已发送：${message}`, { ...fields, delivery: 'private' }); return true; }
    catch (error) {
      if (!groupId) { this.logger.warn('reminders', 'private_failed', `私聊提醒失败：${message}`, { ...fields, error: String(error) }); return false; }
      try { await this.bridge.call('send_group_msg', { group_id: groupId, message: `[CQ:at,qq=${qq}] ${message}` }); this.logger.info('reminders', 'delivered', `群聊提醒已发送：${message}`, { ...fields, delivery: 'group' }); return true; }
      catch (fallback) { this.logger.warn('reminders', 'delivery_failed', `提醒发送失败：${message}`, { ...fields, error: String(fallback) }); return false; }
    }
  }

  async heartbeat(): Promise<void> {
    const groupId = this.store.globalConfig().heartbeatGroup;
    if (!this.bridge.connected || !this.store.globalEnabled('heartbeat_enabled') || !groupId) return;
    try {
      const status = await this.bridge.call<Record<string, unknown>>('get_status');
      const flag = (value: unknown) => value === true ? '是' : value === false ? '否' : '未知';
      const protocolUptime = typeof status.uptime === 'number' && Number.isFinite(status.uptime) && status.uptime >= 0 ? `｜协议端运行：${duration(status.uptime)}` : '';
      await this.bridge.call('send_group_msg', { group_id: groupId, message: `OneBot 在线报告\nkhn_bot v${BOT_VERSION}｜Bot 运行：${duration(botUptimeSeconds())}｜连续连接：${duration(this.bridge.connectedSeconds)}${protocolUptime}\n在线：${flag(status.online)}｜运行正常：${flag(status.good)}` });
      this.logger.info('heartbeat', 'sent', '定时在线报告已发送', { groupId, groupName: this.store.groupName(groupId) });
    } catch (error) { this.logger.warn('heartbeat', 'failed', error instanceof Error ? error.message : String(error), { groupId, groupName: this.store.groupName(groupId) }); }
  }
}
