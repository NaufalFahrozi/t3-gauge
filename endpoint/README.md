# T3 Gauge — Vercel Endpoint

Endpoint serverless kecil (TypeScript, Node.js runtime di Vercel Fluid Compute) sebagai jembatan antara script pusher di laptop (`pusher/`) dan app jam Garmin Connect IQ (`watch/`).

- Laptop kirim snapshot JSON (<300 byte) ke `/api/usage` kalau angkanya berubah, plus heartbeat tiap 10 menit.
- Server menyimpan **1 snapshot terakhir** di **Upstash Redis**.
- Jam Garmin (lewat HP + `Communications.makeWebRequest`) membaca snapshot terakhir lewat `GET /api/usage` dengan header `Authorization: Bearer <READ_TOKEN>`.

---

## Kontrak API

### Base URL

- **Production (live):**
  ```
  https://t3-gauge.vercel.app/api/usage
  ```
- **Lokal (dev):** `http://localhost:3000/api/usage` (via `npm run dev` / `vercel dev`).

> Catatan keamanan: `PUSH_SECRET` (tulis) dan `READ_TOKEN` (baca) adalah **dua token terpisah** dan tidak bisa saling menggantikan. Secret acak awal sudah dibuat di `endpoint/.env.local` (di-gitignore, tidak pernah di-commit).

---

### 1. Simpan snapshot — `POST /api/usage` atau `PUT /api/usage`

Kedua method **`POST`** dan **`PUT`** diterima dengan perilaku identik (`pusher/push.mjs` mengirim `PUT`, sedangkan tool/curl umum bisa pakai `POST`).

**Request Headers:**
- `Authorization: Bearer <PUSH_SECRET>` (**wajib**)
- `Content-Type: application/json`

**Request Body:**
- JSON object valid (UTF-8), ukuran maksimal **2048 byte (2 KB)** (ditolak `413` jika melebihi, baik via `Content-Length` maupun streaming body).
- Wajib berisi `"v": 1` dan `"t"` berupa angka (waktu cek T3, detik Unix). Opsional `"p"` (sejak v0.7.0): array maks 16 provider multi-akun, tiap elemen wajib berisi `i` (string `instanceId` 1..32), `d` (`"c"`/`"g"`/`"x"`/`"o"`), `n` (string nama 1..16), dan `k` (angka waktu cek). Object lain (mis. `{}`) ditolak `400 invalid_snapshot_schema`, jadi snapshot bagus yang tersimpan nggak bisa tertimpa data kosong.
- Contoh payload (159 byte, data contoh karangan):

```json
{"v":1,"t":1797252106,"c":{"k":1797252086,"s":[42,1797260206],"w":[63,1797529306],"r":1},"g":{"k":1797252066,"s":[12,1797268306],"w":[5,1797770506],"o":[0,0]}}
```

Field `rx` dan `age` adalah milik server; jika ikut dikirim di body, nilainya akan diabaikan dan ditimpa oleh waktu server.

**Response:**
- `200 OK` (`Content-Type: application/json`, `Cache-Control: no-store`):
  ```json
  {"ok":true,"bytes":159,"rx":1797252109}
  ```
- `400 Bad Request`: body kosong (`empty_body`), UTF-8 rusak (`invalid_utf8`), JSON tidak valid (`invalid_json`), bukan JSON object (`expected_json_object`), struktur terlarang/terlalu dalam (`invalid_snapshot_structure`), atau `v` bukan `1` / `t` bukan angka (`invalid_snapshot_schema`).
- `401 Unauthorized`: header `Authorization: Bearer <PUSH_SECRET>` tidak ada atau salah.
- `413 Payload Too Large`: ukuran body > 2048 byte (`{"error":"payload_too_large","maxBytes":2048}`).
- `500 Internal Server Error`: env `PUSH_SECRET` belum diset (`server_misconfigured`) atau storage error (`storage_error`).

---

### 2. Baca snapshot terakhir — `GET /api/usage`

