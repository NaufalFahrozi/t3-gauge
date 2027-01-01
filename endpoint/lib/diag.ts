/**
 * Watch telemetry piggybacked on `GET /api/usage` via the `X-T3G-Diag` header.
 *
 * Format: semicolon-separated `key=value` pairs, printable ASCII, <= 256 bytes.
 * Example: `v=1;src=b;ok=12;er=2;ms=612;mx=1840;mem=14208;bat=98;le=-104;ver=0.3.0`
 * Since watch 0.3.3 also: `wt` (watch clock), `nk`/`nt` (last notification),
 * `bs` (BLE skips), `al`/`at` (alert settings), `pv`/`ux` (UI counters),
 * `ec` (top error codes), `fw`/`cq` (firmware / Connect IQ version).
 * Since watch 1.0.1 also: `dm` (display mode).
 * Since watch 1.1.0 also: `ch` (charging), `uv` (previous app version, once after an update), `ct`/`sl` (settings, see settings.ts).
 *
 * Parsing is strict and never throws: a header without `v=1`, with non-ASCII
 * bytes, or over the size cap is dropped whole; unknown keys and invalid values
 * are ignored one by one (forward-compatible).
 */

export const DIAG_HEADER = 'x-t3g-diag';
export const MAX_DIAG_HEADER_BYTES = 256;
export const MAX_DIAG_ENTRIES = 200;

export type DiagSrc = 'b' | 'g' | 'a';

export interface DiagFields {
  /** Process that sent the request: background, glance, app. */
  src?: DiagSrc;
  /** Cumulative successful / failed requests since install or stats reset. */
  ok?: number;
  er?: number;
  /** Latency of this request's predecessor and the max seen (ms). */
  ms?: number;
  mx?: number;
  /** Memory used now, and peak per process (bytes). */
  mem?: number;
  mb?: number;
  mg?: number;
  ma?: number;
  /** Battery percent. */
  bat?: number;
  /** Display mode when the header was built: 0 awake, 1 always-on / low power, 2 off (`System.getDisplayMode`). */
  dm?: number;
  /** On the charger (1) or not (0). */
  ch?: number;
  /** App version before this one; `old` = before 1.1.0, `none` = first run or Storage lost. */
  uv?: string;
  /** When the settings were last changed on the watch (Unix sec); 0 = the watch has none and asks for the backup. */
  ct?: number;
  /** Provider instance ids `left,right`; empty = automatic. */
  sl?: string;
  /** Notifications shown. */
  nf?: number;
  /** Last error code (0 = UNKNOWN_ERROR if `let` is set, otherwise none) and when it happened (Unix sec). */
  le?: number;
  let?: number;
  /** App version. */
  ver?: string;
  /** Watch clock (`Time.now()`, Unix sec) when the header was built; `rx - wt` = clock skew. */
  wt?: number;
  /** Last notification: provider `c`/`g`/`x`/`o` + kind `a` (5h threshold alert), `r` (5h reset), `w` (5h reset while 7d >= 90%), `l` (weekly limit alert), `b` (weekly reset) + optional percent. */
  nk?: string;
  /** When the last notification was shown (Unix sec). */
  nt?: number;
  /** Background runs that skipped the request because the phone was disconnected. */
  bs?: number;
  /** Alerts setting on the watch (1 = on, 0 = off) and threshold percent. */
  al?: number;
  at?: number;
  /** Page views `p1.p2.p3`. */
  pv?: string;
  /** UI counters `start.settings.diagnostics.open.glance`. */
  ux?: string;
  /** Up to 3 top error codes `code x count`, comma-separated, e.g. `-104x12,-2x3`. */
  ec?: string;
  /** Watch firmware `major.minor` and Connect IQ version `a.b.c`. */
  fw?: string;
  cq?: string;
}

export interface DiagPayload extends DiagFields {
  v: 1;
}

export interface DiagEntry extends DiagPayload {
  /** Server receive time, Unix sec UTC. */
  rx: number;
}

type FieldSpec =
  | { kind: 'int'; min: number; max: number }
  | { kind: 'enum'; values: readonly string[] }
  | { kind: 'str'; pattern: RegExp };

const COUNTER: FieldSpec = { kind: 'int', min: 0, max: 1e9 };
const UNIX_SEC: FieldSpec = { kind: 'int', min: 1, max: 9_999_999_999 };
const DOTTED = (n: number): FieldSpec => ({
  kind: 'str',
  pattern: new RegExp(`^\\d{1,9}(?:\\.\\d{1,9}){${n - 1}}$`),
});

