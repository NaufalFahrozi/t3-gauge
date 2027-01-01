// Sumber cadangan untuk akun Antigravity: `agy usage --json` dari CLI resmi, dipakai pusher kalau T3 tertutup atau
// cek T3 gagal. Tiap akun punya home sendiri (di luar repo, cuma bisa dibuka user ini) yang diisi sekali lewat
// `node pusher/login.mjs`: perintah itu cuma memanggil `agy login` resmi. Pusher nggak pernah membuka file login di
// dalamnya, dan nggak menyentuh ~/.gemini, keyring, atau login milik T3. Dasar & batasnya: docs/riset-t3-usage.md
// ("Sumber cadangan tanpa T3").

import { execFile } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { accountKey, isoTime } from './claude-cli.mjs';

const USAGE_TIMEOUT_MS = 45 * 1000;
const WINDOWS = {
  '5h': { kind: 'session', windowDurationMins: 300 },
  weekly: { kind: 'weekly', windowDurationMins: 10080 },
};

export function accountsRoot(env = process.env) {
  return String(env.AGY_ACCOUNTS_DIR || '').trim() || join(homedir(), '.t3-gauge', 'agy');
}

// Folder satu akun. instanceId datang dari T3, jadi yang bisa keluar dari folder induk ditolak.
export function accountHome(instanceId, env = process.env) {
  if (!/^[A-Za-z0-9_-]{1,32}$/.test(String(instanceId))) throw new Error('instanceId provider nggak valid');
  return join(accountsRoot(env), instanceId);
}

// Penanda bahwa login folder ini sudah selesai dan akunnya sudah dicocokkan (ditulis login.mjs): { acct, at }.
export function readAccount(instanceId, env = process.env) {
  try {
    const a = JSON.parse(readFileSync(join(accountHome(instanceId, env), 'account.json'), 'utf8'));
    return typeof a?.acct === 'string' && a.acct ? a : null;
  } catch {
    return null;
  }
}

// `agy` resmi: AGY_BIN, pemasangan biasa, lalu binary yang diunduh T3 (dijalankan apa adanya, nggak disalin).
export function agyBinary(env = process.env) {
  const own = String(env.AGY_BIN || '').trim();
  if (own) return existsSync(own) ? own : null;
  const exe = process.platform === 'win32' ? 'agy.exe' : 'agy';
  const installed = process.platform === 'win32'
    ? join(env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), 'agy', 'bin', exe)
    : join(homedir(), '.local', 'bin', exe);
  if (existsSync(installed)) return installed;
  const root = join(env.T3CODE_HOME || join(homedir(), '.t3'), 'tools', 'antigravity-acp');
  try {
    for (const platform of readdirSync(root)) {
      // Versi yang sedang dipakai T3 (yang lama bisa dihapus T3 kapan saja).
      const { releaseId } = JSON.parse(readFileSync(join(root, platform, 'active.json'), 'utf8'));
      const bin = join(root, platform, 'versions', String(releaseId), exe);
      if (existsSync(bin)) return bin;
    }
  } catch {}
  return null;
}

// Env anak: home akun itu + login disimpan sebagai file di home itu (bukan keyring Windows, yang cuma muat satu akun).
export function agyEnv(home, env = process.env) {
  const out = {};
  for (const [k, v] of Object.entries(env)) {
    if (/^(PUSH_|READ_TOKEN$|CLAUDE|ANTHROPIC_|GEMINI_|GOOGLE_|AGY_|ANTIGRAVITY|SSH_|HOME$|USERPROFILE$|XDG_)/i.test(k)) continue;
    out[k] = v;
  }
  return { ...out, HOME: home, USERPROFILE: home, AGY_CLI_FORCE_FILE_TOKEN_STORAGE: '1', AGY_CLI_DISABLE_AUTO_UPDATE: 'true' };
}