**Autentikasi (`READ_TOKEN`, wajib salah satu; dicek berurutan, yang pertama ada yang dipakai):**
1. Header `Authorization: Bearer <READ_TOKEN>` *(dipakai jam; token nggak ikut tercatat di log URL)*
2. Header `X-Read-Token: <READ_TOKEN>`
3. Query parameter `?t=<READ_TOKEN>` *(cuma demi kompatibilitas dan cek manual cepat; URL sering tercatat di log proxy/HP, jadi jangan dipakai untuk yang permanen)*

Kalau header `Authorization: Bearer` ada tapi salah, request ditolak `401` walau `?t=` benar (nggak ada fallback).

**Response Headers:**
- `Content-Type: application/json` *(string persis tanpa parameter tambahan, sesuai spesifikasi Connect IQ `HTTP_RESPONSE_CONTENT_TYPE_JSON`)*
- `Cache-Control: no-store` *(mencegah CDN/proxy HP menyajikan data basi)*
- `X-Snapshot-Age: <detik>` *(umur snapshot sejak diterima server)*

**Response `200 OK`:**
Seluruh field snapshot asli di top-level (sehingga 100% kompatibel dengan `pusher/dev-server.mjs`), ditambah dua field ringkas dari server:
- `rx`: Unix timestamp (detik UTC) saat server menyimpan snapshot tersebut.
- `age`: umur data di server dalam detik (`max(0, now - rx)`).

Contoh (184 byte):
```json
{"v":1,"t":1797252106,"c":{"k":1797252086,"s":[42,1797260206],"w":[63,1797529306],"r":1},"g":{"k":1797252066,"s":[12,1797268306],"w":[5,1797770506],"o":[0,0]},"rx":1797252109,"age":42}
```

**Error Response:**
- `401 Unauthorized`: `{"error":"unauthorized"}` (token kosong, salah, atau memakai `PUSH_SECRET`).
- `404 Not Found`: `{"error":"no_snapshot"}` (belum ada snapshot yang pernah di-push).
- `405 Method Not Allowed`: selain `GET`, `POST`, `PUT` (termasuk `PATCH`/`DELETE`; body `{"error":"method_not_allowed"}`, header `Allow: GET, POST, PUT`).
- `500 Internal Server Error`: `server_misconfigured` atau `storage_error`.

**Contoh pemanggilan dari Garmin Connect IQ (Monkey C):**
```monkeyc
Communications.makeWebRequest(
    "https://t3-gauge.vercel.app/api/usage",
    null,
    {
        :method => Communications.HTTP_REQUEST_METHOD_GET,
        :headers => {
            "Accept" => "application/json",
            "Authorization" => "Bearer " + readToken
        },
        :responseType => Communications.HTTP_RESPONSE_CONTENT_TYPE_JSON
    },
    method(:onReceive)
);
```
Syarat Connect IQ yang sudah dipenuhi endpoint ini:
- Otomatis disajikan lewat **HTTPS** oleh Vercel (`*.vercel.app`).
- Header `Content-Type` persis `"application/json"` sesuai dokumentasi `Toybox.Communications.HTTP_RESPONSE_CONTENT_TYPE_JSON`.
- Payload JSON datar dan sangat kecil (~184 byte), aman untuk memori widget/glance Connect IQ.
- `READ_TOKEN` di-generate dengan `base64url` (`[A-Za-z0-9_-]`), bebas karakter khusus URL.

### 3. Telemetri jam — header `X-T3G-Diag` di `GET /api/usage`

Jam bisa menitipkan diagnostik ringkas di request baca yang memang sudah jalan, jadi **tanpa request HTTP tambahan**:

```
X-T3G-Diag: v=1;src=b;ok=12;er=2;ms=612;mx=1840;mem=14208;mb=14208;mg=11200;ma=18400;bat=98;nf=1;le=-104;let=1797324000;ver=0.3.0
```

