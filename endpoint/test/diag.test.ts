import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  batterySlot,
  summarizeBattery,
  encodeBatterySample,
  samplesFromHash,
} from '../lib/battery.ts';
import {
  MAX_DIAG_HEADER_BYTES,
  parseDiagHeader,
  parseDotted,
  parseNotifCode,
  parseTopErrors,
  percentile,
  sanitizeDiagEntry,
  summarizeDiags,
  type DiagEntry,
} from '../lib/diag.ts';
import { handleDiagRequest, handleUsageRequest } from '../lib/handler.ts';
import type { DiagStore, StoredSnapshot, UsageStore } from '../lib/store.ts';

const TEST_ENV = {
  PUSH_SECRET: 'push-secret-test-value-123',
  READ_TOKEN: 'read-token-test-value-456',
};

const SAMPLE_SNAPSHOT = {
  v: 1,
  t: 1797252106,
  c: { k: 1797252086, s: [42, 1797260206], w: [63, 1797529306], r: 1 },
  g: { k: 1797252066, s: [12, 1797268306], w: [5, 1797770506], o: [0, 0] },
};

const FULL_HEADER =
  'v=1;src=b;ok=12;er=2;ms=612;mx=1840;mem=14208;mb=14208;mg=11200;ma=18400;bat=98;nf=1;le=-104;let=1797324000;ver=0.3.0';

/** Longest realistic 0.3.3 header (example numbers), exactly as Diag.headerValue orders it. */
const HEADER_033 =
  'v=1;src=g;ver=0.3.3;ok=99999;er=9999;wt=1797324000;le=-9003;let=1797324000;bat=100;mem=30123;' +
  'nk=ca100;nt=1797324000;ms=12345;mx=119999;mb=19567;mg=25123;ma=39876;nf=999;al=1;at=95;bs=9999;' +
  'pv=9999.999.999;ux=999.99.99.99.9999';

const EMPTY_V033_SUMMARY = {
  lastNotif: null,
  ui: null,
  clockSkewSec: { latest: null, min: null, max: null, count: 0 },
  firmware: null,
  settings: null,
  bleSkips: null,
  topErrors: null,
};

function createMemoryStore(initial: StoredSnapshot | null = null): UsageStore {
  let current = initial;
  return {
    async get() {
      return current ? structuredClone(current) : null;
    },
    async set(record) {
      current = structuredClone(record);
    },
  };
}

/** Mirrors the Upstash store: LPUSH + LTRIM 0..199, JSON round-trip on read. */
function createMemoryDiagStore(): DiagStore & { raw: string[]; batteryHash: Record<string, string> } {
  const raw: string[] = [];
  const batteryHash: Record<string, string> = {};
  return {
    raw,
    batteryHash,
    async pushDiag(entry) {
      raw.unshift(JSON.stringify(entry));
      raw.length = Math.min(raw.length, 200);
      if (entry.bat !== undefined) {
        batteryHash[batterySlot(entry.rx)] = encodeBatterySample({
          ts: entry.rx,
          bat: entry.bat,
          src: entry.src ?? null,
        });
      }
    },
    async getBattery(nowSec) {
      return samplesFromHash(batteryHash, nowSec);
    },
    async getDiags(limit) {
      return raw
        .slice(0, limit)
        .map((item) => sanitizeDiagEntry(JSON.parse(item)))
        .filter((e): e is DiagEntry => e !== null);
    },
  };
}

const failingDiagStore: DiagStore = {
  async pushDiag() {
    throw new Error('redis down');
  },
  async getDiags() {
    throw new Error('redis down');
  },
  async getBattery() {
    throw new Error('redis down');
  },
};

function usageGet(diag?: string, token = TEST_ENV.READ_TOKEN): Request {
  const headers: Record<string, string> = { authorization: `Bearer ${token}` };
  if (diag !== undefined) headers['x-t3g-diag'] = diag;
  return new Request('https://example.vercel.app/api/usage', { headers });
}

function diagGet(query = '', token: string | null = TEST_ENV.PUSH_SECRET): Request {
  const headers: Record<string, string> = {};
  if (token !== null) headers.authorization = `Bearer ${token}`;
  return new Request(`https://example.vercel.app/api/diag${query}`, { headers });
}

