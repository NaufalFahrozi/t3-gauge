#!/usr/bin/env node
// Login sekali per akun Antigravity supaya kuotanya tetap segar waktu T3 tertutup.
//
//   node pusher/login.mjs                     # daftar akun Antigravity di T3 + statusnya
//   node pusher/login.mjs --account MAIN      # buka halaman login Google untuk akun itu
//   node pusher/login.mjs --account MAIN --reset   # keluar dari folder itu dulu, lalu login lagi
//
// Skrip ini cuma memanggil `agy login` resmi dengan home khusus akun itu (~/.t3-gauge/agy/<id>), lalu memastikan akun
// yang dipilih di browser sama dengan akun provider itu di T3. Login T3, ~/.gemini, dan keyring nggak disentuh.

import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { accountHome, accountsRoot, agyBinary, agyEnv, readAccount, readAgyHome } from './agy-cli.mjs';
import { cachedAccount } from './claude-cli.mjs';
import { discoverProviders } from './push.mjs';

const CACHES = join(process.env.T3CODE_HOME || join(homedir(), '.t3'), 'caches');

export function findAccount(providers, wanted) {
  const w = String(wanted).trim().toLowerCase();
  return providers.find((p) => p.instanceId.toLowerCase() === w) ?? providers.find((p) => p.name.toLowerCase() === w) ?? null;
}

// Akun hasil login harus akun provider itu. Kalau log agy nggak menyebut email, dicocokkan lewat waktu reset mingguan
// (unik per akun): harus sama persis (toleransi 2 menit) dengan yang dilihat T3.
export function verifyAccount({ acct, limits }, expected, t3Limits) {
  if (acct && expected) return acct === expected ? 'match' : 'other';
  const weekly = (ul) => Date.parse(ul?.windows?.find((w) => w.id === 'gemini-weekly')?.resetsAt ?? '');
  const diff = Math.abs(weekly(limits) - weekly(t3Limits));
  if (!Number.isFinite(diff)) return 'unknown';
  return diff <= 120_000 ? 'match' : 'other';
}

const arg = (name) => (/^[\w.-]+$/.test(name) ? name : JSON.stringify(name));

function privateDir(dir) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (process.platform !== 'win32') return;
  // Cuma user ini yang boleh membuka folder berisi login (izin warisan dibuang).
  execFileSync('icacls', [dir, '/inheritance:r', '/grant:r', `${userInfo().username}:(OI)(CI)F`], { stdio: 'ignore', windowsHide: true });
}

// `agy login` membuka browser dengan home akun ini, jadi browser membuat profil baru di <home>/AppData, lengkap dengan
// sesi Google-nya. Pusher nggak membutuhkannya. Diganti nama dulu: Windows menolak itu selama browsernya masih terbuka,
// jadi profil yang sedang dipakai nggak pernah terhapus sebagian. false = masih dipakai.
export function removeBrowserProfile(home) {
  const dir = join(home, 'AppData');
  const trash = join(home, 'AppData.hapus');
  try {
    if (existsSync(dir)) {
      rmSync(trash, { recursive: true, force: true });
      renameSync(dir, trash);
    }
    rmSync(trash, { recursive: true, force: true, maxRetries: 3 });
    return true;
  } catch {
    return false;
  }
}

async function removeBrowserProfileSoon(home, waitMs = 120_000) {
  if (removeBrowserProfile(home)) return true;
  console.log('Tutup jendela browser yang dipakai login tadi (profil sementaranya mau dihapus)...');
  for (const end = Date.now() + waitMs; Date.now() < end;) {
    await new Promise((r) => setTimeout(r, 2000));
    if (removeBrowserProfile(home)) return true;
  }
  console.log('Browsernya masih terbuka. Setelah ditutup, jalankan: node pusher/login.mjs');
  return false;
}

async function main() {
  const argv = process.argv.slice(2);
  const wanted = argv.includes('--account') ? argv[argv.indexOf('--account') + 1] : null;
  const providers = discoverProviders(CACHES).filter((p) => p.driver === 'antigravity');
  if (!wanted) {
    // Sisa profil browser dari login yang jendelanya belum ditutup waktu itu.
    for (const p of providers) removeBrowserProfile(accountHome(p.instanceId));
    console.log('Akun Antigravity di T3:');
    for (const p of providers) console.log(`  ${p.name.padEnd(16)} ${readAccount(p.instanceId) ? 'siap, tetap segar tanpa T3' : `belum login -> node pusher/login.mjs --account ${arg(p.name)}`}`);
    return;
  }
  const p = findAccount(providers, wanted);
  if (!p) throw new Error(`akun "${wanted}" nggak ada di T3 (lihat daftar: node pusher/login.mjs)`);
  const bin = agyBinary();
  if (!bin) throw new Error('agy CLI nggak ketemu (isi AGY_BIN di pusher/.env)');
  const expected = cachedAccount(CACHES, p.instanceId) ?? null;
  const home = accountHome(p.instanceId);
  privateDir(accountsRoot());
  privateDir(home);
  const agy = (args) => spawnSync(bin, args, { env: agyEnv(home), cwd: home, stdio: 'inherit' }).status;

  // Selama belum terverifikasi, pusher nggak memakai folder ini.
  rmSync(join(home, 'account.json'), { force: true });
  if (argv.includes('--reset')) agy(['logout']);
  console.log(`Pilih akun ${p.name} di browser yang terbuka.`);
  if (agy(['login']) !== 0) {
    await removeBrowserProfileSoon(home, 0);
    throw new Error('login belum selesai, ulangi perintah yang sama');
  }

  await removeBrowserProfileSoon(home);
  const got = await readAgyHome(home, { bin });
  let t3Limits = null;
  try { t3Limits = JSON.parse(readFileSync(join(CACHES, `${p.instanceId}.json`), 'utf8')).usageLimits; } catch {}
  const verdict = verifyAccount(got, expected, t3Limits);
  if (verdict === 'other') throw new Error(`yang login bukan akun ${p.name}. Ulangi dengan: node pusher/login.mjs --account ${arg(p.name)} --reset`);
  const acct = got.acct ?? expected;
  if (verdict !== 'match' || !acct) throw new Error('akunnya belum bisa dicocokkan dengan T3; buka T3 sampai kuota akun ini tampil, lalu ulangi');
  writeFileSync(join(home, 'account.json'), JSON.stringify({ acct, at: Math.floor(Date.now() / 1000) }), { mode: 0o600 });
  console.log(`Beres: kuota ${p.name} sekarang tetap diperbarui walau T3 ditutup.`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(`Gagal: ${err.message}`);
    process.exitCode = 1;
  });
}
