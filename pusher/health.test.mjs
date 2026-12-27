import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  deriveDiagUrl,
  summarizeEvents,
  parseCiqLogYaml,
  readWatchUsbLogs,
  parseCliArgs,
  formatHealthReport,
  summarizeHistory,
  createResetTracker,
  parseHistoryLines,
  formatHistoryReport,
  formatBatteryDrain,
  redact,
  describeError,
} from './health.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));

test('deriveDiagUrl replaces trailing /api/usage with /api/diag and rejects unrelated paths', () => {
  assert.equal(deriveDiagUrl('https://t3-gauge.vercel.app/api/usage'), 'https://t3-gauge.vercel.app/api/diag');
  assert.equal(deriveDiagUrl('https://t3-gauge.vercel.app/api/usage/'), 'https://t3-gauge.vercel.app/api/diag');
  assert.equal(deriveDiagUrl('https://t3-gauge.vercel.app/api/usage?foo=1#x'), 'https://t3-gauge.vercel.app/api/diag');
  assert.equal(deriveDiagUrl('http://127.0.0.1:8787/api/usage'), 'http://127.0.0.1:8787/api/diag');
  assert.equal(deriveDiagUrl('https://example.com/v1/api/usage'), 'https://example.com/v1/api/diag');
  assert.equal(deriveDiagUrl('https://example.com/other'), '');
  assert.equal(deriveDiagUrl('not-a-url'), '');
  assert.equal(deriveDiagUrl(''), '');
});

test('summarizeEvents aggregates window metrics, refresh success ratio, latencies, and last error', () => {
  const nowSec = 1_800_000_000;
  const sinceSec = nowSec - 24 * 3600;
  const lines = [
    // Outside window: should not be counted in window totals
    JSON.stringify({
      ts: sinceSec - 600,
      action: 'sent',
      refreshed: true,
      refreshOk: true,
      refreshMs: 9999,
      putMs: 9999,
      err: 'old error',
    }),
    'not-valid-json',
    '',
    JSON.stringify({
      ts: nowSec - 300,
      action: 'sent',
      refreshed: true,
      refreshOk: true,
      refreshMs: 1200,
      putMs: 250,
      httpStatus: 200,
      bytes: 170,
      err: null,
    }),
    JSON.stringify({
      ts: nowSec - 240,
      action: 'skipped',
      refreshed: false,
      refreshOk: null,
      refreshMs: null,
      putMs: null,
      httpStatus: null,
      bytes: 170,
      err: null,
    }),
    JSON.stringify({
      ts: nowSec - 180,
      action: 'heartbeat',
      refreshed: true,
      refreshOk: false,
      refreshMs: 3000,
      putMs: 450,
      httpStatus: 200,
      bytes: 170,
      err: 'refresh: timeout',
    }),
    JSON.stringify({
      ts: nowSec - 60,
      action: 'error',
      refreshed: false,
      refreshOk: null,
      refreshMs: null,
      putMs: 800,
      httpStatus: 502,
      bytes: 170,
      err: 'endpoint balas HTTP 502 with Bearer superSecret999',
    }),
  ];

  const sum = summarizeEvents(lines, sinceSec, nowSec);
  assert.equal(sum.total, 4);
  assert.deepEqual(sum.counts, { sent: 1, heartbeat: 1, skipped: 1, 'dry-run': 0, error: 1 });
  assert.equal(sum.refresh.attempts, 2);
  assert.equal(sum.refresh.ok, 1);
  assert.equal(sum.refresh.err, 1);
  assert.equal(sum.refresh.successRate, 0.5);
  assert.equal(sum.refresh.avgMs, 2100);
  assert.equal(sum.refresh.maxMs, 3000);
  assert.equal(sum.put.attempts, 3);
  assert.equal(sum.put.avgMs, 500);
  assert.equal(sum.put.maxMs, 800);
  assert.equal(sum.lastRunAt, nowSec - 60);
  assert.equal(sum.lastRunAgeSec, 60);
  assert.equal(sum.lastAction, 'error');
  assert.equal(sum.malformedLines, 1);
  assert.equal(sum.lastError.at, nowSec - 60);
  assert.ok(!sum.lastError.err.includes('superSecret999'));
  assert.ok(sum.lastError.err.includes('[REDACTED]'));
});