describe('parseDiagHeader', () => {
  it('parses every whitelisted field with the right types', () => {
    assert.deepEqual(parseDiagHeader(FULL_HEADER), {
      v: 1,
      src: 'b',
      ok: 12,
      er: 2,
      ms: 612,
      mx: 1840,
      mem: 14208,
      mb: 14208,
      mg: 11200,
      ma: 18400,
      bat: 98,
      nf: 1,
      le: -104,
      let: 1797324000,
      ver: '0.3.0',
    });
  });

  it('requires v=1', () => {
    assert.equal(parseDiagHeader(null), null);
    assert.equal(parseDiagHeader(''), null);
    assert.equal(parseDiagHeader('ok=1;ms=2'), null);
    assert.equal(parseDiagHeader('v=2;ok=1'), null);
    assert.equal(parseDiagHeader('v=01;ok=1'), null);
    assert.deepEqual(parseDiagHeader('v=1'), { v: 1 });
    assert.deepEqual(parseDiagHeader(' v = 1 ; ok = 3 '), { v: 1, ok: 3 });
  });

  it('ignores unknown keys and drops invalid values one by one', () => {
    assert.deepEqual(
      parseDiagHeader(
        'v=1;future=xyz;src=x;ok=-1;er=1.5;ms=1e3;mx=1000000001;bat=101;le=100000;let=0;ver=bad/ver;nf=7;;=;garbage',
      ),
      { v: 1, nf: 7 },
    );
    assert.deepEqual(parseDiagHeader('v=1;bat=0;le=-99999;src=g'), {
      v: 1,
      bat: 0,
      le: -99999,
      src: 'g',
    });
    assert.deepEqual(parseDiagHeader('v=1;ver=abcdefghijklmnopq'), { v: 1 });
    assert.deepEqual(parseDiagHeader('v=1;ok=+5;ms=0x10;mem= '), { v: 1 });
    const negZero = parseDiagHeader('v=1;le=-0');
    assert.deepEqual(negZero, { v: 1, le: 0 });
    assert.equal(Object.is(negZero?.le, -0), false);
  });

  it('rejects oversized and non-ASCII headers whole', () => {
    const padded = `v=1;ok=1;${'x'.repeat(MAX_DIAG_HEADER_BYTES)}`;
    assert.equal(parseDiagHeader(padded), null);
    const exact = `v=1;ok=1;${'x'.repeat(MAX_DIAG_HEADER_BYTES - 9)}`;
    assert.equal(exact.length, MAX_DIAG_HEADER_BYTES);
    assert.deepEqual(parseDiagHeader(exact), { v: 1, ok: 1 });
    assert.equal(parseDiagHeader('v=1;ver=é'), null);
    assert.equal(parseDiagHeader('v=1;ok=1\n'), null);
  });

  it('resists prototype pollution and key overriding', () => {
    const parsed = parseDiagHeader(
      'v=1;__proto__=1;constructor=2;prototype=3;hasOwnProperty=4;ok=1;ok=999;v=2',
    );
    assert.deepEqual(parsed, { v: 1, ok: 1 });
    assert.equal(Object.getPrototypeOf(parsed), Object.prototype);
    assert.equal(({} as Record<string, unknown>).polluted, undefined);
  });

  it('parses every 0.3.3 field (longest realistic header fits the 256-byte cap)', () => {
    assert.ok(HEADER_033.length <= 240, `length ${HEADER_033.length}`);
    assert.deepEqual(parseDiagHeader(HEADER_033), {
      v: 1,
      src: 'g',
      ver: '0.3.3',
      ok: 99999,
      er: 9999,
      wt: 1797324000,
      le: -9003,
      let: 1797324000,
      bat: 100,
      mem: 30123,
      nk: 'ca100',
      nt: 1797324000,
      ms: 12345,
      mx: 119999,
      mb: 19567,
      mg: 25123,
      ma: 39876,
      nf: 999,
      al: 1,
      at: 95,
      bs: 9999,
      pv: '9999.999.999',
      ux: '999.99.99.99.9999',
    });
    // Extra pairs within the 256-byte cap are parsed too; a header over the cap is dropped whole.
    const withEc = `${HEADER_033};ec=-104x12`;
    assert.ok(withEc.length <= MAX_DIAG_HEADER_BYTES);
    assert.equal(parseDiagHeader(withEc)?.ec, '-104x12');
    assert.equal(parseDiagHeader(`${HEADER_033};ec=-104x12,-2x3;fw=27.12;cq=5.2.0`), null);
    assert.deepEqual(parseDiagHeader('v=1;ec=-104x12,-2x3,0x1;fw=27.12;cq=5.2.0'), {
      v: 1,
      ec: '-104x12,-2x3,0x1',
      fw: '27.12',
      cq: '5.2.0',
    });
  });

  it('drops invalid 0.3.3 values one by one', () => {
    assert.deepEqual(
      parseDiagHeader(
        'v=1;wt=0;nk=za1;nt=-5;bs=-1;al=2;at=49;pv=1.2;ux=1.2.3.4;ec=-104x1,-2x2,-3x3,-4x4;fw=27;cq=5.2',
      ),
      { v: 1 },
    );
    assert.deepEqual(parseDiagHeader('v=1;nk=ca101;at=101;pv=1.2.3.4;ux=a.b.c.d.e;ec=-104;fw=27.x'), { v: 1 });
    assert.deepEqual(parseDiagHeader('v=1;nk=gr;al=0;at=50'), { v: 1, nk: 'gr', al: 0, at: 50 });
    assert.deepEqual(parseDiagHeader('v=1;nk=cw0'), { v: 1, nk: 'cw0' });
    assert.deepEqual(parseDiagHeader('v=1;nk=xa92'), { v: 1, nk: 'xa92' });
    assert.deepEqual(parseDiagHeader('v=1;nk=or'), { v: 1, nk: 'or' });
    assert.deepEqual(parseDiagHeader('v=1;nk=gl100'), { v: 1, nk: 'gl100' });
    assert.deepEqual(parseNotifCode('gb0'), { provider: 'gemini', kind: 'weekly-reset', pct: 0 });
    assert.equal(parseNotifCode('gz0'), null);
  });

  it('checks extreme wt and 9-digit pv/ux values', () => {
    assert.deepEqual(parseDiagHeader('v=1;wt=1;nt=9999999999'), { v: 1, wt: 1, nt: 9999999999 });
    assert.deepEqual(parseDiagHeader('v=1;wt=10000000000;nt=0'), { v: 1 });
    assert.deepEqual(parseDiagHeader('v=1;wt=-1797324000'), { v: 1 });
    assert.deepEqual(parseDiagHeader('v=1;pv=999999999.999999999.0;ux=999999999.0.0.0.999999999'), {
      v: 1,
      pv: '999999999.999999999.0',
      ux: '999999999.0.0.0.999999999',
    });
    assert.deepEqual(parseDiagHeader('v=1;pv=1000000000.1.1;ux=1.1.1.1.1000000000'), { v: 1 });
    assert.deepEqual(parseDiagHeader('v=1;pv=-1.2.3;ux=1..2.3.4'), { v: 1 });
  });

  it('still accepts headers from older watches (0.3.0-0.3.2)', () => {
    const parsed = parseDiagHeader(FULL_HEADER);
    assert.equal(parsed?.ver, '0.3.0');
    assert.equal(parsed?.wt, undefined);
    assert.equal(parsed?.nk, undefined);
  });
});

