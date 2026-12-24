// Sumber cadangan untuk Claude: laporan `/usage` dari Claude Code CLI resmi, dipakai pusher kalau T3 tertutup
// atau cek T3 gagal. `/usage` dijawab CLI sendiri tanpa memanggil model (num_turns 0, 0 token), dan login-nya
// diurus CLI: pusher nggak pernah membaca atau menyentuh kredensial. Terukur di laptop ini: ~3,5 dtk, ~3,2 dtk
// CPU, puncak ~200 MB. Rincian: docs/riset-t3-usage.md ("Sumber cadangan tanpa T3").

import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

// Jarak minimum antar-cek, sekaligus umur angka T3 yang dianggap perlu ditolong. Sama dengan polling jam.
export const CLI_INTERVAL_MS = 5 * 60 * 1000;
export const CLI_MAX_BACKOFF_MS = 60 * 60 * 1000;
// Longgar karena saat laptop sibuk (kompilasi + simulator) cek yang biasanya 3,5 dtk pernah butuh 17 dtk.
const AUTH_TIMEOUT_MS = 15 * 1000;
const USAGE_TIMEOUT_MS = 45 * 1000;
// --safe-mode: tanpa hook, plugin, skill, dan MCP milik user. --no-session-persistence: tanpa transkrip.
const USAGE_ARGS = ['-p', '/usage', '--safe-mode', '--tools=', '--strict-mcp-config', '--no-session-persistence',
  '--output-format', 'stream-json', '--verbose'];
// `kind` di laporan CLI -> bentuk window yang dipakai T3 (jadi sisa pusher nggak perlu tahu asalnya).
const WINDOWS = {
  session: { id: 'five_hour', kind: 'session', windowDurationMins: 300 },
  weekly_all: { id: 'seven_day', kind: 'weekly', windowDurationMins: 10080 },
};

export function claudeBinary(env = process.env) {
  const own = String(env.CLAUDE_BIN || '').trim();
  const bin = own || join(homedir(), '.local', 'bin', process.platform === 'win32' ? 'claude.exe' : 'claude');
  return existsSync(bin) ? bin : null;
}

// Env anak: buang secret pusher (nggak perlu diketahui CLI) dan variabel yang bisa membelokkan akun, endpoint,
// atau mode CLI (misalnya saat pusher dijalankan dari dalam sesi Claude Code).
export function childEnv(env = process.env) {
  const out = {};
  for (const [k, v] of Object.entries(env)) {
    if (/^(PUSH_|READ_TOKEN$|CLAUDECODE$|CLAUDE_|ANTHROPIC_)/i.test(k)) continue;
    out[k] = v;
  }
  out.DISABLE_AUTOUPDATER = '1';
  return out;
}

// Ambil `usage_report.rate_limits.limits[]` dari output stream-json. null = nggak ada angka yang bisa dipercaya.
export function parseUsageReport(ndjson, now = Date.now()) {
  for (const line of String(ndjson).split('\n')) {
    if (!line.includes('"usage_report"')) continue;
    let limits;
    try { limits = JSON.parse(line).usage_report?.rate_limits?.limits; } catch { continue; }
    if (!Array.isArray(limits)) continue;
    const windows = [];
    for (const l of limits) {
      const shape = Object.hasOwn(WINDOWS, l?.kind) ? WINDOWS[l.kind] : null;
      if (!shape || !Number.isFinite(l.percent) || windows.some((w) => w.id === shape.id)) continue;
      const w = { ...shape, usedPercent: Math.min(100, Math.max(0, l.percent)) };
      if (Number.isFinite(Date.parse(l.resets_at))) w.resetsAt = new Date(Date.parse(l.resets_at)).toISOString();
      windows.push(w);
    }
    if (windows.length > 0) return { checkedAt: new Date(now).toISOString(), windows };
  }
  return null;
}

// Sidik akun (hash email) untuk mencocokkan akun CLI dengan akun di T3; email aslinya nggak pernah disimpan/dicatat.
export function accountKey(email) {
  if (typeof email !== 'string' || !email.includes('@')) return null;
  return createHash('sha256').update(email.trim().toLowerCase()).digest('hex').slice(0, 16);
}

export function cachedAccount(cachesDir, instanceId) {
  try {
    return accountKey(JSON.parse(readFileSync(join(cachesDir, `${instanceId}.json`), 'utf8')).auth?.email);
  } catch {
    return null;
  }
}

// Provider yang angkanya perlu ditolong sekarang: Claude, akunnya diketahui, dan angka terbaiknya sudah basi.
export function pickCliTargets(providers, { checkedAt, accounts, state, now = Date.now() }) {
  const fails = Math.max(0, Number(state?.cliFail) || 0);
  const wait = Math.min(CLI_MAX_BACKOFF_MS, CLI_INTERVAL_MS * 2 ** Math.min(fails, 8));
  const since = now - (Number(state?.cliAt) || 0);
  if (since >= 0 && since < wait) return [];
  return providers.filter((p) => {
    if (p.driver !== 'claudeAgent' || !accounts?.[p.instanceId]) return false;
    const age = now - checkedAt(p.instanceId);
    return age < 0 || age >= CLI_INTERVAL_MS;
  });
}

function run(bin, args, timeout, env) {
  return new Promise((resolve, reject) => {
    const child = execFile(bin, args, { env: childEnv(env), cwd: tmpdir(), windowsHide: true, timeout, maxBuffer: 4 << 20 },
      // Output bisa memuat email atau detail akun: jangan pernah ikut ke pesan error.
      (err, stdout) => (err ? reject(new Error(`claude ${args[0]} gagal (${err.killed ? 'timeout' : err.code ?? 'error'})`)) : resolve(stdout)));
    child.stdin?.end();
  });
}

// Baca limit akun yang sedang login di CLI lalu kembalikan sebagai { [instanceId]: usageLimits }. Akun CLI harus
// sama dengan akun provider di T3; kalau beda (atau belum login) angkanya nggak diambil sama sekali, supaya
// kuota satu akun nggak pernah tampil di slot akun lain.
export async function readClaudeUsage(targets, { accounts, env = process.env, exec = run, bin = claudeBinary(env) } = {}) {
  if (!bin) throw new Error('claude CLI nggak ketemu');
  const who = async () => {
    let auth;
    try { auth = JSON.parse(await exec(bin, ['auth', 'status', '--json'], AUTH_TIMEOUT_MS, env)); } catch { auth = null; }
    const key = auth?.loggedIn === true ? accountKey(auth.email) : null;
    if (!key) throw new Error('claude CLI belum login');
    return key;
  };
  const account = await who();
  const match = targets.filter((p) => accounts?.[p.instanceId] === account);
  if (match.length === 0) throw new Error('akun claude CLI beda dengan akun di T3, angkanya nggak dipakai');
  const limits = parseUsageReport(await exec(bin, USAGE_ARGS, USAGE_TIMEOUT_MS, env));
  if (!limits) throw new Error('claude /usage nggak berisi angka limit');
  // Akun bisa saja diganti di tengah jalan: cek sekali lagi sebelum angkanya dipakai.
  if (await who() !== account) throw new Error('akun claude CLI berganti saat dicek, angkanya nggak dipakai');
  return Object.fromEntries(match.map((p) => [p.instanceId, limits]));
}
