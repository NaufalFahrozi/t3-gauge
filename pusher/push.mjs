#!/usr/bin/env node
// Baca usage/limit AI dari T3 Code di laptop ini, ringkas jadi snapshot kecil,
// lalu tulis ke file (--dry-run) atau kirim ke endpoint (PUSH_URL + PUSH_SECRET).
// Nggak pakai dependency luar: cukup Node 22+ (WebSocket global).
//
// Pemakaian:
//   node push.mjs --dry-run            # tulis out/snapshot.json, nggak kirim apa-apa
//   node push.mjs                      # kirim ke PUSH_URL (butuh PUSH_SECRET)
//   node push.mjs --dry-run --no-refresh   # cuma baca cache, nggak minta T3 refresh
//   node push.mjs --force              # kirim walau isinya sama dengan kiriman terakhir
//   node push.mjs --log out/pusher.log # log ke file (dirotasi di 1 MB), dipakai Task Scheduler
//   node push.mjs --t3-closed          # simulasi T3 tertutup (T3 aslinya nggak disentuh)
//
// Telemetri lokal (pusher/out/, gitignored, mode normal saja): events.jsonl = satu baris per run (aksi,
// rincian waktu refresh, umur cache per provider); history.jsonl = satu baris tiap kali ISI snapshot
// berubah (persen/reset/credit, untuk analisis pola pakai & backtest fitur). Keduanya dirotasi di 1 MB.
//
// Dirancang dipanggil tiap 1 menit. Biar ringan:
// - T3 sendiri memperbarui cache limit berkala (interval kesehatan provider, default 5 menit, tapi cuma
//   selama ada klien T3 aktif); pusher cuma minta refresh provider yang cache-nya lebih tua dari threshold
//   basinya (MAX_CACHE_AGE_SEC, default 180; untuk Antigravity minimal jendela throttle probe T3 300 dtk
//   + margin, lihat staleAfterMs) DAN refresh terakhir >= 180 dtk lalu. Refresh per provider (`instanceId`).
// - Probe Antigravity di T3 asinkron: RPC selesai sebelum probe-nya selesai, jadi pusher menunggu sebentar
//   sambil membaca ulang file cache (bukan getConfig ~900 KB). Probe yang selesai lebih lambat lagi tetap
//   dihitung sukses di run berikutnya (reconcileStuck). Hanya refresh yang benar-benar nggak menggerakkan
//   `checkedAt` atau gagal yang membuat jeda digandakan bertahap sampai REFRESH_MAX_COOLDOWN_SEC (default 1800).
//   T3 tertutup = idle, bukan error: nggak ada refresh dan nggak ada token yang diminta.
// - T3 selalu sumber utama. Kalau angka Claude tetap berumur >= 5 menit setelah itu (T3 tertutup atau cek-nya
//   gagal), pusher membaca `/usage` dari Claude Code CLI resmi (claude-cli.mjs, 0 token), maksimal tiap 5 menit.
// Rincian perilaku server T3 yang jadi dasar ini: docs/riset-t3-usage.md ("Throttle & probe asinkron").
// - Snapshot cuma dikirim kalau angkanya berubah, atau sebagai heartbeat tiap HEARTBEAT_SEC
//   (default 600) supaya umur data di jam tetap akurat. Hitungan kuota: docs/kuota-layanan.md.
//
// Token T3 (orchestration:read, TTL 5 menit) cuma hidup di memori proses ini,
// nggak pernah di-print atau ditulis ke disk, dan selalu di-revoke di akhir.

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { lookup } from 'node:dns/promises';
import { readFileSync, writeFileSync, mkdirSync, existsSync, renameSync, appendFileSync, statSync, rmSync, readdirSync } from 'node:fs';
import { connect as netConnect } from 'node:net';
import { homedir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readAccount, readAgyUsage } from './agy-cli.mjs';
import { cachedAccount, CLI_INTERVAL_MS, pickCliTargets, readClaudeUsage } from './claude-cli.mjs';

const execFileP = promisify(execFile);
const HERE = dirname(fileURLToPath(import.meta.url));

loadDotEnv(join(HERE, '.env'));

const argv = process.argv.slice(2);
const args = new Set(argv);
const DRY_RUN = args.has('--dry-run');
const NO_REFRESH = args.has('--no-refresh');
const VERBOSE = args.has('--verbose');
const FORCE = args.has('--force');
// Untuk tes: perlakukan T3 seperti tertutup tanpa benar-benar menutupnya.
const SIMULATE_T3_CLOSED = args.has('--t3-closed') || process.env.SIMULATE_T3_CLOSED === '1';
// Sumber cadangan lewat CLI resmi (claude-cli.mjs, agy-cli.mjs); CLAUDE_CLI=off / AGY_CLI=off mematikannya.
const isOff = (v) => /^(0|off|false)$/i.test(String(v || '').trim());
const CLAUDE_CLI_ENABLED = !isOff(process.env.CLAUDE_CLI);
const AGY_CLI_ENABLED = !isOff(process.env.AGY_CLI);
const LOG_ARG = argv.includes('--log') ? argv[argv.indexOf('--log') + 1] : undefined;
const LOG_FILE = argv.includes('--log')
  ? resolve(HERE, LOG_ARG && !LOG_ARG.startsWith('--') ? LOG_ARG : 'out/pusher.log')
  : '';
const LOG_MAX_BYTES = 1024 * 1024;

const T3_HOME = process.env.T3CODE_HOME || join(homedir(), '.t3');
const T3_CLI = process.env.T3_CLI || join(T3_HOME, 'bin', 't3.cmd');
const MAX_CACHE_AGE_MS = Number(process.env.MAX_CACHE_AGE_SEC || 180) * 1000;
// Jeda minimum antar refresh T3 (termasuk yang gagal), supaya provider nggak dipanggil tiap menit.
const REFRESH_COOLDOWN_MS = Number(process.env.REFRESH_COOLDOWN_SEC || 180) * 1000;
// Batas atas jeda setelah refresh yang gagal / nggak menggerakkan checkedAt (backoff berganda).
const REFRESH_MAX_COOLDOWN_MS = Math.max(REFRESH_COOLDOWN_MS, Number(process.env.REFRESH_MAX_COOLDOWN_SEC || 1800) * 1000);
// Retry PUT cuma kalau run baru berjalan < ini (task dibatasi 3 menit; refresh terburuk ~130 dtk).
const PUT_RETRY_BUDGET_MS = 90 * 1000;
const PUT_RETRY_DELAY_MS = 3000;
// `t3.cmd` menjalankan Electron-sebagai-node (asar ~260 MB): startup CLI saja ~16 dtk di laptop ini, jadi 20 dtk
// terlalu mepet dan sering timeout saat beban tinggi. Revoke boleh gagal (sesi kedaluwarsa sendiri dalam 5 menit).
const T3_CLI_ISSUE_TIMEOUT_MS = 40 * 1000;
const T3_CLI_REVOKE_TIMEOUT_MS = 25 * 1000;
// Server T3 (dicek di bundle Nightly 0.1.17-nightly.20261217.6373): `AntigravityProvider.refreshUsage` melewati
// probe tanpa `fresh` kalau probe terakhir MULAI < 300 dtk lalu (`n-S<3e5`), dan probe-nya di-fork (async).
const T3_ANTIGRAVITY_THROTTLE_MS = 300 * 1000;
// Jarak aman setelah jendela throttle (checkedAt = saat probe mulai, sedikit setelah stempel throttle T3).
const THROTTLE_MARGIN_MS = 20 * 1000;
// Probe Antigravity (`agy usage --json`) biasanya selesai ~4 dtk (trace T3), timeout di T3 30 dtk.
const ASYNC_PROBE_WAIT_MS = 15 * 1000;
const ASYNC_PROBE_POLL_MS = 1500;
// Tunggu probe async cuma kalau run baru berjalan < ini (task dibatasi 3 menit).
const ASYNC_WAIT_BUDGET_MS = 60 * 1000;
// Sumber cadangan (CLI resmi) cuma dimulai kalau run baru berjalan < ini (terburuk ±75 dtk + PUT).
const CLI_START_BUDGET_MS = 60 * 1000;
// Setelah sekian refresh biasa beruntun nggak menghasilkan probe (padahal throttle T3 sudah lewat), minta
// `fresh:true` sekali per jeda backoff: jalur itu langsung menjalankan probe usage tanpa cek kesehatan provider.
const FRESH_ESCALATE_AFTER = 2;
// Reset waktu dibulatkan segini (detik) HANYA untuk kunci dedupe; nilai yang dikirim tetap apa adanya.
const DEDUPE_RESET_BUCKET_SEC = 300;
// Angka terakhir yang bagus per provider diingat selama ini. Cek T3 yang gagal sebentar (laptop offline, probe
// error) menulis cache tanpa window; tanpa ingatan ini provider itu hilang dari snapshot dan slot di jam bergeser.
// Umur datanya tetap jujur: `k` = waktu cek asli, jadi jam menampilkannya redup setelah 30 menit.
const KEEP_LIMITS_MS = 24 * 3600 * 1000;
// Reset credit cuma ikut di sebagian respons T3; nilai terakhir dipakai ulang selama ini.
const KEEP_CREDITS_MS = 6 * 3600 * 1000;
const HEARTBEAT_MS = Number(process.env.HEARTBEAT_SEC || 600) * 1000;
const OUT_FILE = process.env.SNAPSHOT_FILE || join(HERE, 'out', 'snapshot.json');
const EVENTS_FILE = process.env.EVENTS_FILE || join(HERE, 'out', 'events.jsonl');
const HISTORY_FILE = process.env.HISTORY_FILE || join(HERE, 'out', 'history.jsonl');
const STATE_FILE = process.env.STATE_FILE || join(HERE, 'out', 'state.json');
const ERR_MAX_LEN = 200;
const PUSH_URL = process.env.PUSH_URL || '';
const PUSH_SECRET = process.env.PUSH_SECRET || '';