describe('sanitizeDiagEntry', () => {
  it('keeps valid fields, drops bad ones, and needs v=1 + rx', () => {
    assert.deepEqual(
      sanitizeDiagEntry({ v: 1, rx: 100, ok: 2, bat: 500, src: 'z', ver: 'x', evil: 1 }),
      { v: 1, rx: 100, ok: 2, ver: 'x' },
    );
    assert.equal(sanitizeDiagEntry({ v: 1 }), null);
    // v0.3.3 fields are re-validated when read back from Redis.
    assert.deepEqual(
      sanitizeDiagEntry({
        v: 1,
        rx: 100,
        wt: 98,
        nk: 'gw40',
        nt: 90,
        bs: 3,
        al: 0,
        at: 95,
        pv: '1.2.3',
        ux: '1.2.3.4.5',
        ec: '-104x2',
        fw: '27.12',
        cq: '5.2.0',
      }),
      { v: 1, rx: 100, wt: 98, nk: 'gw40', nt: 90, bs: 3, al: 0, at: 95, pv: '1.2.3', ux: '1.2.3.4.5', ec: '-104x2', fw: '27.12', cq: '5.2.0' },
    );
    assert.deepEqual(
      sanitizeDiagEntry({ v: 1, rx: 100, wt: '98', nk: 'ca101', al: 2, at: 40, pv: '1.2', ux: 5, ec: 'x', fw: 27.12, cq: '5.2' }),
      { v: 1, rx: 100 },
    );
    assert.equal(sanitizeDiagEntry({ v: 2, rx: 1 }), null);
    assert.equal(sanitizeDiagEntry('nope'), null);
    assert.equal(sanitizeDiagEntry([1]), null);
  });
});

