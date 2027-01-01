import { Redis } from '@upstash/redis';
import {
  batterySlot,
  encodeBatterySample,
  hourIndex,
  samplesFromHash,
  type BatterySample,
} from './battery.ts';
import {
  MAX_DIAG_ENTRIES,
  sanitizeDiagEntry,
  type DiagEntry,
} from './diag.ts';
import { createSettingsStore, type SettingsStore } from './settings.ts';

export interface StoredSnapshot {
  data: Record<string, unknown>;
  /** Unix timestamp (seconds, UTC) when the server stored this snapshot. */
  rx: number;
}

export interface UsageStore {
  get(): Promise<StoredSnapshot | null>;
  set(record: StoredSnapshot): Promise<void>;
}

export interface DiagStore {
  /**
   * Prepends an entry and keeps only the newest MAX_DIAG_ENTRIES. An entry with `bat` also
   * updates the hourly battery ring buffer in the same pipeline (one HTTP round trip).
   */
  pushDiag(entry: DiagEntry): Promise<void>;
  /** Newest first; invalid entries are skipped. */
  getDiags(limit: number): Promise<DiagEntry[]>;
  /** Hourly battery samples of the last 14 days, oldest first. */
  getBattery(nowSec: number): Promise<BatterySample[]>;
}

const DEFAULT_STORAGE_KEY = 't3-gauge:latest';
const DEFAULT_DIAG_STORAGE_KEY = 't3-gauge:diag:watch';
const DEFAULT_BATTERY_STORAGE_KEY = 't3-gauge:diag:battery';

function isValidStoredSnapshot(value: unknown): value is StoredSnapshot {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.rx === 'number' &&
    Number.isFinite(candidate.rx) &&
    typeof candidate.data === 'object' &&
    candidate.data !== null &&
    !Array.isArray(candidate.data)
  );
}

/** The subset of the Upstash client the stores use; tests inject a fake. */
export type RedisClient = Pick<Redis, 'get' | 'set' | 'pipeline' | 'lrange' | 'hgetall'>;

export function createRedis(env: Record<string, string | undefined>): Redis {
  const url = env.UPSTASH_REDIS_REST_URL || env.KV_REST_API_URL;
  const token = env.UPSTASH_REDIS_REST_TOKEN || env.KV_REST_API_TOKEN;

  if (!url || !token) {
    throw new Error(
      'Storage belum dikonfigurasi: set UPSTASH_REDIS_REST_URL & UPSTASH_REDIS_REST_TOKEN (atau KV_REST_API_URL & KV_REST_API_TOKEN).',
    );
  }

  return new Redis({ url, token });
}

export function createUpstashStore(
  env: Record<string, string | undefined> = process.env,
  redis: RedisClient = getDefaultRedis(env),
): UsageStore {
  const key = env.USAGE_STORAGE_KEY || DEFAULT_STORAGE_KEY;

  return {
    async get(): Promise<StoredSnapshot | null> {
      const raw = await redis.get<unknown>(key);
      if (raw === null || raw === undefined) return null;
      if (typeof raw === 'string') {
        try {
          const parsed: unknown = JSON.parse(raw);
          return isValidStoredSnapshot(parsed) ? parsed : null;
        } catch {
          return null;
        }
      }
      return isValidStoredSnapshot(raw) ? raw : null;
    },

    async set(record: StoredSnapshot): Promise<void> {
      await redis.set(key, record);
    },
  };
}

function parseStoredDiag(raw: unknown): DiagEntry | null {
  // @upstash/redis deserializes JSON automatically; plain strings are handled too.
  if (typeof raw === 'string') {
    try {
      return sanitizeDiagEntry(JSON.parse(raw));
    } catch {
      return null;
    }
  }
  return sanitizeDiagEntry(raw);
}

export function createUpstashDiagStore(
  env: Record<string, string | undefined> = process.env,
  redis: RedisClient = getDefaultRedis(env),
): DiagStore {
  const key = env.DIAG_STORAGE_KEY || DEFAULT_DIAG_STORAGE_KEY;
  const batteryKey = env.BATTERY_STORAGE_KEY || DEFAULT_BATTERY_STORAGE_KEY;
  // Last battery sample this process wrote, so the many requests inside one hour that
  // report the same percentage cost no extra Redis command (best effort, per instance).
  // A changed resting mode (always-on / off) is written too; an awake screen (glance, app) never replaces it on its own.
  let lastBattery: { hour: number; bat: number; dm: number | undefined; ch: number | undefined } | null = null;

  return {
    async pushDiag(entry: DiagEntry): Promise<void> {
      const pipeline = redis.pipeline();
      pipeline.lpush(key, JSON.stringify(entry));
      pipeline.ltrim(key, 0, MAX_DIAG_ENTRIES - 1);

      let written: typeof lastBattery = null;
      if (entry.bat !== undefined) {
        const hour = hourIndex(entry.rx);
        const restingModeChanged = entry.dm !== undefined && entry.dm > 0 && lastBattery?.dm !== entry.dm;
        if (lastBattery?.hour !== hour || lastBattery.bat !== entry.bat || lastBattery.ch !== entry.ch || restingModeChanged) {
          const sample: BatterySample = { ts: entry.rx, bat: entry.bat, src: entry.src ?? null };
          if (entry.dm !== undefined) sample.dm = entry.dm;
          if (entry.ch !== undefined) sample.ch = entry.ch;
          pipeline.hset(batteryKey, { [batterySlot(entry.rx)]: encodeBatterySample(sample) });
          written = { hour, bat: entry.bat, dm: entry.dm, ch: entry.ch };
        }
      }
      await pipeline.exec();
      if (written) lastBattery = written;
    },

    async getDiags(limit: number): Promise<DiagEntry[]> {
      const count = Math.min(MAX_DIAG_ENTRIES, Math.max(1, Math.floor(limit)));
      const raw = await redis.lrange<unknown>(key, 0, count - 1);
      const entries: DiagEntry[] = [];
      for (const item of raw) {
        const entry = parseStoredDiag(item);
        if (entry) entries.push(entry);
      }
      return entries;
    },

    async getBattery(nowSec: number): Promise<BatterySample[]> {
      const hash = await redis.hgetall<Record<string, unknown>>(batteryKey);
      return samplesFromHash(hash, nowSec);
    },
  };
}

let cachedRedis: Redis | null = null;
let cachedStore: UsageStore | null = null;
let cachedDiagStore: DiagStore | null = null;
let cachedSettingsStore: SettingsStore | null = null;

/**
 * One shared Upstash client for the snapshot store and the diag store, created
 * lazily so module import / build time never throws when env vars are missing.
 */
export function getDefaultRedis(
  env: Record<string, string | undefined> = process.env,
): Redis {
  if (!cachedRedis) {
    cachedRedis = createRedis(env);
  }
  return cachedRedis;
}

/**
 * Lazy singleton so module import / build time never throws when env vars
 * are not yet present.
 */
export function getDefaultStore(): UsageStore {
  if (!cachedStore) {
    cachedStore = createUpstashStore(process.env, getDefaultRedis());
  }
  return cachedStore;
}

export function getDefaultSettingsStore(): SettingsStore {
  if (!cachedSettingsStore) cachedSettingsStore = createSettingsStore(process.env, getDefaultRedis());
  return cachedSettingsStore;
}

export function getDefaultDiagStore(): DiagStore {
  if (!cachedDiagStore) {
    cachedDiagStore = createUpstashDiagStore(process.env, getDefaultRedis());
  }
  return cachedDiagStore;
}
