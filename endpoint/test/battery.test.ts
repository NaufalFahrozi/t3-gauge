import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  BATTERY_SLOTS,
  batterySlot,
  computeDrain,
  decodeBatterySample,
  encodeBatterySample,
  samplesFromHash,
  summarizeBattery,
  type BatterySample,
} from '../lib/battery.ts';
import type { DiagEntry } from '../lib/diag.ts';
import { handleDiagRequest, handleUsageRequest, parseBatterySeriesLimit } from '../lib/handler.ts';
import { createUpstashDiagStore, type RedisClient } from '../lib/store.ts';

const H = 3600;
const BASE = 1_797_250_800;
const TEST_ENV = { PUSH_SECRET: 'push-secret-test-value-123', READ_TOKEN: 'read-token-test-value-456' };

function s(hours: number, bat: number, src: BatterySample['src'] = 'b'): BatterySample {
  return { ts: BASE + Math.round(hours * H), bat, src };
}

describe('battery sample encoding', () => {
  it('round-trips and rejects malformed values', () => {
    const sample = s(0, 98);
    assert.equal(encodeBatterySample(sample), `${BASE}:98:b`);
    assert.deepEqual(decodeBatterySample(encodeBatterySample(sample)), sample);
    assert.deepEqual(decodeBatterySample(`${BASE}:7:-`), { ts: BASE, bat: 7, src: null });
    // 4th part = display mode (since watch 1.0.1); older 3-part values stay readable.
    const withMode: BatterySample = { ...sample, dm: 1 };
    assert.equal(encodeBatterySample(withMode), `${BASE}:98:b:1`);
    assert.deepEqual(decodeBatterySample(`${BASE}:98:b:1`), withMode);
    for (const extra of [{ dm: 2, ch: 1 }, { ch: 0 }]) {
      assert.deepEqual(decodeBatterySample(encodeBatterySample({ ...sample, ...extra })), { ...sample, ...extra });
    }
    for (const bad of [null, 5, '', 'x', `${BASE}:101:b`, `${BASE}:5:z`, `0:5:b`, `${BASE}:5`, `${BASE}:5:b:9`, `${BASE}:5:b:3`, `${BASE}:5:b:`]) {
      assert.equal(decodeBatterySample(bad), null, String(bad));
    }
  });

  it('maps hours onto 336 ring slots', () => {
    assert.equal(batterySlot(BASE), batterySlot(BASE + 1));
    assert.equal(batterySlot(BASE), batterySlot(BASE + BATTERY_SLOTS * H));
    assert.notEqual(batterySlot(BASE), batterySlot(BASE + H));
  });

  it('samplesFromHash sorts oldest first and drops junk, stale and future slots', () => {
    const now = BASE + 10 * H;
    const hash = {
      '1': encodeBatterySample(s(5, 80)),
      '2': encodeBatterySample(s(1, 90)),
      '3': 'garbage',
      '4': encodeBatterySample({ ts: now - 15 * 86400, bat: 50, src: null }),
      '5': encodeBatterySample({ ts: now + 5 * H, bat: 50, src: null }),
      '6': 12345,
    };
    assert.deepEqual(
      samplesFromHash(hash, now).map((x) => x.bat),
      [90, 80],
    );
    assert.deepEqual(samplesFromHash(null, now), []);
  });
});