test('summarizeEvents handles empty input and old-only events cleanly', () => {
  const empty = summarizeEvents([], 1000, 2000);
  assert.equal(empty.total, 0);
  assert.equal(empty.refresh.successRate, null);
  assert.equal(empty.put.avgMs, null);
  assert.equal(empty.lastRunAt, null);
  assert.equal(empty.lastRunAgeSec, null);

  const oldOnly = summarizeEvents([{ ts: 500, action: 'skipped' }], 1000, 2000);
  assert.equal(oldOnly.total, 0);
  assert.equal(oldOnly.lastRunAt, 500);
  assert.equal(oldOnly.lastRunAgeSec, 1500);
});

test('parseCiqLogYaml handles SDK format without ---, prefers Appname, and filters T3 Gauge crashes', () => {
  const yaml = [
    'Error: Out Of Memory Error',
    'Details: Out of memory',
    'Time: 2026-12-14T10:00:00Z',
    'Filename: T3GAUGE',
    'Appname: T3 Gauge',
    'Stack:',
    '  - pc: 0x100000ef',
    "    File: 'C:\\src\\Diag.mc'",
    '    Line: 53',
    '    Function: recordFetch',
    'Error: Unhandled Exception',
    "Time: '2026-12-15T08:30:00Z'",
    'Filename: OTHERAPP',
    'Appname: Other Watch Face',
  ].join('\n');

  const parsed = parseCiqLogYaml(yaml);
  assert.equal(parsed.count, 2);
  assert.equal(parsed.countOurs, 1);
  assert.deepEqual(parsed.latest, {
    error: 'Unhandled Exception',
    time: '2026-12-15T08:30:00Z',
    app: 'Other Watch Face',
    ours: false,
  });
  assert.deepEqual(parsed.latestOurs, {
    error: 'Out Of Memory Error',
    time: '2026-12-14T10:00:00Z',
    app: 'T3 Gauge',
    ours: true,
  });
});