const FIELD_SPECS: Readonly<Record<keyof DiagFields, FieldSpec>> = {
  src: { kind: 'enum', values: ['b', 'g', 'a'] },
  ok: COUNTER,
  er: COUNTER,
  ms: COUNTER,
  mx: COUNTER,
  mem: COUNTER,
  mb: COUNTER,
  mg: COUNTER,
  ma: COUNTER,
  nf: COUNTER,
  bat: { kind: 'int', min: 0, max: 100 },
  dm: { kind: 'int', min: 0, max: 2 },
  ch: { kind: 'int', min: 0, max: 1 },
  uv: { kind: 'str', pattern: /^(?:old|none|\d[0-9A-Za-z._-]{0,15})$/ },
  ct: { kind: 'int', min: 0, max: 9_999_999_999 },
  sl: { kind: 'str', pattern: /^[\x21-\x2b\x2d-\x3a\x3c-\x7e]{0,32},[\x21-\x2b\x2d-\x3a\x3c-\x7e]{0,32}$/ },
  le: { kind: 'int', min: -99999, max: 99999 },
  let: UNIX_SEC,
  ver: { kind: 'str', pattern: /^[0-9A-Za-z._-]{1,16}$/ },
  wt: UNIX_SEC,
  nk: { kind: 'str', pattern: /^[cgxo][arwlb](?:100|[1-9]?\d)?$/ },
  nt: UNIX_SEC,
  bs: COUNTER,
  al: { kind: 'int', min: 0, max: 1 },
  at: { kind: 'int', min: 50, max: 100 },
  pv: DOTTED(3),
  ux: DOTTED(5),
  ec: { kind: 'str', pattern: /^-?\d{1,5}x\d{1,9}(?:,-?\d{1,5}x\d{1,9}){0,2}$/ },
  fw: { kind: 'str', pattern: /^\d{1,4}\.\d{1,4}$/ },
  cq: { kind: 'str', pattern: /^\d{1,2}\.\d{1,2}\.\d{1,2}$/ },
};

const FIELD_NAMES = Object.keys(FIELD_SPECS) as Array<keyof DiagFields>;
const INT_TEXT = /^-?\d{1,12}$/;
const PRINTABLE_ASCII = /^[\x20-\x7e]*$/;

function hasOwn(obj: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function isFieldName(key: string): key is keyof DiagFields {
  return hasOwn(FIELD_SPECS, key);
}

/** Checks an already-typed value (used when reading entries back from Redis). */
function checkValue(spec: FieldSpec, value: unknown): boolean {
  switch (spec.kind) {
    case 'int':
      return (
        typeof value === 'number' &&
        Number.isSafeInteger(value) &&
        value >= spec.min &&
        value <= spec.max
      );
    case 'enum':
      return typeof value === 'string' && spec.values.includes(value);
    case 'str':
      return typeof value === 'string' && spec.pattern.test(value);
  }
}

/** Converts header text to a typed value, or undefined when invalid. */
function parseValue(spec: FieldSpec, raw: string): number | string | undefined {
  if (spec.kind === 'int') {
    if (!INT_TEXT.test(raw)) return undefined;
    const rawNum = Number(raw);
    const n = rawNum === 0 ? 0 : rawNum;
    return checkValue(spec, n) ? n : undefined;
  }
  return checkValue(spec, raw) ? raw : undefined;
}

/**
 * Parses an `X-T3G-Diag` header value. Returns null when the header is absent,
 * oversized, non-ASCII, or lacks `v=1`. Never throws.
 */
export function parseDiagHeader(raw: string | null | undefined): DiagPayload | null {
  if (typeof raw !== 'string') return null;
  // Printable ASCII only, so string length equals byte length.
  if (raw.length === 0 || raw.length > MAX_DIAG_HEADER_BYTES) return null;
  if (!PRINTABLE_ASCII.test(raw)) return null;

  let version: string | undefined;
  const fields: DiagFields = {};
  const seen = new Set<string>();

  for (const part of raw.split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const key = part.slice(0, eq).trim();
    const value = part.slice(eq + 1).trim();
    // First occurrence wins; a repeated key cannot override an earlier one.
    if (seen.has(key)) continue;
    seen.add(key);

    if (key === 'v') {
      version = value;
      continue;
    }
    if (!isFieldName(key)) continue;
    const parsed = parseValue(FIELD_SPECS[key], value);
    if (parsed !== undefined) {
      (fields as Record<string, number | string>)[key] = parsed;
    }
  }

  if (version !== '1') return null;
  return { v: 1, ...fields };
}

/**
 * Re-validates an entry read back from storage. Drops invalid fields, rejects
 * entries without `v: 1` or a valid `rx`.
 */
export function sanitizeDiagEntry(value: unknown): DiagEntry | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  const obj = value as Record<string, unknown>;
  if (obj.v !== 1) return null;
  const rx = obj.rx;
  if (typeof rx !== 'number' || !Number.isSafeInteger(rx) || rx <= 0) {
    return null;
  }

  const entry: DiagEntry = { v: 1, rx };
  for (const name of FIELD_NAMES) {
    if (!hasOwn(obj, name)) continue;
    const fieldValue = obj[name];
    if (checkValue(FIELD_SPECS[name], fieldValue)) {
      (entry as unknown as Record<string, unknown>)[name] = fieldValue;
    }
  }
  return entry;
}

