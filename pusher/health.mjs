#!/usr/bin/env node
// End-to-end health CLI for T3 Gauge: combines local pusher telemetry
// (events.jsonl + state.json + history.jsonl), remote endpoint/watch diagnostics (/api/diag),
// and local Watch USB log snapshots (watch/out/logs/).
// `--history [hours]` prints only a local usage-history summary (peaks, >= 90% touches, resets).
// Zero external dependencies (Node 22+).

import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, dirname, resolve, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, '..');

loadDotEnv(join(HERE, '.env'));

const SECRETS = new Set(
  [process.env.PUSH_SECRET, process.env.READ_TOKEN].filter((s) => s && s.length >= 8),
);

async function main() {
  const opts = parseCliArgs(process.argv.slice(2));
  if (opts.help) {
    printHelp();
    return;
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const sinceSec = nowSec - Math.round(opts.hours * 3600);

  const eventsFile = process.env.EVENTS_FILE || join(HERE, 'out', 'events.jsonl');
  const stateFile = process.env.STATE_FILE || join(HERE, 'out', 'state.json');
  const historyFile = process.env.HISTORY_FILE || join(HERE, 'out', 'history.jsonl');
  const watchLogsDir = process.env.WATCH_LOGS_DIR || join(REPO_ROOT, 'watch', 'out', 'logs');

  if (opts.history !== null) {
    const histSince = Number.isFinite(opts.history) ? nowSec - Math.round(opts.history * 3600) : -Infinity;
    const records = parseHistoryLines(readEventLines(historyFile));
    const summary = summarizeHistory(records, histSince, nowSec);
    const out = { generatedAt: nowSec, windowHours: Number.isFinite(opts.history) ? opts.history : null, history: summary };
    if (opts.raw) out.records = records.filter((r) => r.ts >= histSince);
    if (opts.json) console.log(JSON.stringify(out, null, 2));
    else console.log(formatHistoryReport(out));
    return;
  }

  const lines = readEventLines(eventsFile);
  const eventsSummary = summarizeEvents(lines, sinceSec, nowSec);
  const rawState = readJsonSafe(stateFile);
  // state.json bisa rusak/diedit (`123`, `[]`): cuma object biasa yang dianggap state.
  const state = rawState && typeof rawState === 'object' && !Array.isArray(rawState) ? rawState : null;

  let remote;
  if (opts.localOnly) {
    remote = { skipped: true, reason: '--local-only' };
  } else {
    const pushUrl = process.env.PUSH_URL || '';
    const diagUrl = (process.env.DIAG_URL || '').trim() || deriveDiagUrl(pushUrl);
    const pushSecret = process.env.PUSH_SECRET || '';
    remote = await fetchDiag(diagUrl, pushSecret, { limit: opts.limit });
  }

  const usbLogs = readWatchUsbLogs(watchLogsDir);

  const report = {
    generatedAt: nowSec,
    windowHours: opts.hours,
    pusher: {
      eventsFileExists: existsSync(eventsFile) || existsSync(`${eventsFile}.1`),
      window: eventsSummary,
      historyLines: countHistoryLines(historyFile),
      state: state
        ? {
            sentAt: Number.isFinite(state.sentAt) ? Math.floor(state.sentAt / 1000) : null,
            refreshAt: Number.isFinite(state.refreshAt) ? Math.floor(state.refreshAt / 1000) : null,
            stats: state.stats && typeof state.stats === 'object' && !Array.isArray(state.stats) ? state.stats : null,
          }
        : null,
    },
    remote,
    usbLogs,
  };

  if (opts.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(formatHealthReport(report));
  }
}

function printHelp() {
  console.log('Usage: node pusher/health.mjs [options]');
  console.log('  -h, --help        Show this help message');
  console.log('  --json            Output structured JSON report');
  console.log('  --local-only      Skip HTTP request to remote /api/diag');
  console.log('  --hours <n>       Local pusher aggregation window in hours (default: 24)');
  console.log('  --limit <n>       Number of watch events to request from /api/diag (default: 50; shown in --json)');
  console.log('  --history [h]     Only summarize local usage history (pusher/out/history.jsonl) over the last h hours');
  console.log('                    (default: all): peak %, times reaching >= 90%, resets per provider. Local only.');
  console.log('  --raw             With --history: also print the raw history lines (numbers per line)');
}

export function parseCliArgs(argv = []) {
  // `--history` takes an OPTIONAL number of hours (`--history`, `--history 48`, `--history=48`),
  // which parseArgs cannot express, so it is pulled out first.
  const rest = [...argv];
  let history = null;
  for (let i = 0; i < rest.length; i++) {
    const m = /^--history(?:=(.*))?$/.exec(rest[i]);
    if (!m) continue;
    let raw = m[1];
    let take = 1;
    if (raw === undefined && rest[i + 1] !== undefined && /^\d+(?:\.\d+)?$/.test(rest[i + 1])) {
      raw = rest[i + 1];
      take = 2;
    }
    if (raw === undefined) {
      history = Infinity;
    } else {
      history = Number(raw);
      if (!Number.isFinite(history) || history <= 0) {
        throw new Error(`Invalid --history value "${raw}" (must be a positive number of hours)`);
      }
    }
    rest.splice(i, take);
    i -= 1;
  }

  const { values } = parseArgs({
    args: rest,
    options: {
      help: { type: 'boolean', short: 'h', default: false },
      json: { type: 'boolean', default: false },
      'local-only': { type: 'boolean', default: false },
      hours: { type: 'string', default: '24' },
      limit: { type: 'string', default: '50' },
      raw: { type: 'boolean', default: false },
    },
    strict: true,
    allowPositionals: false,
  });

  if (values.help) {
    return { help: true, json: false, localOnly: false, hours: 24, limit: 50, history: null, raw: false };
  }

  const hours = Number(values.hours);
  if (!Number.isFinite(hours) || hours <= 0) {
    throw new Error(`Invalid --hours value "${values.hours}" (must be a positive number)`);
  }
  const limit = Number(values.limit);
  if (!Number.isInteger(limit) || limit <= 0) {
    throw new Error(`Invalid --limit value "${values.limit}" (must be a positive integer)`);
  }

  return {
    help: false,
    json: values.json,
    localOnly: values['local-only'],
    hours,
    limit,
    history,
    raw: values.raw,
  };
}

// Derive /api/diag URL from PUSH_URL by replacing trailing /api/usage with /api/diag.
// Returns '' if pushUrl is missing, invalid, or does not end in /api/usage.
export function deriveDiagUrl(pushUrl) {
  if (typeof pushUrl !== 'string' || !pushUrl.trim()) return '';
  let url;
  try {
    url = new URL(pushUrl.trim());
  } catch {
    return '';
  }
  if (!/\/api\/usage\/?$/i.test(url.pathname)) return '';
  url.pathname = url.pathname.replace(/\/api\/usage\/?$/i, '/api/diag');
  url.search = '';
  url.hash = '';
  return url.toString();
}

export function summarizeEvents(lines, sinceSec, nowSec = Math.floor(Date.now() / 1000)) {
  const counts = { sent: 0, heartbeat: 0, skipped: 0, 'dry-run': 0, error: 0 };
  let total = 0;
  let refreshAttempts = 0;
  let refreshOk = 0;
  let refreshErr = 0;
  let t3Closed = 0;
  // Fallback sources: Claude Code CLI (events with `cli`) and Antigravity CLI (`agy`).
  const fallback = { cli: { ok: 0, err: 0, ms: [] }, agy: { ok: 0, err: 0, ms: [] } };
  let refreshMsSum = 0;
  let refreshMsCount = 0;
  let refreshMsMax = null;
  let putAttempts = 0;
  let putMsSum = 0;
  let putMsMax = null;
  let lastRunAt = null;
  let lastAction = null;
  let lastError = null;
  let malformedLines = 0;
  // Refresh breakdown (v0.3.3+ events): CLI issue, WebSocket RPC, CLI revoke.
  const parts = { issue: [], rpc: [], revoke: [] };
  // Cache age per provider at the start of each run (seconds).
  const cacheAge = {};

  const list = Array.isArray(lines) ? lines : [];
  for (const raw of list) {
    let ev;
    if (typeof raw === 'string') {
      const trimmed = raw.trim();
      if (!trimmed) continue;
      try {
        ev = JSON.parse(trimmed);
      } catch {
        malformedLines += 1;
        continue;
      }
    } else if (raw && typeof raw === 'object') {
      ev = raw;
    } else {
      malformedLines += 1;
      continue;
    }

    if (!ev || typeof ev !== 'object' || !Number.isFinite(ev.ts)) {
      malformedLines += 1;
      continue;
    }

    const ts = Math.floor(ev.ts);
    if (lastRunAt === null || ts >= lastRunAt) {
      lastRunAt = ts;
      lastAction = typeof ev.action === 'string' ? ev.action : null;
    }

    if (Number.isFinite(sinceSec) && ts < sinceSec) continue;

    total += 1;
    if (typeof ev.action === 'string' && Object.prototype.hasOwnProperty.call(counts, ev.action)) {
      counts[ev.action] += 1;
    }

    if (ev.refreshSkip === 't3-closed') t3Closed += 1;
    for (const [kind, f] of Object.entries(fallback)) {
      if (ev[kind] === 'ok') f.ok += 1;
      else if (ev[kind] === 'error') f.err += 1;
      if (Number.isFinite(ev[`${kind}Ms`]) && ev[`${kind}Ms`] >= 0) f.ms.push(ev[`${kind}Ms`]);
    }
    if (ev.refreshed === true || typeof ev.refreshOk === 'boolean') {
      refreshAttempts += 1;
      if (ev.refreshOk === true) refreshOk += 1;
      else if (ev.refreshOk === false) refreshErr += 1;
    }
    if (Number.isFinite(ev.refreshMs) && ev.refreshMs >= 0) {
      refreshMsSum += ev.refreshMs;
      refreshMsCount += 1;
      if (refreshMsMax === null || ev.refreshMs > refreshMsMax) refreshMsMax = Math.round(ev.refreshMs);
    }

    for (const [name, key] of [['issue', 'issueMs'], ['rpc', 'rpcMs'], ['revoke', 'revokeMs']]) {
      if (Number.isFinite(ev[key]) && ev[key] >= 0) parts[name].push(ev[key]);
    }
    if (ev.cacheAgeBy && typeof ev.cacheAgeBy === 'object' && !Array.isArray(ev.cacheAgeBy)) {
      for (const [k, v] of Object.entries(ev.cacheAgeBy)) {
        if (!/^[a-z]$/.test(k) || !Number.isFinite(v) || v < 0) continue;
        (cacheAge[k] ??= []).push(v);
      }
    }

    if (Number.isFinite(ev.putMs) && ev.putMs >= 0) {
      putAttempts += 1;
      putMsSum += ev.putMs;
      if (putMsMax === null || ev.putMs > putMsMax) putMsMax = Math.round(ev.putMs);
    }

    if (typeof ev.err === 'string' && ev.err.trim()) {
      if (!lastError || ts >= lastError.at) {
        lastError = {
          at: ts,
          action: typeof ev.action === 'string' ? ev.action : 'error',
          err: redact(ev.err),
        };
      }
    }
  }

  return {
    total,
    counts,
    refresh: {
      attempts: refreshAttempts,
      ok: refreshOk,
      err: refreshErr,
      t3Closed,
      successRate: refreshAttempts > 0 ? refreshOk / refreshAttempts : null,
      avgMs: refreshMsCount > 0 ? Math.round(refreshMsSum / refreshMsCount) : null,
      maxMs: refreshMsMax,
      parts: Object.fromEntries(Object.entries(parts).map(([k, list]) => [k, avgMax(list, 'Ms')])),
    },
    ...Object.fromEntries(Object.entries(fallback).map(([kind, { ms, ...n }]) => [kind, { ...n, ...avgMax(ms, 'Ms') }])),
    cacheAge: Object.fromEntries(Object.entries(cacheAge).map(([k, list]) => [k, avgMax(list, 'Sec')])),
    put: {
      attempts: putAttempts,
      avgMs: putAttempts > 0 ? Math.round(putMsSum / putAttempts) : null,
      maxMs: putMsMax,
    },
    lastRunAt,
    lastRunAgeSec: lastRunAt !== null ? Math.max(0, Math.floor(nowSec) - lastRunAt) : null,
    lastAction,
    lastError,
    malformedLines,
  };
}

function avgMax(list, unit) {
  const avg = list.length ? Math.round(list.reduce((a, b) => a + b, 0) / list.length) : null;
  const max = list.length ? Math.round(Math.max(...list)) : null;
  return { count: list.length, [`avg${unit}`]: avg, [`max${unit}`]: max };
}

// ---------- usage history (pusher/out/history.jsonl) ----------

const PROVIDER_NAMES = { c: 'Claude', g: 'Gemini' };
const RESET_SHIFT_SEC = 600;

function countHistoryLines(file) {
  let n = 0;
  for (const f of [`${file}.1`, file]) {
    if (!existsSync(f)) continue;
    try {
      n += readFileSync(f, 'utf8').split(/\r?\n/).filter((l) => l.trim()).length;
    } catch {
      // Ignore unreadable file.
    }
  }
  return n;
}

/** Valid history records (`{ts, t, c, g}`), oldest first. Malformed lines are skipped. */
export function parseHistoryLines(lines) {
  const out = [];
  for (const raw of Array.isArray(lines) ? lines : []) {
    if (typeof raw !== 'string' || !raw.trim()) continue;
    let rec;
    try { rec = JSON.parse(raw); } catch { continue; }
    if (!rec || typeof rec !== 'object' || !Number.isFinite(rec.ts)) continue;
    out.push(rec);
  }
  return out.sort((a, b) => a.ts - b.ts);
}

function windowOf(prov, key) {
  const w = prov && typeof prov === 'object' ? prov[key] : null;
  if (!Array.isArray(w) || !Number.isFinite(w[0]) || w[0] < 0) return null;
  return { pct: w[0], reset: Number.isFinite(w[1]) ? w[1] : 0 };
}

/**
 * Stateful reset detector for one window series (call `step(sample)` per sample, oldest first).
 *
 * A sample `{pct, reset}` counts as a reset when either:
 * - the reset time moved later by >= 10 min compared with the last KNOWN reset time (idle samples
 *   with reset 0, e.g. `[0,0]` between windows, are skipped as anchors, so `[20,10h] -> [0,0] -> [5,17h]`
 *   counts once), or
 * - usage dropped by >= 30 points from the previous sample even though the reset time did not move
 *   (reset credit / early reset, e.g. `[95,10h] -> [0,10h]`).
 * No double count: a drop seen while the reset time was unknown (`[95,10h] -> [0,0]`) "uses up" the
 * next reset-time shift; once a known reset time confirms the old window is still running, that
 * pending state is cleared, so a later real rollover is counted again.
 */
export function createResetTracker() {
  let prev = null;
  let anchor = 0;
  let pending = false;
  return {
    step(cur) {
      let reset = false;
      const shifted = cur.reset > 0 && anchor > 0 && cur.reset - anchor >= RESET_SHIFT_SEC;
      const dropped = prev !== null && prev.pct - cur.pct >= 30;
      if (shifted) {
        reset = !pending;
        pending = false;
      } else if (dropped) {
        reset = true;
        pending = cur.reset <= 0;
      } else if (cur.reset > 0) {
        pending = false;
      }
      if (cur.reset > 0) anchor = cur.reset;
      prev = cur;
      return reset;
    },
  };
}

/**
 * Per provider and window (5h `s`, 7d `w`): samples, peak % (and when), how many times usage reached
 * >= 90% (entering the band, counted again after a reset), and how many resets were seen. Records
 * before `sinceSec` only seed the previous sample so the first in-window change is judged correctly.
 */
export function summarizeHistory(records, sinceSec = -Infinity, nowSec = Math.floor(Date.now() / 1000)) {
  const list = Array.isArray(records) ? records : [];
  const inWindow = list.filter((r) => r.ts >= sinceSec);
  const providers = {};
  for (const key of Object.keys(PROVIDER_NAMES)) {
    const res = { samples: 0 };
    for (const wk of ['s', 'w']) {
      let prev = null;
      let peak = null;
      let peakAt = null;
      let touches90 = 0;
      let resets = 0;
      const tracker = createResetTracker();
      for (const rec of list) {
        const cur = windowOf(rec[key], wk);
        if (!cur) continue;
        const reset = tracker.step(cur);
        if (rec.ts >= sinceSec) {
          if (reset) resets += 1;
          if (cur.pct >= 90 && (!prev || prev.pct < 90 || reset)) touches90 += 1;
          if (peak === null || cur.pct > peak) {
            peak = cur.pct;
            peakAt = rec.ts;
          }
        }
        prev = cur;
      }
      res[wk === 's' ? 'session' : 'weekly'] = { peakPct: peak, peakAt, touches90, resets };
    }
    res.samples = inWindow.filter((r) => windowOf(r[key], 's') || windowOf(r[key], 'w')).length;
    const lastWith = [...inWindow].reverse().find((r) => r[key] && typeof r[key] === 'object');
    res.credits = lastWith && Number.isFinite(lastWith[key].r) ? lastWith[key].r : null;
    providers[key] = res;
  }
  return {
    lines: inWindow.length,
    totalLines: list.length,
    firstAt: inWindow.length ? inWindow[0].ts : null,
    lastAt: inWindow.length ? inWindow[inWindow.length - 1].ts : null,
    lastAgeSec: inWindow.length ? Math.max(0, nowSec - inWindow[inWindow.length - 1].ts) : null,
    providers,
  };
}

/**
 * One-line battery drain from /api/diag `watch.batteryHistory`, e.g.
 * `18.2%/day (24h, 20.0h data), 21.0%/day (7d, 150.0h data), excl. charging`.
 * Returns null when the endpoint predates the feature or no hourly samples exist yet.
 */
export function formatBatteryDrain(history) {
  if (!history || typeof history !== 'object') return null;
  const parts = [];
  for (const [key, label] of [['h24', '24h'], ['d7', '7d']]) {
    const w = history.drain?.[key];
    if (!w) continue;
    if (Number.isFinite(w.pctPerDay)) {
      const hours = Number.isFinite(w.dataHours) ? `, ${w.dataHours}h data` : '';
      parts.push(`${w.pctPerDay}%/day (${label}${hours})`);
    } else {
      parts.push(`n/a (${label})`);
    }
  }
  // Split by screen mode (watch 1.0.1+): tells an always-on screen apart from everything else.
  for (const [key, label] of [['aod', 'always-on'], ['off', 'screen off']]) {
    const w = history.drain?.[key];
    if (Number.isFinite(w?.pctPerDay)) parts.push(`${w.pctPerDay}%/day (${label}, ${w.dataHours}h data)`);
  }
  if (!parts.length) return null;
  if (!Number.isFinite(history.samples) || history.samples === 0) {
    return `no hourly battery samples yet (collected from the next watch request)`;
  }
  const ex = history.excluded;
  const skipped = ex && (ex.chargingHours > 0 || ex.gapHours > 0)
    ? `; skipped ${ex.chargingHours ?? 0}h charging + ${ex.gapHours ?? 0}h gaps (7d)`
    : '';
  return `${parts.join(', ')}, excl. charging${skipped}`;
}

export function formatHistoryReport(out) {
  const h = out.history;
  const nowSec = out.generatedAt ?? Math.floor(Date.now() / 1000);
  const span = out.windowHours ? `last ${out.windowHours}h` : 'all';
  const lines = [`T3 Gauge usage history (${span}; ${h.lines} of ${h.totalLines} lines)`, '='.repeat(60)];
  if (!h.lines) {
    lines.push('  No history in this window (pusher/out/history.jsonl is written by the scheduled pusher).');
  } else {
    lines.push(`  Range       : ${fmtDuration(Math.max(0, nowSec - h.firstAt))} ago → ${fmtDuration(h.lastAgeSec)} ago`);
    for (const [key, name] of Object.entries(PROVIDER_NAMES)) {
      const p = h.providers[key];
      if (!p || !p.samples) {
        lines.push(`  ${name.padEnd(12)}: no data`);
        continue;
      }
      const fmt = (label, w) => {
        if (w.peakPct === null) return `${label} n/a`;
        const ago = Number.isFinite(w.peakAt) ? ` (${fmtDuration(Math.max(0, nowSec - w.peakAt))} ago)` : '';
        return `${label} peak ${w.peakPct}%${ago}, >=90% ${w.touches90}x, ${w.resets} reset(s)`;
      };
      const credits = p.credits !== null ? ` | ${p.credits} reset credit(s)` : '';
      lines.push(`  ${name.padEnd(12)}: ${fmt('5h', p.session)} | ${fmt('7d', p.weekly)}${credits}`);
    }
  }
  if (Array.isArray(out.records)) {
    lines.push('');
    lines.push('[Raw lines]');
    for (const r of out.records) lines.push(`  ${JSON.stringify(r)}`);
  }
  return lines.join('\n');
}

async function fetchDiag(diagUrl, pushSecret, { limit = 50, timeoutMs = 10000 } = {}) {
  if (!diagUrl) {
    return {
      ok: false,
      status: null,
      error: 'DIAG_URL not set and could not be derived from PUSH_URL',
    };
  }
  if (!pushSecret) {
    return {
      ok: false,
      status: null,
      url: sanitizeUrl(diagUrl),
      error: 'PUSH_SECRET is not set (configure pusher/.env)',
    };
  }
  if (!/^https:\/\//i.test(diagUrl) && !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//i.test(diagUrl)) {
    return {
      ok: false,
      status: null,
      url: sanitizeUrl(diagUrl),
      error: 'DIAG_URL must use https:// (http:// is only allowed for localhost)',
    };
  }

  let reqUrl;
  try {
    const u = new URL(diagUrl);
    u.searchParams.set('limit', String(limit));
    reqUrl = u.toString();
  } catch {
    return {
      ok: false,
      status: null,
      error: 'Invalid DIAG_URL',
    };
  }

  const displayUrl = sanitizeUrl(diagUrl);
  try {
    const res = await fetch(reqUrl, {
      method: 'GET',
      headers: { authorization: `Bearer ${pushSecret}` },
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (res.status === 404) {
      return {
        ok: false,
        status: 404,
        notDeployed: true,
        url: displayUrl,
        error: 'Endpoint /api/diag not deployed yet (HTTP 404)',
      };
    }
    if (res.status === 401 || res.status === 403) {
      return {
        ok: false,
        status: res.status,
        url: displayUrl,
        error: `Unauthorized (HTTP ${res.status}; check PUSH_SECRET)`,
      };
    }
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        url: displayUrl,
        error: `Endpoint returned HTTP ${res.status}`,
      };
    }

    let data;
    try {
      data = await res.json();
    } catch {
      return {
        ok: false,
        status: res.status,
        url: displayUrl,
        error: `Endpoint returned invalid JSON (HTTP ${res.status})`,
      };
    }
    return {
      ok: true,
      status: res.status,
      url: displayUrl,
      data,
    };
  } catch (err) {
    return {
      ok: false,
      status: null,
      offline: true,
      url: displayUrl,
      error: describeError(err),
    };
  }
}

const OUR_APP_RE = /t3\s*gauge|aiusage|ai usage/i;

function pickLatestCrash(list) {
  let latest = null;
  let latestMs = -Infinity;
  for (const c of list) {
    const parsed = c.time ? Date.parse(c.time) : Number.NaN;
    if (Number.isFinite(parsed)) {
      if (parsed >= latestMs) {
        latestMs = parsed;
        latest = c;
      }
    } else if (latestMs === -Infinity) {
      latest = c;
    }
  }
  return latest;
}

// Parse Connect IQ CIQ_LOG.YAML crash log without external YAML libraries.
export function parseCiqLogYaml(text) {
  if (typeof text !== 'string' || !text.trim()) {
    return { count: 0, countOurs: 0, latest: null, latestOurs: null, crashes: [] };
  }

  let chunks = text.split(/^---\s*$/m).map((c) => c.trim()).filter(Boolean);
  if (chunks.length <= 1 && /^Error\s*:/im.test(text)) {
    // Fallback if a log has multiple Error: blocks without --- separators.
    chunks = text.split(/(?=^Error\s*:)/im).map((c) => c.trim()).filter(Boolean);
  }

  const crashes = [];
  for (const chunk of chunks) {
    const errMatch = chunk.match(/^\s*Error\s*:\s*(.+)$/im);
    const timeMatch = chunk.match(/^\s*Time\s*:\s*(.+)$/im);
    const appnameMatch = chunk.match(/^\s*Appname\s*:\s*(.+)$/im);
    const filenameMatch = chunk.match(/^\s*Filename\s*:\s*(.+)$/im);
    if (!errMatch && !timeMatch) continue;
    const stripQuotes = (s) => s.trim().replace(/^(['"])(.*)\1$/, '$2');
    const appname = appnameMatch ? stripQuotes(appnameMatch[1]) : null;
    const filename = filenameMatch ? stripQuotes(filenameMatch[1]) : null;
    const ours = OUR_APP_RE.test(`${filename || ''} ${appname || ''}`);
    crashes.push({
      error: errMatch ? redact(stripQuotes(errMatch[1])) : 'Unknown error',
      time: timeMatch ? stripQuotes(timeMatch[1]) : null,
      app: appname || filename || null,
      ours,
    });
  }

  const oursList = crashes.filter((c) => c.ours);
  return {
    count: crashes.length,
    countOurs: oursList.length,
    latest: pickLatestCrash(crashes),
    latestOurs: pickLatestCrash(oursList),
    crashes,
  };
}

export function readWatchUsbLogs(logsRoot) {
  const safePath = maskHome(logsRoot);
  if (!logsRoot || !existsSync(logsRoot)) {
    return { present: false, path: safePath };
  }

  let entries;
  try {
    entries = readdirSync(logsRoot, { withFileTypes: true });
  } catch (err) {
    return { present: false, path: safePath, error: describeError(err) };
  }

  const subdirs = entries
    .filter((d) => d.isDirectory())
    .map((d) => {
      const full = join(logsRoot, d.name);
      let mtimeMs = 0;
      try { mtimeMs = statSync(full).mtimeMs; } catch {}
      return { name: d.name, path: full, mtimeMs };
    })
    .sort((a, b) => (b.mtimeMs - a.mtimeMs) || b.name.localeCompare(a.name));

  const targetDir = subdirs.length > 0 ? subdirs[0].path : logsRoot;
  const snapshotName = subdirs.length > 0 ? subdirs[0].name : null;
  let mtimeSec = null;
  try { mtimeSec = Math.floor(statSync(targetDir).mtimeMs / 1000); } catch {}

  const files = collectFiles(targetDir, 4);
  const byLower = (name) => files.find((f) => basename(f).toLowerCase() === name) || null;
  const ciqFiles = [byLower('ciq_log.yaml') || byLower('ciq_log.yml'), byLower('ciq_log.bak')].filter(Boolean);
  // Jam memetakan app per UUID ke nama PRG saat pertama dipasang (AiUsage.prg), jadi println bisa
  // masuk ke AiUsage.TXT walau PRG sekarang T3Gauge.prg. .BAK dulu supaya urutannya kronologis.
  const appLogFiles = ['aiusage.bak', 'aiusage.txt', 't3gauge.bak', 't3gauge.txt'].map(byLower).filter(Boolean);
  const errLogFile = byLower('err_log.txt');

  let ciqLog = { found: false, file: null, files: [], crashCount: 0, crashCountAll: 0, latestCrash: null };
  if (ciqFiles.length > 0) {
    try {
      const combined = ciqFiles.map((f) => readFileSync(f, 'utf8')).join('\n---\n');
      const parsed = parseCiqLogYaml(combined);
      const names = ciqFiles.map((f) => basename(f));
      ciqLog = {
        found: true,
        file: names.join(' + '),
        files: names,
        crashCount: parsed.countOurs,
        crashCountAll: parsed.count,
        latestCrash: parsed.latestOurs,
      };
    } catch (err) {
      ciqLog = {
        found: true,
        file: ciqFiles.map((f) => basename(f)).join(' + '),
        files: ciqFiles.map((f) => basename(f)),
        crashCount: 0,
        crashCountAll: 0,
        latestCrash: null,
        error: describeError(err),
      };
    }
  }

  let appLog = { found: false, file: null, files: [], lines: 0, bytes: 0 };
  if (appLogFiles.length > 0) {
    try {
      let totalLines = 0;
      let totalBytes = 0;
      for (const f of appLogFiles) {
        const text = readFileSync(f, 'utf8');
        totalLines += text.split(/\r?\n/).filter((l) => l.trim().length > 0).length;
        totalBytes += Buffer.byteLength(text, 'utf8');
      }
      const names = appLogFiles.map((f) => basename(f));
      appLog = {
        found: true,
        file: names.join(' + '),
        files: names,
        lines: totalLines,
        bytes: totalBytes,
      };
    } catch (err) {
      appLog = {
        found: true,
        file: appLogFiles.map((f) => basename(f)).join(' + '),
        files: appLogFiles.map((f) => basename(f)),
        lines: 0,
        bytes: 0,
        error: describeError(err),
      };
    }
  }

  let errLog = { found: false, file: null, bytes: 0 };
  if (errLogFile) {
    try {
      errLog = { found: true, file: basename(errLogFile), bytes: statSync(errLogFile).size };
    } catch (err) {
      errLog = { found: true, file: basename(errLogFile), bytes: 0, error: describeError(err) };
    }
  }

  return {
    present: true,
    path: safePath,
    snapshotName,
    mtimeSec,
    ciqLog,
    appLog,
    errLog,
  };
}

function collectFiles(dir, maxDepth, depth = 0) {
  if (depth > maxDepth) return [];
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const out = [];
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isFile()) out.push(full);
    else if (entry.isDirectory()) out.push(...collectFiles(full, maxDepth, depth + 1));
  }
  return out;
}

export function formatHealthReport(report) {
  const lines = [];
  const nowSec = report.generatedAt ?? Math.floor(Date.now() / 1000);

  lines.push(`T3 Gauge Health (window: last ${report.windowHours}h)`);
  lines.push('='.repeat(60));

  // 1. Local Pusher
  lines.push('');
  lines.push('[Pusher — local]');
  const w = report.pusher?.window;
  const stats = report.pusher?.state?.stats;

  if (!report.pusher?.eventsFileExists && !report.pusher?.state) {
    lines.push('  Status      : no local telemetry yet (pusher/out/events.jsonl not found)');
  } else {
    if (w && w.lastRunAt !== null) {
      const status = w.lastAction === 'error'
        ? 'WARN (last run failed)'
        : (Number.isFinite(w.lastRunAgeSec) && w.lastRunAgeSec > 300 ? 'WARN (stale)' : 'OK');
      lines.push(`  Status      : ${status} — last run ${fmtDuration(w.lastRunAgeSec)} ago (${w.lastAction ?? 'unknown'})`);
    } else if (report.pusher?.state?.sentAt) {
      const age = Math.max(0, nowSec - report.pusher.state.sentAt);
      lines.push(`  Status      : no events.jsonl yet (last PUT ${fmtDuration(age)} ago from state.json)`);
    } else {
      lines.push('  Status      : no runs recorded yet');
    }

    if (w) {
      const c = w.counts;
      const dryPart = c['dry-run'] ? `, dry-run ${c['dry-run']}` : '';
      lines.push(
        `  Runs (${report.windowHours}h)  : ${w.total} total (sent ${c.sent}, heartbeat ${c.heartbeat}, skipped ${c.skipped}${dryPart}, error ${c.error})`,
      );

      if (w.refresh.attempts > 0) {
        const pct = Math.round(w.refresh.successRate * 100);
        const lat = w.refresh.avgMs !== null ? `, avg ${w.refresh.avgMs}ms, max ${w.refresh.maxMs}ms` : '';
        lines.push(`  T3 Refresh  : ${w.refresh.ok}/${w.refresh.attempts} ok (${pct}%)${lat}`);
      } else {
        lines.push('  T3 Refresh  : 0 attempts');
      }
      if (w.refresh.t3Closed > 0) {
        lines.push(`  T3 closed   : ${w.refresh.t3Closed} run(s) idle (T3 not running, refresh skipped; not an error)`);
      }
      for (const [label, f] of [['Claude CLI', w.cli], ['agy CLI', w.agy]]) {
        if (!(f?.ok > 0 || f?.err > 0)) continue;
        lines.push(`  ${label.padEnd(12)}: ${f.ok} ok / ${f.err} err as fallback source (avg ${f.avgMs ?? 'N/A'} ms, max ${f.maxMs ?? 'N/A'} ms)`);
      }

      const rp = w.refresh.parts;
      if (rp && (rp.issue.count || rp.rpc.count || rp.revoke.count)) {
        const part = (label, x) => (x.count ? `${label} avg ${x.avgMs}ms/max ${x.maxMs}ms` : `${label} n/a`);
        lines.push(`  Refresh parts: ${part('issue', rp.issue)}, ${part('rpc', rp.rpc)}, ${part('revoke', rp.revoke)}`);
      }
      const ca = w.cacheAge || {};
      const caParts = Object.entries(ca)
        .filter(([, x]) => x.count)
        .map(([k, x]) => `${PROVIDER_NAMES[k] ?? k} avg ${fmtDuration(x.avgSec)}/max ${fmtDuration(x.maxSec)}`);
      if (caParts.length) lines.push(`  Cache age   : ${caParts.join(', ')} (at run start)`);

      if (w.put.attempts > 0) {
        lines.push(`  PUT Latency : avg ${w.put.avgMs}ms, max ${w.put.maxMs}ms (${w.put.attempts} puts)`);
      } else {
        lines.push('  PUT Latency : no PUTs in window');
      }

      if (w.lastError) {
        const errAge = fmtDuration(Math.max(0, nowSec - w.lastError.at));
        lines.push(`  Last Error  : ${errAge} ago — ${w.lastError.err}`);
      }
    }

    if (Number.isFinite(report.pusher?.historyLines)) {
      lines.push(`  History     : ${report.pusher.historyLines} line(s) in history.jsonl (summary: --history [hours])`);
    }

    if (stats) {
      lines.push(
        `  State Stats : ${stats.runs} runs, ${stats.sent} sent, ${stats.heartbeat} hb, ${stats.skipped} skip, refresh ${stats.refreshOk} ok/${stats.refreshErr} err${stats.t3Closed ? `, ${stats.t3Closed} t3-closed` : ''}, ${stats.putErr} putErr`,
      );
      if (!w?.lastError && stats.lastErr) {
        const errTs = normalizeSec(stats.lastErrAt);
        const ageTxt = errTs !== null ? `${fmtDuration(Math.max(0, nowSec - errTs))} ago — ` : '';
        lines.push(`  Last Error  : ${ageTxt}${redact(stats.lastErr)}`);
      }
    }
  }

  // 2. Remote Endpoint & Watch
  lines.push('');
  lines.push('[Endpoint & Watch — remote]');
  const r = report.remote;
  if (r?.skipped) {
    lines.push(`  Skipped (${r.reason})`);
  } else if (!r?.ok) {
    if (r?.url) lines.push(`  Endpoint    : ${r.url}`);
    lines.push(`  Status      : unavailable — ${r?.error ?? 'unknown error'}`);
  } else {
    const d = r.data || {};
    const remoteNow = Number.isFinite(d.now) ? d.now : nowSec;
    lines.push(`  Endpoint    : ${r.url} (HTTP ${r.status})`);

    if (d.snapshot) {
      const snapAge = Number.isFinite(d.snapshot.age) ? fmtDuration(d.snapshot.age) : 'n/a';
      const tAge = Number.isFinite(d.snapshot.t) ? fmtDuration(Math.max(0, remoteNow - d.snapshot.t)) : 'n/a';
      lines.push(`  Snapshot    : endpoint age ${snapAge}, T3 data age ${tAge}`);
    } else {
      lines.push('  Snapshot    : none stored');
    }

    const watch = d.watch;
    if (!watch || (!watch.latest && !watch.count)) {
      lines.push('  Watch       : no watch telemetry received yet');
    } else {
      const lat = watch.latest || {};
      const ver = lat.ver ? `v${lat.ver}` : 'unknown ver';
      const seenAge = Number.isFinite(watch.lastSeenAgeSec) ? `${fmtDuration(watch.lastSeenAgeSec)} ago` : 'n/a';
      const okErr = Number.isFinite(lat.ok) || Number.isFinite(lat.er)
        ? `, ${lat.ok ?? 0} ok / ${lat.er ?? 0} err`
        : '';
      lines.push(`  Watch       : ${ver}, last seen ${seenAge} (${watch.count ?? 0} events${okErr})`);

      const sum = watch.summary || {};
      if (sum.bySrc) {
        const b = sum.bySrc.b ?? 0;
        const g = sum.bySrc.g ?? 0;
        const a = sum.bySrc.a ?? 0;
        lines.push(`  Sources     : bg ${b}, glance ${g}, app ${a}`);
      }
      if (sum.latencyMs && (sum.latencyMs.avg != null || sum.latencyMs.max != null)) {
        const parts = [];
        if (sum.latencyMs.avg != null) parts.push(`avg ${Math.round(sum.latencyMs.avg)}ms`);
        if (sum.latencyMs.p95 != null) parts.push(`p95 ${Math.round(sum.latencyMs.p95)}ms`);
        if (sum.latencyMs.max != null) parts.push(`max ${Math.round(sum.latencyMs.max)}ms`);
        lines.push(`  Latency     : ${parts.join(', ')}`);
      }
      if (sum.peakMemBytes) {
        const parts = [];
        if (sum.peakMemBytes.b != null) parts.push(`bg ${fmtKb(sum.peakMemBytes.b)}`);
        if (sum.peakMemBytes.g != null) parts.push(`glance ${fmtKb(sum.peakMemBytes.g)}`);
        if (sum.peakMemBytes.a != null) parts.push(`app ${fmtKb(sum.peakMemBytes.a)}`);
        if (parts.length) lines.push(`  Peak Memory : ${parts.join(', ')}`);
      }
      if (sum.battery && sum.battery.latest != null) {
        const minMax = sum.battery.min != null && sum.battery.max != null
          ? ` (min ${sum.battery.min}%, max ${sum.battery.max}%)`
          : '';
        lines.push(`  Battery     : ${sum.battery.latest}%${minMax}`);
      }
      const drainLine = formatBatteryDrain(watch.batteryHistory);
      if (drainLine) lines.push(`  Drain       : ${drainLine}`);
      if (sum.lastError && sum.lastError.code != null) {
        const atTxt = Number.isFinite(sum.lastError.at)
          ? ` (${fmtDuration(Math.max(0, remoteNow - sum.lastError.at))} ago)`
          : '';
        lines.push(`  Last Error  : code ${sum.lastError.code}${atTxt}`);
      }
      if (Array.isArray(sum.topErrors) && sum.topErrors.length) {
        lines.push(`  Top Errors  : ${sum.topErrors.map((e) => `${e.code} x${e.count}`).join(', ')} (cumulative on watch)`);
      }
      if (sum.lastNotif) {
        lines.push(`  Last Alert  : ${formatNotif(sum.lastNotif, remoteNow)}`);
      }
      if (sum.ui) {
        const u = sum.ui;
        const pages = Array.isArray(u.pages) ? `pages ${u.pages.join('/')}` : 'pages n/a';
        const n = (v) => (v == null ? 'n/a' : v);
        lines.push(`  UI Usage    : ${pages}, START ${n(u.start)}, Settings ${n(u.settings)}, Diagnostics ${n(u.diagnostics)}, Open ${n(u.open)}, glance ${n(u.glance)}`);
      }
      if (sum.settings) {
        lines.push(`  Settings    : alerts ${sum.settings.alerts ? 'on' : 'off'}${sum.settings.at != null ? ` at ${sum.settings.at}%` : ''}`);
      }
      if (sum.clockSkewSec && sum.clockSkewSec.count > 0) {
        const k = sum.clockSkewSec;
        const warn = Math.abs(k.latest) > 120 ? ' WARN (reset times on the watch may be off)' : '';
        lines.push(`  Clock Skew  : ${fmtSigned(k.latest)} (min ${fmtSigned(k.min)}, max ${fmtSigned(k.max)}; server - watch, incl. transit)${warn}`);
      }
      if (sum.firmware) {
        lines.push(`  Firmware    : ${sum.firmware.fw}${sum.firmware.ciq ? ` (Connect IQ ${sum.firmware.ciq})` : ''}`);
      }
      if (sum.bleSkips != null) {
        lines.push(`  BLE Skips   : ${sum.bleSkips} background run(s) skipped while the phone was disconnected`);
      }
    }
  }

  // 3. Local Watch USB Logs
  lines.push('');
  lines.push('[Watch USB Logs — local]');
  const usb = report.usbLogs;
  if (!usb?.present) {
    lines.push('  Directory   : not found (watch/out/logs/)');
  } else {
    const snapLabel = usb.snapshotName ? usb.snapshotName : '(root)';
    const ageLabel = Number.isFinite(usb.mtimeSec) ? `, ${fmtDuration(Math.max(0, nowSec - usb.mtimeSec))} ago` : '';
    lines.push(`  Snapshot    : ${snapLabel}${ageLabel}`);

    if (usb.ciqLog?.found) {
      const ours = usb.ciqLog.crashCount ?? 0;
      const all = usb.ciqLog.crashCountAll ?? ours;
      const other = Math.max(0, all - ours);
      if (ours === 0) {
        const extra = other > 0 ? `, ${other} other app` : '';
        lines.push(`  CIQ_LOG     : ${usb.ciqLog.file} (0 T3 Gauge crashes${extra})`);
      } else {
        const lc = usb.ciqLog.latestCrash;
        const detail = lc
          ? ` — latest: ${lc.error}${lc.time ? ` @ ${lc.time}` : ''}${lc.app ? ` (${lc.app})` : ''}`
          : '';
        const totalTxt = other > 0 ? ` (of ${all} total)` : '';
        lines.push(`  CIQ_LOG     : ${ours} T3 Gauge crash(es)${totalTxt}${detail}`);
      }
    } else {
      lines.push('  CIQ_LOG     : none found');
    }

    if (usb.errLog?.found) {
      lines.push(`  ERR_LOG.txt : PRESENT (${fmtKb(usb.errLog.bytes)}) — device crash log`);
    }

    if (usb.appLog?.found) {
      lines.push(`  App log     : ${usb.appLog.lines} lines (${fmtKb(usb.appLog.bytes)}) [${usb.appLog.file}]`);
    } else {
      lines.push('  App log     : none found (AiUsage.TXT / T3Gauge.TXT)');
    }
  }

  return lines.join('\n');
}

// ---------- helpers ----------

const NOTIF_KIND_TEXT = { alert: '5h alert', reset: '5h reset', 'reset-weekly-high': '5h reset, 7d still high', 'weekly-alert': '7d alert', 'weekly-reset': '7d reset' };

const NOTIF_PROVIDER_NAME = { claude: 'Claude', gemini: 'Gemini', codex: 'Codex', other: 'Other' };

function formatNotif(n, nowSec) {
  const name = NOTIF_PROVIDER_NAME[n.provider] ?? String(n.provider);
  const kind = NOTIF_KIND_TEXT[n.kind] ?? String(n.kind);
  const pct = Number.isFinite(n.pct) ? ` at ${n.pct}%` : '';
  const ago = Number.isFinite(n.at) ? `, ${fmtDuration(Math.max(0, nowSec - n.at))} ago` : '';
  return `${name} ${kind}${pct}${ago}`;
}

function fmtSigned(sec) {
  if (!Number.isFinite(sec)) return 'n/a';
  return `${sec < 0 ? '-' : '+'}${Math.abs(Math.round(sec))}s`;
}

function readEventLines(eventsFile) {
  const out = [];
  for (const file of [`${eventsFile}.1`, eventsFile]) {
    if (!existsSync(file)) continue;
    try {
      const content = readFileSync(file, 'utf8');
      if (content) out.push(...content.split(/\r?\n/));
    } catch {
      // Ignore unreadable file.
    }
  }
  return out;
}

function readJsonSafe(file) {
  if (!existsSync(file)) return null;
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function sanitizeUrl(raw) {
  try {
    const u = new URL(raw);
    u.username = '';
    u.password = '';
    u.search = '';
    u.hash = '';
    return u.toString();
  } catch {
    return '[invalid-url]';
  }
}

function normalizeSec(ts) {
  if (!Number.isFinite(ts) || ts <= 0) return null;
  return ts > 1e12 ? Math.floor(ts / 1000) : Math.floor(ts);
}

function fmtKb(bytes) {
  if (!Number.isFinite(bytes)) return 'n/a';
  return `${(bytes / 1024).toFixed(1)} KB`;
}

export function fmtDuration(sec) {
  if (!Number.isFinite(sec) || sec < 0) return 'n/a';
  const s = Math.floor(sec);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m${s % 60 ? `${s % 60}s` : ''}`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h}h${m % 60 ? `${m % 60}m` : ''}`;
  const d = Math.floor(h / 24);
  return `${d}d${h % 24 ? `${h % 24}h` : ''}`;
}

function maskHome(p) {
  if (typeof p !== 'string' || !p) return p;
  const home = homedir();
  return home ? p.split(home).join('~') : p;
}

// Pesan error + penyebabnya (`fetch failed` dari undici menyembunyikan ENOTFOUND/ECONNRESET/... di `err.cause`).
// Hasil selalu lewat redact().
export function describeError(err) {
  const base = String(err?.message ?? err);
  const c = err?.cause;
  let cause;
  if (c && typeof c === 'object') cause = c.code || c.message || c.errors?.[0]?.code || c.errors?.[0]?.message;
  else if (typeof c === 'string') cause = c;
  const text = cause && !base.includes(String(cause)) ? `${base} (${cause})` : base;
  return redact(text);
}

export function redact(s, extraSecrets) {
  let out = String(s);
  for (const secret of SECRETS) out = out.split(secret).join('[REDACTED]');
  if (extraSecrets) {
    for (const secret of extraSecrets) {
      if (typeof secret === 'string' && secret.length >= 4) {
        out = out.split(secret).join('[REDACTED]');
      }
    }
  }
  return out
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]')
    .replace(/Basic\s+[A-Za-z0-9._~+/=-]+/gi, 'Basic [REDACTED]')
    .replace(/([?&](?:t|token|key)=)[^&\s#"]+/gi, '$1[REDACTED]')
    .replace(/(x-read-token["']?\s*[:=]\s*["']?)[^"'\s,&}]+/gi, '$1[REDACTED]')
    .replace(/("?(?:token|secret|authorization|api[_-]?key|password)"?\s*[:=]\s*"?)[^"\s,&}]+/gi, '$1[REDACTED]');
}

function loadDotEnv(file) {
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
}

// Di akhir file: konstanta modul (const) harus sudah terinisialisasi sebelum main() jalan.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(`health error: ${describeError(err)}`);
    process.exitCode = 1;
  });
}
