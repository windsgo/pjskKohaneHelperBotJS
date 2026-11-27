import { copyFile, access } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { StateStore } from './store.js';

export async function importLegacy(sourceDir: string, targetFile: string): Promise<Record<string, number>> {
  const staminaFile = join(sourceDir, 'stamina.sqlite3');
  const groupsFile = join(sourceDir, 'group_settings.sqlite3');
  await access(staminaFile); await access(groupsFile);
  try { await access(targetFile); await copyFile(targetFile, `${targetFile}.before-import.bak`); } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  new StateStore(targetFile).close();
  const target = new DatabaseSync(targetFile), stamina = new DatabaseSync(staminaFile, { readOnly: true }), groups = new DatabaseSync(groupsFile, { readOnly: true });
  const counts: Record<string, number> = {};
  try {
    target.exec('BEGIN IMMEDIATE');
    for (const [name, source, columns] of [
      ['stamina', stamina, 'qq,capacity,current,next_at,full_at,group_id,half_sent,full_sent'],
      ['converter', stamina, 'qq,due_at,group_id,half_sent,done_sent'],
      ['group_settings', groups, 'group_id,reply,auto_recall'],
      ['global_settings', groups, 'key,value'],
    ] as const) {
      const rows = source.prepare(`SELECT ${columns} FROM ${name}`).all();
      const keys = columns.split(',');
      const insert = target.prepare(`INSERT OR REPLACE INTO ${name} (${columns}) VALUES (${keys.map(() => '?').join(',')})`);
      for (const row of rows) insert.run(...keys.map(key => (row as Record<string, unknown>)[key] as string | number | null));
      counts[name] = rows.length;
    }
    target.exec('COMMIT');
  } catch (error) { target.exec('ROLLBACK'); throw error; }
  finally { target.close(); stamina.close(); groups.close(); }
  return counts;
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  const source = process.argv[2], target = resolve(process.argv[3] ?? 'private/runtime/state/bot.sqlite3');
  if (!source) { console.error('Usage: npm run import:legacy -- <old-runtime-state-dir> [target.sqlite3]'); process.exit(2); }
  const counts = await importLegacy(resolve(source), target);
  console.log(`Imported legacy SQLite snapshot into ${target}: ${JSON.stringify(counts)}. Stop the old Bot before production cutover; this is not live sync.`);
}
