#!/usr/bin/env node
// Satu perintah untuk semua telemetri jam: tarik log dari jam (kalau tercolok), ambil sampel baterai dan catatan setelan
// dari server, gabungkan per waktu, simpan, lalu tampilkan laporan per watch face.
//
//   node watch/face-report.mjs [--days <n>] [--no-pull] [--json]
//
// Sumber: baris F1 dari face-shared/FaceLog.mc, CIQ_LOG.YAML (crash semua bagian), /api/diag (PUSH_URL + PUSH_SECRET di
// pusher/.env), pusher/out/events.jsonl. Watch face nggak bisa mengirim data sendiri (nggak ada radio dan nggak bisa berbagi
// Storage dengan app), jadi face yang aktif baru menempel ke sampel baterai di sini.
// Hasil gabungan: watch/out/telemetry/battery.json (gitignored), bertambah tiap dijalankan, jadi riwayat > 14 hari tetap ada.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { deriveDiagUrl } from '../pusher/health.mjs'; // juga memuat pusher/.env
import { drainBy, FACES, laptopStates, mergeSamples, parseCiqLog, parseFaceLogs, summarizeFaces, tagSamples } from './telemetry.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const { values: args } = parseArgs({
  options: { days: { type: 'string', default: '14' }, 'no-pull': { type: 'boolean' }, json: { type: 'boolean' }, help: { type: 'boolean', short: 'h' } },
});
if (args.help) {
  console.log('Pakai: node watch/face-report.mjs [--days <n>] [--no-pull] [--json]');
  process.exit(0);
}
const now = Math.floor(Date.now() / 1000);
const from = now - Math.max(0.1, Number(args.days) || 14) * 86400;

const notes = [];
if (!args['no-pull']) {
  const r = spawnSync(process.execPath, [join(HERE, 'logs.mjs')], { encoding: 'utf8' });
  if (r.status !== 0) notes.push(`Log jam nggak ditarik (${(r.stderr || '').trim().split('\n')[0] || 'gagal'}); pakai tarikan sebelumnya.`);
}

const logsDir = join(HERE, 'out', 'logs');
const texts = { face: [], ciq: [] };
for (const dir of existsSync(logsDir) ? readdirSync(logsDir).sort() : []) {
  for (const f of readdirSync(join(logsDir, dir))) {
    const kind = /^T3Gauge.+\.(TXT|BAK)$/i.test(f) ? 'face' : /^CIQ_LOG\.(YAML|BAK)$/i.test(f) ? 'ciq' : null;
    if (kind) texts[kind].push(readFileSync(join(logsDir, dir, f), 'utf8'));
  }
}
const rows = parseFaceLogs(texts.face);
const crashes = new Map();
for (const e of texts.ciq.flatMap(parseCiqLog)) {
  if (/t3\s*gauge|halo|hairline|caliber/i.test(`${e.Filename} ${e.Appname}`) && !(Date.parse(e.Time) / 1000 < from)) {
    crashes.set(`${e.Time} ${e.Appname}`, { time: e.Time, app: e.Appname || e.Filename, error: e.Error, at: e.stack[0]?.Function ?? null });
  }
}

const diag = await fetchDiag();
const file = join(HERE, 'out', 'telemetry', 'battery.json');
let saved = [];
try {
  saved = JSON.parse(readFileSync(file, 'utf8'));
} catch {
  // Jalan pertama kali.
}
const all = tagSamples(mergeSamples(saved, diag?.watch?.batteryHistory?.series ?? []), rows);
if (all.length > 0) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(all));
}
const samples = all.filter((s) => s.t >= from);
const inWindow = rows.filter((r) => r.ts >= from);
const count = (k) => samples.reduce((o, s) => ({ ...o, [s[k] ?? '?']: (o[s[k] ?? '?'] ?? 0) + 1 }), {});
const report = {
  days: (now - from) / 86400,
  faces: summarizeFaces(inWindow),
  drain: drainBy(samples),
  samples: { total: samples.length, byFace: count('face'), byMode: count('dm'), charging: samples.filter((s) => s.ch === 1).length },
  crashes: [...crashes.values()],
  laptop: laptopStates(readEvents(), from, now),
  watch: diag ? { topErrors: diag.watch.summary.topErrors, bleSkips: diag.watch.summary.bleSkips, settings: diag.watch.settings ?? null } : null,
  notes,
};
if (args.json) console.log(JSON.stringify(report, null, 2));
else print(report);