describe('summarizeDiags', () => {
  it('returns empty aggregates for no entries', () => {
    assert.deepEqual(summarizeDiags([]), {
      bySrc: { b: 0, g: 0, a: 0 },
      latencyMs: { avg: null, p95: null, max: null },
      peakMemBytes: { b: null, g: null, a: null },
      battery: { latest: null, min: null, max: null },
      lastError: null,
      ...EMPTY_V033_SUMMARY,
    });
  });

  it('computes nearest-rank p95', () => {
    const values = Array.from({ length: 100 }, (_, i) => i + 1);
    assert.equal(percentile(values, 95), 95);
    assert.equal(percentile([7], 95), 7);
    assert.equal(percentile([1, 2, 3], 95), 3);
    assert.equal(percentile([], 95), null);
  });

  it('aggregates newest-first entries', () => {
    const entries: DiagEntry[] = [
      { v: 1, rx: 1005, src: 'a', ms: 300, mem: 20000, bat: 90, le: 0 },
      { v: 1, rx: 1004, src: 'g', ms: 100, mg: 11000, bat: 95, le: -104, let: 990 },
      { v: 1, rx: 1003, src: 'b', ms: 200, mx: 5000, mb: 14000, le: -2, let: 900 },
      { v: 1, rx: 1002, ms: 400, ma: 18400, bat: 99 },
      { v: 1, rx: 1001, src: 'b', mem: 15000 },
    ];
    assert.deepEqual(summarizeDiags(entries), {
      bySrc: { b: 2, g: 1, a: 1 },
      latencyMs: { avg: 250, p95: 400, max: 5000 },
      peakMemBytes: { b: 15000, g: 11000, a: 20000 },
      battery: { latest: 90, min: 90, max: 99 },
      lastError: { code: -104, at: 990 },
      ...EMPTY_V033_SUMMARY,
    });
  });

  it('ignores zero latency/memory placeholders and preserves UNKNOWN_ERROR (le=0 with let)', () => {
    const entries: DiagEntry[] = [
      { v: 1, rx: 1002, src: 'b', ms: 0, mx: 0, mem: 0, mb: 0, mg: 0, ma: 0, le: 0, let: 1001 },
      { v: 1, rx: 1001, src: 'g', ms: 0, le: -104, let: 900 },
    ];
    assert.deepEqual(summarizeDiags(entries), {
      bySrc: { b: 1, g: 1, a: 0 },
      latencyMs: { avg: null, p95: null, max: null },
      peakMemBytes: { b: null, g: null, a: null },
      battery: { latest: null, min: null, max: null },
      lastError: { code: 0, at: 1001 },
      ...EMPTY_V033_SUMMARY,
    });
  });
});

