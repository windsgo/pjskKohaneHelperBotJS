import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export interface UserState {
  qq: number; name: string | null; nameUpdatedAt: number | null;
  firstSeenAt: number | null; lastInteractionAt: number | null;
  capacity: number | null; current: number | null; estimated: number | null;
  nextAt: number | null; fullAt: number | null; staminaGroupId: number | null;
  halfSent: boolean; fullSent: boolean; converterDueAt: number | null;
  converterGroupId: number | null; converterHalfSent: boolean; converterDoneSent: boolean;
}
export interface GroupSettings { reply: 'group' | 'private'; autoRecall: boolean }
export interface DefaultGlobalConfig { heartbeatGroup: number; heartbeatMinutes: number; owners: number[] }

export class StateStore {
  private db: DatabaseSync;
  private jobListeners = new Set<() => void>();
  onJobChange(listener: () => void): () => void { this.jobListeners.add(listener); return () => this.jobListeners.delete(listener); }
  constructor(path: string, readonly defaults: DefaultGlobalConfig = { heartbeatGroup: 0, heartbeatMinutes: 5, owners: [] }) {
    mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000');
    this.db.exec(`CREATE TABLE IF NOT EXISTS stamina (
      qq INTEGER PRIMARY KEY, capacity INTEGER, current INTEGER, next_at INTEGER, full_at INTEGER,
      group_id INTEGER, half_sent INTEGER DEFAULT 0, full_sent INTEGER DEFAULT 0);
      CREATE TABLE IF NOT EXISTS converter (
      qq INTEGER PRIMARY KEY, due_at INTEGER NOT NULL, group_id INTEGER,
      half_sent INTEGER DEFAULT 0, done_sent INTEGER DEFAULT 0);
      CREATE TABLE IF NOT EXISTS group_settings (
      group_id INTEGER PRIMARY KEY, reply TEXT NOT NULL DEFAULT 'group', auto_recall INTEGER NOT NULL DEFAULT 1);
      CREATE TABLE IF NOT EXISTS global_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS jobs (
      id TEXT PRIMARY KEY, state TEXT NOT NULL, filename TEXT, qq INTEGER, group_id INTEGER,
      created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, error TEXT);
      CREATE INDEX IF NOT EXISTS jobs_created_idx ON jobs(created_at DESC);
      CREATE TABLE IF NOT EXISTS user_profiles (
        qq INTEGER PRIMARY KEY, name TEXT NOT NULL, updated_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS group_profiles (
        group_id INTEGER PRIMARY KEY, name TEXT NOT NULL, updated_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS person_actions (
        id INTEGER PRIMARY KEY AUTOINCREMENT, qq INTEGER NOT NULL, group_id INTEGER,
        action TEXT NOT NULL, detail TEXT NOT NULL, job_id TEXT, created_at INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS person_actions_qq_time ON person_actions(qq, created_at DESC);
      CREATE INDEX IF NOT EXISTS person_actions_time ON person_actions(created_at DESC);
      CREATE TABLE IF NOT EXISTS user_directory (
        qq INTEGER PRIMARY KEY, first_seen_at INTEGER NOT NULL);`);
    this.db.prepare(`INSERT OR IGNORE INTO user_directory(qq,first_seen_at)
      SELECT ids.qq, COALESCE((SELECT MIN(t) FROM (
        SELECT MIN(created_at) AS t FROM person_actions WHERE qq=ids.qq
        UNION ALL SELECT MIN(created_at) AS t FROM jobs WHERE qq=ids.qq
        UNION ALL SELECT updated_at AS t FROM user_profiles WHERE qq=ids.qq)), ?)
      FROM (SELECT qq FROM stamina UNION SELECT qq FROM converter UNION SELECT qq FROM user_profiles
        UNION SELECT qq FROM person_actions UNION SELECT qq FROM jobs) ids`).run(Math.floor(Date.now() / 1000));
  }

  private touchUser(qq: number, now: number): void {
    this.db.prepare('INSERT OR IGNORE INTO user_directory(qq,first_seen_at) VALUES(?,?)').run(qq, now);
  }

