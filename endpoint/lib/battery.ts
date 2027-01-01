/**
 * Watch battery history: one sample per hour, kept ~14 days, derived from the
 * `bat` field of the `X-T3G-Diag` header.
 *
 * Storage is a Redis hash used as a ring buffer: field = `hourIndex % 336`
 * (336 = 14 days of hours), value = `ts:bat:src[:dm[:ch]]`. A new request in the same
 * hour slot overwrites the previous one (last write wins), and a slot from 14
 * days ago is overwritten by the same slot today, so the hash never grows past
 * 336 fields and needs no trimming (a hash costs one HSET per sample).
 */

export const BATTERY_SLOTS = 14 * 24;
export const BATTERY_WINDOW_SEC = BATTERY_SLOTS * 3600;
/** Two consecutive samples further apart than this are not paired (a charge could hide in the gap). */
export const MAX_PAIR_GAP_SEC = 3 * 3600;
export const MAX_BATTERY_SERIES = BATTERY_SLOTS;

export type BatterySrc = 'b' | 'g' | 'a';

export interface BatterySample {
  /** Server receive time, Unix sec UTC. */
  ts: number;
  /** Battery percent 0..100. */
  bat: number;
  /** Process that sent the request, if the header said so. */
  src: BatterySrc | null;
  /** Display mode at that moment (0 awake, 1 always-on, 2 off); absent before watch 1.0.1. */
  dm?: number;
  /** 1 = charging, 0 = not; absent before watch 1.1.0. */
  ch?: number;
}

export function batterySlot(ts: number): string {
  return String(Math.floor(ts / 3600) % BATTERY_SLOTS);
}

export function hourIndex(ts: number): number {
  return Math.floor(ts / 3600);
}

export function encodeBatterySample(sample: BatterySample): string {
  const base = `${sample.ts}:${sample.bat}:${sample.src ?? '-'}`;
  if (sample.ch !== undefined) return `${base}:${sample.dm ?? '-'}:${sample.ch}`;
  return sample.dm === undefined ? base : `${base}:${sample.dm}`;
}

/** Parses a stored value; returns null for anything malformed. */
export function decodeBatterySample(raw: unknown): BatterySample | null {
  if (typeof raw !== 'string') return null;
  const m = /^(\d{1,11}):(\d{1,3}):([bga-])(?::([0-2-])(?::([01]))?)?$/.exec(raw);
  if (!m) return null;
  const ts = Number(m[1]);
  const bat = Number(m[2]);
  if (!Number.isSafeInteger(ts) || ts <= 0 || bat > 100) return null;
  const sample: BatterySample = { ts, bat, src: m[3] === '-' ? null : (m[3] as BatterySrc) };
  if (m[4] !== undefined && m[4] !== '-') sample.dm = Number(m[4]);
  if (m[5] !== undefined) sample.ch = Number(m[5]);
  return sample;
}

/** Decodes a raw hash, drops malformed and out-of-window values, returns oldest first. */
export function samplesFromHash(
  hash: Record<string, unknown> | null | undefined,
  nowSec: number,
): BatterySample[] {
  const out: BatterySample[] = [];
  if (!hash || typeof hash !== 'object') return out;
  for (const raw of Object.values(hash)) {
    const sample = decodeBatterySample(raw);
    if (!sample) continue;
    // Slack of one hour for a watch clock/server skew; older than the window = stale slot.
    if (sample.ts > nowSec + 3600 || sample.ts < nowSec - BATTERY_WINDOW_SEC) continue;
    out.push(sample);
  }
  return out.sort((a, b) => a.ts - b.ts);
}

export interface DrainRate {
  /** Percent of battery lost per day over the usable (non-charging) time, or null with no usable data. */
  pctPerDay: number | null;
  /** Hours of data that went into the rate. */
  dataHours: number;
  /** Consecutive sample pairs used. */
  pairs: number;
}

export interface BatteryHistory {
  windowDays: number;
  samples: number;
  firstAt: number | null;
  lastAt: number | null;
  /** `aod` / `off`: only time the watch reported an always-on / switched-off screen (14 days, since watch 1.0.1). */
  drain: { h24: DrainRate; d7: DrainRate; aod: DrainRate; off: DrainRate };
  /** Hours (rounded) skipped because the battery rose (charging) or samples were too far apart. */
  excluded: { chargingHours: number; gapHours: number };
  /** Raw samples, oldest first; only when requested. */
  series?: Array<{ t: number; bat: number; src: BatterySrc | null; dm?: number; ch?: number }>;
}

