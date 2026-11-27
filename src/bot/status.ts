import { arch, platform } from 'node:os';
import { BOT_VERSION, botUptimeSeconds } from './runtime.js';

const known: Array<[string, string]> = [['napcat', 'NapCat'], ['openqq', 'OpenQQ'], ['lagrange', 'Lagrange.Core'], ['llonebot', 'LLOneBot'], ['shamrock', 'Shamrock'], ['go-cqhttp', 'go-cqhttp']];
const value = (record: Record<string, unknown>, key: string): string => record[key] == null ? '' : String(record[key]).trim();
const flag = (item: unknown) => item === true ? '是' : item === false ? '否' : '未知';
export function duration(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  const days = Math.floor(whole / 86400), hours = Math.floor(whole % 86400 / 3600), minutes = Math.floor(whole % 3600 / 60);
  return `${days ? `${days}天 ` : ''}${hours}小时 ${minutes}分钟`;
}
export function statusText(status: Record<string, unknown>, version: Record<string, unknown>, connectedSeconds: number, userAgent = '', botSeconds = botUptimeSeconds()): string {
  const hints = ['app_name', 'app', 'impl', 'implementation', 'name'].map(key => value(version, key)).join(' ') + ' ' + value(status, 'app_name') + ' ' + userAgent;
  const name = known.find(([key]) => hints.toLowerCase().includes(key))?.[1] || value(version, 'app_name') || value(version, 'app') || value(version, 'impl') || 'OneBot v11';
  const versionNumber = value(version, `${name.toLowerCase()}_version`) || value(version, 'app_version') || value(version, 'napcat_version') || value(version, 'version') || '未知';
  const protocol = value(version, 'protocol_version') || value(status, 'protocol_version');
  const remotePlatform = value(version, 'platform') || value(status, 'platform');
  const remoteArch = value(version, 'arch') || value(version, 'architecture') || value(status, 'arch');
  const platformLine = remotePlatform ? `平台：${remotePlatform}${remoteArch ? ` (${remoteArch})` : ''}` : `Bot 平台：${platform()} (${arch()})`;
  const uptime = status.uptime ?? status.run_time;
  const uptimeLine = typeof uptime === 'number' && Number.isFinite(uptime) && uptime >= 0 ? `${name} 运行时间：${duration(uptime)}` : `Bot 与 ${name} 连续连接：${duration(connectedSeconds)}`;
  return `khn_bot v${BOT_VERSION}\nBot 运行时间：${duration(botSeconds)}\n${name} 信息${protocol ? `（协议 ${protocol}）` : ''}\n版本：${versionNumber}\n${platformLine}\n${uptimeLine}\n在线：${flag(status.online)}｜运行正常：${flag(status.good)}`;
}
