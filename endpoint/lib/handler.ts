import {
  extractBearerToken,
  extractReadToken,
  timingSafeTokenEqual,
} from './auth.ts';
import { MAX_BATTERY_SERIES, summarizeBattery, type BatteryHistory } from './battery.ts';
import {
  DIAG_HEADER,
  MAX_DIAG_ENTRIES,
  parseDiagHeader,
  summarizeDiags,
  type DiagPayload,
} from './diag.ts';
import { syncSettings, type SettingsStore, type WatchSettings } from './settings.ts';
import {
  getDefaultDiagStore,
  getDefaultSettingsStore,
  getDefaultStore,
  type DiagStore,
  type UsageStore,
} from './store.ts';
import {
  MAX_BODY_BYTES,
  parseSnapshotJson,
  readBoundedBody,
} from './validate.ts';

export interface HandlerDeps {
  store?: UsageStore;
  diagStore?: DiagStore;
  settingsStore?: SettingsStore;
  env?: Record<string, string | undefined>;
  nowSec?: () => number;
  /** Max ms GET /api/usage waits for the piggybacked diag write (default 250). */
  diagWaitMs?: number;
}

const DEFAULT_DIAG_WAIT_MS = 250;
/**
 * Requests that carry a settings change or ask for the backup wait longer (rare): work left over after the response
 * may never finish, and the watch counts a 200 as saved.
 */
const SETTINGS_WAIT_MS = 2000;

const BASE_HEADERS = {
  'content-type': 'application/json',
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
};

function jsonResponse(
  payload: Record<string, unknown>,
  status: number,
  extraHeaders?: Record<string, string>,
): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { ...BASE_HEADERS, ...extraHeaders },
  });
}

function defaultNowSec(): number {
  return Math.floor(Date.now() / 1000);
}

type ResolvedDeps = Required<Pick<HandlerDeps, 'env' | 'nowSec' | 'diagWaitMs'>> &
  Pick<HandlerDeps, 'store' | 'diagStore' | 'settingsStore'>;

/** Waits for `promise` at most `ms` milliseconds so a slow diag write never stalls the watch. */
function waitBounded(promise: Promise<unknown>, ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve();
      }
    }, ms);
    // Not unref'd on purpose: the timer is short and cleared on settle, and an
    // unref'd timer lets Node 22 treat the loop as idle while a store hangs.
    promise.finally(() => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve();
      }
    });
  });
}

/**
 * Stores the piggybacked `X-T3G-Diag` header, if any. Never rejects: a bad
 * header is ignored silently and a storage failure is only logged, so the
 * usage read is never affected.
 */
async function recordDiag(payload: DiagPayload, deps: ResolvedDeps): Promise<void> {
  try {
    const diagStore = deps.diagStore ?? getDefaultDiagStore();
    await diagStore.pushDiag({ ...payload, rx: deps.nowSec() });
  } catch (err) {
    console.error(
      '[api/usage] failed to store diag:',
      err instanceof Error ? err.message : 'unknown error',
    );
  }
}

/** Settings backup for this request (see settings.ts); null when nothing was asked or storage failed. */
async function recordSettings(payload: DiagPayload, deps: ResolvedDeps): Promise<WatchSettings | { ct: 0 } | null> {
  if (payload.uv === undefined && payload.ct === undefined) return null;
  try {
    return await syncSettings(payload, deps.nowSec(), deps.settingsStore ?? getDefaultSettingsStore());
  } catch (err) {
    console.error('[api/usage] failed to sync settings:', err instanceof Error ? err.message : 'unknown error');
    return null;
  }
}