  listUsers(now = Math.floor(Date.now() / 1000)): UserState[] {
    const rows = this.db.prepare(`SELECT ids.qq, p.name, p.updated_at AS name_updated_at,
      d.first_seen_at, (SELECT MAX(created_at) FROM person_actions a WHERE a.qq=ids.qq AND a.action IN ('command','job_queued')) AS last_interaction_at,
      s.capacity, s.current, s.next_at, s.full_at,
      s.group_id AS stamina_group_id, s.half_sent, s.full_sent,
      c.due_at AS converter_due_at, c.group_id AS converter_group_id,
      c.half_sent AS converter_half_sent, c.done_sent AS converter_done_sent
      FROM (SELECT qq FROM user_directory UNION SELECT qq FROM stamina UNION SELECT qq FROM converter UNION SELECT qq FROM user_profiles) ids
      LEFT JOIN user_directory d ON d.qq=ids.qq LEFT JOIN user_profiles p ON p.qq=ids.qq
      LEFT JOIN stamina s ON s.qq=ids.qq LEFT JOIN converter c ON c.qq=ids.qq ORDER BY ids.qq`).all() as Record<string, number | string | null>[];
    return rows.map(row => {
      const current = row.current as number | null, capacity = row.capacity as number | null, next = row.next_at as number | null, full = row.full_at as number | null;
      const active = full != null && now - full <= 6 * 3600;
      const estimated = active && current != null && capacity != null && next != null
        ? Math.min(capacity, current + (now >= next ? 1 + Math.floor((now - next) / 1800) : 0)) : null;
      return {
        qq: Number(row.qq), name: typeof row.name === 'string' ? row.name : null, nameUpdatedAt: row.name_updated_at as number | null,
        firstSeenAt: row.first_seen_at as number | null, lastInteractionAt: row.last_interaction_at as number | null,
        capacity, current: active ? current : null, estimated,
        nextAt: active ? next : null, fullAt: active ? full : null,
        staminaGroupId: active ? row.stamina_group_id as number | null : null,
        halfSent: Boolean(row.half_sent), fullSent: Boolean(row.full_sent),
        converterDueAt: row.converter_due_at as number | null, converterGroupId: row.converter_group_id as number | null,
        converterHalfSent: Boolean(row.converter_half_sent), converterDoneSent: Boolean(row.converter_done_sent),
      };
    });
  }

  saveStamina(qq: number, capacity: number, current: number | null, minutes: number | null, groupId: number | null = null, now = Math.floor(Date.now() / 1000)): void {
    if (!Number.isSafeInteger(qq) || qq <= 0 || !Number.isInteger(capacity) || capacity < 1 || capacity > 999) throw new Error('Invalid QQ or capacity');
    if (current !== null && (!Number.isInteger(current) || current < 0 || current > capacity || minutes === null || !Number.isFinite(minutes) || minutes <= 0 || minutes > 30 || Math.abs(minutes * 60 - Math.round(minutes * 60)) > 1e-8)) throw new Error('Invalid current stamina or minutes');
    if (groupId !== null && (!Number.isSafeInteger(groupId) || groupId <= 0)) throw new Error('Invalid group ID');
    const next = current === null ? null : now + Math.round(minutes! * 60);
    const full = current === null ? null : current === capacity ? now : next! + (capacity - current - 1) * 1800;
    const sent = Number(current === capacity || current !== null && full! - 1800 <= now);
    this.db.prepare(`INSERT INTO stamina (qq,capacity,current,next_at,full_at,group_id,half_sent,full_sent)
      VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(qq) DO UPDATE SET capacity=excluded.capacity,current=excluded.current,
      next_at=excluded.next_at,full_at=excluded.full_at,group_id=excluded.group_id,
      half_sent=excluded.half_sent,full_sent=excluded.full_sent`).run(qq, capacity, current, next, full, groupId, sent, Number(current === capacity));
    this.touchUser(qq, now);
  }

