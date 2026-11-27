import { randomUUID } from 'node:crypto';
import { copyFile, mkdir, stat, writeFile } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';
import { decodeFile } from '../core/decode/index.js';
import { buildReportModel } from '../core/report/model.js';
import { renderReport } from '../core/report/render.js';
import type { OneBotBridge, OneBotEvent } from './onebot/bridge.js';
import type { StateStore } from '../db/store.js';
import type { Logger } from '../observability/logger.js';
import { identity } from './identity.js';

interface FileInfo { name: string; id: string; file?: string; fileId?: string; url?: string; path?: string; base64?: string; busid?: number; size?: number; messageId?: number }
interface Task { id: string; event: OneBotEvent; file: FileInfo; groupId: number | null; userId: number }
const NAME = /^\[\d+\]\s*response_mkcn/i;
const asRecord = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const text = (value: unknown) => typeof value === 'string' ? value : '';
const fileInfo = (value: unknown): FileInfo | null => {
  const data = asRecord(value);
  const name = text(data.name ?? data.file_name ?? data.filename ?? data.file);
  if (!NAME.test(name)) return null;
  return { name, id: text(data.id ?? data.file_id ?? data.file ?? name), file: text(data.file), fileId: text(data.file_id), url: text(data.url), path: text(data.path), base64: text(data.base64), busid: Number(data.busid ?? 102), size: Number(data.size ?? data.file_size ?? 0) };
};

export function uploadedFiles(event: OneBotEvent): FileInfo[] {
  const files: FileInfo[] = [];
  if (event.post_type === 'notice' && ['group_upload', 'offline_file', 'friend_upload', 'private_upload'].includes(text(event.notice_type))) {
    const file = fileInfo(event.file); if (file) files.push(file);
  }
  if (event.post_type === 'message') {
    if (Array.isArray(event.message)) for (const segment of event.message) {
      const value = asRecord(segment);
      if (value.type === 'file') { const file = fileInfo(value.data); if (file) files.push(file); }
    }
    if (typeof event.message === 'string') {
      const re = /\[CQ:file,([^\]]*)\]/g;
      for (const match of event.message.matchAll(re)) {
        const fields = Object.fromEntries(match[1]!.split(',').filter(part => part.includes('=')).map(part => part.split(/=(.*)/s).slice(0, 2)));
        for (const key of Object.keys(fields)) fields[key] = fields[key]!.replace(/&#44;/g, ',').replace(/&#91;/g, '[').replace(/&#93;/g, ']').replace(/&amp;/g, '&');
        const file = fileInfo(fields); if (file) files.push(file);
      }
    }
  }
  return files.map(file => ({ ...file, messageId: Number(event.message_id ?? 0) || undefined }));
}

export class JobProcessor {
  private queue: Task[] = [];
  private busy = false;
  private closing = false;
  private drainTask?: Promise<void>;
  private abort = new AbortController();
  private recent = new Map<string, { time: number; task: Task }>();
  private unsubscribe: () => void;
  constructor(readonly root: string, readonly bridge: OneBotBridge, readonly store: StateStore, readonly logger: Logger, readonly maxMb = 20, readonly assetsRoot = root) {
    this.unsubscribe = bridge.onEvent(event => this.accept(event));
  }
  get queueLength(): number { return this.queue.length + Number(this.busy); }
  requestStop(): void {
    this.closing = true;
    this.unsubscribe();
    this.abort.abort();
    for (const task of this.queue) this.store.updateJob(task.id, 'failed', 'Service stopped before processing');
    this.queue.length = 0;
  }
  async waitStopped(): Promise<void> { await this.drainTask; }
  async close(): Promise<void> { this.requestStop(); await this.waitStopped(); }

