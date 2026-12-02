// Where accounts are kept between restarts (the same scheme as the Everglades server).
//
// Two backends, picked automatically:
//  * Upstash Redis: set UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN. Survives restarts, redeploys and Render's
//    free-tier sleep. Hollowlands keeps its records under the "hl:" prefix (UPSTASH_PREFIX), so it can share the
//    Everglades database (which uses "eg:") without the two ever touching each other's data.
//  * A local JSON file (default): DATA_DIR/accounts.json. Fine on your own computer; a host's temporary disk (like
//    Render's free tier) is wiped on every restart.
//
// Everything is kept in memory while the server runs; save() mirrors the records that changed to storage.
import fs from 'node:fs';
import path from 'node:path';

export type Tables = Record<string, Record<string, unknown>>;
export interface Store {
  name: string;
  load(tables: string[]): Promise<Tables | null>;
  save(db: Tables): Promise<void>;
}

export function fileStore(dir: string): Store {
  const file = path.join(dir, 'accounts.json');
  return {
    name: `file ${file}`,
    async load() {
      try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'ENOENT') console.error('Could not read the accounts file:', (e as Error).message);
        return null;
      }
    },
    async save(db) {
      // Written to a temporary file and renamed, so a crash can never leave half a file.
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(`${file}.tmp`, JSON.stringify(db));
      fs.renameSync(`${file}.tmp`, file);
    },
  };
}

/** Each table is one Redis hash ("hl:<table>"), one field per record; a save sends only the records that changed. */
export function upstashStore(url: string, token: string, prefix = 'hl:'): Store {
  url = url.replace(/\/+$/, '');
  const call = async (body: unknown) => {
    const r = await fetch(`${url}/pipeline`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const j = (await r.json().catch(() => null)) as { result?: unknown; error?: string }[] | null;
    if (!r.ok || !j) throw new Error(`Upstash ${r.status}: request failed`);
    const bad = j.find((x) => x.error);
    if (bad) throw new Error(`Upstash: ${bad.error}`);
    return j;
  };
  let saved: Record<string, Record<string, string>> = {};
  return {
    name: `Upstash Redis (${new URL(url).host}, ${prefix}*)`,
    async load(tables) {
      const res = await call(tables.map((t) => ['HGETALL', prefix + t]));
      const db: Tables = {};
      let any = false;
      res.forEach((r, i) => {
        const t = tables[i], flat = (r.result as string[] | null) ?? [];
        db[t] = {}; saved[t] = {};
        for (let k = 0; k < flat.length; k += 2) { db[t][flat[k]] = JSON.parse(flat[k + 1]); saved[t][flat[k]] = flat[k + 1]; any = true; }
      });
      return any ? db : null;
    },
    async save(db) {
      const cmds: string[][] = [];
      const next: Record<string, Record<string, string>> = {};
      for (const [t, rows] of Object.entries(db)) {
        const old = saved[t] ?? {};
        next[t] = {};
        const set: string[] = [];
        for (const [k, v] of Object.entries(rows)) {
          const j = JSON.stringify(v);
          next[t][k] = j;
          if (old[k] !== j) set.push(k, j);
        }
        for (let i = 0; i < set.length; i += 200) cmds.push(['HSET', prefix + t, ...set.slice(i, i + 200)]);
        const gone = Object.keys(old).filter((k) => !(k in rows));
        for (let i = 0; i < gone.length; i += 200) cmds.push(['HDEL', prefix + t, ...gone.slice(i, i + 200)]);
      }
      if (!cmds.length) return;
      await call(cmds);
      saved = next;
    },
  };
}

export function pickStore(): Store {
  const url = process.env.UPSTASH_REDIS_REST_URL, token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (url && token) return upstashStore(url, token, process.env.UPSTASH_PREFIX || 'hl:');
  return fileStore(process.env.DATA_DIR || path.resolve('data'));
}