// Output `agy usage --json` -> bentuk usageLimits T3 (id bucket-nya memang sama). null = nggak ada angka yang bisa
// dipercaya: status bukan SUCCESS, bentuk berubah, atau pecahan di luar 0..1.
export function parseAgyUsage(stdout, now = Date.now()) {
  let data;
  try { data = JSON.parse(stdout); } catch { return null; }
  if (data?.status !== 'SUCCESS' || data.command?.name !== 'usage' || !Array.isArray(data.command.data?.groups)) return null;
  const windows = [];
  for (const bucket of data.command.data.groups.flatMap((g) => (Array.isArray(g?.buckets) ? g.buckets : []))) {
    const shape = Object.hasOwn(WINDOWS, bucket?.window) ? WINDOWS[bucket.window] : null;
    const left = bucket?.remaining_fraction;
    if (!shape || typeof bucket.id !== 'string' || windows.some((w) => w.id === bucket.id)) continue;
    if (!Number.isFinite(left)) continue; // sisa belum diketahui (agy 1.5.28+ menghilangkan field-nya)
    if (left < 0 || left > 1) return null;
    const w = { id: bucket.id, ...shape, usedPercent: (1 - left) * 100 };
    const resetsAt = isoTime(bucket.reset_time);
    if (resetsAt) w.resetsAt = resetsAt;
    windows.push(w);
  }
  if (!windows.some((w) => w.id.startsWith('gemini-'))) return null;
  return { checkedAt: new Date(now).toISOString(), windows };
}

// JSON-nya nggak menyebut akun; log auth dari pemanggilan yang sama menyebutnya (cara yang sama dipakai T3).
export function accountFromLog(text) {
  return accountKey(String(text).match(/applyAuthResult: email=([^,\s@]+@[^,\s@]+),/)?.[1]);
}

function run(bin, args, { home, env, timeout }) {
  return new Promise((resolve, reject) => {
    const child = execFile(bin, args, { env: agyEnv(home, env), cwd: home, windowsHide: true, timeout, maxBuffer: 1 << 20 },
      (err, stdout, stderr) => {
        if (!err) return resolve(stdout);
        // Output asli bisa memuat email atau path: cukup sebut jenis gagalnya.
        const why = /sign in/i.test(String(stderr)) ? 'belum login' : err.killed ? 'timeout' : `exit ${err.code ?? '?'}`;
        return reject(new Error(`agy usage gagal (${why})`));
      });
    child.stdin?.end();
  });
}

// Satu pembacaan di folder akun itu: { limits, acct } (acct null kalau log-nya nggak menyebut akun).
export async function readAgyHome(home, { env = process.env, bin = agyBinary(env), exec = run } = {}) {
  if (!bin) throw new Error('agy CLI nggak ketemu');
  // Nama unik: run manual, run terjadwal, dan login.mjs bisa bersamaan.
  const log = join(home, `usage.${process.pid}.${Date.now()}.log`);
  try {
    const limits = parseAgyUsage(await exec(bin, ['--log-file', log, 'usage', '--json'], { home, env, timeout: USAGE_TIMEOUT_MS }));
    if (!limits) throw new Error('agy usage nggak berisi angka limit');
    let acct = null;
    try { acct = accountFromLog(readFileSync(log, 'utf8')); } catch {}
    return { limits, acct };
  } finally {
    try { rmSync(log, { force: true }); } catch {}
  }
}

// Limit satu provider Antigravity. `account` = fingerprint akun provider itu menurut T3 (kalau diketahui). Angkanya ditolak
// kalau folder ini login ke akun lain, atau akun provider itu sudah diganti di T3 sejak login.
export async function readAgyUsage(instanceId, { account, env = process.env, ...opts } = {}) {
  const saved = readAccount(instanceId, env);
  if (!saved) throw new Error('akun ini belum login lewat pusher/login.mjs');
  if (account && account !== saved.acct) throw new Error('akun di T3 sudah berganti, login ulang lewat pusher/login.mjs');
  const { limits, acct } = await readAgyHome(accountHome(instanceId, env), { env, ...opts });
  if (acct && acct !== saved.acct) throw new Error('folder login agy berisi akun lain, angkanya nggak dipakai');
  // login.mjs menghapus penandanya sebelum mengganti login: penanda yang berubah = angka ini bisa milik siapa saja.
  if (readAccount(instanceId, env)?.acct !== saved.acct) throw new Error('login akun ini berubah saat dicek, angkanya nggak dipakai');
  return limits;
}