describe('0.3.3 summary fields', () => {
  it('translates notification codes', () => {
    assert.deepEqual(parseNotifCode('ca93'), { provider: 'claude', kind: 'alert', pct: 93 });
    assert.deepEqual(parseNotifCode('gr'), { provider: 'gemini', kind: 'reset', pct: null });
    assert.deepEqual(parseNotifCode('cw40'), { provider: 'claude', kind: 'reset-weekly-high', pct: 40 });
    assert.deepEqual(parseNotifCode('xa85'), { provider: 'codex', kind: 'alert', pct: 85 });
    assert.deepEqual(parseNotifCode('or'), { provider: 'other', kind: 'reset', pct: null });
    assert.equal(parseNotifCode('ca101'), null);
    assert.equal(parseNotifCode('za1'), null);
  });

  it('parses dotted counters and top errors', () => {
    assert.deepEqual(parseDotted('12.3.4', 3), [12, 3, 4]);
    assert.equal(parseDotted('12.3', 3), null);
    assert.deepEqual(parseTopErrors('-104x12,-2x3'), [
      { code: -104, count: 12 },
      { code: -2, count: 3 },
    ]);
    assert.equal(parseTopErrors('-104x1,-2x1,-3x1,-4x1'), null);
    assert.equal(parseTopErrors('nope'), null);
  });

  it('reports latest notif, ui, settings, firmware, BLE skips, top errors and clock skew', () => {
    const entries: DiagEntry[] = [
      { v: 1, rx: 2005, src: 'b', wt: 2003, al: 0, at: 95, bs: 7 },
      { v: 1, rx: 2004, src: 'g', wt: 2010, ux: '1.2.3.4.50' },
      {
        v: 1,
        rx: 2003,
        src: 'a',
        wt: 1998,
        nk: 'gw40',
        nt: 1990,
        pv: '12.3.4',
        ux: '5.1.1.0.40',
        fw: '27.12',
        cq: '5.2.0',
        ec: '-104x12,-2x3',
      },
      { v: 1, rx: 2002, src: 'b', nk: 'ca93', nt: 1500, al: 1, at: 90, bs: 2, fw: '27.10' },
      { v: 1, rx: 2001, src: 'b', ver: '0.3.2', ok: 3 },
    ];
    const summary = summarizeDiags(entries);
    assert.deepEqual(summary.lastNotif, {
      code: 'gw40',
      provider: 'gemini',
      kind: 'reset-weekly-high',
      pct: 40,
      at: 1990,
      rx: 2003,
    });
    assert.deepEqual(summary.ui, {
      pages: null,
      start: 1,
      settings: 2,
      diagnostics: 3,
      open: 4,
      glance: 50,
      rx: 2004,
    });
    assert.deepEqual(summary.clockSkewSec, { latest: 2, min: -6, max: 5, count: 3 });
    assert.deepEqual(summary.firmware, { fw: '27.12', ciq: '5.2.0' });
    assert.deepEqual(summary.settings, { alerts: false, at: 95 });
    assert.equal(summary.bleSkips, 7);
    assert.deepEqual(summary.topErrors, [
      { code: -104, count: 12 },
      { code: -2, count: 3 },
    ]);
  });

  it('keeps v0.3.3 fields through storage and /api/diag', async () => {
    const diagStore = createMemoryDiagStore();
    const store = createMemoryStore({ data: SAMPLE_SNAPSHOT, rx: 1797324000 });
    await handleUsageRequest(usageGet(`${HEADER_033};ec=-104x12`), {
      store,
      diagStore,
      env: TEST_ENV,
      nowSec: () => 1797324003,
    });
    const body = await (
      await handleDiagRequest(diagGet(), { store, diagStore, env: TEST_ENV, nowSec: () => 1797324010 })
    ).json();
    assert.equal(body.watch.latest.ux, '999.99.99.99.9999');
    assert.deepEqual(body.watch.summary.clockSkewSec, { latest: 3, min: 3, max: 3, count: 1 });
    assert.deepEqual(body.watch.summary.lastNotif, {
      code: 'ca100',
      provider: 'claude',
      kind: 'alert',
      pct: 100,
      at: 1797324000,
      rx: 1797324003,
    });
    assert.deepEqual(body.watch.summary.ui.pages, [9999, 999, 999]);
    assert.deepEqual(body.watch.summary.settings, { alerts: true, at: 95 });
    assert.equal(body.watch.summary.bleSkips, 9999);
  });
});

