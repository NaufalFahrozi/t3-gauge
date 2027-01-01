#!/usr/bin/env node
// Build app Connect IQ untuk fr165.
//
// App yang di-sideload nggak punya halaman setelan di Garmin Connect, jadi URL endpoint dan
// READ_TOKEN harus ikut dikompilasi. Supaya nggak masuk repo publik, nilainya dibaca dari
// watch/.env (di-gitignore) dan ditulis ke watch/source-local/Config.mc (di-gitignore) lalu dipakai
// lewat watch/local.jungle (di-gitignore). Konstanta (bukan Properties) dipakai karena nilai
// Properties dari instalasi lama bisa tetap tersimpan setelah app di-update. Tanpa watch/.env, build memakai default aman
// (server lokal simulator, tanpa token).
//
//   node watch/build.mjs            # build watch/bin/T3Gauge.prg
//   node watch/build.mjs --run      # build lalu jalankan di simulator (simulator harus sudah terbuka)
//   node watch/build.mjs --profile  # build dengan profiling (-k): jam asli menulis GARMIN/APPS/LOGS/T3GAUGE.PRF
//   node watch/build.mjs --test     # build dengan unit test (--unit-test) ke bin/T3Gauge-test.prg (dipakai watch/test.mjs)
//   node watch/build.mjs --caliber  # build watch face Caliber (caliber/) ke bin/T3GaugeCaliber.prg (alias: --face)
//   node watch/build.mjs --halo     # build watch face Halo (halo/) ke bin/T3GaugeHalo.prg (alias: --hairline)
//   node watch/build.mjs --caliber --sample <state> [--clock HHMM] [--run]
//                                   # watch face berisi data contoh simulator ke bin/T3GaugeCaliber-sample.prg
//                                   # (nggak pernah menimpa T3GaugeCaliber.prg rilis; --halo sama, ke
//                                   # bin/T3GaugeHalo-sample.prg). --clock mematok jam contoh.
//
// Env (atau isi watch/.env):
//   SNAPSHOT_URL   https://<endpoint>/api/usage
//   READ_TOKEN     token baca endpoint
//   CIQ_DEV_KEY    path developer key .der (WAJIB, simpan di luar repo)
//   NOTIFY         0 = matikan notifikasi secara default (default nyala; threshold 20/10/5% left bisa diubah di menu jam)
//   CIQ_SDK        folder SDK (default: SDK aktif dari %APPDATA%\Garmin\ConnectIQ\current-sdk.cfg)
//   CIQ_DEVICE     default fr165

import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
// Watch face: folder proyek + nama PRG. Keduanya memakai face-shared/ + shared/ dan data contoh yang sama.
export const FACES = {
  caliber: { dir: 'caliber', prg: 'T3GaugeCaliber' },
  halo: { dir: 'halo', prg: 'T3GaugeHalo' },
};
// Data contoh watch face (angka karangan, persen TERPAKAI seperti snapshot; waktu relatif saat build).
// [ageMin, c5u, c5rMin, c7u, c7rMin, g5u, g5rMin, g7u, g7rMin, hr, batt, jam HHMM, detik (-1 = tanpa jarum detik)]
// ageMin = umur dua provider, atau [umur Claude, umur Gemini] (payload v2 membawa waktu cek per provider).
// Jam dipatok supaya screenshot sama dengan mockup dan menguji jarum yang menimpa angka/bar/gelombang.
export const SAMPLES = {
  normal: [0, 42, 134, 63, 4620, 12, 270, 5, 8640, 62, 78, 1009, 36],
  low: [0, 90, 72, 70, 2900, 50, 200, 40, 5000, 148, 17, 1427, -1],
  spent: [0, 100, 47, 70, 2900, 78, 96, 76, 5000, 96, 64, 1437, -1],
  weekly: [0, 12, 200, 94, 1400, 100, 40, 80, 3000, 96, 100, 1201, -1],
  stale: [45, 42, 134, 63, 4620, 12, 270, 5, 8640, 60, 76, 630, -1],
  gstale: [[0, 45], 42, 134, 63, 4620, 12, 270, 5, 8640, 62, 78, 1009, -1],
  est: [0, 42, -10, 63, 4620, -1, 0, -1, 0, -1, 7, 2000, -1],
  codex: [0, 42, 134, 63, 4620, 12, 270, 5, 8640, 62, 78, 1009, 36, [0, 'CLAU', 2, 'CODX']],
  other: [0, 42, 134, 63, 4620, 12, 270, 5, 8640, 62, 78, 1009, 36, [2, 'CODX', 3, 'OPEN']],
  same: [0, 42, 134, 63, 4620, 12, 270, 5, 8640, 62, 78, 1009, 36, [1, 'MAIN', 1, 'ULTR']],
  samew: [0, 12, 200, 94, 1400, 42, 270, 95, 3000, 62, 78, 820, -1, [1, 'MAIN', 1, 'ULTR']],
  // Mingguan kiri habis (5 jam 100% tapi nggak bisa dipakai), kanan cuma punya limit mingguan: payload dari
  // Quota.encodeSlots sudah mengisi bidang 5 jam dengan limit mingguan.
  blocked: [0, 100, 3180, 100, 3180, 57, 5760, 57, 5760, 62, 78, 1009, -1, [1, 'MAIN', 1, 'ULTR']],
  blockedmix: [0, 42, 134, 63, 4620, 100, 3180, 100, 3180, 62, 78, 1009, -1],
  empty: null,
};
const MAIN = process.argv[1] && fileURLToPath(import.meta.url).toLowerCase() === resolve(process.argv[1]).toLowerCase();
if (MAIN) main();