Jam v0.3.3+ menambah field baru dan mengurutkan pasangan dari prioritas tertinggi dalam budget jam **240 byte**. Begitu satu pasangan nggak muat, semua pasangan berprioritas lebih rendah ikut dilewati (nggak ada inversi prioritas), dan pasangan nggak pernah dipotong di tengah. Satu-satunya yang menyusut bertahap adalah `ec` (3 → 2 → 1 kode); kalau `ec` harus menyusut, `fw`/`cq` (prioritas terendah) nggak dikirim. `fw`/`cq` naik ke sebelum `pv`/`ux` tiap request ke-12 (`(ok+er) % 12 == 0`, termasuk request pertama), jadi tetap terkirim sesekali walau budget penuh.

Contoh setelah ~sebulan pemakaian (angka karangan, 237 byte). Di sini `ec` menyusut dari 3 ke 2 kode dan `fw`/`cq` nggak ikut:

```
X-T3G-Diag: v=1;src=b;ver=0.3.3;ok=10001;er=300;wt=1797324000;le=-9003;let=1797324000;bat=100;mem=21000;nk=ca100;nt=1797324000;ms=1234;mx=29999;mb=21384;mg=27120;ma=43144;nf=40;al=1;at=90;bs=800;pv=1200.450.300;ux=800.50.30.20.3000;ec=-104x800,-2x40
```

Header jam yang masih baru jauh lebih pendek (~120–180 byte) dan memuat semua field termasuk `ec` dan `fw`/`cq`.

- Format: pasangan `key=value` dipisah `;`, ASCII printable saja, maks **256 byte**. Header yang kepanjangan, berisi non-ASCII, atau tanpa `v=1` dibuang seluruhnya.
- Header baru diproses **setelah `READ_TOKEN` valid**. Gagal parse diabaikan diam-diam; gagal tulis Redis cuma di-log (`console.error`). Respons `GET /api/usage` tetap sama persis (200 + snapshot, atau 404 kalau belum ada snapshot; diag tetap dicatat di kasus 404).
- Key yang dikenal (key lain diabaikan supaya forward-compatible, nilai yang tidak valid dibuang per key, key dobel: yang pertama menang):

| Key | Tipe | Arti |
|---|---|---|
| `v` | wajib `1` | versi format |
| `src` | `b` / `g` / `a` | proses pengirim: background, glance, app |
| `ok`, `er` | int 0..1e9 | jumlah kumulatif request sukses / gagal sejak install atau reset |
| `ms`, `mx` | int 0..1e9 | latensi request (ms) dan maksimumnya (`> 0` masuk agregasi) |
| `mem` | int 0..1e9 | memori terpakai saat ini (byte) |
| `mb`, `mg`, `ma` | int 0..1e9 | puncak memori background / glance / app (byte) |
| `nf` | int 0..1e9 | jumlah notifikasi |
| `bat` | int 0..100 | baterai (%) |
| `dm` | int 0..2 | mode layar saat header dibuat: 0 menyala penuh, 1 always-on, 2 mati (*1.0.1+*) |
| `ch` | `0` / `1` | sedang dicas *(1.1.0+)* |
| `uv` | versi, `old`, `none` | versi app sebelum ini, dikirim sampai sukses sekali setelah update (`old` = sebelum 1.1.0, `none` = pasang baru atau Storage hilang) *(1.1.0+)* |
| `ct` | int ≥ 0 | kapan setelan terakhir diubah; `0` = jam nggak punya setelan dan minta cadangan (bagian 3c) *(1.1.0+)* |
| `sl` | `kiri,kanan` | instance id pilihan slot, kosong = otomatis *(1.1.0+)* |
| `le` | int -99999..99999 | kode error terakhir (`0` = `UNKNOWN_ERROR` bila disertai `let`, lainnya dianggap kosong) |
| `let` | int > 0 | waktu error terakhir (Unix detik) |
| `ver` | `[0-9A-Za-z._-]{1,16}` | versi app |
| `wt` | int > 0 | jam jam tangan saat header dibuat (Unix detik); server menghitung `rx - wt` *(0.3.3+)* |
| `nk` | `[cgxo][arwlb]` + persen 0..100 opsional | notifikasi terakhir: provider `c` Claude / `g` Gemini / `x` Codex / `o` Other, jenis `a` peringatan threshold 5h, `r` reset 5h, `w` reset 5h tapi 7d masih ≥ 90%, `l` peringatan limit mingguan, `b` reset mingguan *(`l`/`b` sejak 1.0.0)* (mis. `ca93`, `gr`, `xa85`) *(0.3.3+, `x`/`o` sejak 0.7.0)* |
| `nt` | int > 0 | waktu notifikasi terakhir (jam jam tangan) *(0.3.3+)* |
| `bs` | int 0..1e9 | jumlah background yang melewati request karena HP terputus *(0.3.3+)* |
| `al`, `at` | `0`/`1`, int 50..100 | setelan Alerts (nyala/mati) dan threshold-nya *(0.3.3+)* |
| `pv` | `a.b.c` (int 0..999999999) | halaman 1/2/3 dilihat (kumulatif) *(0.3.3+)* |
| `ux` | `a.b.c.d.e` | START ditekan, Settings dibuka, Diagnostics dibuka, aksi `Open` notifikasi, glance tampil *(0.3.3+)* |
| `ec` | `<kode>x<jumlah>`, maks 3, dipisah `,` | kode error terbanyak dari histogram jam, mis. `-104x12,-2x3` *(0.3.3+)* |
| `fw`, `cq` | `27.12`, `5.2.0` | firmware jam (`DeviceSettings.firmwareVersion`) dan versi Connect IQ (`monkeyVersion`); naik prioritas tiap request ke-12 dan saat app dibuka *(0.3.3+)* |