async function handleGet(
  request: Request,
  deps: ResolvedDeps,
): Promise<Response> {
  const expectedToken = deps.env.READ_TOKEN?.trim();
  if (!expectedToken) {
    console.error('[api/usage] READ_TOKEN is not configured');
    return jsonResponse({ error: 'server_misconfigured' }, 500);
  }

  const providedToken = extractReadToken(request);
  if (!timingSafeTokenEqual(providedToken, expectedToken)) {
    return jsonResponse({ error: 'unauthorized' }, 401);
  }

  // Runs alongside the snapshot read; bounded so a slow Redis write never stalls the watch,
  // and never awaited if the snapshot read itself fails.
  const diag = parseDiagHeader(request.headers.get(DIAG_HEADER));
  let cfg: WatchSettings | { ct: 0 } | null = null;
  const diagDone = diag
    ? Promise.all([recordDiag(diag, deps), recordSettings(diag, deps).then((c) => { cfg = c; })])
    : Promise.resolve();

  let record;
  try {
    const store = deps.store ?? getDefaultStore();
    record = await store.get();
  } catch (err) {
    console.error(
      '[api/usage] failed to read snapshot:',
      err instanceof Error ? err.message : 'unknown error',
    );
    return jsonResponse({ error: 'storage_error' }, 500);
  }
  await waitBounded(diagDone, diag?.ct !== undefined || diag?.uv !== undefined ? SETTINGS_WAIT_MS : deps.diagWaitMs);

  if (!record) {
    return jsonResponse({ error: 'no_snapshot' }, 404);
  }

  const now = deps.nowSec();
  const age = Math.max(0, now - record.rx);

  return jsonResponse(
    {
      ...record.data,
      rx: record.rx,
      age,
      ...(cfg ? { cfg } : {}),
    },
    200,
    { 'x-snapshot-age': String(age) },
  );
}

async function handleWrite(
  request: Request,
  deps: ResolvedDeps,
): Promise<Response> {
  const expectedSecret = deps.env.PUSH_SECRET?.trim();
  if (!expectedSecret) {
    console.error('[api/usage] PUSH_SECRET is not configured');
    return jsonResponse({ error: 'server_misconfigured' }, 500);
  }

  const providedSecret = extractBearerToken(
    request.headers.get('authorization'),
  );
  if (!timingSafeTokenEqual(providedSecret, expectedSecret)) {
    return jsonResponse({ error: 'unauthorized' }, 401);
  }

  const body = await readBoundedBody(request, MAX_BODY_BYTES);
  if (!body.ok) {
    const errPayload: Record<string, unknown> = { error: body.error };
    if (body.maxBytes !== undefined) errPayload.maxBytes = body.maxBytes;
    return jsonResponse(errPayload, body.status);
  }

  const parsed = parseSnapshotJson(body.text);
  if (!parsed.ok) {
    return jsonResponse({ error: parsed.error }, parsed.status);
  }

  const rx = deps.nowSec();
  try {
    const store = deps.store ?? getDefaultStore();
    await store.set({ data: parsed.data, rx });
  } catch (err) {
    console.error(
      '[api/usage] failed to store snapshot:',
      err instanceof Error ? err.message : 'unknown error',
    );
    return jsonResponse({ error: 'storage_error' }, 500);
  }

  return jsonResponse({ ok: true, bytes: body.bytes, rx }, 200);
}

export async function handleUsageRequest(
  request: Request,
  deps: HandlerDeps = {},
): Promise<Response> {
  const resolved: ResolvedDeps = {
    store: deps.store,
    diagStore: deps.diagStore,
    settingsStore: deps.settingsStore,
    env: deps.env ?? process.env,
    nowSec: deps.nowSec ?? defaultNowSec,
    diagWaitMs: deps.diagWaitMs ?? DEFAULT_DIAG_WAIT_MS,
  };

  switch (request.method.toUpperCase()) {
    case 'GET':
      return handleGet(request, resolved);
    case 'POST':
    case 'PUT':
      return handleWrite(request, resolved);
    default:
      return jsonResponse({ error: 'method_not_allowed' }, 405, {
        allow: 'GET, POST, PUT',
      });
  }
}

export const DEFAULT_DIAG_LIMIT = 50;

/** `?limit=N`: default 50, clamped to 1..200; non-integers fall back to default. */
export function parseDiagLimit(request: Request): number {
  let raw: string | null = null;
  try {
    raw = new URL(request.url).searchParams.get('limit');
  } catch {
    return DEFAULT_DIAG_LIMIT;
  }
  if (raw === null || !/^-?\d{1,9}$/.test(raw.trim())) return DEFAULT_DIAG_LIMIT;
  const n = Number(raw.trim());
  return Math.min(MAX_DIAG_ENTRIES, Math.max(1, n));
}