  saveConverter(qq: number, hours: number, groupId: number | null = null, now = Math.floor(Date.now() / 1000)): void {
    if (!Number.isSafeInteger(qq) || qq <= 0 || !Number.isFinite(hours) || Math.round(hours * 3600) < 1 || hours > 24 * 30) throw new Error('Invalid QQ or converter hours');
    if (groupId !== null && (!Number.isSafeInteger(groupId) || groupId <= 0)) throw new Error('Invalid group ID');
    const due = now + Math.round(hours * 3600);
    this.db.prepare(`INSERT INTO converter (qq,due_at,group_id,half_sent,done_sent) VALUES (?,?,?,0,0)
      ON CONFLICT(qq) DO UPDATE SET due_at=excluded.due_at,group_id=excluded.group_id,half_sent=0,done_sent=0`).run(qq, due, groupId);
    this.touchUser(qq, now);
  }

  dueStamina(now = Math.floor(Date.now() / 1000)): Array<{ qq: number; capacity: number; groupId: number | null; phase: 'half' | 'full' }> {
    this.db.prepare(`UPDATE stamina SET current=NULL,next_at=NULL,full_at=NULL,group_id=NULL,half_sent=0,full_sent=0
      WHERE full_at IS NOT NULL AND full_at<?`).run(now - 6 * 3600);
    const rows = this.db.prepare(`SELECT qq,capacity,group_id,CASE WHEN full_at<=? THEN 'full' ELSE 'half' END AS phase
      FROM stamina WHERE full_at IS NOT NULL AND ((full_sent=0 AND full_at<=?) OR (half_sent=0 AND full_at-1800<=? AND full_at>?))`).all(now, now, now, now) as Array<{ qq: number; capacity: number; group_id: number | null; phase: 'half' | 'full' }>;
    return rows.map(row => ({ qq: row.qq, capacity: row.capacity, groupId: row.group_id, phase: row.phase }));
  }
  markStamina(qq: number, phase: 'half' | 'full'): void {
    if (phase === 'full') this.db.prepare('UPDATE stamina SET full_sent=1,half_sent=1 WHERE qq=?').run(qq);
    else this.db.prepare('UPDATE stamina SET half_sent=1 WHERE qq=?').run(qq);
  }
  dueConverter(now = Math.floor(Date.now() / 1000)): Array<{ qq: number; groupId: number | null; phase: 'half' | 'done' }> {
    this.db.prepare('DELETE FROM converter WHERE due_at<?').run(now - 6 * 3600);
    const rows = this.db.prepare(`SELECT qq,group_id,CASE WHEN due_at<=? THEN 'done' ELSE 'half' END AS phase
      FROM converter WHERE (done_sent=0 AND due_at<=?) OR (half_sent=0 AND due_at-1800<=? AND due_at>?)`).all(now, now, now, now) as Array<{ qq: number; group_id: number | null; phase: 'half' | 'done' }>;
    return rows.map(row => ({ qq: row.qq, groupId: row.group_id, phase: row.phase }));
  }
  markConverter(qq: number, phase: 'half' | 'done'): void {
    if (phase === 'done') this.db.prepare('UPDATE converter SET done_sent=1,half_sent=1 WHERE qq=?').run(qq);
    else this.db.prepare('UPDATE converter SET half_sent=1 WHERE qq=?').run(qq);
  }

