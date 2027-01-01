#!/usr/bin/env node
// Server lokal kecil untuk simulator Connect IQ: menyajikan out/snapshot.json hasil --dry-run.
//   node dev-server.mjs            -> http://127.0.0.1:8787/api/usage
//   DELAY_MS=4000 node dev-server.mjs   -> balas telat, untuk melihat indikator loading di simulator
// Header X-T3G-Diag dari jam (kalau ada) dicetak beserta panjangnya.
// Cuma bind ke loopback. Query token (kalau ada) diabaikan; ini bukan endpoint produksi.
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const FILE = process.env.SNAPSHOT_FILE || join(HERE, 'out', 'snapshot.json');
const PORT = Number(process.env.PORT || 8787);
const DELAY_MS = Number(process.env.DELAY_MS || 0);

createServer((req, res) => setTimeout(() => {
  const path = (req.url || '').split('?')[0];
  if (req.method !== 'GET' || !['/api/usage', '/snapshot.json'].includes(path)) {
    res.writeHead(404).end();
    return;
  }
  try {
    const body = readFileSync(FILE);
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(body);
    console.log(`[${new Date().toISOString()}] GET ${path} -> ${body.length} byte (auth header: ${req.headers.authorization ? 'ada' : 'tidak'})`);
    // Telemetri jam (tanpa secret): cetak apa adanya + panjangnya untuk cek budget header.
    const diag = req.headers['x-t3g-diag'];
    if (typeof diag === 'string') console.log(`  X-T3G-Diag (${diag.length} B): ${diag}`);
  } catch {
    res.writeHead(503, { 'content-type': 'application/json' }).end('{"error":"snapshot belum ada"}');
  }
}, DELAY_MS)).listen(PORT, '127.0.0.1', () => console.log(`dev-server: http://127.0.0.1:${PORT}/api/usage`));