  private accept(event: OneBotEvent): void {
    if (this.closing) return;
    const groupId = event.group_id ? Number(event.group_id) : null;
    const userId = Number(event.user_id ?? 0);
    if (!userId || userId === Number(event.self_id ?? 0)) return;
    for (const file of uploadedFiles(event)) {
      if (groupId && !this.store.globalEnabled('group_decode')) { this.logger.info('jobs', 'group_decode_disabled', `忽略抓包文件：${file.name}`, { ...identity(this.store, event), filename: file.name }); continue; }
      const duplicateKey = `${groupId ?? 'private'}:${userId}:${file.name}`;
      const now = Date.now();
      for (const [key, entry] of this.recent) if (now - entry.time > 10000) this.recent.delete(key);
      const prior = this.recent.get(duplicateKey);
      if (prior) {
        if (file.messageId && !prior.task.file.messageId) prior.task.file.messageId = file.messageId;
        this.logger.debug('jobs', 'duplicate_upload', `跳过重复上传：${file.name}`, { ...identity(this.store, event), filename: file.name });
        continue;
      }
      if (this.queueLength >= 10) { this.logger.warn('jobs', 'queue_full', `队列已满，忽略：${file.name}`, { ...identity(this.store, event), filename: file.name }); continue; }
      const id = randomUUID().replace(/-/g, '');
      this.store.createJob(id, file.name, userId, groupId);
      const task = { id, event, file, groupId, userId };
      this.recent.set(duplicateKey, { time: now, task });
      this.queue.push(task);
      this.logger.info('jobs', 'queued', `已加入解析队列：${file.name}`, { ...identity(this.store, event), jobId: id, filename: file.name });
      this.store.addPersonAction(userId, groupId, 'job_queued', file.name, id);
      void this.send(event, '已收到烤森抓包文件，正在解析，请稍候。').catch(error => this.logger.warn('jobs', 'ack_failed', String(error), { ...identity(this.store, event), jobId: id }));
      if (!this.drainTask) this.drainTask = this.drain().finally(() => { this.drainTask = undefined; });
    }
  }