const MAX_DISCOVERED_PROVIDERS = 8;
const LIMIT_DRIVERS = new Set(['claudeAgent', 'antigravity', 'codex']);
// Dibayar per pemakaian (kredit API), jadi nggak pernah punya kuota 5 jam/mingguan. Dilewati dari sumbernya, juga
// kalau pernah tercatat di ingatan; cuma ikut kalau disebut eksplisit di PROVIDERS.
const CREDIT_DRIVERS = new Set(['opencode']);
const FAMILY_ORDER = { c: 0, g: 1, x: 2, o: 3 };

export function familyOf(driver) {
  if (driver === 'claudeAgent') return 'c';
  if (driver === 'antigravity') return 'g';
  if (driver === 'codex') return 'x';
  return 'o';
}

export function sanitizeName(name, fallback = 'AI') {
  const clean = (v) => String(v ?? '').replace(/[^\x20-\x7e]/g, '').replace(/\|/g, '').trim().slice(0, 16);
  return clean(name) || clean(fallback) || 'AI';
}

function providerSpec(instanceId, driver, displayName, key = null) {
  const family = familyOf(driver);
  const spec = {
    key,
    instanceId,
    driver,
    family,
    name: sanitizeName(displayName, instanceId),
  };
  if (driver === 'claudeAgent') {
    spec.session = 'five_hour';
    spec.weekly = 'seven_day';
  } else if (driver === 'antigravity') {
    spec.session = 'gemini-5h';
    spec.weekly = 'gemini-weekly';
    spec.extra = { session: '3p-5h', weekly: '3p-weekly' };
    spec.throttleMs = T3_ANTIGRAVITY_THROTTLE_MS;
    spec.asyncProbe = true;
  }
  return spec;
}

export function resolveProviders(env = process.env) {
  const claudeId = String(env.CLAUDE_INSTANCE_ID || '').trim() || 'claudeAgent';
  const geminiId = String(env.GEMINI_INSTANCE_ID || '').trim() || 'antigravity';
  return [
    // key di snapshot, instanceId di T3, id window session, id window mingguan.
    // throttleMs: jendela di server T3 tempat refresh biasa (tanpa fresh) nggak menjalankan probe.
    // asyncProbe: RPC refresh kembali sebelum probe selesai (checkedAt baru maju beberapa detik kemudian).
    // Claude: `checkUsageLimits` ditunggu di dalam RPC, tanpa throttle (checkedAt langsung maju).
    { key: 'c', instanceId: claudeId, session: 'five_hour', weekly: 'seven_day' },
    { key: 'g', instanceId: geminiId, session: 'gemini-5h', weekly: 'gemini-weekly',
      extra: { session: '3p-5h', weekly: '3p-weekly' },
      throttleMs: T3_ANTIGRAVITY_THROTTLE_MS, asyncProbe: true },
  ];
}

// Temukan semua provider aktif yang melaporkan kuota dari `~/.t3/caches/*.json` (atau fallback ke
// `resolveProviders` kalau folder kosong). Provider dengan status disabled atau warning tanpa window
// dilewati supaya nggak buang refresh T3. `CLAUDE_INSTANCE_ID` & `GEMINI_INSTANCE_ID` menentukan mana
// yang diprioritaskan di slot legacy `c`/`g` (dan di urutan awal `p`). Opsional `PROVIDERS=id1,id2`
// untuk menyaring daftar secara eksplisit. `known` = ingatan rememberLimits: provider yang belum lama ini punya
// angka tetap ikut walau cache-nya sekarang kosong/rusak (kecuali dimatikan di T3 atau filenya hilang).
export function discoverProviders(cachesDir = join(T3_HOME, 'caches'), env = process.env, known = {}) {
  const claudeId = String(env.CLAUDE_INSTANCE_ID || '').trim() || 'claudeAgent';
  const geminiId = String(env.GEMINI_INSTANCE_ID || '').trim() || 'antigravity';
  const allowRaw = String(env.PROVIDERS || '').trim();
  const allow = allowRaw ? allowRaw.split(',').map((s) => s.trim()).filter(Boolean) : null;

  let files = [];
  try {
    files = readdirSync(cachesDir).filter((f) => f.endsWith('.json'));
  } catch {
    files = [];
  }

  const found = [];
  for (const file of files) {
    let raw;
    try {
      raw = JSON.parse(readFileSync(join(cachesDir, file), 'utf8'));
    } catch {
      raw = null; // sedang ditulis T3 / rusak
    }
    if (!isPlainObject(raw)) {
      const id = file.slice(0, -'.json'.length);
      if (Object.hasOwn(known, id) && (allow ? allow.includes(id) : !CREDIT_DRIVERS.has(known[id].driver))) {
        found.push(providerSpec(id, known[id].driver, known[id].name, null));
      }
      continue;
    }
    const id = typeof raw.instanceId === 'string' ? raw.instanceId.trim() : '';
    const driver = typeof raw.driver === 'string' ? raw.driver.trim() : '';
    if (!id || id.length > 32 || !driver) continue;
    if (allow ? !allow.includes(id) : CREDIT_DRIVERS.has(driver)) continue;
    if (raw.enabled === false || raw.status === 'disabled') continue;

    const ul = raw.usageLimits;
    const readyKnown = raw.status === 'ready' && LIMIT_DRIVERS.has(driver);
    if (!isUsable(ul) && !readyKnown && !allow && !Object.hasOwn(known, id)) continue;

    found.push(providerSpec(id, driver, raw.displayName, null));
  }

  if (found.length === 0) {
    return resolveProviders(env).map((p) => ({
      ...p,
      driver: p.key === 'c' ? 'claudeAgent' : 'antigravity',
      family: p.key,
      name: p.key === 'c' ? 'Claude' : 'Gemini',
    }));
  }

  if (allow) {
    found.sort((a, b) => allow.indexOf(a.instanceId) - allow.indexOf(b.instanceId));
  } else {
    const rank = (p) => {
      const fam = FAMILY_ORDER[p.family] ?? 9;
      const pri = (p.family === 'c' && p.instanceId === claudeId) || (p.family === 'g' && p.instanceId === geminiId) ? 0 : 1;
      return `${fam}:${pri}:${p.instanceId}`;
    };
    found.sort((a, b) => (rank(a) < rank(b) ? -1 : rank(a) > rank(b) ? 1 : 0));
  }

  const picked = found.slice(0, MAX_DISCOVERED_PROVIDERS);
  const primaryC = picked.find((p) => p.instanceId === claudeId) ?? picked.find((p) => p.family === 'c');
  const primaryG = picked.find((p) => p.instanceId === geminiId) ?? picked.find((p) => p.family === 'g');
  if (primaryC) primaryC.key = 'c';
  if (primaryG) primaryG.key = 'g';
  return picked;
}

const DEFAULT_PROVIDERS = resolveProviders({});
const PROVIDERS = DEFAULT_PROVIDERS;

// Secret yang sedang aktif di proses ini; redact() menyamarkan nilai literalnya di semua log.
const SECRETS = new Set([PUSH_SECRET, process.env.READ_TOKEN].filter((s) => s && s.length >= 8));

// true kalau host endpoint bisa di-resolve (atau nggak ada yang perlu dicek).
export async function networkReady(url, resolve = lookup) {
  if (!url) return true;
  try {
    await resolve(new URL(url).hostname);
    return true;
  } catch {
    return false;
  }
}