describe('X-T3G-Diag piggyback on GET /api/usage', () => {
  const snapshot: StoredSnapshot = { data: SAMPLE_SNAPSHOT, rx: 1797252109 };

  it('stores the parsed entry with server rx and leaves the response unchanged', async () => {
    const diagStore = createMemoryDiagStore();
    const res = await handleUsageRequest(usageGet(FULL_HEADER), {
      store: createMemoryStore(snapshot),
      diagStore,
      env: TEST_ENV,
      nowSec: () => 1797252150,
    });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ...SAMPLE_SNAPSHOT, rx: 1797252109, age: 41 });

    assert.equal(diagStore.raw.length, 1);
    const stored = JSON.parse(diagStore.raw[0] ?? 'null');
    assert.equal(stored.rx, 1797252150);
    assert.equal(stored.src, 'b');
    assert.equal(stored.le, -104);
  });

  it('records diag even when no snapshot exists yet (404)', async () => {
    const diagStore = createMemoryDiagStore();
    const res = await handleUsageRequest(usageGet('v=1;src=g'), {
      store: createMemoryStore(),
      diagStore,
      env: TEST_ENV,
      nowSec: () => 1000,
    });
    assert.equal(res.status, 404);
    assert.equal(diagStore.raw.length, 1);
  });

  it('ignores missing, invalid, or malicious headers silently', async () => {
    const diagStore = createMemoryDiagStore();
    const deps = { store: createMemoryStore(snapshot), diagStore, env: TEST_ENV };
    for (const header of [
      undefined,
      'ok=1',
      'v=9;ok=1',
      `v=1;${'a'.repeat(400)}`,
      '<script>alert(1)</script>',
      'v=1;ver=é',
    ]) {
      const res = await handleUsageRequest(usageGet(header), deps);
      assert.equal(res.status, 200, `header=${header}`);
    }
    assert.equal(diagStore.raw.length, 0);
  });

  it('does not store diag for unauthorized requests', async () => {
    const diagStore = createMemoryDiagStore();
    const res = await handleUsageRequest(usageGet(FULL_HEADER, 'wrong'), {
      store: createMemoryStore(snapshot),
      diagStore,
      env: TEST_ENV,
    });
    assert.equal(res.status, 401);
    assert.equal(diagStore.raw.length, 0);
  });

  it('still returns 200 with the snapshot when the diag store fails', async () => {
    const originalError = console.error;
    const logged: unknown[][] = [];
    console.error = (...args: unknown[]) => {
      logged.push(args);
    };
    try {
      const res = await handleUsageRequest(usageGet(FULL_HEADER), {
        store: createMemoryStore(snapshot),
        diagStore: failingDiagStore,
        env: TEST_ENV,
        nowSec: () => 1797252110,
      });
      assert.equal(res.status, 200);
      assert.deepEqual(await res.json(), { ...SAMPLE_SNAPSHOT, rx: 1797252109, age: 1 });
    } finally {
      console.error = originalError;
    }
    assert.ok(logged.some((args) => String(args[0]).includes('failed to store diag')));
  });

  it('keeps only the newest 200 entries', async () => {
    const diagStore = createMemoryDiagStore();
    const deps = { store: createMemoryStore(snapshot), diagStore, env: TEST_ENV };
    for (let i = 1; i <= 205; i++) {
      await handleUsageRequest(usageGet(`v=1;ok=${i}`), { ...deps, nowSec: () => 1000 + i });
    }
    assert.equal(diagStore.raw.length, 200);
    assert.equal(JSON.parse(diagStore.raw[0] ?? 'null').ok, 205);
  });

  it('does not stall GET /api/usage when diag store hangs past diagWaitMs', async () => {
    let release!: () => void;
    const slowDiagStore: DiagStore = {
      async pushDiag() {
        await new Promise<void>((r) => {
          release = r;
        });
      },
      async getDiags() {
        return [];
      },
      async getBattery() {
        return [];
      },
    };
    const start = Date.now();
    const res = await handleUsageRequest(usageGet(FULL_HEADER), {
      store: createMemoryStore(snapshot),
      diagStore: slowDiagStore,
      env: TEST_ENV,
      nowSec: () => 1797252110,
      diagWaitMs: 25,
    });
    const elapsed = Date.now() - start;
    release();
    assert.equal(res.status, 200);
    assert.ok(elapsed < 500, `expected bounded wait, took ${elapsed}ms`);
  });
});

