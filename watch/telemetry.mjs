// Fungsi murni untuk laporan telemetri watch face (watch/face-report.mjs) dan ringkasan log (watch/logs.mjs).

export const FACES = { c: 'Caliber', h: 'Halo' };
const COLS = ['sec', 'wakes', 'awakeSec', 'aodDraws', 'aodMs', 'frames', 'avgMs10', 'firstMs', 'firstMaxMs', 'maxMs', 'peakKb',
  'staleWakes', 'maxAgeMin', 'callbacks', 'errors', 'slowWakes'];
/** Dua sampel baterai lebih jauh dari ini nggak dipasangkan: bisa menyembunyikan sesi cas. */
const MAX_GAP_SEC = 3 * 3600;

/** Satu baris log FaceLog.mc -> objek, atau null kalau bukan baris F1 yang utuh. */
export function parseFaceLine(line) {
  const p = line.trim().split(',');
  if (p[0] !== 'F1' || !FACES[p[1]] || !'SHE'.includes(p[2]) || p[2].length !== 1) return null;
  if (p.length !== (p[2] === 'S' ? 7 : 7 + COLS.length)) return null;
  const n = [p[3], ...p.slice(5)].map(Number);
  if (n.some((v) => !Number.isFinite(v) || v < 0)) return null;
  const row = { face: p[1], kind: p[2], ts: n[0], ver: p[4], bat: n[1] / 10, ch: n[2] };
  if (p[2] !== 'S') COLS.forEach((k, i) => { row[k] = n[3 + i]; });
  return row;
}

/** Teks log (boleh tumpang tindih antar tarikan) -> baris unik urut waktu. */
export function parseFaceLogs(texts) {
  const lines = new Set(texts.flatMap((t) => t.split(/\r?\n/)).map((l) => l.trim()).filter((l) => l.startsWith('F1,')));
  // Detik yang sama: penutup (H/E) dulu, baru pembuka.
  return [...lines].map(parseFaceLine).filter(Boolean).sort((a, b) => a.ts - b.ts || (a.kind === 'S') - (b.kind === 'S'));
}

/** Face yang aktif pada waktu t, atau null kalau nggak diketahui. rows urut waktu. Sesudah baris terakhir face yang sama
 *  dianggap masih aktif paling lama MAX_GAP_SEC: penggantinya baru terlihat di tarikan log berikutnya. */
export function activeFace(rows, t) {
  let last = null;
  for (const r of rows) {
    if (r.kind !== 'S' && t >= r.ts - r.sec && t <= r.ts) return r.face;
    if (r.ts <= t) last = r;
  }
  if (!last || last.kind === 'E' || (last === rows.at(-1) && t - last.ts > MAX_GAP_SEC)) return null;
  return last.face;
}

/** Tempelkan face ke sampel baterai server ({t, bat, dm, ch}). Dihitung ulang dari log tiap kali, jadi dugaan lama ikut
 *  terkoreksi; face yang tersimpan cuma dipakai untuk waktu sebelum log tertua. */
export function tagSamples(samples, rows) {
  const start = rows.length ? rows[0].ts - (rows[0].sec ?? 0) : Infinity;
  return samples.map((s) => ({ ...s, face: s.t < start ? s.face ?? null : activeFace(rows, s.t) }));
}

/** Gabung sampel lama dan baru per waktu: field baru menang, face yang sudah diketahui tetap. */
export function mergeSamples(old, fresh) {
  const by = new Map();
  for (const s of [...old, ...fresh]) by.set(s.t, { ...by.get(s.t), ...s });
  return [...by.values()].sort((a, b) => a.t - b.t);
}

/** Laju turun baterai per face dan mode layar; pasangan yang mengecas, berjarak > 3 jam, atau beda kondisi dibuang. */
export function drainBy(samples) {
  const out = {};
  for (let i = 1; i < samples.length; i++) {
    const a = samples[i - 1];
    const b = samples[i];
    const dt = b.t - a.t;
    if (dt <= 0 || dt > MAX_GAP_SEC || b.bat > a.bat || a.ch === 1 || b.ch === 1) continue;
    if (!a.face || a.face !== b.face || a.dm === undefined || a.dm !== b.dm) continue;
    const g = ((out[a.face] ??= {})[a.dm] ??= { hours: 0, drop: 0 });
    g.hours += dt / 3600;
    g.drop += a.bat - b.bat;
  }
  for (const modes of Object.values(out)) {
    for (const g of Object.values(modes)) g.pctPerDay = (g.drop / g.hours) * 24;
  }
  return out;
}