function main() {
  if (process.argv.includes('--help') || process.argv.includes('-h')) {
    console.log('Pakai: node watch/build.mjs [--caliber|--halo [--sample <state> [--clock HHMM]]] [--run] [--profile] [--test]');
    console.log('  --run       Setelah build, luncurkan T3Gauge.prg ke Connect IQ simulator');
    console.log('  --profile   Build dengan profiling (monkeyc -k); di jam asli menghasilkan GARMIN/APPS/LOGS/T3GAUGE.PRF');
    console.log('              (tarik pakai node watch/logs.mjs, buka di simulator: File > View Profiler > Load)');
    console.log('  --test      Build dengan unit test (monkeyc --unit-test) ke bin/T3Gauge-test.prg; jalankan lewat node watch/test.mjs');
    console.log('  --caliber   Build watch face Caliber (folder caliber/) ke bin/T3GaugeCaliber.prg (alias: --face)');
    console.log('  --halo      Build watch face Halo (folder halo/) ke bin/T3GaugeHalo.prg (alias: --hairline)');
    console.log(`  --sample S  (dengan --caliber/--halo) data contoh untuk simulator ke bin/<prg>-sample.prg: ${Object.keys(SAMPLES).join(', ')}`);
    console.log('  --clock HHMM (dengan --sample) patok jam contoh, misalnya 1111 atau 0000');
    console.log('Env (atau isi watch/.env): SNAPSHOT_URL, READ_TOKEN, CIQ_DEV_KEY, NOTIFY, CIQ_SDK, CIQ_DEVICE');
    process.exit(0);
  }
  loadDotEnv(join(HERE, '.env'));

  const device = process.env.CIQ_DEVICE || 'fr165';
  const sdk = process.env.CIQ_SDK || readCurrentSdk();
  const key = process.env.CIQ_DEV_KEY;
  if (!sdk || !existsSync(sdk)) fail('SDK Connect IQ nggak ketemu; set CIQ_SDK.');
  if (!key || !existsSync(key)) fail('Developer key nggak ketemu; set CIQ_DEV_KEY ke file .der (di luar repo).');

  if (['--caliber', '--face', '--halo', '--hairline'].some((f) => process.argv.includes(f))) buildFace(sdk, key, device);
  if (process.argv.includes('--sample')) fail('--sample cuma berlaku dengan --caliber atau --halo.');

  const url = process.env.SNAPSHOT_URL || '';
  const token = process.env.READ_TOKEN || '';
  const localDir = join(HERE, 'source-local');
  const localJungle = join(HERE, 'local.jungle');
  const jungles = [join(HERE, 'monkey.jungle')];

  // Config lokal dibuat kalau ada URL, token, atau NOTIFY=0; tanpa URL dipakai server lokal simulator.
  if (url || token || process.env.NOTIFY === '0') {
    if (url && !/^https:\/\//i.test(url) && !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//i.test(url)) {
      fail('SNAPSHOT_URL harus https:// (jam asli menolak http, kode -1001).');
    }
    mkdirSync(localDir, { recursive: true });
    writeFileSync(join(localDir, 'Config.mc'),
      '// DIBUAT OTOMATIS oleh watch/build.mjs dari watch/.env. Jangan commit.\n' +
      'import Toybox.Lang;\n\n(:background :glance)\nmodule Config {\n' +
      `    const SNAPSHOT_URL = ${mcString(url || 'http://127.0.0.1:8787/api/usage')};\n` +
      `    const READ_TOKEN = ${mcString(token)};\n` +
      `    const NOTIFY = ${process.env.NOTIFY === '0' ? 'false' : 'true'};\n` +
      '}\n');
    writeFileSync(localJungle, '# DIBUAT OTOMATIS oleh build.mjs. Jangan commit.\nbase.sourcePath = source;source-local;../shared\n');
    jungles.push(localJungle);
    console.log(`config lokal: URL ${url ? maskUrl(url) : 'server lokal simulator'}, token ${token ? 'ada' : 'kosong'}, notifikasi ${process.env.NOTIFY === '0' ? 'mati' : 'nyala'}`);
  } else {
    rmSync(localDir, { recursive: true, force: true });
    rmSync(localJungle, { force: true });
    console.log('config default: server lokal simulator, tanpa token');
  }

  const unitTest = process.argv.includes('--test');
  const out = join(HERE, 'bin', unitTest ? 'T3Gauge-test.prg' : 'T3Gauge.prg');
  mkdirSync(dirname(out), { recursive: true });
  const profile = process.argv.includes('--profile');
  execFileSync('cmd.exe', ['/d', '/c', join(sdk, 'bin', 'monkeyc.bat'),
    '-d', device, '-f', jungles.join(';'), '-o', out, '-y', key, '-w', '-l', '2', ...(profile ? ['-k'] : []), ...(unitTest ? ['--unit-test'] : [])], { stdio: 'inherit' });
  if (profile) console.log('build profiling (-k): pasang ke jam, jalankan app, lalu tarik T3GAUGE.PRF pakai node watch/logs.mjs');

  if (process.argv.includes('--run')) {
    spawn('cmd.exe', ['/d', '/c', join(sdk, 'bin', 'monkeydo.bat'), out, device], { stdio: 'ignore', detached: true }).unref();
    console.log(`dijalankan di simulator (${device})`);
  }
}