/**
 * Drain rate over [nowSec - windowSec, nowSec]. Pairs consecutive samples:
 * - bat rose, or either sample says charging -> pair skipped
 * - gap > MAX_PAIR_GAP_SEC        -> pair skipped (watch away from the phone, a charge may be hidden)
 * - otherwise                     -> drop = a.bat - b.bat (>= 0) over dt
 * rate = sum(drop) / sum(dt) * 86400. Equal readings count as zero drain.
 * With `dm`, only pairs whose two samples both report that display mode count (everything else is ignored).
 */
export function computeDrain(
  samples: BatterySample[],
  nowSec: number,
  windowSec: number,
  dm?: number,
): DrainRate & { chargingSec: number; gapSec: number } {
  const from = nowSec - windowSec;
  const inWindow = samples.filter((s) => s.ts >= from && s.ts <= nowSec);
  let dropSum = 0;
  let dtSum = 0;
  let pairs = 0;
  let chargingSec = 0;
  let gapSec = 0;
  for (let i = 1; i < inWindow.length; i++) {
    const a = inWindow[i - 1];
    const b = inWindow[i];
    if (!a || !b) continue;
    if (dm !== undefined && (a.dm !== dm || b.dm !== dm)) continue;
    const dt = b.ts - a.ts;
    if (dt <= 0) continue;
    if (b.bat > a.bat || a.ch === 1 || b.ch === 1) {
      chargingSec += dt;
    } else if (dt > MAX_PAIR_GAP_SEC) {
      gapSec += dt;
    } else {
      dropSum += a.bat - b.bat;
      dtSum += dt;
      pairs += 1;
    }
  }
  return {
    pctPerDay: dtSum > 0 ? Math.round((dropSum / dtSum) * 86400 * 10) / 10 : null,
    dataHours: Math.round((dtSum / 3600) * 10) / 10,
    pairs,
    chargingSec,
    gapSec,
  };
}

/** Ring-buffer samples (oldest first) -> summary for `/api/diag`. `seriesLimit` > 0 adds the newest raw samples. */
export function summarizeBattery(
  samples: BatterySample[],
  nowSec: number,
  seriesLimit = 0,
): BatteryHistory {
  const d7 = computeDrain(samples, nowSec, 7 * 86400);
  const h24 = computeDrain(samples, nowSec, 86400);
  // Over the whole history: always-on versus screen-off is about separating causes, not recency.
  const aod = computeDrain(samples, nowSec, BATTERY_WINDOW_SEC, 1);
  const off = computeDrain(samples, nowSec, BATTERY_WINDOW_SEC, 2);
  const history: BatteryHistory = {
    windowDays: 14,
    samples: samples.length,
    firstAt: samples[0]?.ts ?? null,
    lastAt: samples[samples.length - 1]?.ts ?? null,
    drain: {
      h24: { pctPerDay: h24.pctPerDay, dataHours: h24.dataHours, pairs: h24.pairs },
      d7: { pctPerDay: d7.pctPerDay, dataHours: d7.dataHours, pairs: d7.pairs },
      aod: { pctPerDay: aod.pctPerDay, dataHours: aod.dataHours, pairs: aod.pairs },
      off: { pctPerDay: off.pctPerDay, dataHours: off.dataHours, pairs: off.pairs },
    },
    // Excluded time is reported for the 7-day window.
    excluded: {
      chargingHours: Math.round((d7.chargingSec / 3600) * 10) / 10,
      gapHours: Math.round((d7.gapSec / 3600) * 10) / 10,
    },
  };
  if (seriesLimit > 0) {
    history.series = samples
      .slice(-Math.min(MAX_BATTERY_SERIES, seriesLimit))
      .map((s) => ({ t: s.ts, bat: s.bat, src: s.src, ...(s.dm === undefined ? {} : { dm: s.dm }), ...(s.ch === undefined ? {} : { ch: s.ch }) }));
  }
  return history;
}
