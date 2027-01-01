import assert from 'node:assert/strict';
import { test } from 'node:test';
import { activeFace, drainBy, laptopStates, mergeSamples, parseFaceLine, parseFaceLogs, summarizeFaces, tagSamples } from './telemetry.mjs';

const H = 3600;
const line = (f, k, ts, v = []) => `F1,${f},${k},${ts},1.1.0,800,0${k === 'S' ? '' : `,${[...v, ...Array(16).fill(0)].slice(0, 16).join(',')}`}`;
// Caliber jam 0-4, lalu Halo jam 5 tanpa penutup, mulai lagi jam 8.
const log = [line('c', 'S', 1000 * H), line('c', 'H', 1002 * H, [2 * H, 10, 100, 110, 30, 1900, 205, 40, 90, 120, 50, 2, 45, 80, 0]),
  line('c', 'E', 1004 * H, [2 * H, 30, 300, 100, 40, 5700, 185, 60, 70, 100, 52, 0, 0, 60, 1]), line('h', 'S', 1005 * H), line('h', 'S', 1008 * H)];

test('baris F1 yang rusak atau terpotong dibuang', () => {
  assert.equal(parseFaceLine('F1,c,H,1,1.1.0,800,0,7200'), null);
  assert.equal(parseFaceLine('F1,z,S,1,1.1.0,800,0'), null);
  assert.equal(parseFaceLine('[Caliber] fps=19'), null);
  assert.equal(parseFaceLine(log[0]).bat, 80);
});

test('log yang ditarik dua kali nggak dihitung dua kali, dan rata-rata ditimbang', () => {
  const s = summarizeFaces(parseFaceLogs([log.join('\r\n'), log.join('\n')]));
  assert.equal(s.c.hours, 4);
  assert.equal(s.c.wakes, 40);
  assert.equal(s.c.fps, 19);
  assert.equal(s.c.avgMs.toFixed(1), '19.0');
  assert.equal(s.c.avgFirstMs, 55);
  assert.deepEqual([s.c.maxMs, s.c.peakKb, s.c.errors, s.c.abrupt], [120, 52, 1, 0]);
  assert.deepEqual([s.h.starts, s.h.abrupt], [2, 1]);
});

test('face aktif per sampel: di dalam catatan, sesudah mulai, sesudah berhenti', () => {
  const rows = parseFaceLogs([log.join('\n')]);
  assert.deepEqual([999, 1001, 1004.5, 1006, 1009].map((h) => activeFace(rows, h * H)), [null, 'c', null, 'h', 'h']);
  assert.equal(activeFace(rows, 1012 * H), null); // terlalu lama sesudah baris terakhir: nggak ditebak
});

test('drain rate baterai dipisah per face dan mode layar; cas dan jarak jauh dibuang', () => {
  const rows = parseFaceLogs([log.join('\n')]);
  const s = (h, bat, dm, ch = 0) => ({ t: h * H, bat, dm, ch });
  const d = drainBy(tagSamples([s(1000.5, 90, 1), s(1001.5, 89, 1), s(1002.5, 88, 2), s(1003.5, 88, 2), s(1005.5, 88, 1), s(1006.5, 88, 1, 1), s(1011, 70, 1)], rows));
  assert.deepEqual(d, { c: { 1: { hours: 1, drop: 1, pctPerDay: 24 }, 2: { hours: 1, drop: 0, pctPerDay: 0 } } });
});

test('dugaan face terkoreksi begitu log berikutnya menunjukkan face itu sudah berhenti', () => {
  const sample = [{ t: 1006 * H, bat: 50 }];
  const early = tagSamples(sample, parseFaceLogs([log.slice(0, 4).join('\n')]));
  assert.equal(early[0].face, 'h');
  assert.equal(tagSamples(early, parseFaceLogs([[...log.slice(0, 4), line('h', 'E', 1005.5 * H, [H / 2])].join('\n')]))[0].face, null);
});

test('face yang sudah tersimpan tetap ada setelah log jam berputar', () => {
  const merged = mergeSamples([{ t: 1, bat: 5, face: 'c' }], [{ t: 1, bat: 5, dm: 1 }, { t: 2, bat: 4 }]);
  assert.deepEqual(tagSamples(merged, []), [{ t: 1, bat: 5, face: 'c', dm: 1 }, { t: 2, bat: 4, face: null }]);
});

test('laptop mati = jeda panjang di catatan pusher, T3 tertutup dari penandanya', () => {
  const ev = [{ ts: 0 }, { ts: 60 }, { ts: 60 + 2 * H }, { ts: 120 + 2 * H, refreshSkip: 't3-closed' }];
  const s = laptopStates(ev, 0, 9 * H);
  assert.deepEqual([s.offHours, Math.round(s.t3ClosedHours * 60)], [2, 1]);
});