  private async drain(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      while (this.queue.length && !this.closing) {
        const task = this.queue.shift()!;
        if (task.groupId && !this.store.globalEnabled('group_decode')) { this.store.updateJob(task.id, 'failed', 'Group decoding disabled before processing'); continue; }
        try { await this.process(task); }
        catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          this.store.updateJob(task.id, 'failed', this.closing ? 'Service stopped during processing' : message);
          this.logger.error('jobs', 'failed', `解析任务 ${task.id.slice(0, 8)} 失败：${message}`, { ...identity(this.store, task.event), jobId: task.id, filename: task.file.name });
          this.store.addPersonAction(task.userId, task.groupId, 'job_failed', `${task.file.name}：${message}`, task.id);
          try { if (!this.closing) await this.send(task.event, `烤森解析失败：${message.includes('download') || message.includes('file URL') ? '无法取得文件下载地址' : '请检查文件或联系管理员'}。任务：${task.id.slice(0, 8)}`); }
          catch (replyError) { this.logger.warn('jobs', 'failure_reply_failed', String(replyError), { ...identity(this.store, task.event), jobId: task.id }); }
        }
      }
    } finally { this.busy = false; }
  }

  private async send(event: OneBotEvent, message: unknown): Promise<void> {
    if (event.group_id) await this.bridge.call('send_group_msg', { group_id: Number(event.group_id), message });
    else await this.bridge.call('send_private_msg', { user_id: Number(event.user_id), message });
  }

  private async process(task: Task): Promise<void> {
    const dir = join(this.root, 'private/runtime/jobs', task.id);
    await mkdir(dir, { recursive: true });
    const sender = identity(this.store, task.event);
    await writeFile(join(dir, 'source.json'), JSON.stringify({ name: task.file.name, qq: task.userId, senderName: sender.userName, groupId: task.groupId, receivedAt: new Date().toISOString() }, null, 2));
    this.store.updateJob(task.id, 'downloading');
    const input = join(dir, 'input.bin');
    await this.obtainFile(task, input);
    if (this.closing) throw new Error('Service stopping');
    this.store.updateJob(task.id, 'decoding');
    const decoded = await decodeFile(input);
    const model = buildReportModel(decoded.data, this.assetsRoot);
    this.store.updateJob(task.id, 'rendering');
    const output = join(dir, 'result');
    const rendered = await renderReport(model, this.assetsRoot, output, { mode: '1+4', format: 'png', source: { senderQq: task.userId, senderName: sender.userName ?? undefined, filename: task.file.name } });
    if (this.closing) throw new Error('Service stopping');
    this.store.updateJob(task.id, 'sending');
    const segments = rendered.outputs.map(name => ({ type: 'image', data: { file: resolve(output, name) } }));
    const privateReply = !task.groupId || this.store.groupSettings(task.groupId).reply === 'private';
    if (privateReply) for (const segment of segments) await this.bridge.call('send_private_msg', { user_id: task.userId, message: [segment] });
    else await this.bridge.call('send_group_msg', { group_id: task.groupId, message: segments });
    this.store.updateJob(task.id, 'completed');
    this.logger.info('jobs', 'completed', `解析任务 ${task.id.slice(0, 8)} 完成`, { ...identity(this.store, task.event), jobId: task.id, filename: task.file.name });
    this.store.addPersonAction(task.userId, task.groupId, 'job_completed', task.file.name, task.id);
    if (task.groupId) await this.recall(task).catch(error => this.logger.warn('jobs', 'recall_failed', String(error), { ...identity(this.store, task.event), jobId: task.id }));
  }

  private async obtainFile(task: Task, target: string): Promise<void> {
    const limit = this.maxMb * 1024 * 1024;
    if (task.file.size && task.file.size > limit) throw new Error('File exceeds size limit');
    const local = task.file.path;
    if (local && isAbsolute(local)) {
      const info = await stat(local);
      if (info.size > 0 && info.size <= limit) { await copyFile(local, target); return; }
    }
    const errors: string[] = [];
    const candidates: Array<[string, Record<string, unknown>]> = [];
    const fid = task.file.fileId || task.file.id;
    if (task.groupId) {
      const base = { group_id: task.groupId, file_id: fid, busid: task.file.busid ?? 102 };
      candidates.push(['get_group_file_url', base]);
      if (task.file.file && task.file.file !== fid) candidates.push(['get_group_file_url', { ...base, file: task.file.file }]);
      candidates.push(['get_file', { group_id: task.groupId, file_id: fid, file: task.file.file || task.file.name }]);
    } else {
      candidates.push(['get_file', { file: task.file.file || task.file.name, file_id: fid }]);
      candidates.push(['get_file', { file_id: fid }]);
      candidates.push(['get_private_file_url', { file_id: fid }]);
    }
    if (task.file.url) candidates.unshift(['event_url', { url: task.file.url }]);
    for (const [action, params] of candidates) {
      try {
        const result = action === 'event_url' ? params : asRecord(await this.bridge.call(action, params));
        const path = text(result.file);
        if (path && isAbsolute(path)) {
          const info = await stat(path);
          if (info.size > 0 && info.size <= limit) { await copyFile(path, target); return; }
        }
        const encoded = text(result.base64);
        if (encoded && encoded.length <= limit * 1.4) {
          const bytes = Buffer.from(encoded, 'base64');
          if (bytes.length > 0 && bytes.length <= limit) { await writeFile(target, bytes); return; }
        }
        const url = text(result.url ?? result.file_url);
        if (!/^https?:\/\//i.test(url)) { errors.push(`${action}: no file URL`); continue; }
        const response = await fetch(url, { signal: AbortSignal.any([AbortSignal.timeout(90000), this.abort.signal]) });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const bytes = Buffer.from(await response.arrayBuffer());
        if (!bytes.length || bytes.length > limit) throw new Error('Downloaded file empty or exceeds size limit');
        await writeFile(target, bytes); return;
      } catch (error) { errors.push(`${action}: ${error instanceof Error ? error.message : String(error)}`); }
    }
    throw new Error(`Could not obtain file download URL. ${errors.join(' | ')}`);
  }

  private async recall(task: Task): Promise<void> {
    if (!task.groupId || !this.store.groupSettings(task.groupId).autoRecall) return;
    const selfId = Number(task.event.self_id ?? 0);
    if (!selfId) return;
    const member = asRecord(await this.bridge.call('get_group_member_info', { group_id: task.groupId, user_id: selfId, no_cache: true }));
    if (!['admin', 'owner'].includes(text(member.role))) { await this.send(task.event, '机器人没有群管理权限，请自行撤回这条抓包文件消息。'); return; }
    if (!task.file.messageId) { await this.send(task.event, '已解析抓包，但未取得文件消息 ID，请自行撤回。'); return; }
    await this.bridge.call('delete_msg', { message_id: task.file.messageId });
    await this.send(task.event, '已收到并解析抓包文件，为避免群文件堆积，已撤回原文件消息。');
  }
}