async function fetchDiag() {
  const url = (process.env.DIAG_URL || '').trim() || deriveDiagUrl(process.env.PUSH_URL || '');
  if (!url || !process.env.PUSH_SECRET) {
    notes.push('Server dilewati: PUSH_URL / PUSH_SECRET belum ada di pusher/.env.');
    return null;
  }
  try {
    const res = await fetch(`${url}?limit=200&battery=336`, { headers: { authorization: `Bearer ${process.env.PUSH_SECRET}` }, signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } catch (e) {
    notes.push(`Server nggak terbaca (${e.message}); baterai dari simpanan lokal.`);
    return null;
  }
}

function readEvents() {
  const file = process.env.EVENTS_FILE || join(HERE, '..', 'pusher', 'out', 'events.jsonl');
  return [`${file}.1`, file].filter(existsSync).flatMap((f) => readFileSync(f, 'utf8').split('\n')).flatMap((l) => {
    try {
      return [JSON.parse(l)];
    } catch {
      return [];
    }
  });
}

function print(r) {
  const n = (v, d = 0) => (v === null || v === undefined ? '-' : v.toFixed(d));
  console.log(`Telemetri T3 Gauge, ${n(r.days, r.days < 2 ? 1 : 0)} hari terakhir\n`);
  for (const [id, name] of Object.entries(FACES)) {
    const f = r.faces[id];
    if (!f) {
      console.log(`${name}: belum ada catatan (aktifkan: node watch/logs.mjs --enable, lalu pakai face ini).\n`);
      continue;
    }
    const perDay = (v) => n(f.hours ? (v / f.hours) * 24 : null);
    console.log(`${name} v${f.versions.join(', ')}: dipakai ${n(f.hours, 1)} jam, ${f.starts}x mulai, ${f.abrupt}x berhenti nggak wajar`);
    console.log(`  Bangun      ${perDay(f.wakes)}x/hari, ${perDay(f.awakeSec / 60)} menit/hari`);
    console.log(`  Gambar      ${n(f.fps, 1)} fps, rata-rata ${n(f.avgMs, 1)} ms; frame pertama ${n(f.avgFirstMs)} ms (maks ${f.firstMaxMs}); terberat ${f.maxMs} ms`);
    console.log(`  Tersendat   ${f.slowWakes} dari ${f.wakes} bangun punya gambar > 200 ms (Caliber v1.0.1: 21 dari 69)`);
    console.log(`  Always-on   ${f.aodDraws} gambar, rata-rata ${n(f.avgAodMs)} ms`);
    console.log(`  Memori      puncak ${f.peakKb} KB dari 128`);
    console.log(`  Data lama   ${f.staleWakes} dari ${f.wakes} bangun, paling tua ${f.maxAgeMin} menit`);
    console.log(`  Complication ${n(f.hours ? f.callbacks / f.hours : null, 1)} callback/jam, ${f.errors} error`);
    for (const [dm, label] of [[1, 'always-on'], [2, 'layar mati'], [0, 'menyala']]) {
      const d = r.drain[id]?.[dm];
      if (d) console.log(`  Baterai     ${label}: ${n(d.pctPerDay, 1)}%/hari dari ${n(d.hours, 1)} jam data${d.hours < 20 ? ' (terlalu sedikit untuk disimpulkan)' : ''}`);
    }
    console.log('');
  }
  const s = r.samples;
  console.log(`Sampel baterai: ${s.total} (Caliber ${s.byFace.c ?? 0}, Halo ${s.byFace.h ?? 0}, face nggak diketahui ${s.byFace['?'] ?? 0}); ` +
    `always-on ${s.byMode[1] ?? 0}, layar mati ${s.byMode[2] ?? 0}, menyala ${s.byMode[0] ?? 0}; dicas ${s.charging}`);
  const l = r.laptop;
  console.log(`Sebab data lama: laptop mati ${n(l.offHours, 1)} jam, T3 tertutup ${n(l.t3ClosedHours, 1)} jam (dari ${n(l.knownHours, 1)} jam catatan pusher)` +
    (r.watch ? `; HP putus ${r.watch.bleSkips ?? 0}x; error terbanyak ${(r.watch.topErrors ?? []).map((e) => `${e.code} (${e.count}x)`).join(', ') || 'nggak ada'}` : ''));
  console.log(`Crash: ${r.crashes.length === 0 ? 'nggak ada' : ''}`);
  for (const c of r.crashes) console.log(`  ${c.time}  ${c.app}: ${c.error}${c.at ? ` di ${c.at}` : ''}`);
  const set = r.watch?.settings;
  if (set) {
    console.log(`Setelan: ${set.backup ? `cadangan ada (alert ${set.backup.al ? `nyala, sisa ${100 - set.backup.at}%` : 'mati'})` : 'belum ada cadangan'}`);
    for (const c of set.changes.slice(0, 8)) {
      const what = c.kind === 'version' ? `versi ${c.from} -> ${c.to}` : c.kind === 'lost' ? `setelan hilang di jam${c.restored ? ', dipulihkan' : ''}`
        : `diubah: alert ${c.settings.al ? `sisa ${100 - c.settings.at}%` : 'mati'}, slot ${c.settings.s0 || 'otomatis'} / ${c.settings.s1 || 'otomatis'}`;
      console.log(`  ${new Date(c.rx * 1000).toLocaleString('sv-SE').slice(0, 16)}  ${what}`);
    }
  }
  for (const x of r.notes) console.log(`Catatan: ${x}`);
}