/** Ringkasan per face dari baris H/E; rata-rata ditimbang jumlah kejadian. */
export function summarizeFaces(rows) {
  const out = {};
  const lastOf = {};
  for (const r of rows) {
    const f = (out[r.face] ??= { versions: [], hours: 0, starts: 0, abrupt: 0, wakes: 0, awakeSec: 0, frames: 0, drawMs: 0, firstMs: 0,
      firstMaxMs: 0, maxMs: 0, aodDraws: 0, aodMs: 0, peakKb: 0, staleWakes: 0, maxAgeMin: 0, callbacks: 0, errors: 0, slowWakes: 0 });
    if (!f.versions.includes(r.ver)) f.versions.push(r.ver);
    if (r.kind === 'S') {
      f.starts += 1;
      if (lastOf[r.face] && lastOf[r.face] !== 'E') f.abrupt += 1;
    } else {
      f.hours += r.sec / 3600;
      f.drawMs += (r.avgMs10 / 10) * r.frames;
      f.firstMs += r.firstMs * r.wakes;
      f.aodMs += r.aodMs * r.aodDraws;
      for (const k of ['wakes', 'awakeSec', 'frames', 'aodDraws', 'staleWakes', 'callbacks', 'errors', 'slowWakes']) f[k] += r[k];
      for (const k of ['firstMaxMs', 'maxMs', 'peakKb', 'maxAgeMin']) f[k] = Math.max(f[k], r[k]);
    }
    lastOf[r.face] = r.kind;
  }
  for (const f of Object.values(out)) {
    f.fps = f.awakeSec ? f.frames / f.awakeSec : null;
    f.avgMs = f.frames ? f.drawMs / f.frames : null;
    f.avgFirstMs = f.wakes ? f.firstMs / f.wakes : null;
    f.avgAodMs = f.aodDraws ? f.aodMs / f.aodDraws : null;
  }
  return out;
}

/** Sebab data lama dari sisi laptop (events.jsonl pusher, satu baris per menit): jam laptop mati dan jam T3 tertutup. */
export function laptopStates(events, from, to) {
  const ev = events.filter((e) => Number.isFinite(e.ts) && e.ts >= from && e.ts <= to).sort((a, b) => a.ts - b.ts);
  let offSec = 0;
  let closedSec = 0;
  for (let i = 1; i < ev.length; i++) {
    const dt = ev[i].ts - ev[i - 1].ts;
    if (dt > 600) offSec += dt;
    else if (ev[i].refreshSkip === 't3-closed') closedSec += dt;
  }
  return { offHours: offSec / 3600, t3ClosedHours: closedSec / 3600, knownHours: ev.length > 1 ? (ev.at(-1).ts - ev[0].ts) / 3600 : 0 };
}

/** Pecah CIQ_LOG.YAML jadi entri per crash: tiap entri mulai di baris "Error:" tanpa indentasi. */
export function parseCiqLog(text) {
  const entries = [];
  let cur = null;
  let frame = null;
  for (const raw of text.split(/\r?\n/)) {
    const top = raw.match(/^([A-Za-z-]+):\s*(.*)$/);
    if (top) {
      if (top[1] === 'Error') {
        cur = { stack: [] };
        entries.push(cur);
      }
      if (cur && top[1] !== 'Stack') cur[top[1]] = unquote(top[2]);
      frame = null;
      continue;
    }
    if (!cur) continue;
    const item = raw.match(/^\s*-\s*([A-Za-z]+):\s*(.*)$/);
    const field = raw.match(/^\s+([A-Za-z]+):\s*(.*)$/);
    if (item) {
      frame = { [item[1]]: unquote(item[2]) };
      cur.stack.push(frame);
    } else if (field && frame) {
      frame[field[1]] = unquote(field[2]);
    }
  }
  return entries;
}

function unquote(s) {
  return s.trim().replace(/^'(.*)'$/, '$1').replace(/^"(.*)"$/, '$1');
}