- Header jam lama (0.3.0–0.3.2) tetap diterima apa adanya; field baru cuma muncul di ringkasan kalau ada jam yang mengirimnya.

- Server menambahkan `rx` (waktu terima, Unix detik) lalu `LPUSH` + `LTRIM 0 199` (pipeline) ke list Redis `t3-gauge:diag:watch` (bisa diganti lewat env `DIAG_STORAGE_KEY`). Hanya **200 entri terakhir** yang disimpan.
- Biaya kuota: +2 command Upstash per `GET /api/usage` ber-header (total 3 command per GET: `GET` snapshot + pipeline `LPUSH`/`LTRIM`), dengan **0 invocation Vercel tambahan**. Memperhitungkan background 5 menit + glance + app, tambahannya ~21.500–26.300 command/bulan (lihat `docs/kuota-layanan.md`).
- Kalau header memuat `bat`, pipeline yang sama menambah satu `HSET` ke riwayat baterai per jam (bagian 3b). `HSET` cuma dikirim kalau pasangan (jam, `bat`) berbeda dari yang terakhir ditulis instance itu, jadi biasanya ~1–2 command per jam, bukan per request.

### 3b. Riwayat baterai jam (per jam, 14 hari)

Tujuan: angka objektif pemakaian baterai per hari supaya optimasi jam bisa diukur sebelum/sesudah.