describe('computeDrain', () => {
  it('gives %/day from a steady 1%/hour drop', () => {
    const samples = Array.from({ length: 10 }, (_, i) => s(i, 90 - i));
    const r = computeDrain(samples, BASE + 9 * H, 86400);
    assert.equal(r.pctPerDay, 24);
    assert.equal(r.dataHours, 9);
    assert.equal(r.pairs, 9);
  });

  it('skips charging pairs and gaps wider than 3 hours', () => {
    const samples = [
      s(0, 90),
      s(1, 89),
      s(2, 88), // 2 pairs, 2% over 2 h => 24%/day
      s(3, 100), // charging: skipped
      s(4, 99),
      s(10, 80), // 6 h gap: skipped (could hide a charge)
      s(11, 79),
    ];
    const r = computeDrain(samples, BASE + 11 * H, 86400);
    assert.equal(r.pairs, 4);
    assert.equal(r.dataHours, 4);
    // drops: 1 + 1 + 1 + 1 = 4% over 4 h
    assert.equal(r.pctPerDay, 24);
    assert.equal(r.chargingSec, H);
    assert.equal(r.gapSec, 6 * H);
  });

  it('a pair that starts or ends on the charger is not drain', () => {
    const at = (h: number, bat: number, ch: number) => ({ ...s(h, bat), ch });
    const r = computeDrain([at(0, 100, 1), at(1, 100, 0), at(2, 99, 0), at(3, 99, 1)], BASE + 4 * H, 86400);
    assert.deepEqual([r.pairs, r.pctPerDay, r.chargingSec], [1, 24, 2 * H]);
  });

  it('only looks inside the window and returns null without a usable pair', () => {
    const samples = [s(0, 90), s(1, 80), s(30, 70), s(31, 69)];
    const day = computeDrain(samples, BASE + 31 * H, 86400);
    assert.equal(day.pairs, 1);
    assert.equal(day.pctPerDay, 24);
    assert.equal(computeDrain([s(0, 90)], BASE, 86400).pctPerDay, null);
    assert.equal(computeDrain([], BASE, 86400).pctPerDay, null);
    // Full and still on the charger: not a zero-drain hour.
    assert.equal(computeDrain([{ ...s(0, 100), ch: 1 }, { ...s(1, 100), ch: 1 }], BASE + H, 86400).pctPerDay, null);
    assert.equal(computeDrain([s(0, 50), s(1, 60)], BASE + H, 86400).pctPerDay, null);
  });
});

describe('drain by display mode', () => {
  it('splits always-on from screen-off time and ignores mixed or unknown pairs', () => {
    const m = (h: number, bat: number, dm?: number): BatterySample => (dm === undefined ? s(h, bat) : { ...s(h, bat), dm });
    const samples = [
      m(0, 90), m(1, 89), // unknown mode
      m(2, 88, 1), m(3, 87, 1), m(4, 86, 1), // always-on: 2% over 2 h
      m(5, 85, 2), m(7, 84, 2), // mixed pair skipped, then off: 1% over 2 h
      m(8, 83, 0), m(9, 82, 2), // awake at the sample: skipped
    ];
    const out = summarizeBattery(samples, BASE + 9 * H);
    assert.deepEqual(out.drain.aod, { pctPerDay: 24, dataHours: 2, pairs: 2 });
    assert.deepEqual(out.drain.off, { pctPerDay: 12, dataHours: 2, pairs: 1 });
    assert.equal(out.drain.d7.pairs, 8);
    const none = summarizeBattery([s(0, 90), s(1, 89)], BASE + H);
    assert.deepEqual(none.drain.aod, { pctPerDay: null, dataHours: 0, pairs: 0 });
  });
});

describe('summarizeBattery', () => {
  it('reports 24h and 7d rates and an optional raw series', () => {
    const samples: BatterySample[] = [];
    // 3 days at 1%/h with a charge from 40 to 100 in between
    for (let i = 0; i <= 30; i++) samples.push(s(i, 100 - i));
    samples.push(s(31, 100));
    for (let i = 32; i <= 40; i++) samples.push(s(i, 100 - (i - 31)));
    const now = BASE + 40 * H;

    const out = summarizeBattery(samples, now);
    assert.equal(out.windowDays, 14);
    assert.equal(out.samples, samples.length);
    assert.equal(out.firstAt, BASE);
    assert.equal(out.lastAt, now);
    assert.equal(out.drain.h24.pctPerDay, 24);
    assert.equal(out.drain.d7.pctPerDay, 24);
    assert.equal(out.excluded.chargingHours, 1);
    assert.equal('series' in out, false);

    const withSeries = summarizeBattery(samples, now, 3);
    assert.deepEqual(withSeries.series, [
      { t: BASE + 38 * H, bat: 93, src: 'b' },
      { t: BASE + 39 * H, bat: 92, src: 'b' },
      { t: BASE + 40 * H, bat: 91, src: 'b' },
    ]);
  });

  it('is empty-safe', () => {
    assert.deepEqual(summarizeBattery([], 1000), {
      windowDays: 14,
      samples: 0,
      firstAt: null,
      lastAt: null,
      drain: {
        h24: { pctPerDay: null, dataHours: 0, pairs: 0 },
        d7: { pctPerDay: null, dataHours: 0, pairs: 0 },
        aod: { pctPerDay: null, dataHours: 0, pairs: 0 },
        off: { pctPerDay: null, dataHours: 0, pairs: 0 },
      },
      excluded: { chargingHours: 0, gapHours: 0 },
    });
  });
});

