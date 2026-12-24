import test from 'node:test';
import assert from 'node:assert/strict';
import {
  accountKey, childEnv, parseUsageReport, pickCliTargets, readClaudeUsage, CLI_INTERVAL_MS, CLI_MAX_BACKOFF_MS,
} from './claude-cli.mjs';

const NOW = Date.parse('2026-12-25T01:00:00Z');
const report = (limits) => [
  JSON.stringify({ type: 'system', subtype: 'init' }),
  JSON.stringify({ type: 'assistant', usage_report: { rate_limits: { limits } } }),
  JSON.stringify({ type: 'result', num_turns: 0 }),
].join('\n');
const LIMITS = [
  { kind: 'session', percent: 42, resets_at: '2026-12-25T04:00:00+00:00' },
  { kind: 'weekly_all', percent: 63, resets_at: '2026-12-28T00:00:00+00:00' },
  { kind: 'weekly_opus', percent: 99, resets_at: '2026-12-28T00:00:00+00:00' },
];
const A = accountKey('a@example.com');
const B = accountKey('b@example.com');
const claude = { instanceId: 'claudeAgent', driver: 'claudeAgent' };
const second = { instanceId: 'claude_two', driver: 'claudeAgent' };
const gemini = { instanceId: 'antigravity', driver: 'antigravity' };

test('parseUsageReport maps the CLI report onto T3-shaped windows and ignores model-specific limits', () => {
  const ul = parseUsageReport(report(LIMITS), NOW);
  assert.equal(ul.checkedAt, '2026-12-25T01:00:00.000Z');
  assert.deepEqual(ul.windows.map((w) => [w.id, w.kind, w.usedPercent, w.resetsAt]), [
    ['five_hour', 'session', 42, '2026-12-25T04:00:00.000Z'],
    ['seven_day', 'weekly', 63, '2026-12-28T00:00:00.000Z'],
  ]);
});

test('parseUsageReport returns null instead of guessing when the report has no usable numbers', () => {
  assert.equal(parseUsageReport('', NOW), null);
  assert.equal(parseUsageReport('{"usage_report": broken', NOW), null);
  assert.equal(parseUsageReport(report([]), NOW), null);
  assert.equal(parseUsageReport(report([{ kind: 'session', percent: null }]), NOW), null);
  // Jendela sesi yang belum mulai: persen ada, waktu reset belum ada.
  assert.deepEqual(parseUsageReport(report([{ kind: 'session', percent: 0, resets_at: null }]), NOW).windows,
    [{ id: 'five_hour', kind: 'session', windowDurationMins: 300, usedPercent: 0 }]);
});

test('pickCliTargets only helps Claude providers whose best numbers are already 5 minutes old', () => {
  const accounts = { claudeAgent: A, antigravity: B };
  const pick = (ageMs, state = {}, acc = accounts) => pickCliTargets([claude, gemini], {
    checkedAt: () => NOW - ageMs, accounts: acc, state, now: NOW,
  }).map((p) => p.instanceId);
  assert.deepEqual(pick(CLI_INTERVAL_MS - 1000), [], 'T3 is keeping it fresh');
  assert.deepEqual(pick(CLI_INTERVAL_MS), ['claudeAgent']);
  assert.deepEqual(pick(CLI_INTERVAL_MS, {}, {}), [], 'unknown account is never helped');
  assert.deepEqual(pick(3600_000, { cliAt: NOW - 60_000 }), [], 'at most one check per interval');
  assert.deepEqual(pick(3600_000, { cliAt: NOW + 60_000 }), ['claudeAgent'], 'clock moved back');
  assert.deepEqual(pick(3600_000, { cliAt: NOW - CLI_INTERVAL_MS, cliFail: 2 }), [], 'failures back off');
  assert.deepEqual(pick(3600_000, { cliAt: NOW - CLI_MAX_BACKOFF_MS, cliFail: 50 }), ['claudeAgent'], 'backoff is capped');
});

function fakeCli(emails, output = report(LIMITS)) {
  const calls = [];
  const exec = async (_bin, args) => {
    calls.push(args[0]);
    if (args[0] !== 'auth') return output;
    const email = emails.length > 1 ? emails.shift() : emails[0];
    return JSON.stringify(email ? { loggedIn: true, email } : { loggedIn: false });
  };
  return { exec, calls };
}

test('readClaudeUsage only fills the provider that belongs to the signed-in CLI account', async () => {
  const cli = fakeCli(['B@example.com']);
  const out = await readClaudeUsage([claude, second], { accounts: { claudeAgent: A, claude_two: B }, exec: cli.exec, bin: 'x' });
  assert.deepEqual(Object.keys(out), ['claude_two']);
  assert.equal(out.claude_two.windows[0].usedPercent, 42);
});

test('readClaudeUsage never asks for usage when the account differs or nobody is signed in', async () => {
  const other = fakeCli(['b@example.com']);
  await assert.rejects(readClaudeUsage([claude], { accounts: { claudeAgent: A }, exec: other.exec, bin: 'x' }), /akun claude CLI beda/);
  assert.deepEqual(other.calls, ['auth']);
  const none = fakeCli([null]);
  await assert.rejects(readClaudeUsage([claude], { accounts: { claudeAgent: A }, exec: none.exec, bin: 'x' }), /belum login/);
  assert.deepEqual(none.calls, ['auth']);
  await assert.rejects(readClaudeUsage([claude], { accounts: { claudeAgent: A }, bin: null }), /nggak ketemu/);
});

test('readClaudeUsage discards numbers when the CLI account changes mid-check', async () => {
  const cli = fakeCli(['a@example.com', 'b@example.com']);
  await assert.rejects(readClaudeUsage([claude], { accounts: { claudeAgent: A }, exec: cli.exec, bin: 'x' }), /berganti saat dicek/);
});

test('childEnv keeps pusher secrets and session overrides away from the CLI', () => {
  const env = childEnv({
    PATH: 'p', USERPROFILE: 'u', PUSH_SECRET: 's', PUSH_URL: 'u', READ_TOKEN: 'r', CLAUDECODE: '1',
    CLAUDE_CODE_ENTRYPOINT: 'x', ANTHROPIC_API_KEY: 'k', CLAUDE_CONFIG_DIR: 'd',
  });
  assert.deepEqual(env, { PATH: 'p', USERPROFILE: 'u', DISABLE_AUTOUPDATER: '1' });
});