describe('GET /api/diag', () => {
  it('rejects READ_TOKEN, wrong, missing auth, and ?t= query auth', async () => {
    const deps = { store: createMemoryStore(), diagStore: createMemoryDiagStore(), env: TEST_ENV };
    for (const token of [TEST_ENV.READ_TOKEN, 'wrong', null]) {
      const res = await handleDiagRequest(diagGet('', token), deps);
      assert.equal(res.status, 401);
      assert.deepEqual(await res.json(), { error: 'unauthorized' });
    }
    const viaQuery = await handleDiagRequest(
      diagGet(`?t=${TEST_ENV.PUSH_SECRET}`, null),
      deps,
    );
    assert.equal(viaQuery.status, 401);
  });

  it('fails closed without PUSH_SECRET and returns 405 for non-GET', async () => {
    const deps = { store: createMemoryStore(), diagStore: createMemoryDiagStore() };
    const noSecret = await handleDiagRequest(diagGet(), { ...deps, env: { READ_TOKEN: 'x' } });
    assert.equal(noSecret.status, 500);

    for (const method of ['POST', 'PUT', 'DELETE', 'PATCH']) {
      const res = await handleDiagRequest(
        new Request('https://example.vercel.app/api/diag', {
          method,
          headers: { authorization: `Bearer ${TEST_ENV.PUSH_SECRET}` },
        }),
        { ...deps, env: TEST_ENV },
      );
      assert.equal(res.status, 405, method);
      assert.equal(res.headers.get('allow'), 'GET');
    }
  });

  it('returns an empty report when nothing has been stored', async () => {
    const res = await handleDiagRequest(diagGet(), {
      store: createMemoryStore(),
      diagStore: createMemoryDiagStore(),
      env: TEST_ENV,
      nowSec: () => 5000,
    });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'application/json');
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.deepEqual(await res.json(), {
      v: 1,
      now: 5000,
      snapshot: null,
      watch: {
        latest: null,
        lastSeenAgeSec: null,
        count: 0,
        summary: summarizeDiags([]),
        batteryHistory: summarizeBattery([], 5000),
        settings: null,
        events: [],
      },
    });
  });

  it('reports snapshot info, latest entry, summary over all, and limited events', async () => {
    const diagStore = createMemoryDiagStore();
    const store = createMemoryStore({ data: SAMPLE_SNAPSHOT, rx: 1797252109 });
    for (let i = 1; i <= 120; i++) {
      await handleUsageRequest(usageGet(`v=1;src=${i % 2 ? 'b' : 'g'};ms=${i};bat=${50 + (i % 40)}`), {
        store,
        diagStore,
        env: TEST_ENV,
        nowSec: () => 1797252000 + i,
      });
    }

    const res = await handleDiagRequest(diagGet('?limit=5'), {
      store,
      diagStore,
      env: TEST_ENV,
      nowSec: () => 1797252130,
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.deepEqual(body.snapshot, { rx: 1797252109, age: 21, t: 1797252106 });
    assert.equal(body.watch.count, 120);
    assert.equal(body.watch.events.length, 5);
    assert.equal(body.watch.latest.ms, 120);
    assert.equal(body.watch.latest.rx, 1797252120);
    assert.equal(body.watch.lastSeenAgeSec, 10);
    assert.deepEqual(body.watch.summary.bySrc, { b: 60, g: 60, a: 0 });
    assert.deepEqual(body.watch.summary.latencyMs, { avg: 61, p95: 114, max: 120 });
    assert.deepEqual(body.watch.summary.battery, { latest: 50, min: 50, max: 89 });
  });

  it('clamps ?limit to 1..200 and defaults to 50', async () => {
    const diagStore = createMemoryDiagStore();
    for (let i = 1; i <= 210; i++) {
      await diagStore.pushDiag({ v: 1, rx: 1000 + i, ok: i });
    }
    const deps = { store: createMemoryStore(), diagStore, env: TEST_ENV, nowSec: () => 2000 };
    const cases: Array<[string, number]> = [
      ['', 50],
      ['?limit=0', 1],
      ['?limit=-5', 1],
      ['?limit=1', 1],
      ['?limit=150', 150],
      ['?limit=999', 200],
      ['?limit=abc', 50],
      ['?limit=2.5', 50],
    ];
    for (const [query, expected] of cases) {
      const body = await (await handleDiagRequest(diagGet(query), deps)).json();
      assert.equal(body.watch.events.length, expected, query);
      assert.equal(body.watch.count, 200, query);
    }
  });

  it('returns 500 storage_error when the diag store fails, null snapshot when only it fails', async () => {
    const originalError = console.error;
    console.error = () => {};
    try {
      const failing = await handleDiagRequest(diagGet(), {
        store: createMemoryStore(),
        diagStore: failingDiagStore,
        env: TEST_ENV,
      });
      assert.equal(failing.status, 500);
      assert.deepEqual(await failing.json(), { error: 'storage_error' });

      const brokenSnapshot: UsageStore = {
        async get() {
          throw new Error('redis down');
        },
        async set() {},
      };
      const ok = await handleDiagRequest(diagGet(), {
        store: brokenSnapshot,
        diagStore: createMemoryDiagStore(),
        env: TEST_ENV,
      });
      assert.equal(ok.status, 200);
      assert.equal((await ok.json()).snapshot, null);
    } finally {
      console.error = originalError;
    }
  });
});
