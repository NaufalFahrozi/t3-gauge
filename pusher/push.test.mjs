import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, execFile } from 'node:child_process';
import { createServer as createHttpServer } from 'node:http';
import { mkdirSync } from 'node:fs';
import { promisify } from 'node:util';
import { mkdtempSync, readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildSnapshot, formatEvent, redact, updateStats, appendJsonl, contentKey, describeError, readState, normalizeState,
  elapsedMs, backoffMs, pickRefreshTargets, fetchWithRetry, canConnect, openRpc, T3ClosedError, historyRecord, pct,
  staleAfterMs, refreshRequest, reconcileStuck, mergeUsable, waitForCacheAdvance, discoverProviders, familyOf, sanitizeName,
  freshMemory, restoreLimits, rememberLimits, restoreCredits, sameAccount, mergeState, cliAfterMs, networkReady } from './push.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));

test('buildSnapshot summarizes Claude and Antigravity limits into a compact v1 payload', () => {
  const checkedClaude = '2026-12-15T10:00:00Z';
  const checkedAg = '2026-12-15T10:01:30Z';
  const snap = buildSnapshot({
    claudeAgent: {
      checkedAt: checkedClaude,
      windows: [
        { id: 'five_hour', usedPercent: 41.6, resetsAt: '2026-12-15T12:15:00Z' },
        { id: 'seven_day', usedPercent: 63.2, resetsAt: '2026-12-18T15:00:00Z' },
      ],
      resetCredits: { availableCount: 1, nextExpiresAt: '2026-12-20T00:00:00Z' },
    },
    antigravity: {
      checkedAt: checkedAg,
      windows: [
        { id: 'gemini-5h', usedPercent: 12.4, resetsAt: '2026-12-15T14:30:00Z' },
        { id: 'gemini-weekly', usedPercent: 5, resetsAt: '2026-12-21T10:00:00Z' },
        { id: '3p-5h', usedPercent: 40.4 },
        { id: '3p-weekly', usedPercent: 11.8 },
      ],
    },
  });

  assert.equal(snap.v, 1);
  assert.equal(snap.t, Math.floor(Date.parse(checkedAg) / 1000));
  assert.deepEqual(snap.c, {
    k: Math.floor(Date.parse(checkedClaude) / 1000),
    s: [42, Math.floor(Date.parse('2026-12-15T12:15:00Z') / 1000)],
    w: [63, Math.floor(Date.parse('2026-12-18T15:00:00Z') / 1000)],
    r: 1,
    x: Math.floor(Date.parse('2026-12-20T00:00:00Z') / 1000),
  });
  assert.deepEqual(snap.g, {
    k: Math.floor(Date.parse(checkedAg) / 1000),
    s: [12, Math.floor(Date.parse('2026-12-15T14:30:00Z') / 1000)],
    w: [5, Math.floor(Date.parse('2026-12-21T10:00:00Z') / 1000)],
    o: [40, 12],
  });
  assert.ok(Buffer.byteLength(JSON.stringify(snap)) < 300);
});

test('pct keeps 0 and 100 for exact values only, so the watch never shows "0% left" while quota remains', () => {
  assert.equal(pct({ usedPercent: 0 }), 0);
  assert.equal(pct({ usedPercent: 0.3 }), 1);
  assert.equal(pct({ usedPercent: 41.6 }), 42);
  assert.equal(pct({ usedPercent: 99.6 }), 99);
  assert.equal(pct({ usedPercent: 100 }), 100);
  assert.equal(pct({ usedPercent: 104 }), 100);
  assert.equal(pct({ usedPercent: -2 }), 0);
  assert.equal(pct({ usedPercent: Number.NaN }), -1);
  assert.equal(pct(null), -1);
});

test('buildSnapshot omits credit expiry when credits are zero and normalizes missing fields', () => {
  const nowMs = Date.parse('2026-12-15T10:00:00Z');
  const snap = buildSnapshot({
    claudeAgent: {
      checkedAt: '2026-12-15T09:59:00Z',
      windows: [
        { id: 'five_hour', usedPercent: Number.NaN },
        { id: 'seven_day', usedPercent: 10 },
      ],
      resetCredits: { availableCount: 0, nextExpiresAt: '2026-12-20T00:00:00Z' },
    },
    antigravity: { unavailable: true, windows: [] },
  }, nowMs);

  assert.equal(snap.c.r, 0);
  assert.equal('x' in snap.c, false);
  assert.deepEqual(snap.c.s, [-1, 0]);
  assert.deepEqual(snap.c.w, [10, 0]);
  assert.equal(snap.g, null);
});

test('buildSnapshot returns null providers and falls back to now when caches are empty', () => {
  const nowMs = Date.parse('2026-12-15T10:00:00Z');
  const snap = buildSnapshot({}, nowMs);
  assert.deepEqual(snap, { v: 1, t: Math.floor(nowMs / 1000), c: null, g: null });
});

test('formatEvent produces exact structured schema, redacts secrets, and truncates err to 200 chars', () => {
  const secretVal = 'super_secret_token_value_12345';
  const longMsg = `failed Bearer abcDEF123_456 with token=xyz987 and ${secretVal}\n${'x'.repeat(260)}`;
  const ev = formatEvent(
    {
      ts: 1797325000.9,
      action: 'error',
      cacheAgeSec: 45.4,
      refreshed: true,
      refreshOk: false,
      refreshMs: 1234.6,
      putMs: 567.2,
      httpStatus: 500,
      bytes: 175,
      err: longMsg,
    },
    [secretVal],
  );

  assert.deepEqual(Object.keys(ev), [
    'ts',
    'action',
    'cacheAgeSec',
    'refreshed',
    'refreshOk',
    'refreshSkip',
    'refreshMs',
    'issueMs',
    'rpcMs',
    'revokeMs',
    'cacheAgeBy',
    'targets',
    'fresh',
    'waitMs',
    'cli',
    'cliMs',
    'agy',
    'agyMs',
    'putMs',
    'httpStatus',
    'bytes',
    'err',
  ]);
  assert.equal(ev.ts, 1797325000);
  assert.equal(ev.action, 'error');
  assert.equal(ev.cacheAgeSec, 45);
  assert.equal(ev.refreshed, true);
  assert.equal(ev.refreshOk, false);
  assert.equal(ev.refreshMs, 1235);
  assert.equal(ev.issueMs, null);
  assert.equal(ev.cacheAgeBy, null);
  assert.equal(ev.putMs, 567);
  assert.equal(ev.httpStatus, 500);
  assert.equal(ev.bytes, 175);
  assert.ok(ev.err.length <= 200);
  assert.ok(!ev.err.includes(secretVal));
  assert.ok(!ev.err.includes('abcDEF123_456'));
  assert.ok(!ev.err.includes('xyz987'));
  assert.ok(!ev.err.includes('\n'));
  assert.ok(ev.err.includes('[REDACTED]'));
});

test('redact scrubs Bearer headers, key=value tokens, and explicit secret values', () => {
  const out = redact('Header Authorization: Bearer tok_12345 secret="mySec" raw=myLiteralSecret', ['myLiteralSecret']);
  assert.ok(!out.includes('tok_12345'));
  assert.ok(!out.includes('mySec'));
  assert.ok(!out.includes('myLiteralSecret'));
});