export type NotifKind = 'alert' | 'reset' | 'reset-weekly-high' | 'weekly-alert' | 'weekly-reset';

export interface LastNotif {
  /** Raw `nk` value, e.g. `ca93`. */
  code: string;
  provider: 'claude' | 'gemini' | 'codex' | 'other';
  kind: NotifKind;
  /** Used percent of that window when the notification was shown, or null if unknown. */
  pct: number | null;
  /** When it was shown (watch clock, Unix sec), or null if not sent. */
  at: number | null;
  /** Server receive time of the entry that reported it. */
  rx: number;
}

export interface UiCounters {
  pages: [number, number, number] | null;
  start: number | null;
  settings: number | null;
  diagnostics: number | null;
  open: number | null;
  glance: number | null;
  /** Server receive time of the entry these counters came from. */
  rx: number;
}

export interface DiagSummary {
  bySrc: Record<DiagSrc, number>;
  latencyMs: { avg: number | null; p95: number | null; max: number | null };
  peakMemBytes: Record<DiagSrc, number | null>;
  battery: { latest: number | null; min: number | null; max: number | null };
  lastError: { code: number; at: number | null } | null;
  /** Latest `nk`/`nt`, translated. */
  lastNotif: LastNotif | null;
  /** Latest `pv`/`ux` counters (cumulative on the watch). */
  ui: UiCounters | null;
  /** `rx - wt` in seconds (server minus watch clock; includes request transit, usually 1-3 s). */
  clockSkewSec: { latest: number | null; min: number | null; max: number | null; count: number };
  /** Latest firmware / Connect IQ version. */
  firmware: { fw: string; ciq: string | null } | null;
  /** Latest alert settings on the watch. */
  settings: { alerts: boolean; at: number | null } | null;
  /** Latest cumulative BLE-skip counter (background runs skipped while the phone was disconnected). */
  bleSkips: number | null;
  /** Latest top error codes reported by the watch (cumulative histogram, max 3). */
  topErrors: Array<{ code: number; count: number }> | null;
}

const NOTIF_KINDS: Record<string, NotifKind> = {
  a: 'alert',
  r: 'reset',
  w: 'reset-weekly-high',
  l: 'weekly-alert',
  b: 'weekly-reset',
};

const NOTIF_PROVIDERS: Record<string, LastNotif['provider']> = {
  c: 'claude',
  g: 'gemini',
  x: 'codex',
  o: 'other',
};

/** Translates an `nk` value (`ca93`, `gr`, `xa92`, `or`), or null when malformed. */
export function parseNotifCode(nk: string): Pick<LastNotif, 'provider' | 'kind' | 'pct'> | null {
  const m = /^([cgxo])([arwlb])(\d{1,3})?$/.exec(nk);
  if (!m) return null;
  const provider = NOTIF_PROVIDERS[m[1] ?? ''];
  const kind = NOTIF_KINDS[m[2] ?? ''];
  if (!provider || !kind) return null;
  const pct = m[3] === undefined ? null : Number(m[3]);
  if (pct !== null && pct > 100) return null;
  return { provider, kind, pct };
}

/** Splits a dotted counter list (`12.3.4`) into numbers, or null when malformed. */
export function parseDotted(raw: string, count: number): number[] | null {
  const parts = raw.split('.');
  if (parts.length !== count || parts.some((p) => !/^\d{1,9}$/.test(p))) return null;
  return parts.map(Number);
}

/** Parses `ec` (`-104x12,-2x3`) into `[{code, count}]`, or null when malformed. */
export function parseTopErrors(raw: string): Array<{ code: number; count: number }> | null {
  const out: Array<{ code: number; count: number }> = [];
  for (const item of raw.split(',')) {
    const m = /^(-?\d{1,5})x(\d{1,9})$/.exec(item);
    if (!m) return null;
    const code = Number(m[1]);
    out.push({ code: code === 0 ? 0 : code, count: Number(m[2]) });
  }
  return out.length > 0 && out.length <= 3 ? out : null;
}

function maxOrNull(values: number[]): number | null {
  return values.length > 0 ? Math.max(...values) : null;
}

function minOrNull(values: number[]): number | null {
  return values.length > 0 ? Math.min(...values) : null;
}

/** Nearest-rank percentile (p in 0..100) of a non-empty list. */
export function percentile(values: number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[Math.min(sorted.length, Math.max(1, rank)) - 1] ?? null;
}

const PEAK_FIELD: Record<DiagSrc, 'mb' | 'mg' | 'ma'> = {
  b: 'mb',
  g: 'mg',
  a: 'ma',
};