- **Penyimpanan:** satu hash Redis `t3-gauge:diag:battery` (ganti lewat env `BATTERY_STORAGE_KEY`) yang dipakai sebagai ring buffer 336 slot (14 hari x 24 jam). Field = `floor(rx / 3600) % 336`, nilai = `rx:bat:src[:dm[:ch]]` (mis. `1797252120:98:b:1:0`; `src` `-` kalau header nggak menyebutnya, `:dm` cuma kalau header memuat mode layar). Request berikutnya di jam yang sama menimpa slot itu (sampel terakhir menang), dan slot milik 14 hari lalu tertimpa slot yang sama hari ini, jadi hash nggak pernah lebih dari 336 field (~9 KB) dan nggak butuh `LTRIM`/`HDEL`/`EXPIRE`. Waktu sampel = waktu terima server (`rx`), bukan jam jam tangan.
- **Biaya:** `HSET` ikut pipeline `LPUSH`/`LTRIM` yang sudah ada (tetap 1 HTTP round trip). Dedupe di memori instance: `HSET` dilewati kalau (jam, `bat`) sama dengan yang terakhir ditulis. Biasanya ~1–2 command per jam (~1,5–3 ribu/bulan); batas atas kalau semua `GET` menulis ~13 ribu/bulan. Dedupe itu best effort per instance (instance dingin menulis ulang sekali), nggak memengaruhi kebenaran data selain kemungkinan selisih 1% di jam yang sama.
- **Drain rate** (`GET /api/diag` -> `watch.batteryHistory.drain.h24` dan `.d7`, jendela 24 jam dan 7 hari mundur dari sekarang). Sampel diurutkan, lalu tiap pasangan berurutan (a, b) diperlakukan begini:
  - `b.bat > a.bat`, atau dua-duanya `ch=1` = cas, pasangan **dibuang** dan waktunya dihitung ke `excluded.chargingHours`;
  - jarak waktu > 3 jam = jam jauh dari HP atau mati, bisa menyembunyikan sesi cas, pasangan **dibuang** dan waktunya dihitung ke `excluded.gapHours`;
  - selain itu: `turun = a.bat - b.bat` selama `dt` detik (bat sama = turun 0).
  - `pctPerDay = jumlah(turun) / jumlah(dt) x 86400`, satu desimal. `dataHours` = jumlah `dt` yang dipakai, `pairs` = jumlah pasangan. `null` kalau belum ada pasangan yang bisa dipakai.
  - Keterbatasan: baterai dalam bilangan bulat (selisih beruntun saling menghapus kecuali di ujung segmen, jadi error ~±1% per segmen tanpa cas), dan saat jam di charger penuh (100% terus) waktunya dihitung sebagai turun 0 sehingga drain rate sedikit terlalu rendah. Bandingkan dua kondisi lewat `dataHours` yang cukup (> ~20 jam untuk 24h) dan jam yang sama-sama tanpa cas panjang.

---

### 3c. Cadangan setelan jam *(1.1.0+)*

Setelan di jam (Alerts, Alert at, slot kiri/kanan) cuma ada di Storage app, dan hilang kalau app di-uninstall. Karena itu server menyimpan salinannya:

- Jam mengirim `al`, `at`, `ct`, `sl` setelah setelan berubah (sampai sukses sekali) dan ±1x/jam. Server menyimpannya di key `t3-gauge:watch:settings` (env `SETTINGS_STORAGE_KEY`) cuma kalau isinya beda dan `ct`-nya nggak lebih tua.
- Jam tanpa setelan mengirim `ct=0`. Cuma untuk request itu respons `GET /api/usage` memuat `cfg`: cadangan `{ct, al, at, s0, s1}`, atau `{ct: 0}` kalau belum ada. Nilai default jam nggak pernah menimpa cadangan.
- Perubahan versi, perubahan setelan, dan setelan yang hilang dicatat di list `t3-gauge:diag:changes` (env `CHANGES_STORAGE_KEY`, maks 50) dan tampil di `GET /api/diag` -> `watch.settings`.
- Biaya: 1 `GET` Redis ±1x/jam, plus beberapa command saat ada perubahan. Tanpa request HTTP tambahan dari jam.

### 4. Baca telemetri — `GET /api/diag`

Untuk debugging dari laptop, bukan untuk jam.

**Autentikasi:** `Authorization: Bearer <PUSH_SECRET>` (wajib, perbandingan timing-safe). `READ_TOKEN` dan `?t=` ditolak `401`.

**Query:**
- `?limit=N` = jumlah `events` yang dikembalikan, default 50, di-clamp ke 1..200 (nilai bukan bilangan bulat jatuh ke default).
- `?battery=N` = sertakan `N` sampel baterai per jam terbaru di `watch.batteryHistory.series` (terlama dulu), 0..336; default 0 (tanpa seri).

**Response `200 OK`** (`Content-Type: application/json`, `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`):