  clearStamina(qq: number): void { this.db.prepare('DELETE FROM stamina WHERE qq=?').run(qq); }
  clearConverter(qq: number): void { this.db.prepare('DELETE FROM converter WHERE qq=?').run(qq); }
  groupSettings(groupId: number): GroupSettings {
    const row = this.db.prepare('SELECT reply,auto_recall FROM group_settings WHERE group_id=?').get(groupId) as { reply: 'group' | 'private'; auto_recall: number } | undefined;
    return { reply: row?.reply ?? 'group', autoRecall: row ? Boolean(row.auto_recall) : true };
  }
  setGroupReply(groupId: number, reply: 'group' | 'private'): void {
    if (!Number.isSafeInteger(groupId) || groupId <= 0 || !['group', 'private'].includes(reply)) throw new Error('Invalid group reply setting');
    this.db.prepare('INSERT INTO group_settings(group_id,reply) VALUES(?,?) ON CONFLICT(group_id) DO UPDATE SET reply=excluded.reply').run(groupId, reply);
  }
  setGroupRecall(groupId: number, enabled: boolean): void {
    this.db.prepare('INSERT INTO group_settings(group_id,auto_recall) VALUES(?,?) ON CONFLICT(group_id) DO UPDATE SET auto_recall=excluded.auto_recall').run(groupId, Number(enabled));
  }
  globalEnabled(key: string): boolean {
    const row = this.db.prepare('SELECT value FROM global_settings WHERE key=?').get(key) as { value: string } | undefined;
    return !row || row.value === '1';
  }
  setGlobalEnabled(key: string, enabled: boolean): void {
    if (!['group_decode', 'heartbeat_enabled'].includes(key)) throw new Error('Unknown global setting');
    this.db.prepare('INSERT INTO global_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, enabled ? '1' : '0');
  }
  globalConfig(): { heartbeatGroup: number; heartbeatMinutes: number; owners: number[] } {
    const read = (key: string, fallback: string) => (this.db.prepare('SELECT value FROM global_settings WHERE key=?').get(key) as { value: string } | undefined)?.value ?? fallback;
    let owners: number[];
    try { owners = JSON.parse(read('owners', JSON.stringify(this.defaults.owners))) as number[]; } catch { owners = this.defaults.owners; }
    return { heartbeatGroup: Number(read('heartbeat_group', String(this.defaults.heartbeatGroup))), heartbeatMinutes: Number(read('heartbeat_minutes', String(this.defaults.heartbeatMinutes))), owners };
  }
  setGlobalConfig(config: { heartbeatGroup: number; heartbeatMinutes: number; owners: number[] }): void {
    if (!Number.isSafeInteger(config.heartbeatGroup) || config.heartbeatGroup < 0 || !Number.isInteger(config.heartbeatMinutes) || config.heartbeatMinutes < 1 || config.heartbeatMinutes > 1440 ||
      !Array.isArray(config.owners) || !config.owners.length || config.owners.length > 20 || config.owners.some(id => !Number.isSafeInteger(id) || id <= 0) || new Set(config.owners).size !== config.owners.length) throw new Error('Invalid global configuration');
    const write = this.db.prepare('INSERT INTO global_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
    this.db.exec('BEGIN');
    try { write.run('heartbeat_group', String(config.heartbeatGroup)); write.run('heartbeat_minutes', String(config.heartbeatMinutes)); write.run('owners', JSON.stringify(config.owners)); this.db.exec('COMMIT'); }
    catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }
  isOwner(qq: number): boolean { return this.globalConfig().owners.includes(qq); }
  listGroups(): Record<string, unknown>[] {
    return this.db.prepare(`SELECT ids.group_id, p.name, p.updated_at AS name_updated_at,
      COALESCE(s.reply,'group') AS reply, COALESCE(s.auto_recall,1) AS auto_recall
      FROM (SELECT group_id FROM group_settings UNION SELECT group_id FROM group_profiles) ids
      LEFT JOIN group_profiles p ON p.group_id=ids.group_id
      LEFT JOIN group_settings s ON s.group_id=ids.group_id ORDER BY ids.group_id`).all() as Record<string, unknown>[];
  }
  setUserName(qq: number, name: string, now = Math.floor(Date.now() / 1000)): boolean {
    const clean = name.trim().slice(0, 100);
    if (!Number.isSafeInteger(qq) || qq <= 0 || !clean) return false;
    this.touchUser(qq, now);
    const previous = this.db.prepare('SELECT name FROM user_profiles WHERE qq=?').get(qq) as { name: string } | undefined;
    if (previous?.name === clean) return false;
    this.db.prepare('INSERT INTO user_profiles(qq,name,updated_at) VALUES(?,?,?) ON CONFLICT(qq) DO UPDATE SET name=excluded.name,updated_at=excluded.updated_at').run(qq, clean, now);
    return true;
  }
  setGroupName(groupId: number, name: string, now = Math.floor(Date.now() / 1000)): boolean {
    const clean = name.trim().slice(0, 100);
    if (!Number.isSafeInteger(groupId) || groupId <= 0 || !clean) return false;
    const previous = this.db.prepare('SELECT name FROM group_profiles WHERE group_id=?').get(groupId) as { name: string } | undefined;
    if (previous?.name === clean) return false;
    this.db.prepare('INSERT INTO group_profiles(group_id,name,updated_at) VALUES(?,?,?) ON CONFLICT(group_id) DO UPDATE SET name=excluded.name,updated_at=excluded.updated_at').run(groupId, clean, now);
    return true;
  }
  userName(qq: number): string | null {
    return (this.db.prepare('SELECT name FROM user_profiles WHERE qq=?').get(qq) as { name: string } | undefined)?.name ?? null;
  }
  groupName(groupId: number | null): string | null {
    if (!groupId) return null;
    return (this.db.prepare('SELECT name FROM group_profiles WHERE group_id=?').get(groupId) as { name: string } | undefined)?.name ?? null;
  }
  addPersonAction(qq: number, groupId: number | null, action: string, detail: string, jobId: string | null = null, now = Math.floor(Date.now() / 1000)): void {
    if (!Number.isSafeInteger(qq) || qq <= 0 || groupId !== null && (!Number.isSafeInteger(groupId) || groupId <= 0)) throw new Error('Invalid person action identity');
    this.db.prepare('INSERT INTO person_actions(qq,group_id,action,detail,job_id,created_at) VALUES(?,?,?,?,?,?)')
      .run(qq, groupId, action.slice(0, 60), detail.slice(0, 500), jobId, now);
    this.touchUser(qq, now);
  }
  listPersonActivity(limit = 200): Record<string, unknown>[] {
    return this.db.prepare(`SELECT a.qq, p.name, COUNT(*) AS actions, MAX(a.created_at) AS latest_at
      FROM person_actions a LEFT JOIN user_profiles p ON p.qq=a.qq
      GROUP BY a.qq ORDER BY latest_at DESC LIMIT ?`).all(Math.min(Math.max(limit, 1), 500)) as Record<string, unknown>[];
  }
  listPersonActions(qq: number, limit = 200): Record<string, unknown>[] {
    return this.db.prepare(`SELECT a.*, u.name AS user_name, g.name AS group_name
      FROM person_actions a LEFT JOIN user_profiles u ON u.qq=a.qq
      LEFT JOIN group_profiles g ON g.group_id=a.group_id
      WHERE a.qq=? ORDER BY a.id DESC LIMIT ?`).all(qq, Math.min(Math.max(limit, 1), 500)) as Record<string, unknown>[];
  }
  createJob(id: string, filename: string, qq: number, groupId: number | null): void {
    const now = Math.floor(Date.now() / 1000);
    this.db.prepare('INSERT INTO jobs(id,state,filename,qq,group_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?)').run(id, 'queued', filename, qq, groupId, now, now);
    this.touchUser(qq, now);
    for (const listener of this.jobListeners) listener();
  }
  updateJob(id: string, state: string, error: string | null = null): void {
    if (!['queued', 'downloading', 'decoding', 'rendering', 'sending', 'completed', 'failed'].includes(state)) throw new Error('Invalid job state');
    this.db.prepare('UPDATE jobs SET state=?,updated_at=?,error=? WHERE id=?').run(state, Math.floor(Date.now() / 1000), error, id);
    for (const listener of this.jobListeners) listener();
  }
  listJobs(limit = 100, task = '', qq: number | null = null): Record<string, unknown>[] {
    return this.db.prepare(`SELECT j.*, u.name AS user_name, g.name AS group_name FROM jobs j
      LEFT JOIN user_profiles u ON u.qq=j.qq LEFT JOIN group_profiles g ON g.group_id=j.group_id
      WHERE (?='' OR instr(lower(j.id), lower(?))>0 OR instr(lower(COALESCE(j.filename,'')), lower(?))>0)
        AND (? IS NULL OR j.qq=?)
      ORDER BY j.created_at DESC, j.rowid DESC LIMIT ?`)
      .all(task, task, task, qq, qq, Math.min(Math.max(limit, 1), 500)) as Record<string, unknown>[];
  }
  getJob(id: string): Record<string, unknown> | null {
    return this.db.prepare(`SELECT j.*, u.name AS user_name, g.name AS group_name FROM jobs j
      LEFT JOIN user_profiles u ON u.qq=j.qq LEFT JOIN group_profiles g ON g.group_id=j.group_id WHERE j.id=?`)
      .get(id) as Record<string, unknown> | undefined ?? null;
  }
  close(): void { this.db.close(); }
}