describe('Upstash battery ring buffer', () => {
  function fakeRedis() {
    const calls: string[] = [];
    const hash: Record<string, unknown> = {};
    const redis = {
      pipeline() {
        const ops: Array<() => void> = [];
        const pipe = {
          lpush() {
            ops.push(() => calls.push('lpush'));
            return pipe;
          },
          ltrim() {
            ops.push(() => calls.push('ltrim'));
            return pipe;
          },
          hset(_key: string, fields: Record<string, unknown>) {
            ops.push(() => {
              calls.push('hset');
              Object.assign(hash, fields);
            });
            return pipe;
          },
          async exec() {
            ops.forEach((op) => op());
            return [];
          },
        };
        return pipe;
      },
      async hgetall() {
        return Object.keys(hash).length ? hash : null;
      },
    };
    return { redis: redis as unknown as RedisClient, calls, hash };
  }

  const ENV = { UPSTASH_REDIS_REST_URL: 'https://x.upstash.io', UPSTASH_REDIS_REST_TOKEN: 't' };
  const entry = (rx: number, bat?: number): DiagEntry =>
    bat === undefined ? { v: 1, rx } : { v: 1, rx, bat, src: 'b' };

  it('adds one HSET per new (hour, percent) and none for repeats or entries without bat', async () => {
    const { redis, calls } = fakeRedis();
    const store = createUpstashDiagStore(ENV, redis);
    const hourStart = BASE - (BASE % H) + H;

    await store.pushDiag(entry(hourStart + 10, 90));
    await store.pushDiag(entry(hourStart + 310, 90)); // same hour, same bat: no HSET
    await store.pushDiag(entry(hourStart + 610)); // no bat: no HSET
    await store.pushDiag(entry(hourStart + 910, 89)); // bat changed: HSET
    await store.pushDiag(entry(hourStart + H + 5, 89)); // new hour: HSET

    assert.equal(calls.filter((c) => c === 'hset').length, 3);
    assert.equal(calls.filter((c) => c === 'lpush').length, 5);
  });

  it('plugging in or out is stored even when the percentage stays the same', async () => {
    const { redis, calls } = fakeRedis();
    const store = createUpstashDiagStore(ENV, redis);
    const rx = BASE - (BASE % H) + H;
    for (const ch of [0, 0, 1, 1]) await store.pushDiag({ ...entry(rx, 100), ch });
    assert.equal(calls.filter((c) => c === 'hset').length, 2);
  });

  it('an awake sample (glance or app) does not lock the hour: the resting screen mode still gets stored', async () => {
    const { redis, calls } = fakeRedis();
    const store = createUpstashDiagStore(ENV, redis);
    const hourStart = BASE - (BASE % H) + H;
    const at = (sec: number, src: 'b' | 'g', dm: number): DiagEntry => ({ v: 1, rx: hourStart + sec, bat: 85, src, dm });

    await store.pushDiag(at(120, 'g', 0));
    await store.pushDiag(at(420, 'b', 1)); // always-on: replaces the awake sample
    await store.pushDiag(at(720, 'b', 1)); // nothing new
    await store.pushDiag(at(800, 'g', 0)); // awake again: ignored
    assert.equal(calls.filter((c) => c === 'hset').length, 2);
    assert.deepEqual((await store.getBattery(hourStart + H)).map((x) => [x.ts, x.dm]), [[hourStart + 420, 1]]);
  });

  it('keeps the last write of an hour, overwrites a 14-day-old slot, and reads back oldest first', async () => {
    const { redis, hash } = fakeRedis();
    const store = createUpstashDiagStore(ENV, redis);
    const hourStart = BASE - (BASE % H) + H;

    await store.pushDiag(entry(hourStart + 10, 90));
    await store.pushDiag(entry(hourStart + 900, 89));
    await store.pushDiag(entry(hourStart + 2 * H + 5, 88));
    assert.equal(Object.keys(hash).length, 2);

    const now = hourStart + 3 * H;
    assert.deepEqual(
      (await store.getBattery(now)).map((x) => [x.ts, x.bat]),
      [
        [hourStart + 900, 89],
        [hourStart + 2 * H + 5, 88],
      ],
    );

    // Same slot exactly 14 days later replaces the old value, so the hash stays bounded.
    const later = hourStart + BATTERY_SLOTS * H + 20;
    await store.pushDiag(entry(later, 70));
    assert.equal(Object.keys(hash).length, 2);
    assert.deepEqual(
      (await store.getBattery(later + 10)).map((x) => x.bat),
      [88, 70],
    );
  });

  it('does not remember a write when the pipeline fails, so the next request retries', async () => {
    const { redis, calls } = fakeRedis();
    let fail = true;
    const original = redis.pipeline.bind(redis);
    (redis as unknown as { pipeline: () => unknown }).pipeline = () => {
      const pipe = original() as { exec: () => Promise<unknown> };
      const exec = pipe.exec.bind(pipe);
      pipe.exec = async () => {
        if (fail) throw new Error('redis down');
        return exec();
      };
      return pipe;
    };
    const store = createUpstashDiagStore(ENV, redis);
    await assert.rejects(store.pushDiag(entry(BASE, 90)));
    fail = false;
    await store.pushDiag(entry(BASE + 5, 90));
    assert.equal(calls.filter((c) => c === 'hset').length, 1);
  });
});