```json
{
  "v": 1,
  "now": 1797252130,
  "snapshot": { "rx": 1797252109, "age": 21, "t": 1797252106 },
  "watch": {
    "latest": { "v": 1, "src": "b", "ok": 12, "ms": 612, "bat": 98, "rx": 1797252120 },
    "lastSeenAgeSec": 10,
    "count": 120,
    "summary": {
      "bySrc": { "b": 60, "g": 60, "a": 0 },
      "latencyMs": { "avg": 61, "p95": 114, "max": 1840 },
      "peakMemBytes": { "b": 14208, "g": 11200, "a": 18400 },
      "battery": { "latest": 98, "min": 50, "max": 99 },
      "lastError": { "code": -104, "at": 1797324000 },
      "lastNotif": { "code": "ca93", "provider": "claude", "kind": "alert", "pct": 93, "at": 1797251000, "rx": 1797251100 },
      "ui": { "pages": [12, 3, 4], "start": 5, "settings": 1, "diagnostics": 1, "open": 0, "glance": 40, "rx": 1797252120 },
      "clockSkewSec": { "latest": 2, "min": -1, "max": 4, "count": 118 },
      "firmware": { "fw": "27.12", "ciq": "5.2.0" },
      "settings": { "alerts": true, "at": 90 },
      "bleSkips": 3,
      "topErrors": [ { "code": -104, "count": 12 }, { "code": -2, "count": 3 } ]
    },
    "batteryHistory": {
      "windowDays": 14,
      "samples": 300,
      "firstAt": 1796044800,
      "lastAt": 1797252120,
      "drain": {
        "h24": { "pctPerDay": 18.2, "dataHours": 20, "pairs": 20 },
        "d7": { "pctPerDay": 21, "dataHours": 140.5, "pairs": 140 },
        "aod": { "pctPerDay": 24, "dataHours": 90, "pairs": 90 },
        "off": { "pctPerDay": 11, "dataHours": 40, "pairs": 40 }
      },
      "excluded": { "chargingHours": 6, "gapHours": 0 },
      "series": [ { "t": 1797248520, "bat": 91, "src": "b" } ]
    },
    "events": [ { "v": 1, "src": "b", "rx": 1797252120 } ]
  }
}
```
*(angka contoh karangan)*

- `watch.batteryHistory.drain.aod` / `.off` *(1.0.1+)*: drain rate khusus waktu layar always-on / mati selama 14 hari; pasangan sampel dihitung hanya kalau dua-duanya melaporkan mode yang sama.
- `watch.batteryHistory`: ringkasan riwayat baterai per jam (bagian 3b; `series` hanya muncul dengan `?battery=N`). `null` kalau pembacaannya gagal, bagian lain laporan tetap keluar.
- `snapshot`: info snapshot usage terakhir (`null` kalau belum ada atau gagal dibaca).
- `watch.latest` / `lastSeenAgeSec`: entri terbaru dan umurnya (`null` kalau belum ada).
- `watch.count` dan `summary` dihitung dari **semua entri tersimpan (maks 200)**; `events` (terbaru dulu) dipotong sesuai `limit`.
  - `latencyMs.avg`/`p95` (nearest-rank) dari `ms > 0`; `max` dari `ms > 0` dan `mx > 0`.
  - `peakMemBytes.<src>` = maksimum `mb`/`mg`/`ma` serta `mem` (`> 0`) yang dikirim proses itu.
  - `battery.latest` dari entri terbaru yang punya `bat`.
  - `lastError` = entri terbaru dengan `le != 0`, atau `le == 0` yang disertai `let` (`UNKNOWN_ERROR`), atau `null`.
  - *(0.3.3+)* `lastNotif`, `ui`, `firmware`, `settings`, `bleSkips`, `topErrors` = nilai dari entri **terbaru yang mengirim field itu** (sudah diterjemahkan; `null` kalau belum pernah ada). Counter `ui`/`bleSkips`/`topErrors` kumulatif di jam sejak install atau Reset stats.
  - *(0.3.3+)* `clockSkewSec` = `rx - wt` per entri (server dikurangi jam tangan, termasuk waktu tempuh request ~1–3 dtk): terbaru, min, maks, dan jumlah entri. Selisih besar bikin jam reset di jam tangan meleset.

**Error:** `401 unauthorized`, `405 method_not_allowed` (header `Allow: GET`), `500 server_misconfigured` (env `PUSH_SECRET` kosong) atau `storage_error`.

```bash
curl -s -H "Authorization: Bearer $PUSH_SECRET" "https://t3-gauge.vercel.app/api/diag?limit=10"
```

---