//! Opsi build watch face dari argv: { target, state, clock, out, unit } atau { error }. target = kunci FACES
//! (--caliber / --face = Caliber, --halo / --hairline = Halo). state null = rilis. Nilai --sample dicek dari posisinya (bukan
//! dari isinya), jadi "--sample" tanpa nilai yang valid gagal, bukan diam-diam jadi build rilis. Build sample
//! selalu ke file terpisah supaya PRG rilis nggak berisi data contoh. clock = HHMM dari --clock (-1 = jam sampel).
export function faceOptions(argv) {
  const isCaliber = argv.includes('--caliber') || argv.includes('--face');
  const isHalo = argv.includes('--halo') || argv.includes('--hairline');
  if (isCaliber && isHalo) return { error: 'Pilih salah satu: --caliber atau --halo' };
  const target = isHalo ? 'halo' : 'caliber';
  const unit = argv.includes('--test');
  const si = argv.indexOf('--sample');
  let state = null;
  if (si >= 0) {
    state = argv[si + 1];
    if (!state || !Object.hasOwn(SAMPLES, state)) {
      return { error: `--sample butuh salah satu: ${Object.keys(SAMPLES).join(', ')}` };
    }
    if (unit) return { error: '--sample nggak bisa digabung dengan --test' };
  }
  let clock = -1;
  const ci = argv.indexOf('--clock');
  if (ci >= 0) {
    const v = argv[ci + 1] || '';
    const m = /^([01]\d|2[0-3])([0-5]\d)$/.exec(v);
    if (!m) return { error: '--clock butuh jam HHMM 24 jam, misalnya 1111 atau 0905' };
    if (!state) return { error: '--clock cuma berlaku dengan --sample' };
    clock = Number(m[1]) * 100 + Number(m[2]);
  }
  const prg = FACES[target].prg;
  const out = unit ? `${prg}-test.prg` : (state ? `${prg}-sample.prg` : `${prg}.prg`);
  return { target, state, clock, out, unit };
}