test('readWatchUsbLogs inspects flat YYYYMMDD-HHMMSS snapshot including .BAK and ERR_LOG.txt', () => {
  const dir = mkdtempSync(join(tmpdir(), 't3-gauge-usb-'));
  try {
    const oldSnap = join(dir, '20261214-100000');
    const newSnap = join(dir, '20261215-160000');
    mkdirSync(oldSnap, { recursive: true });
    mkdirSync(newSnap, { recursive: true });
    writeFileSync(join(oldSnap, 'T3Gauge.TXT'), 'old line\n');
    writeFileSync(join(newSnap, 'CIQ_LOG.YAML'), 'Error: Other Crash\nTime: 2026-12-15T15:59:00Z\nFilename: OTHERAPP\nAppname: Other\n');
    writeFileSync(join(newSnap, 'CIQ_LOG.BAK'), 'Error: Symbol Not Found\nTime: 2026-12-15T15:55:00Z\nFilename: T3GAUGE\nAppname: T3 Gauge\n');
    writeFileSync(join(newSnap, 'T3Gauge.TXT'), 'line1\nline2\nline3\n');
    writeFileSync(join(newSnap, 'T3Gauge.BAK'), 'archived1\n');
    writeFileSync(join(newSnap, 'ERR_LOG.txt'), 'device crash dump');

    const oldDate = new Date('2026-12-14T10:00:00Z');
    const newDate = new Date('2026-12-15T16:00:00Z');
    utimesSync(oldSnap, oldDate, oldDate);
    utimesSync(newSnap, newDate, newDate);

    const res = readWatchUsbLogs(dir);
    assert.equal(res.present, true);
    assert.equal(res.snapshotName, '20261215-160000');
    assert.equal(res.ciqLog.found, true);
    assert.equal(res.ciqLog.crashCount, 1);
    assert.equal(res.ciqLog.crashCountAll, 2);
    assert.equal(res.ciqLog.latestCrash.error, 'Symbol Not Found');
    assert.equal(res.appLog.found, true);
    assert.equal(res.appLog.lines, 4);
    assert.equal(res.errLog.found, true);

    const missing = readWatchUsbLogs(join(dir, 'does-not-exist'));
    assert.equal(missing.present, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('readWatchUsbLogs reads AiUsage.TXT/.BAK (app storage keeps its first PRG name after the rename)', () => {
  const dir = mkdtempSync(join(tmpdir(), 't3-gauge-usb-'));
  try {
    const snap = join(dir, '20261216-010000');
    mkdirSync(snap, { recursive: true });
    writeFileSync(join(snap, 'AiUsage.BAK'), 'a1\na2\n');
    writeFileSync(join(snap, 'AiUsage.TXT'), 'a3\n');
    writeFileSync(join(snap, 'T3Gauge.TXT'), '\r\n');

    const res = readWatchUsbLogs(dir);
    assert.equal(res.appLog.found, true);
    assert.equal(res.appLog.lines, 3);
    assert.deepEqual(res.appLog.files, ['AiUsage.BAK', 'AiUsage.TXT', 'T3Gauge.TXT']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('parseCliArgs parses valid flags and rejects bad numeric args', () => {
  assert.deepEqual(parseCliArgs([]), { help: false, json: false, localOnly: false, hours: 24, limit: 50, history: null, raw: false });
  assert.deepEqual(parseCliArgs(['--json', '--local-only', '--hours', '6', '--limit', '10']), {
    help: false,
    json: true,
    localOnly: true,
    hours: 6,
    limit: 10,
    history: null,
    raw: false,
  });
  assert.equal(parseCliArgs(['-h']).help, true);
  assert.throws(() => parseCliArgs(['--hours', '0']));
  assert.throws(() => parseCliArgs(['--limit', 'abc']));
});

test('formatHealthReport renders remote /api/diag data and graceful 404 state', () => {
  const full = formatHealthReport({
    generatedAt: 1797325000,
    windowHours: 24,
    pusher: {
      eventsFileExists: true,
      window: summarizeEvents(
        [{ ts: 1797324970, action: 'sent', refreshed: true, refreshOk: true, refreshMs: 900, putMs: 210 }],
        1797325000 - 86400,
        1797325000,
      ),
      state: { sentAt: 1797324970, refreshAt: 1797324970, stats: null },
    },
    remote: {
      ok: true,
      status: 200,
      url: 'https://t3-gauge.vercel.app/api/diag',
      data: {
        v: 1,
        now: 1797325000,
        snapshot: { rx: 1797324950, age: 50, t: 1797324900 },
        watch: {
          latest: { rx: 1797324980, src: 'b', ok: 12, er: 2, ms: 612, mx: 1840, mem: 14208, bat: 98, ver: '0.3.0' },
          lastSeenAgeSec: 20,
          count: 42,
          summary: {
            bySrc: { b: 30, g: 8, a: 4 },
            latencyMs: { avg: 710, p95: 1520, max: 1840 },
            peakMemBytes: { b: 14208, g: 11200, a: 18400 },
            battery: { latest: 98, min: 82, max: 100 },
            lastError: { code: -104, at: 1797324000 },
          },
          events: [],
        },
      },
    },
    usbLogs: { present: false, path: 'watch/out/logs' },
  });

  assert.match(full, /T3 Gauge Health/);
  assert.match(full, /v0\.3\.0/);
  assert.match(full, /bg 30, glance 8, app 4/);
  assert.match(full, /p95 1520ms/);
  assert.match(full, /code -104/);

  const notDeployed = formatHealthReport({
    generatedAt: 1797325000,
    windowHours: 24,
    pusher: { eventsFileExists: false, window: summarizeEvents([], 0, 1797325000), state: null },
    remote: { ok: false, status: 404, notDeployed: true, url: 'https://t3-gauge.vercel.app/api/diag', error: 'Endpoint /api/diag not deployed yet (HTTP 404)' },
    usbLogs: { present: false, path: 'watch/out/logs' },
  });
  assert.match(notDeployed, /unavailable — Endpoint \/api\/diag not deployed yet \(HTTP 404\)/);
});

test('health.mjs --help and --local-only --json smoke checks exit 0', () => {
  const helpOut = execFileSync(process.execPath, [join(HERE, 'health.mjs'), '--help'], { encoding: 'utf8' });
  assert.match(helpOut, /--local-only/);
  assert.match(helpOut, /--hours/);
  assert.match(helpOut, /--limit/);

  const dir = mkdtempSync(join(tmpdir(), 't3-gauge-health-cli-'));
  try {
    const jsonOut = execFileSync(process.execPath, [join(HERE, 'health.mjs'), '--local-only', '--json'], {
      encoding: 'utf8',
      env: {
        ...process.env,
        EVENTS_FILE: join(dir, 'events.jsonl'),
        STATE_FILE: join(dir, 'state.json'),
        WATCH_LOGS_DIR: join(dir, 'logs'),
      },
    });
    const parsed = JSON.parse(jsonOut);
    assert.equal(parsed.remote.skipped, true);
    assert.equal(parsed.pusher.window.total, 0);
    assert.equal(parsed.usbLogs.present, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('health redact scrubs ?t= / &t= tokens and X-Read-Token headers', () => {
  assert.ok(!redact('https://x/api/usage?t=abcSECRET123 failed').includes('abcSECRET123'));
  assert.ok(!redact('https://x/api/usage?v=1&t=zzTOKEN987').includes('zzTOKEN987'));
  assert.ok(!redact('X-Read-Token: hdrTOKEN555').includes('hdrTOKEN555'));
  assert.ok(!redact('{"x-read-token":"jsonTOKEN444"}').includes('jsonTOKEN444'));
});

test('health describeError keeps the cause of "fetch failed" and redacts it', () => {
  const err = new TypeError('fetch failed', { cause: Object.assign(new Error('x'), { code: 'ECONNRESET' }) });
  assert.equal(describeError(err), 'fetch failed (ECONNRESET)');
  assert.ok(!describeError(new Error('a', { cause: new Error('?t=SECRETVALUE99') })).includes('SECRETVALUE99'));
});

test('summarizeEvents counts T3-closed idle runs separately from refresh errors', () => {
  const sum = summarizeEvents([
    { ts: 1797324900, action: 'skipped', refreshed: false, refreshOk: null, refreshSkip: 't3-closed', err: null },
    { ts: 1797324960, action: 'skipped', refreshed: false, refreshOk: null, refreshSkip: 't3-closed', cli: 'ok', cliMs: 4200, agy: 'error', agyMs: 900, err: null },
    { ts: 1797325020, action: 'sent', refreshed: true, refreshOk: true, refreshMs: 1500, err: null },
  ], 0, 1797325030);
  assert.equal(sum.refresh.t3Closed, 2);
  assert.equal(sum.refresh.attempts, 1);
  assert.equal(sum.refresh.err, 0);
  assert.equal(sum.lastError, null);
  const text = formatHealthReport({
    generatedAt: 1797325030, windowHours: 24,
    pusher: { eventsFileExists: true, window: sum, state: { sentAt: 1797325020, refreshAt: null, stats: { runs: 3, sent: 1, heartbeat: 0, skipped: 2, refreshOk: 1, refreshErr: 0, t3Closed: 2, putErr: 0 } } },
    remote: { skipped: true, reason: '--local-only' }, usbLogs: { present: false, path: 'x' },
  });
  assert.match(text, /T3 closed\s+: 2 run/);
  assert.match(text, /2 t3-closed/);
  assert.match(text, /Claude CLI  : 1 ok \/ 0 err as fallback source \(avg 4200 ms/);
  assert.match(text, /agy CLI     : 0 ok \/ 1 err as fallback source \(avg 900 ms/);
});

test('health.mjs tolerates a state.json that is valid JSON but not an object', () => {
  const dir = mkdtempSync(join(tmpdir(), 't3-gauge-health-state-'));
  try {
    for (const raw of ['123', '[]', '"x"', 'null']) {
      writeFileSync(join(dir, 'state.json'), raw);
      const out = execFileSync(process.execPath, [join(HERE, 'health.mjs'), '--local-only', '--json'], {
        encoding: 'utf8',
        env: { ...process.env, EVENTS_FILE: join(dir, 'e.jsonl'), STATE_FILE: join(dir, 'state.json'), WATCH_LOGS_DIR: join(dir, 'logs') },
      });
      assert.equal(JSON.parse(out).pusher.state, null, raw);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---------- v0.3.3 telemetry ----------

test('parseCliArgs handles --history with optional hours and --raw', () => {
  assert.equal(parseCliArgs(['--history']).history, Infinity);
  assert.equal(parseCliArgs(['--history', '48']).history, 48);
  assert.equal(parseCliArgs(['--history=6', '--json']).history, 6);
  assert.equal(parseCliArgs(['--history=6', '--json']).json, true);
  assert.equal(parseCliArgs(['--history', '--json']).history, Infinity);
  assert.equal(parseCliArgs(['--history', '--raw']).raw, true);
  assert.throws(() => parseCliArgs(['--history=0']));
  assert.throws(() => parseCliArgs(['--history=abc']));
});

test('summarizeEvents reports refresh breakdown and per-provider cache age', () => {
  const sum = summarizeEvents([
    { ts: 100, action: 'sent', refreshed: true, refreshOk: true, refreshMs: 20000, issueMs: 16000, rpcMs: 3000, revokeMs: 1000, cacheAgeBy: { c: 200, g: 400 } },
    { ts: 160, action: 'skipped', issueMs: 18000, rpcMs: 5000, cacheAgeBy: { c: 40, g: null } },
    { ts: 220, action: 'skipped' },
  ], 0, 300);
  assert.deepEqual(sum.refresh.parts, {
    issue: { count: 2, avgMs: 17000, maxMs: 18000 },
    rpc: { count: 2, avgMs: 4000, maxMs: 5000 },
    revoke: { count: 1, avgMs: 1000, maxMs: 1000 },
  });
  assert.deepEqual(sum.cacheAge, {
    c: { count: 2, avgSec: 120, maxSec: 200 },
    g: { count: 1, avgSec: 400, maxSec: 400 },
  });
  const text = formatHealthReport({
    generatedAt: 300,
    windowHours: 24,
    pusher: { eventsFileExists: true, window: sum, historyLines: 7, state: null },
    remote: { skipped: true, reason: '--local-only' },
    usbLogs: { present: false },
  });
  assert.match(text, /Refresh parts: issue avg 17000ms\/max 18000ms, rpc avg 4000ms\/max 5000ms, revoke avg 1000ms\/max 1000ms/);
  assert.match(text, /Cache age {3}: Claude avg 2m\/max 3m20s, Gemini avg 6m40s\/max 6m40s/);
  assert.match(text, /History {5}: 7 line\(s\)/);
});

test('summarizeHistory finds peaks, >= 90% touches and resets per provider', () => {
  const H = 3600;
  const recs = parseHistoryLines([
    JSON.stringify({ ts: 1000, t: 1000, c: { s: [50, 10 * H], w: [60, 100 * H], r: 2 }, g: null }),
    'garbage',
    JSON.stringify({ ts: 2000, t: 2000, c: { s: [92, 10 * H], w: [62, 100 * H], r: 2 }, g: { s: [10, 0], w: [5, 0] } }),
    JSON.stringify({ ts: 3000, t: 3000, c: { s: [95, 10 * H], w: [64, 100 * H], r: 1 }, g: { s: [80, 0], w: [6, 0] } }),
    // new 5h window (reset moved 5h later) and immediately high again
    JSON.stringify({ ts: 4000, t: 4000, c: { s: [91, 15 * H], w: [70, 100 * H], r: 1 }, g: { s: [20, 0], w: [7, 0] } }),
    JSON.stringify({ ts: 5000, t: 5000, c: { s: [3, 20 * H], w: [71, 100 * H], r: 1 }, g: { s: [25, 0], w: [7, 0] } }),
  ]);
  assert.equal(recs.length, 5);
  const all = summarizeHistory(recs, -Infinity, 6000);
  assert.equal(all.lines, 5);
  assert.deepEqual(all.providers.c.session, { peakPct: 95, peakAt: 3000, touches90: 2, resets: 2 });
  assert.deepEqual(all.providers.c.weekly, { peakPct: 71, peakAt: 5000, touches90: 0, resets: 0 });
  assert.equal(all.providers.c.credits, 1);
  // Gemini without reset times: a drop of >= 30 points counts as a reset.
  assert.deepEqual(all.providers.g.session, { peakPct: 80, peakAt: 3000, touches90: 0, resets: 1 });
  assert.equal(all.providers.g.samples, 4);

  // Window starting at 3500: the 3000 record only seeds the previous sample.
  const recent = summarizeHistory(recs, 3500, 6000);
  assert.equal(recent.lines, 2);
  assert.deepEqual(recent.providers.c.session, { peakPct: 91, peakAt: 4000, touches90: 1, resets: 2 });

  const text = formatHistoryReport({ generatedAt: 6000, windowHours: 24, history: recent });
  assert.match(text, /Claude {6}: 5h peak 91% \(33m20s ago\), >=90% 1x, 2 reset\(s\)/);
  assert.doesNotMatch(text, /Raw lines/);
  assert.match(formatHistoryReport({ generatedAt: 6000, windowHours: null, history: summarizeHistory([], -Infinity, 6000) }), /No history/);
});

test('formatHealthReport renders v0.3.3 watch summary fields', () => {
  const text = formatHealthReport({
    generatedAt: 1797325000,
    windowHours: 24,
    pusher: { eventsFileExists: false, window: summarizeEvents([], 0, 1797325000), state: null },
    remote: {
      ok: true,
      status: 200,
      url: 'https://example.vercel.app/api/diag',
      data: {
        v: 1,
        now: 1797325000,
        snapshot: null,
        watch: {
          latest: { rx: 1797324990, ver: '0.3.3' },
          lastSeenAgeSec: 10,
          count: 3,
          summary: {
            bySrc: { b: 1, g: 1, a: 1 },
            lastNotif: { code: 'ca93', provider: 'claude', kind: 'alert', pct: 93, at: 1797321400, rx: 1797321500 },
            ui: { pages: [12, 3, 4], start: 5, settings: 1, diagnostics: 2, open: 1, glance: 40, rx: 1797324990 },
            clockSkewSec: { latest: 2, min: -1, max: 400, count: 3 },
            firmware: { fw: '27.12', ciq: '5.2.0' },
            settings: { alerts: true, at: 90 },
            bleSkips: 3,
            topErrors: [{ code: -104, count: 12 }, { code: -2, count: 3 }],
          },
          events: [],
        },
      },
    },
    usbLogs: { present: false },
  });
  assert.match(text, /Last Alert {2}: Claude 5h alert at 93%, 1h ago/);
  assert.match(text, /UI Usage {4}: pages 12\/3\/4, START 5, Settings 1, Diagnostics 2, Open 1, glance 40/);
  assert.match(text, /Settings {4}: alerts on at 90%/);
  assert.match(text, /Clock Skew {2}: \+2s \(min -1s, max \+400s/);
  assert.doesNotMatch(text, /WARN \(reset times/);
  assert.match(text, /Firmware {4}: 27\.12 \(Connect IQ 5\.2\.0\)/);
  assert.match(text, /BLE Skips {3}: 3 background/);
  assert.match(text, /Top Errors {2}: -104 x12, -2 x3/);
});

test('health.mjs --history --json summarizes a local history file without network', () => {
  const dir = mkdtempSync(join(tmpdir(), 't3-gauge-health-hist-'));
  try {
    const now = Math.floor(Date.now() / 1000);
    const file = join(dir, 'history.jsonl');
    writeFileSync(file, [
      JSON.stringify({ ts: now - 7200, t: now - 7200, c: { s: [40, now + 3600], w: [50, now + 86400] }, g: null }),
      JSON.stringify({ ts: now - 60, t: now - 60, c: { s: [93, now + 3600], w: [52, now + 86400] }, g: null }),
    ].join('\n') + '\n');
    const out = execFileSync(process.execPath, [join(HERE, 'health.mjs'), '--history', '1', '--json'], {
      encoding: 'utf8',
      env: { ...process.env, HISTORY_FILE: file, PUSH_URL: 'https://invalid.example/api/usage' },
    });
    const parsed = JSON.parse(out);
    assert.equal(parsed.windowHours, 1);
    assert.equal(parsed.history.lines, 1);
    assert.equal(parsed.history.totalLines, 2);
    assert.equal(parsed.history.providers.c.session.peakPct, 93);
    assert.equal(parsed.history.providers.c.session.touches90, 1);
    assert.equal(parsed.records, undefined);
    const raw = JSON.parse(execFileSync(process.execPath, [join(HERE, 'health.mjs'), '--history', '--raw', '--json'], {
      encoding: 'utf8',
      env: { ...process.env, HISTORY_FILE: file },
    }));
    assert.equal(raw.records.length, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('createResetTracker counts resets across idle [0,0] samples, early drops, without double counting', () => {
  const H = 3600;
  const count = (seq) => {
    const t = createResetTracker();
    return seq.map(([pct, reset]) => t.step({ pct, reset })).filter(Boolean).length;
  };
  // (A) idle phase between windows: last known reset time is kept as anchor.
  assert.equal(count([[20, 10 * H], [0, 0], [5, 17 * H]]), 1);
  // (B) reset credit / early reset: reset time did not move but usage dropped >= 30 points.
  assert.equal(count([[95, 10 * H], [0, 10 * H]]), 1);
  // Drop with unknown reset time then the new reset time appears: one reset, not two.
  assert.equal(count([[95, 10 * H], [0, 0], [5, 15 * H]]), 1);
  // Drop and shift on the same sample: one reset.
  assert.equal(count([[95, 10 * H], [3, 15 * H]]), 1);
  // Early reset (old window still running), then the real rollover later: two resets.
  assert.equal(count([[95, 10 * H], [0, 10 * H], [20, 10 * H], [25, 15 * H]]), 2);
  // Jitter (< 10 min) and small drops are not resets.
  assert.equal(count([[40, 10 * H], [41, 10 * H + 120], [20, 10 * H + 120]]), 0);
});

test('formatHealthReport warns when watch clock skew is large', () => {
  const base = {
    generatedAt: 1797325000,
    windowHours: 24,
    pusher: { eventsFileExists: false, window: summarizeEvents([], 0, 1797325000), state: null },
    usbLogs: { present: false },
  };
  const withSkew = (latest) => formatHealthReport({
    ...base,
    remote: {
      ok: true, status: 200, url: 'https://example.vercel.app/api/diag',
      data: { v: 1, now: 1797325000, snapshot: null, watch: { latest: { rx: 1797324990 }, lastSeenAgeSec: 10, count: 1,
        summary: { clockSkewSec: { latest, min: latest, max: latest, count: 1 } }, events: [] } },
    },
  });
  assert.match(withSkew(-300), /Clock Skew {2}: -300s .*WARN \(reset times on the watch may be off\)/);
  assert.doesNotMatch(withSkew(3), /WARN/);
});

test('health.mjs --history --raw prints raw lines and reads the rotated history.jsonl.1 too', () => {
  const dir = mkdtempSync(join(tmpdir(), 't3-gauge-health-raw-'));
  try {
    const now = Math.floor(Date.now() / 1000);
    const file = join(dir, 'history.jsonl');
    writeFileSync(`${file}.1`, JSON.stringify({ ts: now - 600, t: now - 600, c: { s: [10, now + 3600] }, g: null }) + '\n');
    writeFileSync(file, JSON.stringify({ ts: now - 60, t: now - 60, c: { s: [55, now + 3600] }, g: null }) + '\n');
    const env = { ...process.env, HISTORY_FILE: file };
    const text = execFileSync(process.execPath, [join(HERE, 'health.mjs'), '--history', '--raw'], { encoding: 'utf8', env });
    assert.match(text, /2 of 2 lines/);
    assert.match(text, /\[Raw lines\]/);
    assert.match(text, /"s":\[10,/);
    assert.match(text, /"s":\[55,/);
    const plain = execFileSync(process.execPath, [join(HERE, 'health.mjs'), '--history'], { encoding: 'utf8', env });
    assert.doesNotMatch(plain, /Raw lines/);
    assert.match(plain, /Claude {6}: 5h peak 55%/);
    const report = JSON.parse(execFileSync(process.execPath, [join(HERE, 'health.mjs'), '--local-only', '--json'], {
      encoding: 'utf8',
      env: { ...env, EVENTS_FILE: join(dir, 'events.jsonl'), STATE_FILE: join(dir, 'state.json'), WATCH_LOGS_DIR: join(dir, 'logs') },
    }));
    assert.equal(report.pusher.historyLines, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('formatBatteryDrain renders drain rates and degrades gracefully', () => {
  const history = {
    windowDays: 14,
    samples: 200,
    drain: {
      h24: { pctPerDay: 18.2, dataHours: 20, pairs: 20 },
      d7: { pctPerDay: 21, dataHours: 150.5, pairs: 150 },
    },
    excluded: { chargingHours: 3, gapHours: 0 },
  };
  assert.equal(
    formatBatteryDrain(history),
    '18.2%/day (24h, 20h data), 21%/day (7d, 150.5h data), excl. charging; skipped 3h charging + 0h gaps (7d)',
  );
  const split = { ...history, drain: { ...history.drain, aod: { pctPerDay: 25.1, dataHours: 40 }, off: { pctPerDay: null, dataHours: 0 } } };
  assert.match(formatBatteryDrain(split), /, 25\.1%\/day \(always-on, 40h data\), excl\. charging/);
  assert.equal(formatBatteryDrain(undefined), null);
  assert.equal(formatBatteryDrain({ samples: 0, drain: history.drain }), 'no hourly battery samples yet (collected from the next watch request)');
  assert.match(
    formatBatteryDrain({ samples: 3, drain: { h24: { pctPerDay: null, dataHours: 0 }, d7: { pctPerDay: null, dataHours: 0 } } }),
    /^n\/a \(24h\), n\/a \(7d\), excl\. charging/,
  );
});

test('formatHealthReport shows the Drain line in the remote section only when the endpoint sends batteryHistory', () => {
  const base = (batteryHistory) => formatHealthReport({
    generatedAt: 1797325000,
    windowHours: 24,
    pusher: { eventsFileExists: false },
    remote: {
      ok: true,
      status: 200,
      url: 'https://t3-gauge.vercel.app/api/diag',
      data: {
        v: 1,
        now: 1797325000,
        snapshot: null,
        watch: {
          latest: { rx: 1797324980, src: 'b', bat: 98, ver: '0.5.0' },
          lastSeenAgeSec: 20,
          count: 5,
          summary: { battery: { latest: 98, min: 82, max: 100 } },
          batteryHistory,
          events: [],
        },
      },
    },
    usbLogs: { present: false, path: 'watch/out/logs' },
  });
  const withDrain = base({
    samples: 100,
    drain: { h24: { pctPerDay: 18, dataHours: 22 }, d7: { pctPerDay: 21, dataHours: 140 } },
    excluded: { chargingHours: 0, gapHours: 0 },
  });
  assert.match(withDrain, /Drain       : 18%\/day \(24h, 22h data\), 21%\/day \(7d, 140h data\), excl\. charging\n/);
  assert.doesNotMatch(base(undefined), /Drain/);
});