## Pilihan Storage & Verifikasi Limit Gratis

Kebutuhan beban kerja untuk push rutin + baca berkala dari jam:
- **Write (tiap 5 menit):** maks `12 × 24 × 30 = 8.640` write/bulan.
- **Write (tiap 1–2 menit):** maks `43.200` write/bulan (1 menit, 24/7) atau `21.600` write/bulan (2 menit, 24/7); realistis 12 jam/hari = `10.800–21.600` write/bulan.
- **Read (jam tiap 5 menit):** maks `8.640` read/bulan.
- **Total worst-case (push 1 menit 24/7 + read 5 menit 24/7):** `~51.840` commands/bulan (~0,02 cmd/detik).
- **Data:** 1 key, <300 byte.

Perbandingan opsi storage di Vercel (diverifikasi langsung ke dokumentasi resmi):

| Opsi Storage | Kuota Gratis (Hobby / Free Tier) | Cocok untuk push tiap 1–5 menit? |
|---|---|---|
| **Upstash Redis (Vercel Marketplace)** *(dipilih)* | **500.000 commands/bulan** (tanpa cap harian), **10.000 cmd/detik**, 256 MB data, 10 GB bandwidth/bulan ($0 permanen, tanpa kartu kredit) | **Ya** — bahkan di frekuensi 1 menit 24/7 (~51.840 cmd/bulan) baru ~10,4% dari kuota bulanan dan jauh di bawah batas 10.000 cmd/detik; atomic overwrite 1 key via HTTP/REST (`@upstash/redis`), langsung konsisten tanpa cache basi. |
| Vercel Blob | **2.000 Advanced Operations (`put()`) / bulan**, 10.000 Simple Operations/bulan, 10 GB transfer/bulan | **Tidak** — setiap `put()` dihitung 1 Advanced Operation. Push rutin menabrak hard-cap Hobby dalam hitungan hari dan terblokir hingga reset 30 hari. |
| Vercel Global Config *(dulu Edge Config)* | **100 writes / bulan**, 100.000 reads/bulan, 1 MB store | **Tidak** — dirancang untuk config jarang berubah (feature flags). 100 writes habis dalam beberapa jam. |
| Vercel Runtime Cache | Ephemeral per-region cache | **Tidak** — bukan penyimpanan persisten; bisa ter-evict kapan saja. |

> Catatan: `@vercel/kv` (first-party Vercel KV lama) sudah sunset dan digantikan oleh **Upstash Redis** lewat Vercel Marketplace (`@upstash/redis`). Kode di `lib/store.ts` mendukung env var `UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN` sekaligus fallback `KV_REST_API_URL` + `KV_REST_API_TOKEN` (yang di-inject oleh `vercel install upstash/upstash-kv`).

Untuk compute-nya sendiri, Vercel Hobby plan menyediakan **1.000.000 Function Invocations/bulan**, **4 CPU-jam Active CPU**, **360 GB-jam Provisioned Memory**, dan **100 GB Fast Data Transfer** — bahkan di frekuensi push 1 menit 24/7 (~51.840 invocations/bulan), beban kita masih ~5,2% dari kuota gratis.

### Sumber Dokumentasi Resmi
- Vercel Functions (Node.js runtime & Web Standard API): https://vercel.com/docs/functions/runtimes/node-js
- Vercel Hobby Plan limits: https://vercel.com/docs/plans/hobby
- Vercel Storage overview (Blob, Global Config, Runtime Cache, Marketplace): https://vercel.com/docs/storage
- Vercel Blob usage & pricing (Hobby 2.000 Advanced Operations/bulan): https://vercel.com/docs/vercel-blob/usage-and-pricing
- Vercel Global Config limits & pricing (Hobby 100 writes/bulan): https://vercel.com/docs/global-config/global-config-limits
- Upstash Redis pricing & billing limits (Free tier 500K commands/bulan, 10.000 cmd/detik, tanpa batas harian, 256 MB): https://upstash.com/docs/redis/overall/billing dan https://upstash.com/pricing/redis
- Garmin Connect IQ `Toybox.Communications` (`makeWebRequest` & `HTTP_RESPONSE_CONTENT_TYPE_JSON`): https://developer.garmin.com/connect-iq/api-docs/Toybox/Communications.html