/** `?battery=N`: include the newest N raw hourly battery samples (0 or absent = none; max 336). */
export function parseBatterySeriesLimit(request: Request): number {
  let raw: string | null = null;
  try {
    raw = new URL(request.url).searchParams.get('battery');
  } catch {
    return 0;
  }
  if (raw === null || !/^-?\d{1,9}$/.test(raw.trim())) return 0;
  return Math.min(MAX_BATTERY_SERIES, Math.max(0, Number(raw.trim())));
}

async function handleDiagGet(
  request: Request,
  deps: ResolvedDeps,
): Promise<Response> {
  const expectedSecret = deps.env.PUSH_SECRET?.trim();
  if (!expectedSecret) {
    console.error('[api/diag] PUSH_SECRET is not configured');
    return jsonResponse({ error: 'server_misconfigured' }, 500);
  }

  const providedSecret = extractBearerToken(
    request.headers.get('authorization'),
  );
  if (!timingSafeTokenEqual(providedSecret, expectedSecret)) {
    return jsonResponse({ error: 'unauthorized' }, 401);
  }

  const limit = parseDiagLimit(request);
  const seriesLimit = parseBatterySeriesLimit(request);
  const now = deps.nowSec();

  const snapshotPromise = (async () => {
    try {
      const store = deps.store ?? getDefaultStore();
      const record = await store.get();
      if (!record) return null;
      const t = record.data.t;
      return {
        rx: record.rx,
        age: Math.max(0, now - record.rx),
        t: typeof t === 'number' && Number.isFinite(t) ? t : null,
      };
    } catch (err) {
      console.error(
        '[api/diag] failed to read snapshot:',
        err instanceof Error ? err.message : 'unknown error',
      );
      return null;
    }
  })();

  const diagStore = (() => {
    try {
      return deps.diagStore ?? getDefaultDiagStore();
    } catch {
      return null;
    }
  })();

  // Battery history is optional: a failure here must not hide the rest of the report.
  const batteryPromise = (async (): Promise<BatteryHistory | null> => {
    try {
      if (!diagStore) return null;
      return summarizeBattery(await diagStore.getBattery(now), now, seriesLimit);
    } catch (err) {
      console.error(
        '[api/diag] failed to read battery history:',
        err instanceof Error ? err.message : 'unknown error',
      );
      return null;
    }
  })();

  const settingsPromise = (async () => {
    try {
      const store = deps.settingsStore ?? getDefaultSettingsStore();
      const [backup, changes] = await Promise.all([store.get(), store.changes()]);
      return { backup, changes };
    } catch (err) {
      console.error('[api/diag] failed to read settings:', err instanceof Error ? err.message : 'unknown error');
      return null;
    }
  })();

  let entries;
  try {
    if (!diagStore) throw new Error('diag store unavailable');
    // Summary always covers everything kept (up to 200); events are sliced.
    entries = await diagStore.getDiags(MAX_DIAG_ENTRIES);
  } catch (err) {
    await Promise.all([snapshotPromise, batteryPromise, settingsPromise]);
    console.error(
      '[api/diag] failed to read diags:',
      err instanceof Error ? err.message : 'unknown error',
    );
    return jsonResponse({ error: 'storage_error' }, 500);
  }
  const [snapshot, batteryHistory, settings] = await Promise.all([snapshotPromise, batteryPromise, settingsPromise]);

  const latest = entries[0] ?? null;
  return jsonResponse(
    {
      v: 1,
      now,
      snapshot,
      watch: {
        latest,
        lastSeenAgeSec: latest ? Math.max(0, now - latest.rx) : null,
        count: entries.length,
        summary: summarizeDiags(entries),
        batteryHistory,
        settings,
        events: entries.slice(0, limit),
      },
    },
    200,
  );
}

export async function handleDiagRequest(
  request: Request,
  deps: HandlerDeps = {},
): Promise<Response> {
  const resolved: ResolvedDeps = {
    store: deps.store,
    diagStore: deps.diagStore,
    settingsStore: deps.settingsStore,
    env: deps.env ?? process.env,
    nowSec: deps.nowSec ?? defaultNowSec,
    diagWaitMs: deps.diagWaitMs ?? DEFAULT_DIAG_WAIT_MS,
  };

  if (request.method.toUpperCase() !== 'GET') {
    return jsonResponse({ error: 'method_not_allowed' }, 405, { allow: 'GET' });
  }
  return handleDiagGet(request, resolved);
}