/**
 * Aggregates entries ordered newest first (as LPUSH stores them).
 *
 * - latency avg/p95 come from positive `ms`; max also considers positive `mx`.
 * - peak memory per process = max of its positive peak field (`mb`/`mg`/`ma`)
 *   and of positive `mem` reported by that process.
 * - lastError = newest entry whose `le` is non-zero, or `le === 0` with `let`
 *   (Connect IQ `Communications.UNKNOWN_ERROR` is 0).
 */
export function summarizeDiags(entries: DiagEntry[]): DiagSummary {
  const bySrc: Record<DiagSrc, number> = { b: 0, g: 0, a: 0 };
  const latencies: number[] = [];
  const latencyMaxes: number[] = [];
  const mem: Record<DiagSrc, number[]> = { b: [], g: [], a: [] };
  const batteries: number[] = [];
  let batteryLatest: number | null = null;
  let lastError: DiagSummary['lastError'] = null;
  let lastNotif: DiagSummary['lastNotif'] = null;
  let ui: DiagSummary['ui'] = null;
  const skews: number[] = [];
  let skewLatest: number | null = null;
  let firmware: DiagSummary['firmware'] = null;
  let settings: DiagSummary['settings'] = null;
  let bleSkips: number | null = null;
  let topErrors: DiagSummary['topErrors'] = null;

  for (const entry of entries) {
    if (entry.src) bySrc[entry.src] += 1;
    if (entry.ms !== undefined && entry.ms > 0) {
      latencies.push(entry.ms);
      latencyMaxes.push(entry.ms);
    }
    if (entry.mx !== undefined && entry.mx > 0) latencyMaxes.push(entry.mx);

    for (const src of ['b', 'g', 'a'] as const) {
      const peak = entry[PEAK_FIELD[src]];
      if (peak !== undefined && peak > 0) mem[src].push(peak);
    }
    if (entry.src && entry.mem !== undefined && entry.mem > 0) mem[entry.src].push(entry.mem);

    if (entry.bat !== undefined) {
      batteries.push(entry.bat);
      if (batteryLatest === null) batteryLatest = entry.bat;
    }
    if (lastError === null && entry.le !== undefined && (entry.le !== 0 || entry.let !== undefined)) {
      lastError = { code: entry.le, at: entry.let ?? null };
    }

    // Newest-first, so the first entry that has a field is the latest value of it.
    if (lastNotif === null && entry.nk !== undefined) {
      const parsed = parseNotifCode(entry.nk);
      if (parsed) lastNotif = { code: entry.nk, ...parsed, at: entry.nt ?? null, rx: entry.rx };
    }
    if (ui === null && (entry.pv !== undefined || entry.ux !== undefined)) {
      const pages = entry.pv !== undefined ? parseDotted(entry.pv, 3) : null;
      const ux = entry.ux !== undefined ? parseDotted(entry.ux, 5) : null;
      if (pages || ux) {
        ui = {
          pages: pages ? [pages[0] ?? 0, pages[1] ?? 0, pages[2] ?? 0] : null,
          start: ux?.[0] ?? null,
          settings: ux?.[1] ?? null,
          diagnostics: ux?.[2] ?? null,
          open: ux?.[3] ?? null,
          glance: ux?.[4] ?? null,
          rx: entry.rx,
        };
      }
    }
    if (entry.wt !== undefined) {
      const skew = entry.rx - entry.wt;
      skews.push(skew);
      if (skewLatest === null) skewLatest = skew;
    }
    if (firmware === null && entry.fw !== undefined) {
      firmware = { fw: entry.fw, ciq: entry.cq ?? null };
    }
    if (settings === null && entry.al !== undefined) {
      settings = { alerts: entry.al === 1, at: entry.at ?? null };
    }
    if (bleSkips === null && entry.bs !== undefined) bleSkips = entry.bs;
    if (topErrors === null && entry.ec !== undefined) topErrors = parseTopErrors(entry.ec);
  }

  const avg =
    latencies.length > 0
      ? Math.round(latencies.reduce((sum, n) => sum + n, 0) / latencies.length)
      : null;

  return {
    bySrc,
    latencyMs: { avg, p95: percentile(latencies, 95), max: maxOrNull(latencyMaxes) },
    peakMemBytes: {
      b: maxOrNull(mem.b),
      g: maxOrNull(mem.g),
      a: maxOrNull(mem.a),
    },
    battery: {
      latest: batteryLatest,
      min: minOrNull(batteries),
      max: maxOrNull(batteries),
    },
    lastError,
    lastNotif,
    ui,
    clockSkewSec: {
      latest: skewLatest,
      min: minOrNull(skews),
      max: maxOrNull(skews),
      count: skews.length,
    },
    firmware,
    settings,
    bleSkips,
    topErrors,
  };
}