---

## Tes Lokal

```bash
cd endpoint
npm install
npm run typecheck
npm test          # menjalankan semua test/*.test.ts
```

Suite `test/usage.test.ts` menguji:
- `404` saat storage kosong
- Autentikasi `POST` & `PUT` (`PUSH_SECRET`) dan isolasi token (tidak bisa pakai `READ_TOKEN` untuk tulis atau `PUSH_SECRET` untuk baca)
- Autentikasi `GET` lewat `Authorization: Bearer`, `X-Read-Token`, dan `?t=`, termasuk urutan prioritasnya (Bearer salah nggak diselamatkan `?t=` yang benar)
- Header `Content-Type: application/json`, `Cache-Control: no-store`, `X-Snapshot-Age`
- Payload contoh berformat snapshot `pusher/sample-snapshot.mjs` (total response <300 byte)
- Batas ukuran 2048 byte (tepat 2048 lolos, 2049 ditolak `413` termasuk body streaming tanpa `Content-Length`)
- Validasi JSON rusak, non-object, key terlarang (`__proto__`), nesting dalam, skema snapshot (`{}`, `v` bukan `1`, `t` bukan angka ditolak), serta pencegahan spoofing `rx`/`age`; body yang ditolak nggak menimpa snapshot tersimpan
- Fail-closed saat env secret kosong / storage error (`500`) dan JSON `405` + `Allow` untuk method lain (termasuk `PATCH`/`DELETE` lewat `api/usage.ts` & `api/diag.ts`)

Suite `test/store.test.ts` menguji store snapshot dan store diag memakai satu client Redis bersama (client palsu bisa di-inject).
- End-to-end HTTP `fetch()` ke server lokal

Suite `test/battery.test.ts` menguji encode/decode sampel, ring buffer 336 slot (slot 14 hari lalu tertimpa), dedupe `HSET`, perhitungan drain rate (pasangan cas dan jarak > 3 jam dibuang, jendela 24 jam/7 hari), `?battery=N`, dan `batteryHistory: null` saat cuma pembacaan baterai yang gagal.

Suite `test/diag.test.ts` menguji:
- Parser `X-T3G-Diag`: semua key valid, wajib `v=1`, key asing & nilai di luar batas dibuang, header > 256 byte / non-ASCII ditolak, key dobel dan `__proto__` tidak bisa menimpa apa pun
- Piggyback di `GET /api/usage`: entri tersimpan dengan `rx` server, respons tidak berubah, tetap dicatat saat 404, tidak dicatat saat token salah, `GET` tetap 200 saat diag store error, list dipotong ke 200 entri
- `GET /api/diag`: tolak `READ_TOKEN`/`?t=`/tanpa auth, terima `PUSH_SECRET`, `405` + `Allow: GET`, kondisi kosong, agregasi summary (avg, p95 nearest-rank, max, memori puncak, baterai, error terakhir), clamp `limit`, dan `storage_error`

---

## Langkah Deploy ke Vercel Production

Setelah `npx vercel login` di akun Vercel:

```bash
cd endpoint

# 1. Buat & link project baru bernama "t3-gauge"
npx vercel link --yes --project t3-gauge

# 2. Provision Upstash Redis gratis lewat Vercel Marketplace (otomatis inject env vars)
npx vercel install upstash

# 3. Upload secret acak dari endpoint/.env.local ke Vercel Production
#    (pakai nilai PUSH_SECRET dan READ_TOKEN yang sudah di-generate di endpoint/.env.local)
npx vercel env add PUSH_SECRET production
npx vercel env add READ_TOKEN production

# 4. Deploy production
npx vercel deploy --prod --yes
```

Setelah deploy, salin nilai `PUSH_SECRET` dari `endpoint/.env.local` ke `pusher/.env` (bersama `PUSH_URL=https://t3-gauge.vercel.app/api/usage`), dan masukkan URL + `READ_TOKEN` ke `watch/.env`.
