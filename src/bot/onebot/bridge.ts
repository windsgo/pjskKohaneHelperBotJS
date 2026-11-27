import { timingSafeEqual, randomUUID } from 'node:crypto';
import type { IncomingMessage, Server as HttpServer } from 'node:http';
import WebSocket, { WebSocketServer } from 'ws';
import type { Logger } from '../../observability/logger.js';

export interface OneBotEvent { post_type?: string; message_type?: string; notice_type?: string; group_id?: number; user_id?: number; [key: string]: unknown }
export interface OneBotResponse { status?: string; retcode?: number; data?: unknown; message?: string; wording?: string; echo?: string }
type Pending = { resolve: (value: unknown) => void; reject: (error: Error) => void; timer: NodeJS.Timeout };

export class OneBotBridge {
  private wss = new WebSocketServer({ noServer: true, maxPayload: 2 * 1024 * 1024 });
  private client?: WebSocket;
  private connectedAt = 0;
  private userAgent = '';
  private pending = new Map<string, Pending>();
  private listeners = new Set<(event: OneBotEvent) => void>();
  private upgrade: (request: IncomingMessage, socket: import('node:stream').Duplex, head: Buffer) => void;

  constructor(readonly server: HttpServer, readonly logger: Logger, readonly token = '', readonly path = '/onebot/v11/ws') {
    this.upgrade = (request, socket, head) => {
      const url = new URL(request.url ?? '/', 'http://localhost');
      if (url.pathname !== this.path) { socket.destroy(); return; }
      const supplied = request.headers.authorization?.replace(/^Bearer\s+/i, '') ?? url.searchParams.get('access_token') ?? '';
      if (this.token && !this.validToken(supplied)) {
        socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n'); socket.destroy();
        this.logger.warn('onebot', 'auth_rejected', 'WebSocket connection rejected');
        return;
      }
      this.wss.handleUpgrade(request, socket, head, client => this.accept(client, request.headers['user-agent'] ?? ''));
    };
    server.on('upgrade', this.upgrade);
  }

  get connected(): boolean { return this.client?.readyState === WebSocket.OPEN; }
  get connectedSeconds(): number { return this.connectedAt ? Math.floor((Date.now() - this.connectedAt) / 1000) : 0; }
  get clientUserAgent(): string { return this.userAgent; }
  onEvent(listener: (event: OneBotEvent) => void): () => void { this.listeners.add(listener); return () => this.listeners.delete(listener); }

  private validToken(supplied: string): boolean {
    const expected = Buffer.from(this.token), actual = Buffer.from(supplied);
    return expected.length === actual.length && timingSafeEqual(expected, actual);
  }

  private accept(client: WebSocket, userAgent: string): void {
    if (this.client && this.client.readyState === WebSocket.OPEN) {
      client.close(1013, 'Another OneBot connection is active'); return;
    }
    this.client = client;
    this.connectedAt = Date.now();
    this.userAgent = userAgent;
    this.logger.info('onebot', 'connected', 'OneBot client connected');
    client.on('message', raw => this.receive(raw.toString()));
    client.on('error', error => this.logger.warn('onebot', 'socket_error', error.message));
    client.on('close', () => {
      if (this.client === client) this.client = undefined;
      this.connectedAt = 0;
      this.userAgent = '';
      this.rejectPending(new Error('OneBot connection closed'));
      this.logger.warn('onebot', 'disconnected', 'OneBot client disconnected');
    });
  }

  private receive(raw: string): void {
    let packet: Record<string, unknown>;
    try { packet = JSON.parse(raw) as Record<string, unknown>; }
    catch { this.logger.warn('onebot', 'invalid_json', 'Ignored malformed WebSocket frame'); return; }
    if (!packet || typeof packet !== 'object' || Array.isArray(packet)) return;
    const echo = packet.echo;
    if (typeof echo === 'string' && this.pending.has(echo)) {
      const pending = this.pending.get(echo)!;
      this.pending.delete(echo); clearTimeout(pending.timer);
      const response = packet as OneBotResponse;
      if (response.status === 'failed' || (response.retcode !== undefined && response.retcode !== 0)) {
        pending.reject(new Error(`${response.retcode ?? '?'}: ${response.message ?? response.wording ?? 'OneBot action failed'}`));
      } else pending.resolve(response.data);
      return;
    }
    if (packet.post_type) for (const listener of this.listeners) {
      try { listener(packet as OneBotEvent); }
      catch (error) { this.logger.error('onebot', 'event_handler_error', error instanceof Error ? error.message : String(error)); }
    }
  }

  call<T = unknown>(action: string, params: Record<string, unknown> = {}, timeoutMs = 30000): Promise<T> {
    if (!this.connected || !this.client) return Promise.reject(new Error('OneBot client is disconnected'));
    const echo = randomUUID();
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(echo); reject(new Error(`${action} timed out after ${timeoutMs} ms`)); }, timeoutMs);
      this.pending.set(echo, { resolve: resolve as (value: unknown) => void, reject, timer });
      this.client!.send(JSON.stringify({ action, params, echo }), error => {
        if (error) { clearTimeout(timer); this.pending.delete(echo); reject(error); }
      });
      this.logger.debug('onebot', 'action_sent', `Action ${action} sent`, { action, echo });
    });
  }

  private rejectPending(error: Error): void {
    for (const pending of this.pending.values()) { clearTimeout(pending.timer); pending.reject(error); }
    this.pending.clear();
  }

  async close(): Promise<void> {
    this.server.off('upgrade', this.upgrade);
    this.client?.close(1001, 'Server stopping');
    this.rejectPending(new Error('OneBot bridge stopping'));
    await new Promise<void>(resolve => this.wss.close(() => resolve()));
  }
}
