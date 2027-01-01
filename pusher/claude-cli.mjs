// Sumber cadangan untuk Claude: laporan `/usage` dari Claude Code CLI resmi, dipakai pusher kalau T3 tertutup
// atau cek T3 gagal. `/usage` dijawab CLI sendiri tanpa memanggil model (num_turns 0, 0 token), dan login-nya
// diurus CLI: pusher nggak pernah membaca atau menyentuh kredensial. Terukur di laptop ini: ~3,5 dtk, ~3,2 dtk
// CPU, puncak ~200 MB. Rincian: docs/riset-t3-usage.md ("Sumber cadangan tanpa T3").

import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { constants, homedir, setPriority, tmpdir } from 'node:os';
import { join } from 'node:path';

// Jarak minimum antar-cek sumber cadangan (Claude maupun Antigravity), sekaligus umur angka yang dianggap perlu
// ditolong. Sama dengan polling jam (5 menit), dikurangi 20 dtk: pusher jalan tiap menit, jadi tepat 300 dtk sering
// meleset sedikit dan jadi 6 menit.
export const CLI_INTERVAL_MS = 280 * 1000;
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

// Waktu dari CLI -> ISO, atau null. Cuma string: Date.parse(0) di V8 = tahun 2000, yang di jam terbaca "sudah reset".
// Epoch 0 = jendela yang belum mulai.
export function isoTime(v) {
  const ms = typeof v === 'string' ? Date.parse(v) : NaN;
  return ms > 0 ? new Date(ms).toISOString() : null;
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
      const resetsAt = isoTime(l.resets_at);
      if (resetsAt) w.resetsAt = resetsAt;
      windows.push(w);
    }
    if (windows.length > 0) return { checkedAt: new Date(now).toISOString(), windows };
  }
  return null;
}

// Fingerprint akun (hash email) untuk mencocokkan akun CLI dengan akun di T3; email aslinya nggak pernah disimpan/dicatat.
export function accountKey(email) {
  if (typeof email !== 'string' || !email.includes('@')) return null;
  return createHash('sha256').update(email.trim().toLowerCase()).digest('hex').slice(0, 16);
}

// Akun provider menurut cache T3. undefined = cache nggak bisa memastikan (rusak, atau cek T3 gagal: status "unknown"
// tanpa email), jadi akun yang terakhir diketahui masih berlaku. null = T3 yakin statusnya tapi nggak ada email
// (keluar, atau masuk dengan cara lain): akun lama nggak boleh dianggap masih sama.
export function cachedAccount(cachesDir, instanceId) {
  let auth;
  try {
    auth = JSON.parse(readFileSync(join(cachesDir, `${instanceId}.json`), 'utf8')).auth;
  } catch {
    return undefined;
  }
  return accountKey(auth?.email) ?? (auth?.status && auth.status !== 'unknown' ? null : undefined);
}

// Provider yang angkanya perlu ditolong sumber cadangan sekarang: punya sumbernya (`eligible`), angka terbaiknya sudah
// basi, dan jeda provider itu lewat. Jeda dihitung per provider supaya satu akun yang gagal nggak menahan yang lain.
export function pickCliTargets(providers, { checkedAt, eligible, state, now = Date.now(), minAge = () => CLI_INTERVAL_MS }) {
  return providers.filter((p) => {
    const id = p.instanceId;
    const fails = Math.max(0, Number(state?.cliFailBy?.[id]) || 0);
    const wait = Math.min(CLI_MAX_BACKOFF_MS, CLI_INTERVAL_MS * 2 ** Math.min(fails, 8));
    const since = now - (Number(state?.cliAtBy?.[id]) || 0);
    if (since >= 0 && since < wait) return false;
    const age = now - checkedAt(id);
    return (age < 0 || age >= minAge(p)) && eligible(p);
  });
}

// Dari Task Scheduler lewat `conhost --headless`, Windows menahan kecepatan CLI tanpa jendela: `/usage` 29-44 dtk dan
// kadang timeout, padahal 5-7 dtk kalau dijalankan biasa. Prioritas task nggak berpengaruh; sedikit di atas normal untuk
// proses CLI-nya mengembalikan ke ~5 dtk (diukur 28 Des 2026). Gagal menaikkan = tetap jalan, cuma lebih lambat.
function boost(child) {
  try { setPriority(child.pid, constants.priority.PRIORITY_ABOVE_NORMAL); } catch { /* proses keburu selesai */ }
}

function run(bin, args, timeout, env) {
  return new Promise((resolve, reject) => {
    const child = execFile(bin, args, { env: childEnv(env), cwd: tmpdir(), windowsHide: true, timeout, maxBuffer: 4 << 20 },
      // Output bisa memuat email atau detail akun: jangan pernah ikut ke pesan error.
      (err, stdout) => (err ? reject(new Error(`claude ${args[0]} gagal (${err.killed ? 'timeout' : err.code ?? 'error'})`)) : resolve(stdout)));
    boost(child);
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
