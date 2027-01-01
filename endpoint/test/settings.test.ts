import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { handleDiagRequest, handleUsageRequest } from '../lib/handler.ts';
import type { SettingsStore, WatchChange, WatchSettings } from '../lib/settings.ts';
import type { DiagStore } from '../lib/store.ts';

const NOW = 1_800_000_000;
const env = { READ_TOKEN: 'r', PUSH_SECRET: 'p' };

function setup(saved: WatchSettings | null = null) {
  const log: WatchChange[] = [];
  let reads = 0;
  const settingsStore: SettingsStore = {
    async get() { reads += 1; return saved; },
    async save(s, c) { if (s) saved = s; log.unshift(...c); },
    async changes() { return log; },
  };
  const diagStore: DiagStore = {
    async pushDiag() {},
    async getDiags() { return []; },
    async getBattery() { return []; },
  };
  const deps = {
    env, settingsStore, diagStore, nowSec: () => NOW,
    store: { async get() { return { data: { v: 1, t: NOW }, rx: NOW }; }, async set() {} },
  };
  const get = async (diag: string) => {
    const res = await handleUsageRequest(new Request('https://x/api/usage', { headers: { authorization: 'Bearer r', 'x-t3g-diag': `v=1;src=b;ver=1.1.0;${diag}` } }), deps);
    return (await res.json()) as Record<string, unknown>;
  };
  return { get, log, deps, saved: () => saved, reads: () => reads };
}

describe('watch settings backup', () => {
  it('stores a changed set once, and an ordinary request never touches it', async () => {
    const s = setup();
    assert.equal('cfg' in (await s.get('al=1;at=90')), false);
    assert.equal(s.reads(), 0);
    for (let i = 0; i < 2; i++) assert.equal('cfg' in (await s.get(`al=0;at=95;ct=${NOW - 5};sl=claudeAgent,antigravity`)), false);
    assert.deepEqual(s.saved(), { ct: NOW - 5, al: 0, at: 95, s0: 'claudeAgent', s1: 'antigravity' });
    assert.equal(s.log.length, 1);
    await s.get(`al=1;at=80;ct=${NOW - 50};sl=,`); // older than the backup
    assert.equal(s.saved()?.at, 95);
  });

  it('gives a watch without settings its backup, and defaults never overwrite it', async () => {
    const backup = { ct: NOW - 99, al: 1, at: 90, s0: 'a', s1: '' };
    const s = setup(backup);
    assert.deepEqual((await s.get('uv=none;al=1;at=80;ct=0')).cfg, backup);
    assert.deepEqual(s.saved(), backup);
    assert.deepEqual(s.log.map((c) => c.kind), ['version', 'lost']);
  });

  it('answers ct=0 when there is no backup, so the watch stops asking', async () => {
    const s = setup();
    assert.deepEqual((await s.get('al=1;at=80;ct=0')).cfg, { ct: 0 });
    assert.equal(s.log.length, 0);
  });

  it('a storage failure leaves the snapshot response intact', async () => {
    const s = setup();
    s.deps.settingsStore.get = async () => { throw new Error('down'); };
    const body = await s.get('ct=0');
    assert.equal(body.t, NOW);
    assert.equal('cfg' in body, false);
  });

  it('/api/diag reports the backup and the change log', async () => {
    const s = setup();
    await s.get('uv=old;al=1;at=90');
    const res = await handleDiagRequest(new Request('https://x/api/diag', { headers: { authorization: 'Bearer p' } }), s.deps);
    const body = (await res.json()) as { watch: { settings: unknown } };
    assert.deepEqual(body.watch.settings, { backup: null, changes: [{ rx: NOW, kind: 'version', from: 'old', to: '1.1.0' }] });
  });
});