function buildFace(sdk, key, device) {
  const opt = faceOptions(process.argv);
  if (opt.error) fail(opt.error);
  const { state, unit } = opt;
  const dir = join(HERE, '..', FACES[opt.target].dir);
  const sampleDir = join(dir, 'source-sample');
  const sampleJungle = join(dir, 'sample.jungle');
  const jungles = [join(dir, 'monkey.jungle')];
  const cleanSample = () => {
    rmSync(sampleDir, { recursive: true, force: true });
    rmSync(sampleJungle, { force: true });
  };
  if (state) {
    const now = Math.floor(Date.now() / 1000);
    const s = SAMPLES[state];
    let payload = '', hr = 62, batt = 78, clock = 820, sec = -1;
    if (s) {
      const [age, c5u, c5r, c7u, c7r, g5u, g5r, g7u, g7r] = s;
      const rel = (u, m) => (u < 0 ? 0 : now + m * 60);
      const meta = s[13];
      payload = samplePayload(now, age, [c5u, rel(c5u, c5r), c7u, rel(c7u, c7r)], [g5u, rel(g5u, g5r), g7u, rel(g7u, g7r)], meta);
      [hr, batt, clock, sec] = s.slice(9, 13);
    }
    if (opt.clock >= 0) clock = opt.clock;
    mkdirSync(sampleDir, { recursive: true });
    writeFileSync(join(sampleDir, 'Sample.mc'), '// DIBUAT OTOMATIS oleh watch/build.mjs --sample. Jangan commit.\nimport Toybox.Lang;\n\nmodule Sample {\n' +
      `    const PAYLOAD = "${payload}";\n    const HR = ${hr};\n    const BATT = ${batt};\n` +
      `    const CLOCK = ${clock};\n    const SEC = ${sec};\n    const FORCE = true;\n}\n`);
    writeFileSync(sampleJungle, '# DIBUAT OTOMATIS oleh build.mjs --sample. Jangan commit.\nbase.sourcePath = source;source-sample;../face-shared;../shared\n');
    jungles.push(sampleJungle);
    console.log(`watch face ${FACES[opt.target].dir}: data contoh "${state}"${opt.clock >= 0 ? ` jam ${String(clock).padStart(4, '0')}` : ''} -> bin/${opt.out}`);
  } else {
    cleanSample();
  }
  const out = join(HERE, 'bin', opt.out);
  mkdirSync(dirname(out), { recursive: true });
  try {
    execFileSync('cmd.exe', ['/d', '/c', join(sdk, 'bin', 'monkeyc.bat'),
      '-d', device, '-f', jungles.join(';'), '-o', out, '-y', key, '-w', '-l', '2', ...(unit ? ['--unit-test'] : [])], { stdio: 'inherit' });
  } catch {
    fail('Build watch face gagal.');
  } finally {
    // Sumber data contoh cuma dibutuhkan saat kompilasi; dihapus supaya build berikutnya (rilis/test) bersih.
    if (state) cleanSample();
  }
  if (process.argv.includes('--run')) {
    spawn('cmd.exe', ['/d', '/c', join(sdk, 'bin', 'monkeydo.bat'), out, device], { stdio: 'ignore', detached: true }).unref();
    console.log(`dijalankan di simulator (${device})`);
  }
  process.exit(0);
}

//! Payload complication (shared/Quota.mc): v2 tanpa meta, atau v3 jika meta = [f0, l0, f1, l1].
//! age = menit (dua provider) atau [slot0, slot1]; t = cek provider terbaru, sama dengan pusher.
export function samplePayload(now, age, c, g, meta = null) {
  const [ca, ga] = Array.isArray(age) ? age : [age, age];
  const ck = now - ca * 60;
  const gk = now - ga * 60;
  if (Array.isArray(meta) && meta.length === 4) {
    return [3, Math.max(ck, gk), meta[0], meta[1], ck, ...c, meta[2], meta[3], gk, ...g].join('|');
  }
  return [2, Math.max(ck, gk), ck, ...c, gk, ...g].join('|');
}

function readCurrentSdk() {
  try {
    return readFileSync(join(process.env.APPDATA || '', 'Garmin', 'ConnectIQ', 'current-sdk.cfg'), 'utf8').trim().replace(/[\\/]$/, '');
  } catch {
    return '';
  }
}
function mcString(s) {
  if (/[\\"\r\n]/.test(s)) fail('URL/token nggak boleh berisi backslash, tanda kutip, atau baris baru.');
  return `"${s}"`;
}
function maskUrl(u) {
  try { const x = new URL(u); return `${x.protocol}//${x.host}${x.pathname}`; } catch { return '[url]'; }
}
function fail(msg) {
  console.error(msg);
  process.exit(1);
}
function loadDotEnv(file) {
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
}
