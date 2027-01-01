/**
 * Backup of the settings made on the watch, and a short log of settings / version changes.
 *
 * The watch keeps its settings in app Storage, which is lost when the app is uninstalled. It reports them in
 * `X-T3G-Diag` (`ct` = when they were last changed, `al`, `at`, `sl`), and a watch whose Storage is empty sends
 * `ct=0`: only then does `GET /api/usage` read this backup and include it as `cfg` in the response.
 */
import type { RedisClient } from './store.ts';
import type { DiagPayload } from './diag.ts';

export const MAX_CHANGES = 50;
const DEFAULT_SETTINGS_KEY = 't3-gauge:watch:settings';
const DEFAULT_CHANGES_KEY = 't3-gauge:diag:changes';

export interface WatchSettings {
  /** When the settings were last changed (watch clock, Unix sec). */
  ct: number;
  /** Alerts on (1) / off (0) and threshold, percent used. */
  al: number;
  at: number;
  /** Provider instance ids of the left / right slot, '' = automatic. */
  s0: string;
  s1: string;
}

export type WatchChange =
  | { rx: number; kind: 'version'; from: string; to: string | null }
  | { rx: number; kind: 'settings'; settings: WatchSettings }
  /** The watch came back without any settings; `restored` = a backup was sent. */
  | { rx: number; kind: 'lost'; restored: boolean };

export interface SettingsStore {
  get(): Promise<WatchSettings | null>;
  /** Stores the settings (if given) and prepends the changes, newest first, keeping MAX_CHANGES. */
  save(settings: WatchSettings | null, changes: WatchChange[]): Promise<void>;
  changes(): Promise<WatchChange[]>;
}

function parseJson(raw: unknown): unknown {
  if (typeof raw !== 'string') return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function isSettings(v: unknown): v is WatchSettings {
  if (typeof v !== 'object' || v === null) return false;
  const s = v as Record<string, unknown>;
  return [s.ct, s.al, s.at].every(Number.isSafeInteger) && typeof s.s0 === 'string' && typeof s.s1 === 'string';
}

export function createSettingsStore(env: Record<string, string | undefined>, redis: RedisClient): SettingsStore {
  const key = env.SETTINGS_STORAGE_KEY || DEFAULT_SETTINGS_KEY;
  const log = env.CHANGES_STORAGE_KEY || DEFAULT_CHANGES_KEY;
  return {
    async get() {
      const v = parseJson(await redis.get<unknown>(key));
      return isSettings(v) ? v : null;
    },
    async save(settings, changes) {
      if (settings) await redis.set(key, settings);
      if (changes.length === 0) return;
      const p = redis.pipeline();
      for (const c of changes) p.lpush(log, JSON.stringify(c));
      p.ltrim(log, 0, MAX_CHANGES - 1);
      await p.exec();
    },
    async changes() {
      const raw = await redis.lrange<unknown>(log, 0, MAX_CHANGES - 1);
      return raw.map(parseJson).filter((c): c is WatchChange => typeof c === 'object' && c !== null && 'kind' in c);
    },
  };
}

/** Settings in a header, or null when it does not carry a full, user-made set. */
export function settingsFrom(d: DiagPayload): WatchSettings | null {
  if (!d.ct || d.ct <= 1 || d.al === undefined || d.at === undefined || d.sl === undefined) return null;
  const [s0 = '', s1 = ''] = d.sl.split(',');
  return { ct: d.ct, al: d.al, at: d.at, s0, s1 };
}

/**
 * Handles the settings part of one watch request. Returns what to send back as `cfg`: the backup, `{ ct: 0 }` when
 * there is none (so the watch stops asking), or null when the watch did not ask. Costs no Redis command unless the
 * header carries `uv`, `ct=0` or a full settings set (after a change, and about once an hour).
 */
export async function syncSettings(d: DiagPayload, rx: number, store: SettingsStore): Promise<WatchSettings | { ct: 0 } | null> {
  const changes: WatchChange[] = [];
  if (d.uv !== undefined) changes.push({ rx, kind: 'version', from: d.uv, to: d.ver ?? null });
  const sent = settingsFrom(d);
  const asked = d.ct === 0;
  const saved = sent || asked ? await store.get() : null;
  const isNew = sent !== null
    && (!saved || (sent.ct >= saved.ct && (['al', 'at', 's0', 's1'] as const).some((k) => sent[k] !== saved[k])));
  if (sent && isNew) changes.push({ rx, kind: 'settings', settings: sent });
  if (asked && (saved || d.uv === 'none')) changes.push({ rx, kind: 'lost', restored: saved !== null });
  if (changes.length > 0) await store.save(isNew ? sent : null, changes);
  return asked ? (saved ?? { ct: 0 }) : null;
}
