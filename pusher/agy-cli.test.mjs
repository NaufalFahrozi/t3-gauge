import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { accountFromLog, accountHome, agyBinary, agyEnv, parseAgyUsage, readAccount, readAgyUsage } from './agy-cli.mjs';
import { accountKey } from './claude-cli.mjs';
import { findAccount, removeBrowserProfile, verifyAccount } from './login.mjs';

const NOW = Date.parse('2026-12-25T01:00:00Z');
const A = accountKey('a@example.com');
const B = accountKey('b@example.com');
// Bentuk output `agy usage --json` (angka contoh).
const usage = (buckets, extra = {}) => JSON.stringify({ status: 'SUCCESS', command: { name: 'usage', data: { groups: [{ buckets }] } }, ...extra });
const BUCKETS = [
  { id: 'gemini-5h', window: '5h', remaining_fraction: 0.75, reset_time: '2026-12-25T04:00:00Z' },
  { id: 'gemini-weekly', window: 'weekly', remaining_fraction: 0.4, reset_time: '2026-12-29T00:00:00Z' },
  { id: '3p-weekly', window: 'weekly', remaining_fraction: 1, reset_time: '1970-01-01T00:00:00Z' },
];
const logLine = (email) => `I1225 auth.go:1] applyAuthResult: email=${email}, tier=x\n`;

test('parseAgyUsage maps buckets onto T3-shaped windows', () => {
  const ul = parseAgyUsage(usage(BUCKETS), NOW);
  assert.equal(ul.checkedAt, '2026-12-25T01:00:00.000Z');
  assert.deepEqual(ul.windows, [
    { id: 'gemini-5h', kind: 'session', windowDurationMins: 300, usedPercent: 25, resetsAt: '2026-12-25T04:00:00.000Z' },
    { id: 'gemini-weekly', kind: 'weekly', windowDurationMins: 10080, usedPercent: 60, resetsAt: '2026-12-29T00:00:00.000Z' },
    { id: '3p-weekly', kind: 'weekly', windowDurationMins: 10080, usedPercent: 0 },
  ]);
});

test('parseAgyUsage gives up instead of guessing when the format is not the one it knows', () => {
  assert.equal(parseAgyUsage(''), null);
  assert.equal(parseAgyUsage('Not signed in'), null);
  assert.equal(parseAgyUsage(usage(BUCKETS, { status: 'ERROR' })), null);
  assert.equal(parseAgyUsage(JSON.stringify({ status: 'SUCCESS', command: { name: 'usage', data: {} } })), null);
  assert.equal(parseAgyUsage(usage([{ ...BUCKETS[0], remaining_fraction: 75 }])), null, 'percent instead of fraction');
  assert.equal(parseAgyUsage(usage([BUCKETS[2]])), null, 'no Gemini window at all');
  assert.equal('resetsAt' in parseAgyUsage(usage([{ ...BUCKETS[0], reset_time: 0 }])).windows[0], false, 'a numeric 0 is not the year 2000');
  // agy 1.5.28+ menghilangkan remaining_fraction kalau sisanya belum diketahui: bukan 0%, bukan 100%.
  const { remaining_fraction: _, ...unknown } = BUCKETS[1];
  assert.deepEqual(parseAgyUsage(usage([BUCKETS[0], unknown]), NOW).windows.map((w) => w.id), ['gemini-5h']);
});

test('accountHome refuses ids that could leave the accounts folder', () => {
  const env = { AGY_ACCOUNTS_DIR: join('x', 'agy') };
  assert.equal(accountHome('antigravity_two', env), join('x', 'agy', 'antigravity_two'));
  for (const id of ['..', '../x', 'a/b', 'a\\b', '', 'C:']) assert.throws(() => accountHome(id, env), /nggak valid/);
});

test('agyEnv points agy at its own home with file storage, and hides pusher secrets and other logins', () => {
  assert.deepEqual(agyEnv('H', { PATH: 'p', PUSH_SECRET: 's', READ_TOKEN: 'r', GEMINI_API_KEY: 'k', GOOGLE_APPLICATION_CREDENTIALS: 'c', HOME: 'real', USERPROFILE: 'real' }),
    { PATH: 'p', HOME: 'H', USERPROFILE: 'H', AGY_CLI_FORCE_FILE_TOKEN_STORAGE: '1', AGY_CLI_DISABLE_AUTO_UPDATE: 'true' });
});