describe('GET /api/diag batteryHistory', () => {
  it('parses ?battery=N', () => {
    const q = (v: string) => parseBatterySeriesLimit(new Request(`https://x.test/api/diag${v}`));
    assert.equal(q(''), 0);
    assert.equal(q('?battery=5'), 5);
    assert.equal(q('?battery=0'), 0);
    assert.equal(q('?battery=-3'), 0);
    assert.equal(q('?battery=99999'), 336);
    assert.equal(q('?battery=abc'), 0);
  });

  it('end to end: header bat becomes a drain rate, ?battery= adds the raw series', async () => {
    const hash: Record<string, string> = {};
    const raw: string[] = [];
    const diagStore = {
      async pushDiag(e: DiagEntry) {
        raw.unshift(JSON.stringify(e));
        if (e.bat !== undefined) {
          hash[batterySlot(e.rx)] = encodeBatterySample({ ts: e.rx, bat: e.bat, src: e.src ?? null });
        }
      },
      async getDiags() {
        return raw.map((r) => JSON.parse(r) as DiagEntry);
      },
      async getBattery(now: number) {
        return samplesFromHash(hash, now);
      },
    };
    const store = {
      async get() {
        return null;
      },
      async set() {},
    };
    for (let i = 0; i <= 12; i++) {
      await handleUsageRequest(
        new Request('https://x.test/api/usage', {
          headers: { authorization: `Bearer ${TEST_ENV.READ_TOKEN}`, 'x-t3g-diag': `v=1;src=b;bat=${100 - i}` },
        }),
        { store, diagStore, env: TEST_ENV, nowSec: () => BASE + i * H + 60 },
      );
    }
    const get = (q: string) =>
      handleDiagRequest(
        new Request(`https://x.test/api/diag${q}`, { headers: { authorization: `Bearer ${TEST_ENV.PUSH_SECRET}` } }),
        { store, diagStore, env: TEST_ENV, nowSec: () => BASE + 12 * H + 120 },
      ).then((r) => r.json());

    const plain = await get('');
    assert.equal(plain.watch.batteryHistory.samples, 13);
    assert.equal(plain.watch.batteryHistory.drain.h24.pctPerDay, 24);
    assert.equal(plain.watch.batteryHistory.drain.d7.dataHours, 12);
    assert.equal('series' in plain.watch.batteryHistory, false);

    const withSeries = await get('?battery=2');
    assert.deepEqual(withSeries.watch.batteryHistory.series, [
      { t: BASE + 11 * H + 60, bat: 89, src: 'b' },
      { t: BASE + 12 * H + 60, bat: 88, src: 'b' },
    ]);
  });

  it('keeps the rest of /api/diag working when only the battery read fails', async () => {
    const originalError = console.error;
    console.error = () => {};
    try {
      const diagStore = {
        async pushDiag() {},
        async getDiags() {
          return [{ v: 1 as const, rx: BASE, bat: 50 }];
        },
        async getBattery(): Promise<BatterySample[]> {
          throw new Error('redis down');
        },
      };
      const res = await handleDiagRequest(
        new Request('https://x.test/api/diag', { headers: { authorization: `Bearer ${TEST_ENV.PUSH_SECRET}` } }),
        {
          store: { async get() { return null; }, async set() {} },
          diagStore,
          env: TEST_ENV,
          nowSec: () => BASE + 10,
        },
      );
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.watch.batteryHistory, null);
      assert.equal(body.watch.count, 1);
    } finally {
      console.error = originalError;
    }
  });
});