async function main() {
  if (args.has('--help') || args.has('-h')) {
    console.log('Pakai: node pusher/push.mjs [--dry-run] [--no-refresh] [--force] [--verbose] [--log [file]]');
    console.log('  --dry-run     Tulis snapshot ke pusher/out/snapshot.json tanpa PUT ke endpoint');
    console.log('  --no-refresh  Cuma baca cache ~/.t3/caches tanpa minta T3 refresh via WebSocket');
    console.log('  --force       Paksa PUT walau angka sama dengan kiriman terakhir');
    console.log('  --verbose     Tampilkan log detail termasuk ukuran & isi snapshot');
    console.log('  --t3-closed   Simulasi T3 tertutup (T3 aslinya nggak disentuh)');
    console.log('  --log [file]  Tulis log ke file (default: pusher/out/pusher.log, rotasi 1 MB)');
    return;
  }

  const ev = {
    action: 'error',
    cacheAgeSec: null,
    refreshed: false,
    refreshOk: null,
    refreshSkip: null,
    refreshMs: null,
    issueMs: null,
    rpcMs: null,
    revokeMs: null,
    cacheAgeBy: null,
    targets: null,
    fresh: null,
    waitMs: null,
    cli: null,
    cliMs: null,
    agy: null,
    agyMs: null,
    putMs: null,
    httpStatus: null,
    bytes: null,
    err: null,
  };
  const runStart = Date.now();
  const cachesDir = join(T3_HOME, 'caches');
  const known = freshMemory(readState(STATE_FILE).last, runStart);
  const providers = discoverProviders(cachesDir, process.env, known);
  // Fingerprint akun per provider: dari cache T3, atau yang terakhir diketahui kalau cache-nya nggak bisa memastikan.
  const readAccounts = () => Object.fromEntries(providers.map(({ instanceId: id }) => {
    const acct = cachedAccount(cachesDir, id);
    return [id, acct === undefined ? known[id]?.acct : acct];
  }));
  let accounts = readAccounts();
  let memory = sameAccount(known, accounts);
  let putFailed = false;
  let t3Closed = false;
  // Perubahan state yang harus dimasukkan ke state.json di akhir run (digabung dengan state terbaru).
  const patch = {};
  const state = readState(STATE_FILE, providers);

  try {
    const cached = readCaches(providers);
    let limits = restoreLimits(cached, memory, providers);
    const checked = providers.map((p) => checkedAtMs(limits[p.instanceId]));
    const incomplete = checked.some((ms) => ms === 0);
    const age = Date.now() - Math.min(...checked);
    ev.cacheAgeSec = !incomplete && Number.isFinite(age) ? Math.max(0, Math.round(age / 1000)) : null;
    // Umur cache per provider legacy (c/g) sebelum refresh (detik; null = cache kosong).
    const runNow = Date.now();
    ev.cacheAgeBy = Object.fromEntries(
      providers.filter((p) => p.key).map((p) => {
        const ck = checkedAtMs(limits[p.instanceId]);
        return [p.key, ck ? Math.max(0, Math.round((runNow - ck) / 1000)) : null];
      }),
    );

    // Probe async yang selesai setelah run sebelumnya berhenti menunggu: hitung sukses, jangan backoff.
    // Yang dilihat cache T3 sendiri: angka dari sumber cadangan bukan bukti probe T3 jalan.
    const reconciled = reconcileStuck(cached, state, providers);
    if (reconciled !== state.stuck) {
      patch.stuck = Object.fromEntries(Object.entries(reconciled).filter(([id, n]) => n !== state.stuck?.[id]));
      state.stuck = reconciled;
    }

    const targets = NO_REFRESH ? [] : pickRefreshTargets(limits, state, Date.now(), { providers });

    if (targets.length > 0) {
      const ids = targets.map((p) => p.instanceId);
      const requests = targets.map((p) => refreshRequest(p, state));
      ev.targets = [...new Set(targets.map((p) => p.key || p.family || 'o'))];
      ev.fresh = requests.some((r) => r.fresh === true);
      const before = Object.fromEntries(ids.map((id) => [id, checkedAtMs(limits[id])]));
      const refreshStart = Date.now();
      const markAttempt = () => {
        // Cooldown dihitung dari awal percobaan (bukan hasilnya), supaya refresh yang menggantung pun tertahan.
        const stamp = Date.now();
        patch.refreshAt = stamp;
        patch.refreshAtBy = Object.fromEntries(ids.map((id) => [id, stamp]));
        ev.refreshed = true;
        if (!DRY_RUN) writeState(mergeState(readState(STATE_FILE, providers), { refreshAt: stamp, refreshAtBy: patch.refreshAtBy }));
      };
      try {
        const origin = await findT3Origin(); // lempar T3ClosedError kalau T3 mati: bukan error, nggak ada token diminta
        const label = requests.map((r) => (r.fresh ? `${r.instanceId} fresh` : r.instanceId)).join(', ');
        log(`${incomplete ? 'cache belum lengkap' : `cache umur ${fmtAge(age)}`}, minta T3 refresh limit (${label})...`);
        markAttempt();
        const fresh = await refreshViaT3(origin, requests, ev);
        ev.refreshMs = Math.max(0, Date.now() - refreshStart);
        ev.refreshOk = true;
        mergeUsable(limits, fresh, providers);
        // Provider async yang checkedAt-nya belum maju: probe-nya mungkin masih jalan. Baca ulang file cache
        // sebentar (token sudah di-revoke di titik ini; cache ditulis T3 begitu probe selesai).
        const pending = targets.filter((p) => p.asyncProbe && !(checkedAtMs(limits[p.instanceId]) > before[p.instanceId]));
        if (pending.length > 0 && Date.now() - runStart < ASYNC_WAIT_BUDGET_MS) {
          const waitStart = Date.now();
          const ids2 = pending.map((p) => p.instanceId);
          const moved = await waitForCacheAdvance(ids2, before, { read: () => readCaches(providers) });
          ev.waitMs = Date.now() - waitStart;
          mergeUsable(limits, moved, providers);
          debug(`tunggu probe async ${ids2.join(', ')}: ${fmtAge(ev.waitMs)}`);
        }
        const stuck = { ...patch.stuck };
        for (const p of targets) {
          // checkedAt yang nggak maju = T3 nggak menjalankan probe (throttle / dilewati): backoff bertahap.
          const moved = checkedAtMs(limits[p.instanceId]) > before[p.instanceId];
          stuck[p.instanceId] = moved ? 0 : (Number(state.stuck?.[p.instanceId]) || 0) + 1;
          if (!moved) debug(`checkedAt ${p.instanceId} nggak maju setelah refresh (backoff ${fmtAge(backoffMs(stuck[p.instanceId]))})`);
        }
        patch.stuck = stuck;
        patch.refreshFail = 0;
      } catch (err) {
        if (err instanceof T3ClosedError) {
          // T3 tertutup: idle, bukan kegagalan. Nggak ada cooldown, run berikutnya cek lagi (murah).
          ev.refreshSkip = 't3-closed';
          t3Closed = true;
          debug(`refresh dilewati: ${describeError(err)}`);
        } else {
          // T3 hidup tapi refresh gagal: tetap kirim isi cache. `t` snapshot = waktu cek T3 terbaru,
          // jadi jam tetap bisa menilai datanya basi walau pusher terus mengirim.
          if (!ev.refreshed) markAttempt();
          ev.refreshMs = Math.max(0, Date.now() - refreshStart);
          ev.refreshOk = false;
          patch.refreshFail = (Number(state.refreshFail) || 0) + 1;
          const msg = describeError(err);
          ev.err = `refresh: ${msg}`;
          log(`refresh gagal, pakai cache: ${msg}`);
        }
      }
    }

    if (targets.length === 0) {
      // Sumber cadangan membuat angkanya segar, jadi T3 yang tertutup nggak selalu ketahuan dari refresh.
      try { await findT3Origin(); } catch (err) { t3Closed = err instanceof T3ClosedError; }
    } else {
      // Akun provider bisa saja diganti di T3 selagi refresh berjalan: angka akun lama jangan ikut terbawa.
      const latest = readAccounts();
      const swapped = providers.filter(({ instanceId: id }) => latest[id] !== accounts[id]);
      accounts = latest;
      if (swapped.length > 0) {
        memory = sameAccount(known, accounts);
        const now = readCaches(swapped);
        for (const { instanceId: id } of swapped) limits[id] = now[id];
      }
    }

    // Refresh T3 yang menggantung lama: CLI menunggu run berikutnya (saat itu T3 sedang jeda), supaya run ini
    // nggak melewati batas task 3 menit.
    if (!NO_REFRESH && Date.now() - runStart < CLI_START_BUDGET_MS) {
      const helped = pickCliTargets(providers, {
        checkedAt: (id) => checkedAtMs(limits[id]),
        // Akun yang nggak diketahui nggak pernah ditolong: angkanya bisa milik akun lain.
        eligible: (p) => Boolean(accounts[p.instanceId]) && (p.driver === 'claudeAgent' ? CLAUDE_CLI_ENABLED
          : p.driver === 'antigravity' && AGY_CLI_ENABLED && readAccount(p.instanceId) !== null),
        minAge: (p) => cliAfterMs(p, t3Closed),
        // Baca ulang: run manual bisa saja baru mengecek selagi run ini menunggu T3.
        state: readState(STATE_FILE, providers),
      });
      if (helped.length > 0 && !(await networkReady(process.env.PUSH_URL))) {
        // Baru menyala atau bangun tidur: CLI pasti gagal dan salah terbaca sebagai "belum login", lalu kena jeda gagal.
        // Dilewati tanpa dihitung gagal; run menit berikutnya mencoba lagi.
        ev.err = 'jaringan belum siap, CLI cadangan ditunda';
        log(ev.err);
      } else if (helped.length > 0) {
        const stamp = Date.now();
        patch.cliAtBy = Object.fromEntries(helped.map((p) => [p.instanceId, stamp]));
        patch.cliFailBy = {};
        if (!DRY_RUN) writeState(mergeState(readState(STATE_FILE, providers), { cliAtBy: patch.cliAtBy }));
        const claude = helped.filter((p) => p.driver === 'claudeAgent');
        const agy = helped.filter((p) => p.driver === 'antigravity');
        // Satu proses CLI untuk semua akun Claude (CLI cuma login ke satu akun), satu per akun Antigravity.
        const sources = [];
        if (claude.length > 0) sources.push({ kind: 'cli', targets: claude, read: () => readClaudeUsage(claude, { accounts }) });
        for (const p of agy) {
          sources.push({ kind: 'agy', targets: [p],
            read: async () => ({ [p.instanceId]: await readAgyUsage(p.instanceId, { account: accounts[p.instanceId] }) }) });
        }
        await Promise.all(sources.map(async ({ kind, targets: list, read }) => {
          let got = {};
          try {
            got = await read();
            mergeUsable(limits, got, providers);
            ev[kind] ??= 'ok';
            log(`angka ${list.filter((p) => got[p.instanceId]).map((p) => p.instanceId).join(', ')} diambil dari CLI resmi (T3 tertutup atau cek T3 gagal)`);
          } catch (err) {
            // Cadangan yang gagal nggak menggagalkan run: angka terakhir tetap dikirim dengan umur aslinya.
            ev[kind] = 'error';
            const msg = `${kind === 'cli' ? 'claude-cli' : 'agy-cli'}: ${describeError(err)}`;
            ev.err = ev.err ? `${ev.err} | ${msg}` : msg;
            log(msg);
          }
          for (const { instanceId: id } of list) patch.cliFailBy[id] = got[id] ? 0 : (Number(state.cliFailBy?.[id]) || 0) + 1;
          ev[`${kind}Ms`] = Math.max(ev[`${kind}Ms`] ?? 0, Date.now() - stamp);
        }));
      }
    }

    patch.last = rememberLimits(memory, limits, providers, accounts);
    limits = restoreCredits(limits, patch.last, providers, Date.now());
    const snap = buildSnapshot(limits, Date.now(), providers);
    if (t3Closed) snap.q = 1;
    const hasAny = snap.c !== null || snap.g !== null || (Array.isArray(snap.p) && snap.p.length > 0);
    if (!hasAny) {
      // Jangan timpa snapshot bagus terakhir di endpoint dengan data kosong.
      throw new Error('nggak ada data limit sama sekali (cache T3 kosong/rusak), batal kirim');
    }
    if (!DRY_RUN) {
      // Riwayat lokal: terlepas dari dedupe/heartbeat PUT, dicatat tiap kali isinya berubah.
      const hk = contentKey(snap);
      if (hk !== state.histKey && appendJsonl(HISTORY_FILE, historyRecord(snap, sec(Date.now()), providers))) {
        patch.histKey = hk;
      }
    }
    const body = JSON.stringify(snap);
    const bytes = Buffer.byteLength(body);
    ev.bytes = bytes;
    (DRY_RUN ? log : debug)(`snapshot ${bytes} byte`);
    debug(body);

    if (DRY_RUN) {
      mkdirSync(dirname(OUT_FILE), { recursive: true });
      const tmp = `${OUT_FILE}.${process.pid}.tmp`;
      writeFileSync(tmp, body);
      renameSync(tmp, OUT_FILE);
      log(`dry-run: ditulis ke ${OUT_FILE}`);
      ev.action = 'dry-run';
      return;
    }

    if (!PUSH_URL || !PUSH_SECRET) {
      throw new Error('PUSH_URL dan PUSH_SECRET belum diisi (lihat .env.example). Pakai --dry-run dulu.');
    }
    // https wajib; http cuma boleh ke loopback untuk tes lokal endpoint (vercel dev).
    if (!/^https:\/\//i.test(PUSH_URL) && !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//i.test(PUSH_URL)) {
      throw new Error('PUSH_URL harus https:// (http cuma untuk localhost)');
    }
    // Kirim cuma kalau angka berubah (abaikan waktu cek t/k), atau heartbeat sudah jatuh tempo.
    // Jam sistem mundur (selisih negatif) dianggap kedaluwarsa, supaya heartbeat nggak tertahan.
    const key = contentKey(snap);
    const sinceSent = elapsedMs(Date.now(), state.sentAt);
    if (!FORCE && key === state.sentKey && sinceSent < HEARTBEAT_MS) {
      debug(`angka sama, kiriman terakhir ${fmtAge(sinceSent)} lalu: lewati`);
      ev.action = 'skipped';
      return;
    }
    const putStart = Date.now();
    let res;
    try {
      // Jaringan sering belum siap sesaat setelah laptop bangun dari sleep: coba sekali lagi (PUT idempoten).
      res = await fetchWithRetry(
        () => fetch(PUSH_URL, {
          method: 'PUT',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${PUSH_SECRET}` },
          body,
          signal: AbortSignal.timeout(15000),
        }),
        {
          delayMs: PUT_RETRY_DELAY_MS,
          canRetry: () => Date.now() - runStart < PUT_RETRY_BUDGET_MS,
          onRetry: (err) => log(`PUT gagal (${describeError(err)}), coba sekali lagi...`),
        },
      );
      ev.putMs = Math.max(0, Date.now() - putStart);
      ev.httpStatus = res.status;
    } catch (err) {
      ev.putMs = Math.max(0, Date.now() - putStart);
      putFailed = true;
      throw err;
    }
    if (!res.ok) {
      putFailed = true;
      throw new Error(`endpoint balas HTTP ${res.status}`);
    }
    const isHeartbeat = key === state.sentKey;
    log(`terkirim (HTTP ${res.status})${isHeartbeat ? ', heartbeat' : ''}`);
    ev.action = isHeartbeat ? 'heartbeat' : 'sent';
    patch.sentKey = key;
    patch.sentAt = Date.now();
  } catch (err) {
    ev.action = 'error';
    const msg = describeError(err);
    ev.err = ev.err ? `${ev.err} | ${msg}` : msg;
    throw err;
  } finally {
    if (!DRY_RUN) {
      const record = formatEvent({ ts: sec(Date.now()), ...ev });
      appendJsonl(EVENTS_FILE, record);
      // Baca ulang state supaya run manual & Task Scheduler yang bersamaan nggak saling menimpa.
      const latest = mergeState(readState(STATE_FILE, providers), patch, accounts);
      latest.stats = updateStats(latest.stats, record, { putFailed });
      writeState(latest);
    }
  }
}

// ---------- state antar-run (out/state.json, gitignored; isinya cuma waktu + ringkasan angka) ----------

// (function declaration, bukan const: main() jalan sebelum baris ini dievaluasi)
function isPlainObject(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }
function finiteNum(v) { return typeof v === 'number' && Number.isFinite(v) ? v : undefined; }

// Isi state.json bisa rusak atau diedit tangan (`123`, `[]`, `"x"`, field bertipe salah): buang yang nggak valid
// daripada crash tiap menit atau membuat cooldown NaN yang nggak pernah lewat.
export function normalizeState(raw, providers = PROVIDERS) {
  if (!isPlainObject(raw)) return {};
  const out = {};
  for (const k of ['refreshAt', 'sentAt']) {
    const n = finiteNum(raw[k]);
    if (n !== undefined && n > 0) out[k] = n;
  }
  if (typeof raw.sentKey === 'string') out.sentKey = raw.sentKey;
  if (typeof raw.histKey === 'string') out.histKey = raw.histKey;
  const fail = finiteNum(raw.refreshFail);
  out.refreshFail = fail !== undefined && fail > 0 ? Math.floor(fail) : 0;
  for (const k of ['refreshAtBy', 'stuck', 'cliAtBy', 'cliFailBy']) {
    out[k] = {};
    if (!isPlainObject(raw[k])) continue;
    for (const [id, v] of Object.entries(raw[k])) {
      const n = finiteNum(v);
      if (n !== undefined && n >= 0 && providers.some((p) => p.instanceId === id)) out[k][id] = n;
    }
  }
  if (isPlainObject(raw.stats)) out.stats = raw.stats;
  if (isPlainObject(raw.last)) {
    out.last = Object.fromEntries(Object.entries(raw.last)
      .filter(([, m]) => isPlainObject(m) && typeof m.driver === 'string' && isUsable(m.limits)));
  }
  return out;
}

// Gabungkan perubahan run ini (`patch`) ke state terbaru di disk. Run manual dan run terjadwal bisa bersamaan, jadi
// waktu percobaan cuma boleh maju, hitungan gagal cuma ditimpa untuk provider yang disentuh run ini, dan angka
// terakhir yang lebih baru menang (kecuali milik akun yang sudah diganti di T3).
export function mergeState(latest, patch, accounts = {}, now = Date.now()) {
  const out = { ...latest, ...patch };
  if (latest.refreshAt > now) latest = { ...latest, refreshAt: 0 }; // jam sistem mundur
  if (patch.refreshAt) out.refreshAt = Math.max(latest.refreshAt || 0, patch.refreshAt);
  for (const k of ['refreshAtBy', 'cliAtBy', 'stuck', 'cliFailBy']) {
    out[k] = { ...latest[k], ...patch[k] };
    if (!k.endsWith('AtBy')) continue;
    for (const [id, at] of Object.entries(latest[k] ?? {})) if (at <= now && at > out[k][id]) out[k][id] = at;
  }
  if (patch.last) {
    out.last = { ...patch.last };
    for (const [id, m] of Object.entries(sameAccount(freshMemory(latest.last, now), accounts))) {
      if (!(checkedAtMs(patch.last[id]?.limits) >= checkedAtMs(m.limits))) out.last[id] = m;
    }
  }
  return out;
}

// ---------- ingatan angka terakhir (state.last) ----------

function isUsable(ul) {
  return isPlainObject(ul) && !ul.unavailable && Array.isArray(ul.windows) && ul.windows.length > 0;
}

// Buang ingatan yang terlalu tua (atau waktunya nggak masuk akal).
export function freshMemory(last, now = Date.now(), keepMs = KEEP_LIMITS_MS) {
  return Object.fromEntries(Object.entries(last ?? {})
    .filter(([, m]) => elapsedMs(now, checkedAtMs(m.limits)) < keepMs));
}

// Buang ingatan milik akun lain, supaya kuotanya nggak tertukar: akun provider itu diganti atau keluar di T3 (null).
// Akun undefined = nggak bisa dipastikan sekarang (lihat cachedAccount), ingatannya tetap dipakai.
export function sameAccount(last, accounts) {
  return Object.fromEntries(Object.entries(last ?? {})
    .filter(([id, m]) => accounts?.[id] === undefined || (m.acct ?? null) === accounts[id]));
}

// Provider yang cache-nya kosong, atau lebih tua dari angka terakhir (yang bisa datang dari Claude CLI selagi T3
// tertutup), memakai angka terakhir itu, lengkap dengan checkedAt aslinya.
export function restoreLimits(limits, last, providers = PROVIDERS) {
  const out = { ...limits };
  for (const { instanceId: id } of providers) {
    const m = last?.[id]?.limits;
    if (m && (!isUsable(out[id]) || checkedAtMs(m) > checkedAtMs(out[id]))) out[id] = m;
  }
  return out;
}

// Ingatan baru: angka terakhir tiap provider + reset credit terakhir yang pernah dilaporkan (credits, creditsAt).
export function rememberLimits(last, limits, providers = PROVIDERS, accounts = {}) {
  const out = { ...last };
  for (const p of providers) {
    const ul = limits[p.instanceId];
    if (!isUsable(ul)) continue;
    const prev = out[p.instanceId];
    const m = { driver: p.driver, name: p.name, limits: { checkedAt: ul.checkedAt, windows: ul.windows } };
    if (accounts[p.instanceId]) m.acct = accounts[p.instanceId];
    if (Number.isFinite(ul.resetCredits?.availableCount)) {
      m.credits = ul.resetCredits;
      m.creditsAt = checkedAtMs(ul);
    } else if (prev?.credits) {
      m.credits = prev.credits;
      m.creditsAt = prev.creditsAt;
    }
    out[p.instanceId] = m;
  }
  return out;
}

// T3 cuma menyertakan resetCredits di sebagian respons: isi dari ingatan selama belum tua dan belum kedaluwarsa.
export function restoreCredits(limits, last, providers = PROVIDERS, now = Date.now(), keepMs = KEEP_CREDITS_MS) {
  const out = { ...limits };
  for (const { instanceId: id } of providers) {
    const m = last?.[id];
    if (!isUsable(out[id]) || !m?.credits || Number.isFinite(out[id].resetCredits?.availableCount)) continue;
    const expires = Date.parse(m.credits.nextExpiresAt ?? '');
    if (elapsedMs(now, m.creditsAt) < keepMs && !(expires <= now)) {
      out[id] = { ...out[id], resetCredits: m.credits };
    }
  }
  return out;
}

export function readState(file = STATE_FILE, providers = PROVIDERS) {
  try {
    return normalizeState(JSON.parse(readFileSync(file, 'utf8')), providers);
  } catch {
    return normalizeState({}, providers);
  }
}

function writeState(state, file = STATE_FILE) {
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    mkdirSync(dirname(file), { recursive: true });
    // Nama tmp per proses: run manual bisa bersamaan dengan run Task Scheduler.
    writeFileSync(tmp, JSON.stringify(state));
    renameSync(tmp, file);
  } catch (err) {
    try { rmSync(tmp, { force: true }); } catch {}
    log(`gagal tulis state: ${describeError(err)}`);
  }
}

// Selisih waktu yang tahan jam sistem mundur: belum pernah (0/hilang) atau selisih negatif = sudah kedaluwarsa.
export function elapsedMs(now, then) {
  if (!Number.isFinite(then) || then <= 0) return Infinity;
  const d = now - then;
  return Number.isFinite(d) && d >= 0 ? d : Infinity;
}

// Jeda refresh setelah n kegagalan/refresh-tanpa-hasil beruntun: base, base, 2x, 4x, ... sampai max.
export function backoffMs(n, base = REFRESH_COOLDOWN_MS, max = REFRESH_MAX_COOLDOWN_MS) {
  const k = Math.max(0, Math.floor(Number(n) || 0) - 1);
  return Math.max(base, Math.min(max, base * 2 ** Math.min(k, 16)));
}

// Umur cache yang dianggap basi untuk provider ini. Refresh biasa sebelum jendela throttle T3 lewat cuma
// jadi no-op (dan tetap memakan issue/revoke token), jadi threshold-nya minimal throttle + margin. Karena
// checkedAt = saat probe terakhir mulai, ini sekaligus menjaga jarak antar-probe >= throttle T3.
export function staleAfterMs(p, maxAgeMs = MAX_CACHE_AGE_MS) {
  return p.throttleMs ? Math.max(maxAgeMs, p.throttleMs + THROTTLE_MARGIN_MS) : maxAgeMs;
}

// Umur angka sebelum CLI resmi ikut menolong. T3 sumber utama: selama terbuka, T3 diberi waktu dulu untuk refresh,
// termasuk menunggu jeda global setelah refresh provider lain (+ 1 menit karena pusher jalan tiap menit).
export function cliAfterMs(p, t3Closed) {
  return t3Closed ? CLI_INTERVAL_MS : Math.max(CLI_INTERVAL_MS, staleAfterMs(p) + REFRESH_COOLDOWN_MS + 60 * 1000);
}

// Provider mana yang perlu di-refresh sekarang: cache-nya basi, jeda global (sesudah kegagalan) dan jeda
// per provider (sesudah refresh yang nggak menggerakkan checkedAt) sudah lewat.
export function pickRefreshTargets(limits, state, now = Date.now(), { maxAgeMs = MAX_CACHE_AGE_MS, providers = PROVIDERS } = {}) {
  if (elapsedMs(now, state.refreshAt) < backoffMs(state.refreshFail)) return [];
  return providers.filter((p) => {
    const ck = checkedAtMs(limits[p.instanceId]);
    const stale = ck === 0 || !(now - ck <= staleAfterMs(p, maxAgeMs));
    return stale && elapsedMs(now, state.refreshAtBy?.[p.instanceId]) >= backoffMs(state.stuck?.[p.instanceId]);
  });
}

// Payload `server.refreshProviders` untuk satu provider. Default tanpa `fresh` (throttle T3 dihormati).
// Provider async yang sudah >= FRESH_ESCALATE_AFTER kali beruntun nggak menghasilkan probe walau dipanggil
// setelah jendela throttle (mis. cek kesehatan provider di T3 gagal sehingga probe usage nggak pernah
// dipanggil) diminta `fresh:true`: di T3 jalur ini langsung menjalankan probe usage. Jaraknya tetap >= throttle
// T3 karena pickRefreshTargets cuma memilih provider yang checkedAt-nya lebih tua dari staleAfterMs dan backoff
// tetap berlaku, jadi frekuensinya nggak melebihi interval probe T3 sendiri.
export function refreshRequest(p, state, { escalateAfter = FRESH_ESCALATE_AFTER } = {}) {
  const req = { instanceId: p.instanceId };
  if (p.asyncProbe && (Number(state.stuck?.[p.instanceId]) || 0) >= escalateAfter) req.fresh = true;
  return req;
}

// Probe async bisa selesai setelah run yang memintanya berhenti menunggu. Kalau checkedAt di cache sekarang
// sudah >= waktu percobaan refresh terakhir provider itu, probe-nya memang jalan: hitungan stuck di-nol-kan.
// Mengembalikan objek `state.stuck` yang sama kalau nggak ada yang berubah.
export function reconcileStuck(limits, state, providers = PROVIDERS) {
  const cur = state.stuck ?? {};
  let out = cur;
  for (const p of providers) {
    const n = Number(cur[p.instanceId]) || 0;
    const at = state.refreshAtBy?.[p.instanceId];
    if (n > 0 && Number.isFinite(at) && at > 0 && checkedAtMs(limits[p.instanceId]) >= at) {
      if (out === cur) out = { ...cur };
      out[p.instanceId] = 0;
    }
  }
  return out;
}

// Pakai data limit baru hanya kalau berisi angka dan nggak lebih tua dari yang sudah ada: hasil refresh yang
// gagal (unavailable / tanpa window) jangan menimpa cache yang masih berisi angka.
export function mergeUsable(limits, incoming, providers = PROVIDERS) {
  for (const p of providers) {
    const f = incoming?.[p.instanceId];
    if (isUsable(f) && checkedAtMs(f) >= checkedAtMs(limits[p.instanceId])) limits[p.instanceId] = f;
  }
  return limits;
}

// Baca ulang cache (`read()`) sampai checkedAt semua `ids` maju melewati `before`, atau waktu habis.
// Mengembalikan isi cache terakhir yang dibaca (bisa saja belum maju).
export async function waitForCacheAdvance(ids, before, {
  read, timeoutMs = ASYNC_PROBE_WAIT_MS, intervalMs = ASYNC_PROBE_POLL_MS,
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)), now = Date.now,
} = {}) {
  const deadline = now() + timeoutMs;
  let latest = {};
  for (;;) {
    await sleep(intervalMs);
    latest = read();
    if (ids.every((id) => checkedAtMs(latest[id]) > (before[id] ?? 0))) return latest;
    if (now() + intervalMs > deadline) return latest;
  }
}

// Coba ulang `doFetch` kalau gagal di level jaringan (fetch menolak: DNS, timeout, koneksi putus).
// Respons HTTP apa pun (termasuk 5xx) dikembalikan apa adanya.
export async function fetchWithRetry(doFetch, { retries = 1, delayMs = 3000, canRetry = () => true, onRetry, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await doFetch();
    } catch (err) {
      if (attempt >= retries || !canRetry()) throw err;
      onRetry?.(err);
      await sleep(delayMs);
    }
  }
}

//! Isi snapshot tanpa waktu cek (t, k): dipakai untuk mendeteksi angka yang berubah.
// Waktu reset dibulatkan ke DEDUPE_RESET_BUCKET_SEC supaya jitter detik di `resetsAt` nggak dianggap perubahan;
// snapshot yang dikirim sendiri nggak diubah.
export function contentKey(snap, bucketSec = DEDUPE_RESET_BUCKET_SEC) {
  const bucket = (v) => (Number.isFinite(v) && v > 0 ? Math.round(v / bucketSec) * bucketSec : v);
  const pair = (a) => (Array.isArray(a) ? [a[0], bucket(a[1]), ...a.slice(2)] : a);
  const norm = (prov) => {
    if (!prov || typeof prov !== 'object') return prov;
    const out = { ...prov };
    delete out.k;
    if ('s' in out) out.s = pair(out.s);
    if ('w' in out) out.w = pair(out.w);
    if ('x' in out) out.x = bucket(out.x);
    return out;
  };
  // `q` (T3 tertutup) cuma penjelas untuk angka yang lama: cukup ikut kiriman berikutnya.
  const { t, q, ...rest } = snap; // eslint-disable-line no-unused-vars
  for (const key of Object.keys(rest)) {
    rest[key] = Array.isArray(rest[key]) ? rest[key].map(norm) : norm(rest[key]);
  }
  return JSON.stringify(rest);
}

// ---------- baca data ----------

function readCaches(providers = PROVIDERS) {
  const out = {};
  for (const p of providers) {
    const file = join(T3_HOME, 'caches', `${p.instanceId}.json`);
    try {
      out[p.instanceId] = JSON.parse(readFileSync(file, 'utf8')).usageLimits ?? null;
    } catch {
      out[p.instanceId] = null;
    }
  }
  return out;
}

// T3 nggak jalan (atau belum siap menerima koneksi): kondisi idle yang normal, bukan error refresh.
export class T3ClosedError extends Error {
  constructor(message) {
    super(message);
    this.name = 'T3ClosedError';
  }
}

// Cek TCP loopback murah (tanpa spawn CLI) supaya T3 yang tertutup nggak memicu `t3 auth session issue`.
export function canConnect(origin, timeoutMs = 2000) {
  return new Promise((resolveConnect) => {
    let u;
    try { u = new URL(origin); } catch { resolveConnect(false); return; }
    const sock = netConnect({ host: u.hostname, port: Number(u.port) || 80 });
    const done = (ok) => { sock.destroy(); resolveConnect(ok); };
    sock.setTimeout(timeoutMs, () => done(false));
    sock.once('connect', () => done(true));
    sock.once('error', () => done(false));
  });
}

async function findT3Origin() {
  if (SIMULATE_T3_CLOSED) throw new T3ClosedError('T3 dianggap tertutup (simulasi)');
  let raw;
  try {
    raw = readFileSync(join(T3_HOME, 'userdata', 'server-runtime.json'), 'utf8');
  } catch (err) {
    if (err?.code === 'ENOENT') throw new T3ClosedError('server-runtime.json nggak ada (T3 tertutup)');
    throw err;
  }
  let origin;
  try { origin = JSON.parse(raw).origin; } catch { throw new Error('server-runtime.json rusak'); }
  if (typeof origin !== 'string' || !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin)) {
    throw new Error('origin T3 bukan loopback, batal demi aman');
  }
  if (!existsSync(T3_CLI)) throw new Error(`t3 CLI nggak ketemu di ${T3_CLI}`);
  if (!(await canConnect(origin))) throw new T3ClosedError('T3 nggak menjawab di origin-nya (tertutup)');
  return origin;
}

// Refresh limit per provider (`instanceId`): server T3 hanya menjalankan refresh limit provider itu, nggak ikut
// me-refresh status semua provider (dicek di bundle server T3 terpasang: limitsOnly + instanceId).
// `requests` = [{instanceId, fresh?}] dari refreshRequest(). Kalau server menolak payload itu, jatuh ke refresh
// limit global satu kali. Untuk Antigravity RPC ini kembali sebelum probe-nya selesai (lihat waitForCacheAdvance).
// `timing` (opsional) diisi bertahap: issueMs (CLI `t3 auth session issue`), rpcMs (konek WebSocket +
// refresh + getConfig), revokeMs (CLI revoke); bagian yang sudah selesai tetap terisi walau langkah
// berikutnya gagal, jadi events.jsonl menunjukkan bagian mana yang lambat. Isinya cuma angka ms.
async function refreshViaT3(origin, requests, timing = {}) {
  let issued;
  const issueStart = Date.now();
  try {
    issued = JSON.parse(await t3(['auth', 'session', 'issue', '--scope', 'orchestration:read',
      '--ttl', '5m', '--label', 't3-gauge-pusher', '--json'], T3_CLI_ISSUE_TIMEOUT_MS));
  } catch {
    timing.issueMs = Date.now() - issueStart;
    // Pesan asli bisa memuat potongan output CLI (berisi token), jadi diganti pesan generik.
    throw new Error('t3 auth session issue gagal atau outputnya bukan JSON');
  }
  timing.issueMs = Date.now() - issueStart;
  const token = issued?.token;
  const sessionId = issued?.sessionId;
  if (typeof token !== 'string' || !token || typeof sessionId !== 'string' || !sessionId) {
    throw new Error('output t3 auth session issue nggak berisi token/sessionId');
  }
  SECRETS.add(token);
  const rpcStart = Date.now();
  try {
    const rpc = await openRpc(`${origin.replace(/^http/, 'ws')}/ws?orchestrationProtocol=2`, token);
    try {
      // Total terburuk ~140 dtk (CLI issue 40 + revoke 25, connect 10, refresh 2x20, config 25): di bawah batas task 3 menit.
      try {
        for (const { instanceId, fresh } of requests) {
          await rpc.call('server.refreshProviders', { limitsOnly: true, instanceId, ...(fresh ? { fresh: true } : {}) }, 20000);
        }
      } catch (err) {
        if (!/^RPC gagal/.test(err?.message ?? '')) throw err;
        await rpc.call('server.refreshProviders', { limitsOnly: true }, 20000);
      }
      const config = await rpc.call('server.getConfig', {}, 25000);
      const result = {};
      for (const prov of config.providers ?? []) result[prov.instanceId] = prov.usageLimits ?? null;
      return result;
    } finally {
      rpc.close();
    }
  } finally {
    timing.rpcMs = Date.now() - rpcStart;
    const revokeStart = Date.now();
    try {
      await t3(['auth', 'session', 'revoke', sessionId], T3_CLI_REVOKE_TIMEOUT_MS);
    } catch (err) {
      log(`peringatan: revoke sesi gagal (sesi tetap kedaluwarsa sendiri dalam 5 menit)`);
    }
    timing.revokeMs = Date.now() - revokeStart;
  }
}

async function t3(cliArgs, timeoutMs = T3_CLI_ISSUE_TIMEOUT_MS) {
  // Output CLI bisa berisi token, jadi jangan pernah di-log.
  const { stdout } = await execFileP('cmd.exe', ['/d', '/s', '/c', T3_CLI, ...cliArgs], {
    windowsHide: true, timeout: timeoutMs, maxBuffer: 1 << 20,
  });
  return stdout;
}

// `WS` bisa diganti (tes) dengan kelas WebSocket palsu.
export function openRpc(url, token, connectTimeoutMs = 10000, WS = WebSocket) {
  return new Promise((resolveOpen, rejectOpen) => {
    const ws = new WS(url, { headers: { Authorization: `Bearer ${token}` } });
    ws.binaryType = 'arraybuffer';
    const OPEN = WS.OPEN ?? 1;
    const pending = new Map();
    let nextId = 0;
    let opened = false;
    let closed = false;
    const rejectAll = (message) => {
      for (const { rej, timer } of pending.values()) { clearTimeout(timer); rej(new Error(message)); }
      pending.clear();
    };
    const connectTimer = setTimeout(() => {
      try { ws.close(); } catch {}
      rejectOpen(new Error('timeout konek WebSocket T3'));
    }, connectTimeoutMs);
    ws.onmessage = (ev) => {
      const text = typeof ev.data === 'string' ? ev.data : Buffer.from(ev.data).toString('utf8');
      for (const line of text.split('\n')) {
        if (!line) continue;
        let msg;
        try { msg = JSON.parse(line); } catch { continue; }
        if (msg._tag === 'Ping') {
          try { ws.send(JSON.stringify({ _tag: 'Pong' }) + '\n'); } catch { /* socket sedang menutup */ }
          continue;
        }
        if (msg._tag !== 'Exit' || !pending.has(msg.requestId)) continue;
        const { res, rej, timer } = pending.get(msg.requestId);
        pending.delete(msg.requestId);
        clearTimeout(timer);
        if (msg.exit?._tag === 'Success') res(msg.exit.value);
        else rej(new Error(`RPC gagal: ${JSON.stringify(msg.exit?.cause ?? msg.exit).slice(0, 300)}`));
      }
    };
    ws.onerror = () => {
      if (!opened) { clearTimeout(connectTimer); rejectOpen(new Error('koneksi WebSocket ke T3 gagal')); }
      else rejectAll('error di socket T3');
    };
    ws.onclose = () => {
      closed = true;
      if (!opened) { clearTimeout(connectTimer); rejectOpen(new Error('socket T3 tertutup sebelum terbuka')); }
      rejectAll('socket T3 tertutup');
    };
    ws.onopen = () => {
      opened = true;
      clearTimeout(connectTimer);
      resolveOpen({
        call(tag, payload, timeoutMs) {
          return new Promise((res, rej) => {
            // send() ke socket yang sudah CLOSING/CLOSED nggak melempar apa-apa, jadi tanpa cek ini
            // panggilan menggantung sampai timeout.
            if (closed || ws.readyState !== OPEN) {
              rej(new Error('socket T3 tertutup'));
              return;
            }
            const id = String(nextId++);
            const timer = setTimeout(() => { pending.delete(id); rej(new Error(`timeout ${tag}`)); }, timeoutMs);
            pending.set(id, { res, rej, timer });
            try {
              ws.send(JSON.stringify({ _tag: 'Request', id, tag, payload, headers: [] }) + '\n');
            } catch {
              clearTimeout(timer);
              pending.delete(id);
              rej(new Error(`gagal kirim ${tag}`));
            }
          });
        },
        close() { try { ws.close(); } catch {} },
      });
    };
  });
}

// ---------- ringkas ----------

// Format snapshot (semua waktu = detik Unix UTC):
// { v:1, t:<waktu cek T3 terbaru di antara provider; = waktu buat kalau nggak ada>,
//   c:{k:<dicek>, s:[pct,reset], w:[pct,reset], r:<reset credit>, x:<kedaluwarsa credit berikutnya>},
//   g:{k, s:[pct,reset], w:[pct,reset], o:[pct 3p sesi, pct 3p mingguan]},
//   q:1 (cuma ada kalau T3 tertutup saat snapshot dibuat; jam memakainya untuk menjelaskan angka yang lama),
//   p:[{i:<instanceId>, d:'c'|'g'|'x'|'o', n:<displayName>, k, s, w, r?, x?, o?}, ...] }
// reset = 0 kalau T3 nggak kasih waktunya; c/g = null kalau datanya nggak ada. `p` disertakan saat
// providers memakai skema multi-provider (`family`/`name` dari discoverProviders).
export function buildSnapshot(limits, now = Date.now(), providers = PROVIDERS) {
  const newest = Math.max(0, ...providers.map((p) => checkedAtMs(limits[p.instanceId])));
  const snap = { v: 1, t: sec(newest || now), c: null, g: null };
  const multi = providers.some((p) => typeof p.family === 'string' && p.family);
  const list = [];
  let shown = 0; // waktu cek terbaru di antara provider yang benar-benar tampil
  for (const p of providers) {
    const ul = limits[p.instanceId];
    if (!ul || ul.unavailable || !Array.isArray(ul.windows) || ul.windows.length === 0) {
      if (p.key) snap[p.key] = null;
      continue;
    }
    const entry = { k: sec(Date.parse(ul.checkedAt) || 0), s: winSession(ul, p), w: winWeekly(ul, p) };
    // Cuma punya window lain (mis. budget API berbayar): nggak ada kuota 5 jam/mingguan untuk ditampilkan, jadi
    // jangan jadi halaman kosong di jam. Akun berkuota yang cek terakhirnya gagal nggak lewat sini: angkanya
    // sudah diisi lagi dari ingatan (restoreLimits) sebelum snapshot dibuat.
    if (!hasQuota(entry)) {
      if (p.key) snap[p.key] = null;
      continue;
    }
    if (p.extra) {
      const es = findWin(ul, p.extra.session);
      const ew = findWin(ul, p.extra.weekly);
      if (es || ew) entry.o = [pct(es), pct(ew)];
    }
    const rc = ul.resetCredits?.availableCount;
    if (Number.isFinite(rc)) entry.r = rc;
    const rx = Date.parse(ul.resetCredits?.nextExpiresAt ?? '');
    if (Number.isFinite(rc) && rc > 0 && Number.isFinite(rx)) entry.x = sec(rx);
    shown = Math.max(shown, entry.k);
    if (p.key) snap[p.key] = entry;
    if (multi) {
      list.push({
        i: p.instanceId,
        d: p.family || familyOf(p.driver),
        n: sanitizeName(p.name, p.instanceId),
        ...entry,
      });
    }
  }
  if (shown > 0) snap.t = shown;
  if (multi && list.length > 0) snap.p = list;
  return snap;
}

function hasQuota(entry) { return (entry.s?.[0] ?? -1) >= 0 || (entry.w?.[0] ?? -1) >= 0; }

// Baris history.jsonl: waktu catat (`ts`) + isi snapshot apa adanya (t, c, g, dan p kalau ada).
// Provider legacy yang datanya nggak ada tetap ditulis null supaya analisis tahu bedanya dengan 0%.
export function historyRecord(snap, ts, providers = PROVIDERS) {
  const rec = { ts, t: snap.t, c: snap.c ?? null, g: snap.g ?? null };
  for (const p of providers) {
    if (p.key) rec[p.key] = snap[p.key] ?? null;
  }
  if (Array.isArray(snap.p) && snap.p.length > 0) rec.p = snap.p;
  return rec;
}

function findWin(ul, id) { return id ? (ul.windows.find((w) => w.id === id) ?? null) : null; }
function isThirdPartyWin(w) { return typeof w?.id === 'string' && w.id.startsWith('3p-'); }
function findSessionWin(ul, p) {
  return findWin(ul, p.session)
    ?? ul.windows.find((w) => w?.kind === 'session' && !isThirdPartyWin(w))
    ?? ul.windows.find((w) => !isThirdPartyWin(w) && Number.isFinite(w?.windowDurationMins) && w.windowDurationMins > 0 && w.windowDurationMins <= 360)
    ?? null;
}
function findWeeklyWin(ul, p) {
  return findWin(ul, p.weekly)
    ?? ul.windows.find((w) => w?.kind === 'weekly' && !isThirdPartyWin(w))
    ?? ul.windows.find((w) => !isThirdPartyWin(w) && Number.isFinite(w?.windowDurationMins) && w.windowDurationMins >= 1440)
    ?? null;
}
// Persen terpakai dibulatkan, tapi 0 dan 100 hanya untuk nilai yang memang tepat 0/100: jam menampilkan
// sisa (100 - pct), jadi 99,6% terpakai harus tetap terbaca "1% left", bukan "0% left" padahal masih bisa
// dipakai (Antigravity memberi persen pecahan).
export function pct(w) {
  if (!w || !Number.isFinite(w.usedPercent)) return -1;
  const v = w.usedPercent;
  if (v <= 0) return 0;
  if (v >= 100) return 100;
  return Math.min(99, Math.max(1, Math.round(v)));
}
function fmtWin(w) {
  if (!w) return null;
  return [pct(w), w.resetsAt ? sec(Date.parse(w.resetsAt) || 0) : 0];
}
function winSession(ul, p) { return fmtWin(findSessionWin(ul, p)); }
function winWeekly(ul, p) { return fmtWin(findWeeklyWin(ul, p)); }

// ---------- util ----------

function checkedAtMs(ul) { return ul?.checkedAt ? Date.parse(ul.checkedAt) || 0 : 0; }
function sec(ms) { return Math.floor(ms / 1000); }
function fmtAge(ms) { return Number.isFinite(ms) ? `${Math.round(ms / 1000)} dtk` : 'tak diketahui'; }
function log(msg) {
  const line = `[${new Date().toISOString()}] ${msg}`;
  if (!LOG_FILE) {
    console.log(line);
    return;
  }
  try {
    mkdirSync(dirname(LOG_FILE), { recursive: true });
    try {
      if (existsSync(LOG_FILE) && statSync(LOG_FILE).size > LOG_MAX_BYTES) renameSync(LOG_FILE, `${LOG_FILE}.1`);
    } catch {
      // File log sedang dibuka program lain (Windows mengunci rename): rotasi dicoba lagi run berikutnya.
    }
    appendFileSync(LOG_FILE, line + '\n');
  } catch {
    console.log(line);
  }
}
function debug(msg) { if (VERBOSE) log(msg); }

// Pesan error + penyebabnya: `fetch failed` dari undici menyembunyikan alasan aslinya (ENOTFOUND, ECONNRESET, ...)
// di `err.cause`. Hasil selalu lewat redact().
export function describeError(err) {
  const base = String(err?.message ?? err);
  const c = err?.cause;
  let cause;
  if (c && typeof c === 'object') cause = c.code || c.message || c.errors?.[0]?.code || c.errors?.[0]?.message;
  else if (typeof c === 'string') cause = c;
  const text = cause && !base.includes(String(cause)) ? `${base} (${cause})` : base;
  return redact(text);
}

export function redact(s, extraSecrets) {
  let out = String(s);
  for (const secret of SECRETS) out = out.split(secret).join('[REDACTED]');
  if (extraSecrets) {
    for (const secret of extraSecrets) {
      if (typeof secret === 'string' && secret.length >= 4) {
        out = out.split(secret).join('[REDACTED]');
      }
    }
  }
  return out
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]')
    .replace(/Basic\s+[A-Za-z0-9._~+/=-]+/gi, 'Basic [REDACTED]')
    .replace(/([?&](?:t|token|key)=)[^&\s#"]+/gi, '$1[REDACTED]')
    .replace(/(x-read-token["']?\s*[:=]\s*["']?)[^"'\s,&}]+/gi, '$1[REDACTED]')
    .replace(/("?(?:token|secret|authorization|api[_-]?key|password)"?\s*[:=]\s*"?)[^"\s,&}]+/gi, '$1[REDACTED]');
}

export function formatEvent(input, extraSecrets) {
  const rawErr = input?.err == null || input.err === '' ? null : String(input.err);
  const home = homedir();
  const cleanErr = rawErr === null
    ? null
    : redact(rawErr, extraSecrets)
      .split(home).join('~')
      .replace(/[\r\n]+/g, ' ').trim().slice(0, ERR_MAX_LEN);
  return {
    ts: Number.isFinite(input?.ts) ? Math.floor(input.ts) : sec(Date.now()),
    action: typeof input?.action === 'string' && input.action ? input.action : 'error',
    cacheAgeSec: Number.isFinite(input?.cacheAgeSec) ? Math.max(0, Math.round(input.cacheAgeSec)) : null,
    refreshed: Boolean(input?.refreshed),
    refreshOk: typeof input?.refreshOk === 'boolean' ? input.refreshOk : null,
    // Alasan refresh dilewati tanpa jadi error: 't3-closed' (T3 tertutup / belum menjawab).
    refreshSkip: input?.refreshSkip === 't3-closed' ? 't3-closed' : null,
    refreshMs: Number.isFinite(input?.refreshMs) ? Math.max(0, Math.round(input.refreshMs)) : null,
    // Rincian refresh: CLI issue token, WebSocket RPC (konek + refresh + getConfig), CLI revoke.
    issueMs: msOrNull(input?.issueMs),
    rpcMs: msOrNull(input?.rpcMs),
    revokeMs: msOrNull(input?.revokeMs),
    // Umur cache per provider (detik) di awal run, sebelum refresh; null = cache kosong/rusak.
    cacheAgeBy: cacheAgeByOrNull(input?.cacheAgeBy),
    // Provider yang diminta refresh di run ini (key snapshot), apakah ada yang memakai `fresh:true`, dan lama
    // menunggu probe async (ms) setelah RPC.
    targets: Array.isArray(input?.targets) ? input.targets.filter((k) => k === 'c' || k === 'g' || k === 'x' || k === 'o') : null,
    fresh: typeof input?.fresh === 'boolean' ? input.fresh : null,
    waitMs: msOrNull(input?.waitMs),
    // Sumber cadangan Claude Code CLI: null = nggak dipakai di run ini.
    cli: input?.cli === 'ok' || input?.cli === 'error' ? input.cli : null,
    cliMs: msOrNull(input?.cliMs),
    // Sama untuk `agy usage` (akun Antigravity yang sudah login lewat login.mjs).
    agy: input?.agy === 'ok' || input?.agy === 'error' ? input.agy : null,
    agyMs: msOrNull(input?.agyMs),
    putMs: Number.isFinite(input?.putMs) ? Math.max(0, Math.round(input.putMs)) : null,
    httpStatus: Number.isFinite(input?.httpStatus) ? Math.trunc(input.httpStatus) : null,
    bytes: Number.isFinite(input?.bytes) ? Math.max(0, Math.trunc(input.bytes)) : null,
    err: cleanErr,
  };
}

function msOrNull(v) { return Number.isFinite(v) ? Math.max(0, Math.round(v)) : null; }

function cacheAgeByOrNull(v) {
  if (!isPlainObject(v)) return null;
  const out = {};
  for (const p of PROVIDERS) out[p.key] = Number.isFinite(v[p.key]) ? Math.max(0, Math.round(v[p.key])) : null;
  return out;
}

export function updateStats(prev, event, { putFailed = false } = {}) {
  const s = {
    runs: Number(prev?.runs) || 0,
    sent: Number(prev?.sent) || 0,
    heartbeat: Number(prev?.heartbeat) || 0,
    skipped: Number(prev?.skipped) || 0,
    refreshOk: Number(prev?.refreshOk) || 0,
    refreshErr: Number(prev?.refreshErr) || 0,
    t3Closed: Number(prev?.t3Closed) || 0,
    putErr: Number(prev?.putErr) || 0,
    lastErr: typeof prev?.lastErr === 'string' ? prev.lastErr : null,
    lastErrAt: Number.isFinite(prev?.lastErrAt) ? prev.lastErrAt : null,
  };
  s.runs += 1;
  if (event?.action === 'sent') s.sent += 1;
  else if (event?.action === 'heartbeat') s.heartbeat += 1;
  else if (event?.action === 'skipped') s.skipped += 1;
  if (event?.refreshed) {
    if (event.refreshOk === true) s.refreshOk += 1;
    else if (event.refreshOk === false) s.refreshErr += 1;
  }
  if (event?.refreshSkip === 't3-closed') s.t3Closed += 1;
  if (putFailed) s.putErr += 1;
  if (event?.err) {
    s.lastErr = event.err;
    s.lastErrAt = Number.isFinite(event.ts) ? event.ts : sec(Date.now());
  }
  return s;
}

export function appendJsonl(file, obj, maxBytes = LOG_MAX_BYTES) {
  if (!file) return false;
  try {
    mkdirSync(dirname(file), { recursive: true });
    try {
      if (existsSync(file) && statSync(file).size > maxBytes) renameSync(file, `${file}.1`);
    } catch {
      // File sedang dibuka proses lain (Windows mengunci rename): rotasi dicoba lagi run berikutnya.
    }
    appendFileSync(file, JSON.stringify(obj) + '\n');
    return true;
  } catch {
    return false;
  }
}

function loadDotEnv(file) {
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
}

// Cuma jalan kalau dieksekusi langsung (bukan di-import untuk tes), supaya import nggak memicu PUT.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    log(`gagal: ${describeError(err)}`);
    process.exitCode = 1;
  });
}
