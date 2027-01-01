# Kuota layanan: Upstash + Vercel

Hitungan pemakaian per bulan setelah sistemnya dibuat "hampir realtime": pusher jalan tiap 1 menit, jam tetap ambil data di background tiap 5 menit, ditambah request saat glance tampil dan saat app dibuka atau START ditekan.

## Berapa command per request

Satu request ke endpoint = 1 invocation Vercel Function:

- `GET /api/usage` (tanpa header diag) → `store.get()` → **1 command Redis** (`GET`)
- `GET /api/usage` (dengan header `X-T3G-Diag` dari jam v0.3.0+) → `store.get()` + pipeline `LPUSH` & `LTRIM 0 199` → **3 command Redis** (masih **1 invocation Vercel**)
- `GET /api/usage` dengan header diag yang memuat `bat`: pipeline yang sama menambah `HSET` riwayat baterai per jam, tapi cuma kalau pasangan (jam, `bat`) berbeda dari yang terakhir ditulis instance itu → **+1 command, kira-kira 1–2 kali per jam** (bukan tiap request)
- `PUT /api/usage` → `store.set()` → **1 command Redis** (`SET`)
- `GET /api/diag` (manual dari laptop via `pusher/health.mjs`) → `store.get()` + `LRANGE` + `HGETALL` riwayat baterai → **3 command Redis**

Request yang ditolak (401/413) nggak menyentuh Redis, tapi tetap dihitung sebagai invocation.

## Frekuensi

| Sumber | Aturan | Batas atas |
|---|---|---|
| Pusher (laptop) | Dicek tiap 1 menit. PUT hanya kalau angka berubah (waktu reset dibulatkan 5 menit untuk perbandingan, jadi jitter detik nggak dihitung), atau heartbeat tiap 10 menit (`HEARTBEAT_SEC`). PUT yang gagal di level jaringan dicoba ulang sekali setelah 3 detik; itu bukan invocation tambahan kalau request pertama nggak pernah sampai | 1 per menit |
| Refresh T3 (bukan ke endpoint) | Per provider yang cache-nya > 3 menit (`MAX_CACHE_AGE_SEC`; Antigravity > 5 menit 20 dtk, di luar jendela throttle probe T3), maksimal sekali per 3 menit (`REFRESH_COOLDOWN_SEC`). Kalau refresh gagal atau benar-benar nggak menjalankan probe (`checkedAt` nggak maju, termasuk setelah menunggu probe async Antigravity), jedanya digandakan: 3, 6, 12, 24, lalu 30 menit (`REFRESH_MAX_COOLDOWN_SEC`) sampai berhasil. T3 tertutup = nggak ada refresh sama sekali. Detail: `docs/riset-t3-usage.md` | 1 per 3 menit (Claude), 1 per ~5,5 menit (Antigravity saat interval T3 sendiri berhenti), 1 per 30 menit (gagal terus) |
| Background jam | Temporal event 5 menit (minimum Connect IQ) | 1 per 5 menit |
| Glance | Saat tampil, maksimal sekali per 60 detik (`Fetch.GLANCE_MIN_SEC`) | 1 per menit selama dilihat |
| App penuh | Saat dibuka (kecuali baru sukses < 10 detik) + tiap tekan START | sesuai pemakaian |

T3 sendiri juga memperbarui cache limit tanpa disuruh. Waktu dicek, umur cache berkisar 40 detik sampai 4,5 menit, jadi refresh dari pusher cuma menambal saat T3 sedang diam. Batas rate limit penyedia untuk endpoint usage nggak terdokumentasi resmi. Karena itu kupilih jeda 3 menit, ujung yang aman dari rentang 2–3 menit.

## Hitungan per bulan (30 hari = 43.200 menit)

| Pos | Invocation (worst / realistis) | Command Redis (worst / realistis) |
|---|---:|---:|
| PUT pusher | 43.200 / ~10.000 | 43.200 / ~10.000 |
| GET background (3 cmd/GET) | 8.640 / 8.640 | 25.920 / 25.920 |
| GET glance (3 cmd/GET) | ~3.000 / ~1.500 | ~9.000 / ~4.500 |
| GET app + START (3 cmd/GET) | ~1.500 / ~600 | ~4.500 / ~1.800 |
| HSET riwayat baterai (per jam, dedupe) | 0 (ikut GET di atas) | ~13.100 (batas atas: semua GET menulis) / ~2.000 |
| **Total** | **~56.300 / ~20.700** | **~95.700 / ~44.200** |

*(Asumsi PUT: worst = angka berubah tiap menit 24/7; realistis = laptop nyala ~12 jam/hari, heartbeat 10 menit + perubahan saat dipakai. Glance: 100x vs 50x lihat/hari; app: 50x vs 20x/hari. `GET /api/diag` manual dari laptop kecil banget dan diabaikan.)*

- **Upstash free tier: 500.000 command per bulan**, tanpa batas harian. Termasuk telemetri `X-T3G-Diag` dan riwayat baterai, worst case terpakai **~19,1%**, realistis **~8,8%**. Bandwidth: ~300 byte x 56 ribu ≈ 17 MB dari jatah 10 GB. Sejak jam v0.3.3 header diag bisa sampai ~240 byte (budget jam; server tetap membatasi 256 byte) dan tiap entri JSON di Redis jadi ~350–450 byte: jumlah command **nggak berubah** (tetap 3 per GET), bandwidth naik jadi kira-kira ~500 byte x 56 ribu ≈ 28 MB, dan list 200 entri ≈ 90 KB dari 256 MB data. Hash riwayat baterai paling banyak 336 field (~9 KB).
- **Vercel Hobby:** docs saat ini menulis 1.000.000 invocation per bulan. Ada halaman lama dan laporan komunitas yang menyebut 100.000. Karena telemetri menumpang di `GET /api/usage`, jumlah invocation nggak bertambah—pakai angka terkecil pun, worst case cuma ~56% dan yang realistis ~21%.

## Sumber (dicek 14 Des 2026)

- Upstash billing & free tier: https://upstash.com/docs/redis/overall/billing, https://upstash.com/pricing/redis
- Vercel Hobby & function invocations: https://vercel.com/docs/plans/hobby, https://vercel.com/docs/pricing/serverless-functions; selisih 1M vs 100K: https://community.vercel.com/t/vercel-hobby-plan-function-invocation-limit-discrepancy-1-million-vs-100k-notification/32767
- Temporal event minimum 5 menit: https://developer.garmin.com/connect-iq/api-docs/Toybox/Background.html
- Glance boleh request web: SDK docs Core Topics > Glances ("Most functionality supported in Widget is still supported when running as a Glance, such as accessing application storage and making web requests"), https://developer.garmin.com/connect-iq/core-topics/glances/