test('updateStats accumulates run, action, refresh, put error, and last error counters', () => {
  let stats = updateStats(undefined, { ts: 100, action: 'sent', refreshed: true, refreshOk: true, err: null });
  assert.deepEqual(stats, {
    runs: 1,
    sent: 1,
    heartbeat: 0,
    skipped: 0,
    refreshOk: 1,
    refreshErr: 0,
    t3Closed: 0,
    putErr: 0,
    lastErr: null,
    lastErrAt: null,
  });

  stats = updateStats(stats, { ts: 160, action: 'skipped', refreshed: false, refreshOk: null, err: null });
  stats = updateStats(stats, { ts: 220, action: 'heartbeat', refreshed: true, refreshOk: false, err: 'refresh: timeout' });
  stats = updateStats(stats, { ts: 280, action: 'error', refreshed: false, refreshOk: null, err: 'endpoint balas HTTP 503' }, { putFailed: true });

  assert.deepEqual(stats, {
    runs: 4,
    sent: 1,
    heartbeat: 1,
    skipped: 1,
    refreshOk: 1,
    refreshErr: 1,
    t3Closed: 0,
    putErr: 1,
    lastErr: 'endpoint balas HTTP 503',
    lastErrAt: 280,
  });
});

test('appendJsonl writes JSON lines and rotates to .1 when exceeding maxBytes', () => {
  const dir = mkdtempSync(join(tmpdir(), 't3-gauge-jsonl-'));
  const file = join(dir, 'events.jsonl');
  try {
    assert.equal(appendJsonl(file, { ts: 1, action: 'sent', pad: 'a'.repeat(80) }, 64), true);
    assert.equal(existsSync(`${file}.1`), false);
    assert.equal(appendJsonl(file, { ts: 2, action: 'skipped' }, 64), true);
    assert.equal(existsSync(`${file}.1`), true);
    const rotated = JSON.parse(readFileSync(`${file}.1`, 'utf8').trim());
    const current = JSON.parse(readFileSync(file, 'utf8').trim());
    assert.equal(rotated.ts, 1);
    assert.equal(current.ts, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('push.mjs --help exits 0 without touching events or state files', () => {
  const dir = mkdtempSync(join(tmpdir(), 't3-gauge-push-help-'));
  const eventsFile = join(dir, 'events.jsonl');
  const stateFile = join(dir, 'state.json');
  try {
    const out = execFileSync(process.execPath, [join(HERE, 'push.mjs'), '--help'], {
      encoding: 'utf8',
      env: { ...process.env, EVENTS_FILE: eventsFile, STATE_FILE: stateFile },
    });
    assert.match(out, /--dry-run/);
    assert.equal(existsSync(eventsFile), false);
    assert.equal(existsSync(stateFile), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---------- v0.3.1 hardening ----------

test('redact scrubs ?t= / &t= query tokens and X-Read-Token headers', () => {
  const a = redact('GET https://x.vercel.app/api/usage?t=abcSECRET123 failed');
  assert.ok(!a.includes('abcSECRET123'), a);
  const b = redact('GET https://x.vercel.app/api/usage?v=1&t=zzTOKEN987&x=1');
  assert.ok(!b.includes('zzTOKEN987'), b);
  assert.ok(b.includes('&x=1'));
  const c = redact('headers: X-Read-Token: hdrTOKEN555 next');
  assert.ok(!c.includes('hdrTOKEN555'), c);
  const d = redact('{"x-read-token":"jsonTOKEN444","other":1}');
  assert.ok(!d.includes('jsonTOKEN444'), d);
  assert.ok(d.includes('"other":1'));
  const e = redact('x-read-token=eqTOKEN333&a=1');
  assert.ok(!e.includes('eqTOKEN333'), e);
});

test('describeError keeps the cause of "fetch failed" and still redacts', () => {
  const err = new TypeError('fetch failed', { cause: Object.assign(new Error('getaddrinfo ENOTFOUND host'), { code: 'ENOTFOUND' }) });
  assert.equal(describeError(err), 'fetch failed (ENOTFOUND)');
  const agg = new TypeError('fetch failed', { cause: { errors: [{ code: 'ECONNREFUSED' }] } });
  assert.equal(describeError(agg), 'fetch failed (ECONNREFUSED)');
  const leaky = new Error('boom', { cause: new Error('bad url https://x/api/usage?t=SECRETVALUE99') });
  assert.ok(!describeError(leaky).includes('SECRETVALUE99'));
  assert.equal(describeError(new Error('plain')), 'plain');
  assert.equal(describeError('str'), 'str');
});

test('readState / normalizeState survive non-object JSON and wrongly typed fields', () => {
  const dir = mkdtempSync(join(tmpdir(), 't3-gauge-state-'));
  const file = join(dir, 'state.json');
  try {
    for (const raw of ['123', '[]', '"x"', 'null', 'true', '{broken', '']) {
      writeFileSync(file, raw);
      const st = readState(file);
      assert.equal(typeof st, 'object', raw);
      assert.equal(Array.isArray(st), false, raw);
      assert.equal(st.refreshAt, undefined, raw);
      assert.equal(st.sentAt, undefined, raw);
    }
    assert.deepEqual(readState(join(dir, 'missing.json')).stuck, {});
    const n = normalizeState({
      refreshAt: 'x', sentAt: Number.NaN, sentKey: 5, refreshFail: -3, stats: [1],
      refreshAtBy: { claudeAgent: 1000, antigravity: 'x', bogus: 5 }, stuck: { claudeAgent: -1, antigravity: 2 },
    });
    assert.equal(n.refreshAt, undefined);
    assert.equal(n.sentAt, undefined);
    assert.equal(n.sentKey, undefined);
    assert.equal(n.refreshFail, 0);
    assert.equal(n.stats, undefined);
    assert.deepEqual(n.refreshAtBy, { claudeAgent: 1000 });
    assert.deepEqual(n.stuck, { antigravity: 2 });
    writeFileSync(file, JSON.stringify({ refreshAt: 1700000000000, sentKey: 'k', stats: { runs: 3 } }));
    const ok = readState(file);
    assert.equal(ok.refreshAt, 1700000000000);
    assert.equal(ok.sentKey, 'k');
    assert.deepEqual(ok.stats, { runs: 3 });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('elapsedMs treats a backwards system clock (negative delta) as expired', () => {
  assert.equal(elapsedMs(10_000, 4_000), 6_000);
  assert.equal(elapsedMs(10_000, 20_000), Infinity);
  assert.equal(elapsedMs(10_000, 0), Infinity);
  assert.equal(elapsedMs(10_000, undefined), Infinity);
  assert.equal(elapsedMs(10_000, Number.NaN), Infinity);
});

test('pickRefreshTargets: clock moved backwards does not freeze cooldown, fresh caches are skipped', () => {
  const now = Date.parse('2026-12-15T10:10:00Z');
  const stale = '2026-12-15T10:00:00Z';
  const fresh = '2026-12-15T10:09:30Z';
  const limits = { claudeAgent: { checkedAt: stale }, antigravity: { checkedAt: fresh } };
  // refreshAt di masa depan (jam mundur) => cooldown dianggap lewat
  const t = pickRefreshTargets(limits, normalizeState({ refreshAt: now + 3600_000 }), now);
  assert.deepEqual(t.map((p) => p.instanceId), ['claudeAgent']);
  // cooldown global belum lewat
  assert.deepEqual(pickRefreshTargets(limits, normalizeState({ refreshAt: now - 60_000 }), now), []);
  // cache belum ada => ikut di-refresh
  const missing = pickRefreshTargets({ claudeAgent: null, antigravity: null }, normalizeState({}), now);
  assert.equal(missing.length, 2);
});

test('pickRefreshTargets backs off per provider when refresh does not move checkedAt', () => {
  const now = Date.parse('2026-12-15T10:30:00Z');
  const limits = { claudeAgent: { checkedAt: '2026-12-15T10:29:50Z' }, antigravity: { checkedAt: '2026-12-15T09:00:00Z' } };
  const ids = (st) => pickRefreshTargets(limits, normalizeState(st), now).map((p) => p.instanceId);
  const at = (minAgo) => now - minAgo * 60_000;
  // stuck=0: cukup 3 menit
  assert.deepEqual(ids({ refreshAt: at(4), refreshAtBy: { antigravity: at(4) }, stuck: { antigravity: 0 } }), ['antigravity']);
  // stuck=1: masih 3 menit; stuck=2: 6 menit; stuck=3: 12; stuck=4: 24
  assert.deepEqual(ids({ refreshAt: at(4), refreshAtBy: { antigravity: at(4) }, stuck: { antigravity: 1 } }), ['antigravity']);
  assert.deepEqual(ids({ refreshAt: at(4), refreshAtBy: { antigravity: at(4) }, stuck: { antigravity: 2 } }), []);
  assert.deepEqual(ids({ refreshAt: at(7), refreshAtBy: { antigravity: at(7) }, stuck: { antigravity: 2 } }), ['antigravity']);
  assert.deepEqual(ids({ refreshAt: at(13), refreshAtBy: { antigravity: at(13) }, stuck: { antigravity: 3 } }), ['antigravity']);
  assert.deepEqual(ids({ refreshAt: at(20), refreshAtBy: { antigravity: at(20) }, stuck: { antigravity: 4 } }), []);
  // data benar-benar basi tetap dicoba lagi paling lambat tiap 30 menit
  assert.deepEqual(ids({ refreshAt: at(31), refreshAtBy: { antigravity: at(31) }, stuck: { antigravity: 50 } }), ['antigravity']);
  assert.deepEqual(ids({ refreshAt: at(29), refreshAtBy: { antigravity: at(29) }, stuck: { antigravity: 50 } }), []);
  // kegagalan beruntun menahan semua provider
  assert.deepEqual(ids({ refreshAt: at(4), refreshFail: 3 }), []);
});

test('backoffMs doubles from the base and is capped', () => {
  const base = 180_000;
  const max = 1_800_000;
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 40].map((n) => backoffMs(n, base, max)), [base, base, base * 2, base * 4, base * 8, max, max, max]);
  assert.equal(backoffMs(Number.NaN, base, max), base);
  assert.equal(backoffMs(3, base, 60_000), base); // max < base nggak boleh mengecilkan jeda dasar
});

// ---------- penjadwalan refresh Antigravity (throttle 300 dtk + probe async di server T3) ----------

const AG = { instanceId: 'antigravity', throttleMs: 300_000, asyncProbe: true };
const CL = { instanceId: 'claudeAgent' };

test('staleAfterMs waits out the T3 probe throttle for Antigravity, Claude keeps MAX_CACHE_AGE', () => {
  assert.equal(staleAfterMs(CL, 180_000), 180_000);
  assert.equal(staleAfterMs(AG, 180_000), 320_000);
  assert.equal(staleAfterMs(AG, 900_000), 900_000); // MAX_CACHE_AGE yang lebih besar tetap menang
});

test('pickRefreshTargets skips Antigravity inside the T3 throttle window but refreshes Claude', () => {
  const now = Date.parse('2026-12-18T10:00:00Z');
  const ago = (s) => new Date(now - s * 1000).toISOString();
  const ids = (cAge, gAge, st = {}) => pickRefreshTargets(
    { claudeAgent: { checkedAt: ago(cAge) }, antigravity: { checkedAt: ago(gAge) } }, normalizeState(st), now,
  ).map((p) => p.instanceId);
  // umur 200 dtk: throttle T3 (300 dtk sejak probe terakhir mulai) belum lewat => refresh Antigravity cuma no-op
  assert.deepEqual(ids(200, 200), ['claudeAgent']);
  assert.deepEqual(ids(200, 310), ['claudeAgent']);
  // lewat throttle + margin => diminta
  assert.deepEqual(ids(30, 330), ['antigravity']);
  assert.deepEqual(ids(200, 330), ['claudeAgent', 'antigravity']);
  // stuck=1 (satu refresh nggak menghasilkan probe): jeda 3 menit sejak percobaan terakhir
  assert.deepEqual(ids(30, 500, { refreshAtBy: { antigravity: now - 120_000 }, stuck: { antigravity: 1 } }), []);
  assert.deepEqual(ids(30, 500, { refreshAtBy: { antigravity: now - 190_000 }, stuck: { antigravity: 1 } }), ['antigravity']);
});

test('cliAfterMs gives an open T3 time to refresh first, and helps right away when it is closed', () => {
  const claude = { instanceId: 'claudeAgent' };
  const gemini = { instanceId: 'antigravity', throttleMs: 300_000 };
  assert.equal(cliAfterMs(claude, true), 280_000);
  assert.equal(cliAfterMs(gemini, true), 280_000);
  assert.equal(cliAfterMs(claude, false), 420_000);
  assert.equal(cliAfterMs(gemini, false), 560_000);
});

test('refreshRequest escalates async providers to fresh:true only after repeated misses', () => {
  assert.deepEqual(refreshRequest(AG, normalizeState({})), { instanceId: 'antigravity' });
  assert.deepEqual(refreshRequest(AG, normalizeState({ stuck: { antigravity: 1 } })), { instanceId: 'antigravity' });
  assert.deepEqual(refreshRequest(AG, normalizeState({ stuck: { antigravity: 2 } })), { instanceId: 'antigravity', fresh: true });
  assert.deepEqual(refreshRequest(AG, normalizeState({ stuck: { antigravity: 9 } })), { instanceId: 'antigravity', fresh: true });
  // Claude sinkron: nggak pernah fresh (di T3 fresh nggak mengubah apa-apa untuk Claude)
  assert.deepEqual(refreshRequest(CL, normalizeState({ stuck: { claudeAgent: 5 } })), { instanceId: 'claudeAgent' });
});

test('reconcileStuck clears the counter once a late async probe lands after the attempt', () => {
  const at = Date.parse('2026-12-18T10:00:00Z');
  const st = normalizeState({ refreshAtBy: { antigravity: at, claudeAgent: at }, stuck: { antigravity: 3, claudeAgent: 1 } });
  // probe Antigravity mulai 4 dtk setelah percobaan (async), Claude belum maju
  const limits = { antigravity: { checkedAt: new Date(at + 4000).toISOString() }, claudeAgent: { checkedAt: new Date(at - 60_000).toISOString() } };
  assert.deepEqual(reconcileStuck(limits, st), { antigravity: 0, claudeAgent: 1 });
  assert.equal(st.stuck.antigravity, 3, 'input nggak dimutasi');
  // nggak ada yang berubah => objek yang sama (main() nggak menulis patch)
  const same = normalizeState({ refreshAtBy: { antigravity: at }, stuck: { antigravity: 2 } });
  assert.equal(reconcileStuck({ antigravity: { checkedAt: new Date(at - 1000).toISOString() } }, same), same.stuck);
  assert.equal(reconcileStuck({ antigravity: null }, same), same.stuck);
});

test('mergeUsable keeps numbers over unavailable/older results', () => {
  const w = [{ id: 'gemini-5h', usedPercent: 10 }];
  const limits = { antigravity: { checkedAt: '2026-12-18T10:00:00Z', windows: w }, claudeAgent: null };
  mergeUsable(limits, { antigravity: { checkedAt: '2026-12-18T10:05:00Z', windows: [], unavailable: { reason: 'probeFailed' } } });
  assert.equal(limits.antigravity.checkedAt, '2026-12-18T10:00:00Z');
  mergeUsable(limits, { antigravity: { checkedAt: '2026-12-18T09:00:00Z', windows: w } });
  assert.equal(limits.antigravity.checkedAt, '2026-12-18T10:00:00Z');
  mergeUsable(limits, { antigravity: { checkedAt: '2026-12-18T10:05:00Z', windows: w }, claudeAgent: { checkedAt: '2026-12-18T10:05:00Z', windows: w } });
  assert.equal(limits.antigravity.checkedAt, '2026-12-18T10:05:00Z');
  assert.equal(limits.claudeAgent.checkedAt, '2026-12-18T10:05:00Z');
});

test('waitForCacheAdvance polls the cache until checkedAt moves, or gives up at the deadline', async () => {
  const before = { antigravity: Date.parse('2026-12-18T10:00:00Z') };
  let clock = 0;
  const sleep = async (ms) => { clock += ms; };
  const now = () => clock;
  // probe selesai di bacaan ketiga
  let reads = 0;
  const read = () => {
    reads += 1;
    return { antigravity: { checkedAt: reads >= 3 ? '2026-12-18T10:05:04Z' : '2026-12-18T10:00:00Z' } };
  };
  const got = await waitForCacheAdvance(['antigravity'], before, { read, sleep, now, timeoutMs: 15_000, intervalMs: 1500 });
  assert.equal(got.antigravity.checkedAt, '2026-12-18T10:05:04Z');
  assert.equal(reads, 3);
  // nggak pernah maju: berhenti di batas waktu, nggak lewat
  clock = 0;
  reads = 0;
  const stale = () => { reads += 1; return { antigravity: { checkedAt: '2026-12-18T10:00:00Z' } }; };
  const res = await waitForCacheAdvance(['antigravity'], before, { read: stale, sleep, now, timeoutMs: 15_000, intervalMs: 1500 });
  assert.equal(res.antigravity.checkedAt, '2026-12-18T10:00:00Z');
  assert.equal(reads, 10);
  assert.ok(clock <= 15_000);
});

test('contentKey ignores second-level jitter in reset times but not real changes; snapshot is untouched', () => {
  const base = {
    v: 1, t: 1797300000,
    c: { k: 1797299990, s: [42, 1797303600 + 20], w: [63, 1797529306], r: 1, x: 1797600001 },
    g: { k: 1797299900, s: [12, 1797310000], w: [5, 1797770506], o: [0, 0] },
  };
  const frozen = JSON.stringify(base);
  const k0 = contentKey(base);
  assert.equal(JSON.stringify(base), frozen);
  const jitter = structuredClone(base);
  jitter.t += 90; jitter.c.k += 60; jitter.c.s[1] += 4; jitter.c.w[1] -= 3; jitter.c.x += 2; jitter.g.s[1] -= 5;
  assert.equal(contentKey(jitter), k0);
  const pctChange = structuredClone(base);
  pctChange.c.s[0] = 43;
  assert.notEqual(contentKey(pctChange), k0);
  const windowRolled = structuredClone(base);
  windowRolled.c.s[1] += 5 * 3600;
  assert.notEqual(contentKey(windowRolled), k0);
  const gone = structuredClone(base);
  gone.g = null;
  assert.notEqual(contentKey(gone), k0);
  // reset 0 (nggak diketahui) tetap dibedakan dari reset valid
  const zero = structuredClone(base);
  zero.c.s[1] = 0;
  assert.notEqual(contentKey(zero), k0);
});

test('fetchWithRetry retries network failures once, passes HTTP responses through, and respects canRetry', async () => {
  let calls = 0;
  const slept = [];
  const sleep = async (ms) => { slept.push(ms); };
  const res = await fetchWithRetry(async () => {
    calls += 1;
    if (calls === 1) throw new TypeError('fetch failed');
    return { ok: true, status: 200 };
  }, { delayMs: 10, sleep });
  assert.equal(res.status, 200);
  assert.equal(calls, 2);
  assert.deepEqual(slept, [10]);

  calls = 0;
  const r503 = await fetchWithRetry(async () => { calls += 1; return { ok: false, status: 503 }; }, { sleep });
  assert.equal(r503.status, 503);
  assert.equal(calls, 1);

  calls = 0;
  await assert.rejects(fetchWithRetry(async () => { calls += 1; throw new Error('down'); }, { sleep }), /down/);
  assert.equal(calls, 2);

  calls = 0;
  await assert.rejects(fetchWithRetry(async () => { calls += 1; throw new Error('down'); }, { sleep, canRetry: () => false }), /down/);
  assert.equal(calls, 1);
});

class FakeWS {
  static OPEN = 1;
  constructor() {
    this.readyState = 0;
    this.sent = [];
    FakeWS.last = this;
    queueMicrotask(() => { this.readyState = 1; this.onopen?.(); });
  }
  send(data) { this.sent.push(data); }
  close() { this.readyState = 3; this.onclose?.(); }
  serverClose() { this.readyState = 3; this.onclose?.(); }
}

test('rpc.call rejects immediately when the socket is not OPEN instead of hanging', async () => {
  const rpc = await openRpc('ws://127.0.0.1:1/ws', 'tok', 1000, FakeWS);
  const ws = FakeWS.last;
  // CLOSING: send() ke socket seperti ini nggak melempar, dan sebelum perbaikan call menunggu timeout penuh
  ws.readyState = 2;
  const t0 = Date.now();
  await assert.rejects(rpc.call('server.getConfig', {}, 30_000), /socket T3 tertutup/);
  assert.ok(Date.now() - t0 < 500);
  assert.equal(ws.sent.length, 0);
});

test('closing the socket rejects pending calls and later calls fail fast', async () => {
  const rpc = await openRpc('ws://127.0.0.1:1/ws', 'tok', 1000, FakeWS);
  const ws = FakeWS.last;
  const pendingCall = rpc.call('server.refreshProviders', { limitsOnly: true }, 30_000);
  assert.equal(ws.sent.length, 1);
  ws.serverClose();
  await assert.rejects(pendingCall, /socket T3 tertutup/);
  const t0 = Date.now();
  await assert.rejects(rpc.call('server.getConfig', {}, 30_000), /socket T3 tertutup/);
  assert.ok(Date.now() - t0 < 500);
});

test('rpc.call resolves on a Success exit', async () => {
  const rpc = await openRpc('ws://127.0.0.1:1/ws', 'tok', 1000, FakeWS);
  const ws = FakeWS.last;
  const p = rpc.call('server.probe', {}, 5000);
  const sent = JSON.parse(ws.sent[0]);
  ws.onmessage({ data: JSON.stringify({ _tag: 'Exit', requestId: sent.id, exit: { _tag: 'Success', value: { ok: 1 } } }) + '\n' });
  assert.deepEqual(await p, { ok: 1 });
});

test('canConnect distinguishes a listening port from a closed one (T3 open vs closed)', async () => {
  const server = createServer((sock) => sock.destroy());
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  try {
    assert.equal(await canConnect(`http://127.0.0.1:${port}`), true);
  } finally {
    await new Promise((r) => server.close(r));
  }
  assert.equal(await canConnect(`http://127.0.0.1:${port}`), false);
  assert.equal(await canConnect('not a url'), false);
});

test('T3 closed is tracked as an idle skip, never as refreshErr', () => {
  assert.ok(new T3ClosedError('x') instanceof Error);
  const ev = formatEvent({ ts: 100, action: 'skipped', refreshed: false, refreshOk: null, refreshSkip: 't3-closed', err: null });
  assert.equal(ev.refreshSkip, 't3-closed');
  assert.equal(ev.refreshed, false);
  assert.equal(ev.refreshOk, null);
  assert.equal(formatEvent({ refreshSkip: 'whatever' }).refreshSkip, null);
  const stats = updateStats(undefined, ev);
  assert.equal(stats.t3Closed, 1);
  assert.equal(stats.refreshErr, 0);
  assert.equal(stats.lastErr, null);
});

test('push.mjs end-to-end with T3 closed: no refresh error, cache snapshot is still written (dry-run)', () => {
  const dir = mkdtempSync(join(tmpdir(), 't3-gauge-closed-'));
  try {
    const t3Home = join(dir, 'home');
    const caches = join(t3Home, 'caches');
    execFileSync(process.execPath, ['-e', `require('fs').mkdirSync(${JSON.stringify(caches)},{recursive:true})`]);
    const old = '2026-12-15T00:00:00Z';
    const win = (id, p) => ({ id, usedPercent: p, resetsAt: '2026-12-20T00:00:00Z' });
    writeFileSync(join(caches, 'claudeAgent.json'), JSON.stringify({ usageLimits: { checkedAt: old, windows: [win('five_hour', 10), win('seven_day', 20)] } }));
    writeFileSync(join(caches, 'antigravity.json'), JSON.stringify({ usageLimits: { checkedAt: old, windows: [win('gemini-5h', 1), win('gemini-weekly', 2)] } }));
    const out = join(dir, 'snap.json');
    const text = execFileSync(process.execPath, [join(HERE, 'push.mjs'), '--dry-run', '--verbose'], {
      encoding: 'utf8',
      env: { ...process.env, T3CODE_HOME: t3Home, SNAPSHOT_FILE: out, STATE_FILE: join(dir, 'state.json'), EVENTS_FILE: join(dir, 'ev.jsonl'), PUSH_URL: '', PUSH_SECRET: '' },
    });
    assert.ok(!/refresh gagal/.test(text), text);
    assert.match(text, /refresh dilewati/);
    assert.equal(JSON.parse(readFileSync(out, 'utf8')).c.s[0], 10);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---------- v0.3.3 telemetry ----------

test('formatEvent keeps refresh breakdown and per-provider cache age as plain numbers', () => {
  const ev = formatEvent({
    ts: 100,
    action: 'sent',
    refreshed: true,
    refreshOk: true,
    refreshMs: 20500.4,
    issueMs: 16123.6,
    rpcMs: 3001,
    revokeMs: -5,
    cacheAgeBy: { c: 200.4, g: null, evil: 'x' },
  });
  assert.equal(ev.issueMs, 16124);
  assert.equal(ev.rpcMs, 3001);
  assert.equal(ev.revokeMs, 0);
  assert.deepEqual(ev.cacheAgeBy, { c: 200, g: null });
  assert.equal(formatEvent({ ts: 1, cacheAgeBy: 'nope', rpcMs: 'x' }).cacheAgeBy, null);
  assert.equal(formatEvent({ ts: 1, rpcMs: 'x' }).rpcMs, null);
});

test('formatEvent keeps refresh targets, fresh flag and async wait, dropping unknown keys', () => {
  const ev = formatEvent({ ts: 1, targets: ['c', 'g', 'evil'], fresh: true, waitMs: 4200.6 });
  assert.deepEqual(ev.targets, ['c', 'g']);
  assert.equal(ev.fresh, true);
  assert.equal(ev.waitMs, 4201);
  const empty = formatEvent({ ts: 1, targets: 'g', fresh: 'yes', waitMs: 'x' });
  assert.equal(empty.targets, null);
  assert.equal(empty.fresh, null);
  assert.equal(empty.waitMs, null);
});

test('historyRecord stores ts + snapshot content and keeps missing providers as null', () => {
  const snap = { v: 1, t: 1000, c: { k: 990, s: [42, 2000], w: [63, 9000], r: 1, x: 5000 }, g: null };
  assert.deepEqual(historyRecord(snap, 1010), {
    ts: 1010,
    t: 1000,
    c: { k: 990, s: [42, 2000], w: [63, 9000], r: 1, x: 5000 },
    g: null,
  });
});

test('normalizeState keeps histKey only when it is a string', () => {
  assert.equal(normalizeState({ histKey: 'abc' }).histKey, 'abc');
  assert.equal(normalizeState({ histKey: 5 }).histKey, undefined);
});

test('push.mjs appends history.jsonl only when snapshot content changes, and logs per-provider cache age', async () => {
  const dir = mkdtempSync(join(tmpdir(), 't3-gauge-push-hist-'));
  const caches = join(dir, 't3', 'caches');
  mkdirSync(caches, { recursive: true });
  const nowIso = new Date().toISOString();
  const resetIso = new Date(Date.now() + 3 * 3600_000).toISOString();
  const writeCache = (pct) => {
    writeFileSync(join(caches, 'claudeAgent.json'), JSON.stringify({
      usageLimits: { checkedAt: nowIso, windows: [{ id: 'five_hour', usedPercent: pct, resetsAt: resetIso }] },
    }));
  };
  writeCache(42);
  const puts = [];
  const server = createHttpServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      puts.push({ method: req.method, body });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"ok":true}');
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  const env = {
    ...process.env,
    T3CODE_HOME: join(dir, 't3'),
    PUSH_URL: `http://127.0.0.1:${port}/api/usage`,
    PUSH_SECRET: 'test-secret-value-123',
    EVENTS_FILE: join(dir, 'events.jsonl'),
    STATE_FILE: join(dir, 'state.json'),
    HISTORY_FILE: join(dir, 'history.jsonl'),
  };
  const run = () => promisify(execFile)(process.execPath, [join(HERE, 'push.mjs'), '--no-refresh'], { env });
  const lines = (f) => (existsSync(f) ? readFileSync(f, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
  try {
    await run();
    await run();
    assert.equal(lines(env.HISTORY_FILE).length, 1, 'same content -> no new history line');
    writeCache(57);
    await run();
    const hist = lines(env.HISTORY_FILE);
    assert.equal(hist.length, 2);
    assert.deepEqual(hist.map((h) => h.c.s[0]), [42, 57]);
    assert.equal(hist[1].g, null);
    assert.ok(Number.isFinite(hist[1].ts));
    const events = lines(env.EVENTS_FILE);
    assert.equal(events.length, 3);
    assert.deepEqual(Object.keys(events[0].cacheAgeBy), ['c', 'g']);
    assert.ok(Number.isFinite(events[0].cacheAgeBy.c));
    assert.equal(events[0].cacheAgeBy.g, null);
    assert.equal(events[0].issueMs, null);
    const raw = readFileSync(env.EVENTS_FILE, 'utf8') + readFileSync(env.HISTORY_FILE, 'utf8');
    assert.ok(!raw.includes(env.PUSH_SECRET));
    assert.equal(puts.length, 2, 'second run deduped, third sent');
  } finally {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('history.jsonl: --dry-run writes nothing, failed PUT and --force add no duplicate lines', async () => {
  const dir = mkdtempSync(join(tmpdir(), 't3-gauge-push-hist2-'));
  const caches = join(dir, 't3', 'caches');
  mkdirSync(caches, { recursive: true });
  const resetIso = new Date(Date.now() + 3 * 3600_000).toISOString();
  writeFileSync(join(caches, 'claudeAgent.json'), JSON.stringify({
    usageLimits: { checkedAt: new Date().toISOString(), windows: [{ id: 'five_hour', usedPercent: 33, resetsAt: resetIso }] },
  }));
  let status = 500;
  const server = createHttpServer((req, res) => {
    req.resume();
    req.on('end', () => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end('{}');
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const env = {
    ...process.env,
    T3CODE_HOME: join(dir, 't3'),
    PUSH_URL: `http://127.0.0.1:${server.address().port}/api/usage`,
    PUSH_SECRET: 'test-secret-value-123',
    EVENTS_FILE: join(dir, 'events.jsonl'),
    STATE_FILE: join(dir, 'state.json'),
    HISTORY_FILE: join(dir, 'history.jsonl'),
    SNAPSHOT_FILE: join(dir, 'snapshot.json'),
  };
  const run = (...extra) => promisify(execFile)(process.execPath, [join(HERE, 'push.mjs'), '--no-refresh', ...extra], { env })
    .catch((err) => err); // PUT 500 -> exit code 1, expected here
  const count = () => (existsSync(env.HISTORY_FILE) ? readFileSync(env.HISTORY_FILE, 'utf8').trim().split('\n').filter(Boolean).length : 0);
  try {
    await run('--dry-run');
    assert.equal(existsSync(env.HISTORY_FILE), false, '--dry-run must not write history');
    assert.ok(existsSync(env.SNAPSHOT_FILE));
    await run(); // PUT fails (HTTP 500), history still records the new content once
    await run(); // PUT fails again, same content -> no duplicate
    assert.equal(count(), 1);
    status = 200;
    await run('--force'); // forced PUT, same content -> no duplicate
    await run('--force');
    assert.equal(count(), 1);
  } finally {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('discoverProviders finds active multi-provider caches, skips disabled/warning-empty, and prioritizes env overrides', () => {
  const dir = mkdtempSync(join(tmpdir(), 't3-gauge-disc-'));
  const w = [{ id: 'gemini-5h', kind: 'session', usedPercent: 10, windowDurationMins: 300 }];
  writeFileSync(join(dir, 'claudeAgent.json'), JSON.stringify({
    instanceId: 'claudeAgent', driver: 'claudeAgent', displayName: 'WORK', enabled: true, status: 'ready',
    usageLimits: { checkedAt: '2026-12-19T05:00:00Z', windows: [{ id: 'five_hour', kind: 'session', usedPercent: 20 }] },
  }));
  writeFileSync(join(dir, 'antigravity.json'), JSON.stringify({
    instanceId: 'antigravity', driver: 'antigravity', displayName: 'MAIN', enabled: true, status: 'ready',
    usageLimits: { checkedAt: '2026-12-19T05:00:00Z', windows: w },
  }));
  writeFileSync(join(dir, 'antigravity_ultra.json'), JSON.stringify({
    instanceId: 'antigravity_ultra', driver: 'antigravity', displayName: 'ULTR', enabled: true, status: 'ready',
    usageLimits: { checkedAt: '2026-12-19T05:00:00Z', windows: w },
  }));
  writeFileSync(join(dir, 'antigravity_warn.json'), JSON.stringify({
    instanceId: 'antigravity_warn', driver: 'antigravity', displayName: 'Warn', enabled: true, status: 'warning',
    usageLimits: { checkedAt: '2026-12-19T05:00:00Z', windows: [] },
  }));
  writeFileSync(join(dir, 'codex.json'), JSON.stringify({
    instanceId: 'codex', driver: 'codex', displayName: 'Codex', enabled: false, status: 'disabled', usageLimits: null,
  }));
  writeFileSync(join(dir, 'acp-auth-123.json'), JSON.stringify({ token: 'ignored' }));

  try {
    const list = discoverProviders(dir, { GEMINI_INSTANCE_ID: 'antigravity_ultra' });
    assert.deepEqual(list.map((p) => [p.instanceId, p.family, p.name, p.key]), [
      ['claudeAgent', 'c', 'WORK', 'c'],
      ['antigravity_ultra', 'g', 'ULTR', 'g'],
      ['antigravity', 'g', 'MAIN', null],
    ]);
    assert.equal(list[1].asyncProbe, true);
    assert.equal(list[2].asyncProbe, true);
    assert.equal(familyOf('codex'), 'x');
    assert.equal(familyOf('custom'), 'o');
    assert.equal(sanitizeName('UL|TR\n  ', 'fb'), 'ULTR');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('buildSnapshot and contentKey handle multi-provider p[] including generic kind-based Codex windows', () => {
  const providers = [
    { key: 'c', instanceId: 'claudeAgent', driver: 'claudeAgent', family: 'c', name: 'WORK', session: 'five_hour', weekly: 'seven_day' },
    { key: 'g', instanceId: 'antigravity_ultra', driver: 'antigravity', family: 'g', name: 'ULTR', session: 'gemini-5h', weekly: 'gemini-weekly', extra: { session: '3p-5h', weekly: '3p-weekly' } },
    { key: null, instanceId: 'codex', driver: 'codex', family: 'x', name: 'Codex' },
  ];
  const limits = {
    claudeAgent: { checkedAt: '2026-12-19T05:00:00Z', windows: [{ id: 'five_hour', usedPercent: 30, resetsAt: '2026-12-19T09:00:00Z' }] },
    antigravity_ultra: { checkedAt: '2026-12-19T05:01:00Z', windows: [{ id: 'gemini-5h', usedPercent: 5, resetsAt: '2026-12-19T10:00:00Z' }] },
    codex: {
      checkedAt: '2026-12-19T05:02:00Z',
      windows: [
        { id: 'primary', kind: 'session', usedPercent: 18, resetsAt: '2026-12-19T08:00:00Z', windowDurationMins: 300 },
        { id: 'secondary', kind: 'weekly', usedPercent: 44, resetsAt: '2026-12-24T00:00:00Z', windowDurationMins: 10080 },
      ],
    },
  };
  const snap1 = buildSnapshot(limits, Date.parse('2026-12-19T05:02:00Z'), providers);
  assert.equal(snap1.p.length, 3);
  assert.equal(snap1.p[2].i, 'codex');
  assert.equal(snap1.p[2].d, 'x');
  assert.equal(snap1.p[2].n, 'Codex');
  assert.equal(snap1.p[2].s[0], 18);
  assert.equal(snap1.p[2].w[0], 44);

  // contentKey ignores k and 20s reset jitter inside p[]
  const snap2 = structuredClone(snap1);
  snap2.p[2].k += 120;
  snap2.p[2].s[1] += 20;
  assert.equal(contentKey(snap1), contentKey(snap2));
  snap2.p[2].s[0] = 19;
  assert.notEqual(contentKey(snap1), contentKey(snap2));
});

// ---------- ingatan angka terakhir (provider nggak hilang saat cek T3 gagal sebentar) ----------

const NOW = Date.parse('2026-12-24T14:00:00Z');
const claudeLimits = (min, extra = {}) => ({
  checkedAt: new Date(NOW - min * 60000).toISOString(),
  windows: [
    { id: 'five_hour', kind: 'session', usedPercent: 40, resetsAt: '2026-12-24T16:00:00Z' },
    { id: 'seven_day', kind: 'weekly', usedPercent: 50, resetsAt: '2026-12-25T00:00:00Z' },
  ],
  ...extra,
});
const CLAUDE = [{ key: 'c', instanceId: 'claudeAgent', driver: 'claudeAgent', family: 'c', name: 'DINK', session: 'five_hour', weekly: 'seven_day' }];

test('waktu snapshot cuma dari provider yang tampil: provider berkredit yang segar nggak menyamarkan data basi', () => {
  const at = (ms) => new Date(ms).toISOString();
  const providers = [{ instanceId: 'a', family: 'c', name: 'A' }, { instanceId: 'b', family: 'o', name: 'B' }].map((p) => ({ ...CLAUDE[0], key: undefined, ...p }));
  const old = NOW - 3600_000;
  const snap = buildSnapshot({ a: { checkedAt: at(old), windows: claudeLimits(0).windows },
    b: { checkedAt: at(NOW), windows: [{ id: 'credits', usedPercent: 3 }] } }, NOW, providers);
  assert.equal(snap.p.length, 1);
  assert.equal(snap.t, Math.floor(old / 1000));
});

test('provider tetap ditemukan dan memakai angka terakhir saat cache-nya kosong atau rusak', () => {
  const dir = mkdtempSync(join(tmpdir(), 't3g-mem-'));
  try {
    const last = rememberLimits({}, { claudeAgent: claudeLimits(50) }, CLAUDE);
    const file = join(dir, 'claudeAgent.json');
    writeFileSync(join(dir, 'antigravity.json'), JSON.stringify({ instanceId: 'antigravity', driver: 'antigravity', status: 'ready', enabled: true, displayName: 'COLE' }));
    writeFileSync(file, JSON.stringify({ instanceId: 'claudeAgent', driver: 'claudeAgent', status: 'warning', enabled: true, displayName: 'DINK', usageLimits: { unavailable: true, windows: [] } }));
    assert.deepEqual(discoverProviders(dir, {}).map((p) => p.instanceId), ['antigravity']);
    const found = discoverProviders(dir, {}, last);
    assert.deepEqual(found.map((p) => p.instanceId), ['claudeAgent', 'antigravity']);
    const limits = restoreLimits({ claudeAgent: { unavailable: true, windows: [] }, antigravity: null }, last, found);
    const snap = buildSnapshot(limits, NOW, found);
    assert.equal(snap.c.s[0], 40);
    assert.equal(snap.c.k, Math.floor((NOW - 50 * 60000) / 1000)); // umur asli, jadi jam menandainya basi

    writeFileSync(file, '{"instanceId":"claudeA');
    assert.deepEqual(discoverProviders(dir, {}, last).map((p) => p.name), ['DINK', 'COLE']);
    writeFileSync(file, JSON.stringify({ instanceId: 'claudeAgent', driver: 'claudeAgent', status: 'disabled', enabled: false }));
    assert.deepEqual(discoverProviders(dir, {}, last).map((p) => p.instanceId), ['antigravity']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// Dua hal yang gampang tertukar: provider berkredit (nggak pernah punya kuota) vs akun berkuota yang cek terakhirnya gagal.
const cacheFile = (dir, id, driver, name, extra) => writeFileSync(join(dir, `${id}.json`),
  JSON.stringify({ instanceId: id, driver, status: 'ready', enabled: true, displayName: name, ...extra }));
const creditUsage = { checkedAt: new Date(NOW).toISOString(), windows: [{ id: 'credits', kind: 'budget', usedPercent: 12 }] };

test('provider berkredit tanpa jendela kuota nggak pernah ikut, baik dari cache maupun ingatan', () => {
  const dir = mkdtempSync(join(tmpdir(), 't3g-credit-'));
  try {
    cacheFile(dir, 'claudeAgent', 'claudeAgent', 'DINK', { usageLimits: claudeLimits(1) });
    cacheFile(dir, 'opencode', 'opencode', 'NATE', { usageLimits: creditUsage });
    assert.deepEqual(discoverProviders(dir, {}).map((p) => p.name), ['DINK']);
    const known = { opencode: { driver: 'opencode', name: 'NATE', limits: creditUsage } };
    assert.deepEqual(discoverProviders(dir, {}, known).map((p) => p.name), ['DINK']);
    writeFileSync(join(dir, 'opencode.json'), '{"instanceId":"openc');
    assert.deepEqual(discoverProviders(dir, {}, known).map((p) => p.name), ['DINK']);
    // Driver lain yang belum dikenal tapi juga cuma punya window kredit: ditemukan, tapi nggak jadi halaman.
    const other = [...CLAUDE, { key: null, instanceId: 'baru', driver: 'baru', family: 'o', name: 'BARU' }];
    const snap = buildSnapshot({ claudeAgent: claudeLimits(1), baru: creditUsage }, NOW, other);
    assert.deepEqual(snap.p.map((e) => e.n), ['DINK']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('akun berkuota yang gagal dicek tetap tampil (umur asli), sementara provider berkredit tetap hilang', () => {
  const dir = mkdtempSync(join(tmpdir(), 't3g-mix-'));
  try {
    const last = rememberLimits({}, { claudeAgent: claudeLimits(50) }, CLAUDE);
    cacheFile(dir, 'claudeAgent', 'claudeAgent', 'DINK', { status: 'warning', usageLimits: { unavailable: true, windows: [] } });
    cacheFile(dir, 'antigravity', 'antigravity', 'COLE', { usageLimits: { checkedAt: new Date(NOW).toISOString(),
      windows: [{ id: 'gemini-5h', usedPercent: 5, resetsAt: '2026-12-24T16:00:00Z' }] } });
    cacheFile(dir, 'opencode', 'opencode', 'NATE', { usageLimits: creditUsage });
    const found = discoverProviders(dir, {}, last);
    const limits = restoreLimits({ claudeAgent: { unavailable: true, windows: [] },
      antigravity: JSON.parse(readFileSync(join(dir, 'antigravity.json'), 'utf8')).usageLimits, opencode: creditUsage }, last, found);
    const snap = buildSnapshot(limits, NOW, found);
    assert.deepEqual(snap.p.map((e) => e.n), ['DINK', 'COLE']);
    assert.equal(snap.p[0].s[0], 40);
    assert.equal(snap.p[0].k, Math.floor((NOW - 50 * 60000) / 1000));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('angka baru selalu menang atas ingatan, dan ingatan > 24 jam dibuang', () => {
  const last = rememberLimits({}, { claudeAgent: claudeLimits(50) }, CLAUDE);
  const now = claudeLimits(1);
  assert.equal(restoreLimits({ claudeAgent: now }, last, CLAUDE).claudeAgent, now);
  assert.deepEqual(Object.keys(freshMemory(last, NOW)), ['claudeAgent']);
  assert.deepEqual(freshMemory(last, NOW + 24 * 3600 * 1000), {});
  assert.deepEqual(freshMemory(undefined, NOW), {});
});

test('reset credit yang hilang dari satu respons T3 diisi dari ingatan (maks 6 jam, belum kedaluwarsa)', () => {
  const credits = { availableCount: 1, nextExpiresAt: '2026-12-24T18:00:00Z' };
  const last = rememberLimits({}, { claudeAgent: claudeLimits(60, { resetCredits: credits }) }, CLAUDE);
  const next = { claudeAgent: claudeLimits(1) };
  const kept = rememberLimits(last, next, CLAUDE);
  assert.equal(buildSnapshot(restoreCredits(next, kept, CLAUDE, NOW), NOW, CLAUDE).c.r, 1);
  assert.equal(restoreCredits(next, kept, CLAUDE, NOW + 5 * 3600e3).claudeAgent.resetCredits, undefined); // kedaluwarsa 18:00
  const zero = rememberLimits(last, { claudeAgent: claudeLimits(1, { resetCredits: { availableCount: 0 } }) }, CLAUDE);
  assert.equal(buildSnapshot(restoreCredits(next, zero, CLAUDE, NOW), NOW, CLAUDE).c.r, 0); // laporan terbaru menang
  assert.equal(restoreCredits(next, zero, CLAUDE, NOW + 6 * 3600e3).claudeAgent.resetCredits, undefined);
});

test('normalizeState membuang ingatan yang bentuknya rusak', () => {
  const ok = rememberLimits({}, { claudeAgent: claudeLimits(5) }, CLAUDE);
  assert.deepEqual(Object.keys(normalizeState({ last: { ...ok, a: 1, b: { driver: 'x' }, c: { driver: 'x', limits: { windows: [] } } } }).last), ['claudeAgent']);
  assert.equal(normalizeState({ last: [] }).last, undefined);
});

test('restoreLimits prefers a newer remembered reading over an older T3 cache, never the reverse', () => {
  const at = (iso, pct) => ({ checkedAt: iso, windows: [{ id: 'five_hour', usedPercent: pct }] });
  const older = at('2026-12-25T01:00:00Z', 40);
  const newer = at('2026-12-25T01:30:00Z', 55);
  const mem = (limits) => ({ claudeAgent: { driver: 'claudeAgent', name: 'Claude', limits } });
  assert.equal(restoreLimits({ claudeAgent: older }, mem(newer)).claudeAgent, newer);
  assert.equal(restoreLimits({ claudeAgent: newer }, mem(older)).claudeAgent, newer);
});

test('sameAccount drops limits remembered for an account that was swapped in T3', () => {
  const last = { a: { acct: 'one' }, b: { acct: 'two' }, old: {} };
  assert.deepEqual(Object.keys(sameAccount(last, { a: 'one', b: 'other', old: 'x' })), ['a'], 'and nothing whose account was never known');
  assert.deepEqual(Object.keys(sameAccount(last, {})), ['a', 'b', 'old']);
});

test('mergeState keeps the other run\'s newer work when a manual and a scheduled run overlap', () => {
  const now = Date.parse('2026-12-25T01:00:00Z');
  const mem = (min, acct) => ({ driver: 'claudeAgent', acct, limits: { checkedAt: new Date(now - min * 60_000).toISOString(), windows: [{ id: 'five_hour', usedPercent: min }] } });
  const latest = {
    refreshAt: now - 5, sentAt: 7, stuck: { a: 0, b: 2 }, cliFailBy: { b: 1 },
    refreshAtBy: { a: now - 5, b: now - 90 }, cliAtBy: { a: now + 60_000 },
    last: { a: mem(1, 'A'), b: mem(9, 'B'), c: mem(1, 'OLD'), d: mem(60 * 25, 'D') },
  };
  const out = mergeState(latest, {
    refreshAt: now - 50, refreshAtBy: { a: now - 50, b: now - 50 }, stuck: { b: 0 }, cliAtBy: { a: now - 10 },
    last: { a: mem(4, 'A'), b: mem(2, 'B'), c: mem(3, 'NEW') },
  }, { a: 'A', b: 'B', c: 'NEW', d: 'D' }, now);
  assert.equal(out.refreshAt, now - 5);
  assert.deepEqual(out.refreshAtBy, { a: now - 5, b: now - 50 });
  assert.deepEqual(out.cliAtBy, { a: now - 10 }, 'a stamp from the future (clock moved back) never wins');
  assert.deepEqual(out.stuck, { a: 0, b: 0 }, 'only touched providers change');
  assert.deepEqual(out.cliFailBy, { b: 1 });
  assert.equal(out.sentAt, 7);
  assert.deepEqual(Object.fromEntries(Object.entries(out.last).map(([k, m]) => [k, [m.acct, m.limits.windows[0].usedPercent]])),
    { a: ['A', 1], b: ['B', 2], c: ['NEW', 3] }, 'newest reading wins, never from a swapped account, nothing older than a day');
});

test('contentKey ignores q, so T3 closing alone does not trigger an upload', () => {
  const snap = { v: 1, t: 1, c: { k: 1, s: [1, 0], w: [2, 0] }, g: null };
  assert.equal(contentKey({ ...snap, q: 1 }), contentKey(snap));
});

test('sameAccount drops remembered limits once T3 reports a sign-out, and never hands them to the next account', () => {
  const last = { a: { acct: 'A' }, b: { limits: {} } };
  assert.deepEqual(sameAccount(last, { a: null, b: 'B' }), {}, 'signed out, or remembered without an account');
  assert.deepEqual(Object.keys(sameAccount(last, { a: undefined, b: null })), ['a', 'b'], 'T3 cannot tell right now');
});

test('jaringan belum siap setelah boot: CLI cadangan ditunda', async () => {
  const fail = async () => { throw new Error('ENOTFOUND'); };
  assert.equal(await networkReady('https://example.test/api/usage', fail), false);
  assert.equal(await networkReady('https://example.test/api/usage', async () => ({})), true);
  assert.equal(await networkReady('', fail), true);
});
