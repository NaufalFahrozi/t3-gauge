#!/usr/bin/env node
// Tulis snapshot CONTOH (angka karangan, bukan data asli) ke out/snapshot.json.
// Dipakai untuk simulator & screenshot dokumentasi supaya nggak ada data usage pribadi di repo.
// Angka di snapshot = persen TERPAKAI (kontrak v1); jam menampilkan sisanya (100 - x) sejak v0.4.0.
//   node sample-snapshot.mjs            # normal: semua di bawah 70%
//   node sample-snapshot.mjs --kritis   # Claude sesi 93% terpakai (jam: 7% left), mingguan 78%; Gemini mingguan 72%; kuota AG terpakai
//   node sample-snapshot.mjs --stale    # data normal tapi dicek T3 45 menit lalu (uji tampilan "basi")
//   node sample-snapshot.mjs --pct=42,63,12,5   # persen custom: Claude 5h,week, Gemini 5h,week
//   node sample-snapshot.mjs --laptop-off       # stale + rx 40 menit lalu -> "Laptop off"
//   node sample-snapshot.mjs --t3-closed        # stale + rx baru -> "T3 closed"
//   node sample-snapshot.mjs --reset-passed     # reset sesi Claude sudah lewat 10 menit lalu -> jam: "~100%" (perkiraan)
//   node sample-snapshot.mjs --standalone       # T3 tertutup 3 jam, Claude tetap segar lewat Claude Code CLI
//   node sample-snapshot.mjs --weekly-out       # slot kiri: mingguan habis; slot kanan: akun yang cuma punya limit mingguan
import { writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = process.env.SNAPSHOT_FILE || join(HERE, 'out', 'snapshot.json');
const now = Math.floor(Date.now() / 1000);
const args = new Set(process.argv.slice(2));
if (args.has('--help') || args.has('-h')) {
  console.log('Pakai: node pusher/sample-snapshot.mjs [--kritis] [--stale] [--laptop-off] [--t3-closed] [--reset-passed] [--weekly-out] [--standalone] [--pct=c5,cw,g5,gw]');
  process.exit(0);
}
const stale = args.has('--stale') || args.has('--laptop-off') || args.has('--t3-closed');
const t = stale ? now - 45 * 60 : now;
const H = 3600;
const D = 86400;

const snap = args.has('--kritis')
  ? {
      v: 1, t,
      c: { k: t - 20, s: [93, now + H + 20 * 60], w: [78, now + 2 * D + 5 * H], r: 1, x: now + 5 * D },
      g: { k: t - 40, s: [35, now + 3 * H], w: [72, now + 4 * D], o: [40, 12] },
    }
  : {
      v: 1, t,
      c: { k: t - 20, s: [42, now + 2 * H + 15 * 60], w: [63, now + 3 * D + 5 * H], r: 1, x: now + 5 * D },
      g: { k: t - 40, s: [12, now + 4 * H + 30 * 60], w: [5, now + 6 * D], o: [0, 0] },
    };

const custom = process.argv.find((a) => a.startsWith('--pct='));
if (custom) {
  const nums = custom.slice(6).split(',').map(Number);
  if (nums.length !== 4 || nums.some((n) => !Number.isFinite(n))) {
    console.error('--pct harus berisi 4 angka: c5,cw,g5,gw (contoh: --pct=42,63,12,5)');
    process.exit(1);
  }
  const [c5, cw, g5, gw] = nums;
  snap.c.s[0] = c5;
  snap.c.w[0] = cw;
  snap.g.s[0] = g5;
  snap.g.w[0] = gw;
}

if (args.has('--reset-passed')) snap.c.s[1] = now - 10 * 60;

// Daftar multi-provider v0.7.0 (angka contoh; nama generik contoh bukan data pribadi).
snap.p = [
  { i: 'claudeAgent', d: 'c', n: 'Claude', ...snap.c },
  { i: 'antigravity', d: 'g', n: 'Gemini', ...snap.g },
  { i: 'antigravity_2', d: 'g', n: 'GemPro', k: t - 30, s: [18, now + 4 * H], w: [25, now + 5 * D], o: [0, 0] },
  { i: 'codex', d: 'x', n: 'Codex', k: t - 50, s: [24, now + 3 * H + 10 * 60], w: [15, now + 4 * D] },
];

if (args.has('--standalone')) {
  snap.q = 1;
  snap.rx = now - 60;
  for (const e of [snap.g, ...snap.p.filter((x) => x.d !== 'c')]) e.k = now - 3 * H;
}

if (args.has('--weekly-out')) {
  snap.p = [
    { i: 'antigravity', d: 'g', n: 'MAIN', k: t - 40, s: [0, 0], w: [100, now + 2 * D + 5 * H], o: [0, 19] },
    { i: 'antigravity_2', d: 'g', n: 'ULTR', k: t - 30, s: null, w: [57, now + 4 * D] },
    snap.p[0],
  ];
}

// rx biasanya ditambahkan endpoint saat GET; dev-server menyajikan file apa adanya.
if (args.has('--laptop-off')) snap.rx = now - 40 * 60;
if (args.has('--t3-closed')) snap.rx = now - 60;

mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify(snap));
console.log(`snapshot contoh ditulis ke ${OUT}`);