test('agyBinary follows the version T3 has active', () => {
  const dir = mkdtempSync(join(tmpdir(), 't3g-agybin-'));
  try {
    const root = join(dir, 'tools', 'antigravity-acp', 'any');
    const exe = process.platform === 'win32' ? 'agy.exe' : 'agy';
    for (const v of ['old', 'new']) {
      mkdirSync(join(root, 'versions', v), { recursive: true });
      writeFileSync(join(root, 'versions', v, exe), '');
    }
    writeFileSync(join(root, 'active.json'), JSON.stringify({ releaseId: 'old' }));
    const env = { T3CODE_HOME: dir, LOCALAPPDATA: join(dir, 'none') };
    if (process.platform === 'win32') assert.equal(agyBinary(env), join(root, 'versions', 'old', exe));
    assert.equal(agyBinary({ ...env, AGY_BIN: join(dir, 'missing') }), null, 'an explicit path is never replaced');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('readAgyUsage only returns numbers for the account that was verified at login', async () => {
  const dir = mkdtempSync(join(tmpdir(), 't3g-agy-'));
  const env = { AGY_ACCOUNTS_DIR: dir };
  const home = join(dir, 'antigravity');
  let calls = 0;
  const cli = (email, out = usage(BUCKETS)) => async (_bin, args) => {
    calls += 1;
    if (email) writeFileSync(args[args.indexOf('--log-file') + 1], logLine(email));
    return out;
  };
  const read = (account, exec) => readAgyUsage('antigravity', { account, env, exec, bin: 'agy' });
  try {
    await assert.rejects(read(A, cli('a@example.com')), /belum login/);
    mkdirSync(home);
    writeFileSync(join(home, 'account.json'), JSON.stringify({ acct: A, at: 1 }));
    assert.equal(readAccount('antigravity', env).acct, A);
    await assert.rejects(read(B, cli('a@example.com')), /sudah berganti/);
    assert.equal(calls, 0, 'agy is never started without a verified login for this account');
    assert.equal((await read(A, cli('A@example.com'))).windows[0].usedPercent, 25);
    assert.deepEqual(readdirSync(home), ['account.json'], 'the log with the email is removed');
    await assert.rejects(read(A, cli('b@example.com')), /akun lain/);
    await assert.rejects(read(A, cli('a@example.com', '{}')), /nggak berisi angka/);
    assert.deepEqual(readdirSync(home), ['account.json']);
    // login.mjs --reset berjalan di tengah cek, dan log-nya nggak menyebut akun.
    await assert.rejects(read(A, async () => { rmSync(join(home, 'account.json')); return usage(BUCKETS); }), /berubah saat dicek/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('login: the browser profile that agy login leaves behind is removed, the agy login itself is kept', () => {
  const home = mkdtempSync(join(tmpdir(), 't3g-login-'));
  try {
    assert.equal(removeBrowserProfile(home), true, 'nothing to remove');
    mkdirSync(join(home, 'AppData', 'Roaming', 'browser'), { recursive: true });
    writeFileSync(join(home, 'AppData', 'Roaming', 'browser', 'cookies.sqlite'), 'x');
    mkdirSync(join(home, '.gemini'));
    writeFileSync(join(home, 'account.json'), '{}');
    assert.equal(removeBrowserProfile(home), true);
    assert.deepEqual(readdirSync(home).sort(), ['.gemini', 'account.json']);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('login: accounts are found by T3 name or id, and only accepted when they match T3', () => {
  const list = [{ instanceId: 'antigravity', name: 'MAIN' }, { instanceId: 'antigravity_two', name: 'Second' }];
  assert.equal(findAccount(list, 'main').instanceId, 'antigravity');
  assert.equal(findAccount(list, 'ANTIGRAVITY_two').name, 'Second');
  assert.equal(findAccount(list, 'other'), null);

  const limits = parseAgyUsage(usage(BUCKETS), NOW);
  const t3 = (at) => ({ windows: [{ id: 'gemini-weekly', resetsAt: at }] });
  assert.equal(verifyAccount({ acct: A, limits }, A, null), 'match');
  assert.equal(verifyAccount({ acct: B, limits }, A, t3('2026-12-29T00:00:00Z')), 'other', 'email wins over reset time');
  assert.equal(verifyAccount({ acct: null, limits }, A, t3('2026-12-29T00:01:00Z')), 'match');
  assert.equal(verifyAccount({ acct: null, limits }, A, t3('2026-12-28T00:00:00Z')), 'other');
  assert.equal(verifyAccount({ acct: null, limits }, A, null), 'unknown');
  assert.equal(accountFromLog(logLine('A@example.com')), A);
  assert.equal(accountFromLog('nothing here'), null);
});
