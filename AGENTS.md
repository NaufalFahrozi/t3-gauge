# AGENTS.md: t3-gauge

Instruksi proyek sekaligus serah terima antar thread/model (Claude & Gemini). Baca ini dulu sebelum kerja. **Repo ini publik** (github.com/NaufalFahrozi/t3-gauge): apa pun yang di-commit bisa dibaca siapa saja.

## Tujuan

**Nama: T3 Gauge** (dulu `garmin-ai-usage`, diganti 15 Des 2026 atas keputusan Nopal). Read-only: cuma menampilkan usage/limit, bukan remote control; app T3 lain untuk jam ini nanti dapat nama sendiri (`T3 <fungsi>`). Jangan tambahkan "Garmin" ke nama produk (merek Garmin; platform cukup dijelaskan di deskripsi/README).

Glance + app Connect IQ untuk **Garmin Forerunner 165 (non-music, device id `fr165`)** yang menampilkan usage/limit AI dari **T3 Code** di laptop: **Claude** (sesi 5 jam + mingguan + reset credit) dan **Antigravity/Gemini** (sesi 5 jam + mingguan, plus kuota Claude/GPT via Antigravity). Pemakaian pribadi (sideload), bukan untuk Connect IQ Store.

## Arsitektur

```
T3 Code (laptop) -> pusher/push.mjs -> endpoint/ (Vercel + Upstash Redis) -> HP (Garmin Connect) -> fr165
```

- `pusher/`: Node 22+ tanpa dependency, dipanggil tiap 1 menit. Baca `~/.t3/caches/{claudeAgent,antigravity}.json`; kalau `checkedAt` > 3 menit, refresh per provider (`server.refreshProviders {limitsOnly:true, instanceId}` + `server.getConfig` lewat WebSocket dengan token T3 jangka pendek `orchestration:read`, TTL 5m, nggak pernah di-print, selalu di-revoke) (Antigravity baru diminta setelah throttle probe T3 300 dtk + margin, lalu pusher menunggu ≤15 dtk karena probe-nya async; `fresh:true` cuma setelah 2 refresh beruntun nggak menghasilkan probe; backoff 3→30 menit hanya untuk kegagalan nyata; detail `docs/riset-t3-usage.md`; state tervalidasi di `pusher/out/state.json`); saat T3 tutup dicatat sebagai idle skip `t3-closed` tanpa error. Ringkas jadi snapshot ~175 byte. `--dry-run` tulis `pusher/out/snapshot.json`; mode normal `PUT` (dedupe key dengan reset dibulatkan ke 5 menit + heartbeat 10 menit, retry jaringan 1x; `--force` untuk paksa) ke `PUSH_URL` dengan `Authorization: Bearer PUSH_SECRET` (dari `pusher/.env`, di-gitignore).
- `pusher/dev-server.mjs`: sajikan `pusher/out/snapshot.json` di `http://127.0.0.1:8787/api/usage` untuk simulator. `pusher/sample-snapshot.mjs [--kritis] [--stale] [--laptop-off] [--t3-closed] [--weekly-out] [--standalone]`: tulis snapshot **contoh** (angka karangan) untuk simulator & screenshot.
- `pusher/scheduler/register-task.ps1`: daftar Task Scheduler tiap 1 menit (`conhost --headless`, log `pusher/out/pusher.log` dirotasi 1 MB). **Sudah didaftarkan** (15 Des 2026, izin Nopal; task `t3-gauge-pusher`, cuma saat login). Hapus: `pusher\scheduler\unregister-task.ps1`. Hitungan kuota Upstash/Vercel: `docs/kuota-layanan.md`.
- Telemetri (v0.3.3): jam kirim `X-T3G-Diag` (urut prioritas, anggaran 240 B; begitu satu pasangan nggak muat, sisanya dilewati, cuma `ec` yang menyusut 3→2→1) berisi counter fetch/latency/RAM + `wt` (jam tangan → skew `rx - wt`), `nk`/`nt` notif terakhir, `al`/`at`, `bs` skip BLE, `dm` mode layar (0 menyala, 1 always-on, 2 mati; dari v1.0.1, dipakai `drain.aod`/`drain.off`), `pv`/`ux` counter UI (modul app-only `UiStats`, di memori lalu key `"ui"` yang cuma ditulis app saat hide/`onStop`; glance tampil ditahan lalu ke key `"gs"`), `ec` top error, `fw`/`cq`. `/api/diag` menerjemahkannya (`lastNotif`, `ui`, `clockSkewSec`, ...). Pusher: `events.jsonl` (+ `issueMs`/`rpcMs`/`revokeMs`, `cacheAgeBy`) dan `history.jsonl` (baris tiap isi snapshot berubah); `node pusher/health.mjs [--history [jam]]`. Semua di `pusher/out/` (gitignored).
- `endpoint/`: Vercel Function `GET/POST/PUT /api/usage` (validasi ketat `v === 1` & `t` numerik pada `PUT`/`POST`, JSON `405` untuk `PATCH`/`DELETE`, prioritas token `GET`: `Authorization: Bearer` > `X-Read-Token` > `?t=`) dan `GET /api/diag` (`PUSH_SECRET`), berbagi satu klien Upstash Redis (`getDefaultRedis()`). **Live:** `https://t3-gauge.vercel.app/api/usage` (secret di `endpoint/.env.local`, sudah disalin ke `pusher/.env` dan `watch/.env`, semuanya gitignored). Project Vercel `t3-gauge` tersambung ke repo GitHub (Root Directory `endpoint`), jadi **setiap push ke `main` otomatis deploy production**; `vercel deploy` dari folder `endpoint/` gagal karena Root Directory. Kontraknya di `endpoint/README.md`; ubah dengan hati-hati karena jam bergantung padanya.
- `watch/`: Monkey C, `type="watch-app"` + glance. Background temporal event tiap 5 menit -> skip web request jika BLE disconnected (`-104`), kalau terhubung `makeWebRequest` GET `Config.SNAPSHOT_URL` (header `Authorization: Bearer READ_TOKEN` + `X-T3G-Diag`) -> `Fetch.persist` tulis `Application.Storage` langsung dari background (API 3.2+, skip tulis ulang jika `t` & `rx` sama) -> `Alerts.mc` (background-only, bitmask `:dismissPrevious` per provider agar notif Claude & Gemini tidak saling hapus) -> tepat satu `Background.exit(null)` -> `onStorageChanged`/`onBackgroundData` gambar ulang. Selain itu glance request sendiri saat tampil (maks 1x/60 dtk, Storage `at`) dan app request saat dibuka (kecuali sukses < 10 dtk lalu atau balik dari Settings, Storage `ok`) + tiap START (spinner 200 ms memakai cache view, bukan baca Storage tiap frame). Helper format app dipisah ke `Fmt.mc` agar bytecode glance hemat. Gagal ambil data: snapshot lama tetap, error diabaikan hanya jika request mulai sebelum sukses terakhir (`:context`). `WatchUi` hanya dipanggil kalau proses punya UI (`_hasUi` di `T3GaugeApp`).
- Desain tampilan (putaran 5 + putaran 6 `v0.4.0`): **semua angka & gauge di jam = persen SISA, hitung mundur 100→0 seperti baterai** (keputusan Nopal; snapshot/endpoint/Diag tetap persen terpakai, dibalik cuma di tampilan lewat `Store.leftOf`/`pctText`/`leftText` & `Alerts.leftText`; ambang & warna tetap dari persen terpakai: hijau sisa > 30%, amber 11–30%, merah ≤ 10%; jalur cincin/bar merah redup `Store.trackColor` saat sisa 0%). Glance = logo + bar sisa sesi/mingguan (46 px) + persen sisa permanen (`58%`, atau `7% ↻1h` mulai sisa ≤ 30%, atau ikon jam + persen redup saat data lama); app hal 1 = dua gauge konsentris (busur = sisa; cincin dalam 13 px, ujung bulat agar 1% terlihat) + `5h 58% left` (38 px Bold) + `↻ 2h14m` + `7d 37%` (atau `7d 22% · 2d` saat sisa ≤ 30%); hal 2 = detail Claude (bar `5-hour`/`Weekly` + jam reset lokal + `1 reset credit` & kedaluwarsanya); hal 3 = detail Gemini (bar `5-hour`/`Weekly` + `Claude & GPT in Antigravity` cuma kalau > 0%); footer (20 px) = spinner / ikon error + kata + umur / `Laptop off` vs `T3 closed` + umur; menu Settings di jam (tahan UP, `Settings.mc`) untuk toggle `Alerts` dan putar `Alert at` (`5h at 20/10/5% left`; disimpan tetap sebagai terpakai 80/90/95 di Storage `nAt`). Notifikasi opsional dari background dengan 10 ikon 56x56 RGBA (`warn`/`crit`/`full`/`reset`/`resetw`, `automaticPalette="false" dithering="none" compress="true"` -> 16-bpp + alpha plane `flags=0x001f`, fallback 3 lapis), teks anti-basi berjam lokal **24 jam selalu** (`Alerts.clockText`, tanpa AM/PM apa pun setelan jam), dan aksi START `"Open"` yang langsung membuka halaman detail provider terkait (`Notifications.registerForNotificationMessages` di foreground). Detail & alasan: `docs/desain.md`. Jangan ubah arah desain tanpa Nopal.
- `caliber/`, `halo/`, `face-shared/` + `shared/`: Dua watch face: **T3 Gauge Caliber** (analog chronograph, UUID `6268872c3680446395e5e7f244ba65e0`, `T3GaugeCaliber.prg`) dan **T3 Gauge Halo** (digital bezel arcs, UUID `840dbcb3e74f42e0bbd4a793fc46a1ad`, `T3GaugeHalo.prg`), batas 128 KB. Keduanya membaca kuota dari complication privat app `"T3 Gauge data"` lewat `shared/Quota.mc` (0 fetch tambahan) + HR & baterai Garmin (`HEART_RATE`, `BATTERY`), tahan layar membuka app (`Complications.exitTo`). Font bitmap subset JetBrains Mono (nol polos) & Roboto Condensed Medium (`caliber/tools/make-assets.py`). Build sample (`--sample <state>`) ke `<prg>-sample.prg` (nggak pernah menimpa PRG rilis).
- Config jam: app sideload **nggak punya halaman setelan** di Garmin Connect (New Developer FAQ, lihat `docs/riset-connectiq.md` 5.1), jadi URL + READ_TOKEN dikompilasi: `watch/build.mjs` membaca `watch/.env` (gitignored) dan membuat `watch/source-local/Config.mc` + `watch/local.jungle` (gitignored). Default di repo (`watch/source-default/Config.mc`) = server lokal, tanpa token. Konstanta dipakai, bukan Properties, karena nilai Properties dari instalasi lama tetap tersimpan setelah update (terlihat di simulator). Jangan bagikan `.prg` hasil build dengan `.env` (token ada di dalamnya). `T3GaugeCaliber.prg` & `T3GaugeHalo.prg` nggak berisi token, tapi wajib dikompilasi dengan developer key `.der` yang sama agar bisa baca complication privat app.

Format snapshot `v:1` (detik Unix UTC; `t` = waktu cek T3 terbaru di antara provider, bukan waktu kirim, supaya data dari T3 yang mati tetap terdeteksi basi; reset 0 = nggak diketahui; persen -1 = nggak ada; pusher menolak kirim kalau semua provider kosong):
`{"v":1,"t":..,"c":{"k":..,"s":[pct,reset],"w":[pct,reset],"r":credits,"x":creditExpiry},"g":{"k":..,"s":[..],"w":[..],"o":[pct3pSesi,pct3pMgg]}}`. Endpoint menambah `rx` dan `age` saat GET.

## Perintah

```bash
node pusher/push.mjs --dry-run --verbose        # snapshot asli ke pusher/out/ (di-gitignore)
node pusher/health.mjs                          # laporan kesehatan end-to-end (pusher + /api/diag + USB logs)
node pusher/sample-snapshot.mjs                 # snapshot contoh untuk simulator/screenshot
node pusher/dev-server.mjs                      # server lokal untuk simulator
node pusher/push.mjs --t3-closed --dry-run      # simulasi T3 tertutup (sumber CLI resmi)
node pusher/login.mjs                           # status login Gemini tanpa T3 (login: --account <nama>)
# build watch: isi watch/.env (lihat .env.example; CIQ_DEV_KEY = developer key .der; salinan utama + cadangan lokal di LUAR semua repo, key diganti 28 Des 2026, lihat Progres terakhir)
node watch/build.mjs            # -> watch/bin/T3Gauge.prg (monkeyc -d fr165 -w -l 2; opsi --profile untuk -k)
node watch/build.mjs --run      # build + monkeydo ke simulator yang sudah terbuka (simulator.exe di folder bin SDK)
node watch/install.mjs          # sideload bin/T3Gauge.prg ke jam via MTP (opsi --build, --device "<nama>", --prg <path>)
node watch/logs.mjs             # tarik & ringkas CIQ_LOG.YAML / T3Gauge.TXT / ERR_LOG.txt via MTP (--enable / --disable)
node watch/test.mjs [--caliber|--halo]        # unit test Monkey C (Run No Evil) app / Caliber / Halo (alias: --face|--hairline)
node watch/build.mjs --caliber [--run]        # watch face Caliber -> bin/T3GaugeCaliber.prg (rilis)
node watch/build.mjs --caliber --sample normal|low|weekly|stale|est|codex|same|samew|blocked|blockedmix|empty [--run]
node --test pusher/*.test.mjs watch/*.test.mjs   # unit test skrip Node
node watch/install.mjs --caliber|--halo [--build]  # sideload watch face (hapus legacy Face/Hairline otomatis)
node watch/build.mjs --halo [--sample <state>]     # watch face Halo -> bin/T3GaugeHalo.prg
# visual README (Windows, Python + opencv/numpy/Pillow; angka contoh saja)
python docs/tools/capture_sim.py     # screenshot simulator -> docs/screenshots (SS_CALIBER=1, SS_HALO=1, SS_ONLY=..., SS_OUT=...)
python docs/tools/render_hero.py     # docs/media/hero.webp (60 FPS watch face + app); cek: docs/tools/check_hero.py
python docs/tools/make_dial_svgs.py     # docs/media/dial-anatomy-{dark,light}.svg
python docs/tools/make_caliber_svgs.py  # docs/media/caliber-anatomy-{dark,light}.svg
python docs/tools/make_halo_svgs.py     # docs/media/halo-anatomy-{dark,light}.svg
python docs/tools/make_arch_svgs.py     # docs/media/architecture-{dark,light}.svg
```

SDK yang dipakai saat ini: Connect IQ SDK 9.2.0 (`%APPDATA%\Garmin\ConnectIQ\Sdks\connectiq-sdk-win-9.2.0-...`).

Simulator: fr165 menolak `http://` (`-1001 SECURE_CONNECTION_REQUIRED`). Untuk tes dengan dev-server lokal, set `UseHttpsRequirements=0` di `%APPDATA%\Garmin\ConnectIQ\simulator.ini` saat simulator tertutup (sama dengan menu Settings > Use Device HTTPS Requirements), lalu kembalikan. Simulator membuka app ini dalam mode glance dan START nggak masuk ke tampilan penuh; untuk cek tampilan penuh, build salinan tanpa `getGlanceView` di folder sementara.

## Fakta teknis yang sudah diverifikasi

Sumber: SDK 9.2.0 terpasang (`Devices/fr165/compiler.json` & `simulator.json`, docs bundel SDK yang sama dengan developer.garmin.com/connect-iq/api-docs) + tes di simulator.

- `fr165` = Forerunner 165, API level 5.2.0, layar bulat 390x390 AMOLED, 16 bit/piksel, tanpa palet tetap, mendukung alpha blending. Tipe app yang ada: watchApp (768 KB), glance (64 KB), background (64 KB), datafield, watchFace. **Nggak ada tipe `widget`**, jadi pakai watch-app + glance. (`compiler.json`)
- Area konten glance 261x124 px mulai x=110, area ikon sistem 50x50 (`simulator.json`). `dc.getWidth()` glance mencakup area di luar lingkaran layar, jadi teks rata kanan kepotong; glance memakai teks rata kiri yang rapat.
- `AppBase.getGlanceView` didukung di Forerunner 165, sejak API 3.1.0. https://developer.garmin.com/connect-iq/api-docs/Toybox/Application/AppBase.html
- Temporal event minimal 5 menit dari event terakhir. https://developer.garmin.com/connect-iq/api-docs/Toybox/Background.html
- `Background.exit` meneruskan data ke app yang jalan, atau menyimpannya sampai app jalan lagi. (halaman yang sama)
- `makeWebRequest` kode `-1001` = `SECURE_CONNECTION_REQUIRED` (wajib https). https://developer.garmin.com/connect-iq/api-docs/Toybox/Communications.html
- Bitmap boleh diberi `scope="glance"` (`bin/resources.xsd` SDK).
- Tes di simulator: build dengan config lokal (URL lain + token dummy) -> request sampai ke dev-server dengan header Authorization.
- **Firmware menamai Storage & log app dari nama PRG saat PERTAMA dipasang (per UUID)**, dan menghapus `.prg` lewat MTP **tidak** meng-uninstall app (salinan terpasang tetap jalan). Sejak pasang ulang 16 Des 2026: `DATA/T3Gauge.DAT` + `LOGS/T3Gauge.TXT`. Uninstall bersih hanya lewat jam/Garmin Express, dan menghapus Storage (setelan + Diag). Update biasa (sideload ulang, UUID sama) mempertahankan Storage.
- T3: lihat `docs/riset-t3-usage.md` (nggak ada endpoint HTTP/MCP resmi untuk usage; data dari cache atau RPC WebSocket).
- Riset docs Connect IQ yang lebih lengkap: `docs/riset-connectiq.md`.

## Batasan (wajib)

- **Repo publik, jadi jangan commit secret atau data pribadi**: token T3, `PUSH_SECRET`, `READ_TOKEN`, URL ber-token, developer key Garmin (`*.der`), snapshot asli (`pusher/out/`), angka usage asli, path/username laptop. Dokumentasi & screenshot pakai `pusher/sample-snapshot.mjs`. Sebelum commit: `git status` + grep secret.
- **Jangan deploy, publish ke Connect IQ Store, atau mendaftarkan Task Scheduler tanpa izin Nopal.** Yang sudah diizinkan: repo GitHub publik ini dengan commit & push rutin, dan deploy `endpoint/` ke Vercel oleh thread endpoint.
- Logo Claude/Gemini di `watch/resources/drawables/` cuma dari aset resmi, sumbernya dicatat di `watch/resources/drawables/LOGOS.md`. Merek milik pemiliknya; cek ulang izinnya kalau suatu saat mau publish.
- Konfigurasi T3 Code read-only dari proyek ini. Token T3 cuma boleh scope `orchestration:read`, TTL pendek, revoke setelah dipakai, jangan pernah di-log.
- Author commit "Naufal Fahrozi" dengan email noreply GitHub (sudah diset di config repo ini), tanpa atribusi/co-author AI.
- Klaim teknis (device id, API level, memori, interval, perilaku `makeWebRequest`) harus dicek ke SDK/docs resmi, jangan dari ingatan; cantumkan sumber.

## Progres terakhir

**Keputusan Nopal:** fokus provider Claude + Antigravity (struktur tetap per-provider); sumber data T3 Code; endpoint Vercel + Upstash (live); repo publik + push rutin; logo resmi; teks UI Inggris minimal; visual-first (cincin + bar); hampir realtime; model Gemini cuma Neon/Helium; halaman 2 lama dirombak bebas sesuai yang paling berguna; **`v0.4.0` = angka sisa 100→0 di semua tampilan jam**; jam reset selalu format 24 jam (`18:28`, tanpa AM/PM); **proyeksi kuota dibatalkan** (17 Des 2026: ragu akurat & nggak kepake); **`v0.5.0` = watch face khusus T3 Gauge** (wajib HR + baterai jam dari complication bawaan Garmin, tanpa langkah, tenang/estetik, detail tetap di glance/app, wajib review desain oleh reviewer lain) + complication dari app + perkiraan reset offline; wajib di watch face: HR, baterai, hari, tanggal; estetika di atas segalanya, empat subdial terlalu penuh; notifikasi agent T3 nggak perlu (sudah lewat T3 Connect di HP).
**Diputuskan agent (mandat "urus pokoknya"):** ambang stale 30 menit; Task Scheduler cuma saat login; layout 3 halaman + menu Settings di jam (`Menu2` + Storage) + installer MTP `watch/install.mjs`; watch face membaca data lewat complication privat app (bukan fetch sendiri).

**Riwayat ringkas (detail di CHANGELOG & rilis GitHub):** `v0.1.0`–`v0.4.0` (14–16 Des) pusher + endpoint + app jam + diagnostics; `v0.5.0`–`v0.6.0` (17–18 Des) dua watch face, complication privat, kesegaran Gemini < 10 menit, riwayat baterai 14 hari. Keputusan Nopal: akurasi/kesegaran di atas baterai (polling tetap 5 menit); **setiap desain watch face wajib dinilai ≥3 juri** (mayoritas). Pindah region ke `sin1` ditunda (butuh DB Upstash baru). Catatan agent: build/simulator **jangan** pakai `watch/.env` asli (cukup `CIQ_DEV_KEY`).

**`v0.7.0`–`v0.7.1` (19 Des):** multi-provider otomatis (`p[]`), picker `Left/Right slot` di jam, payload complication **v3**, watch face diganti nama jadi **Caliber** & **Halo** (UUID tetap). Keputusan Nopal: beda keluarga = logo murni; dua akun satu keluarga = tag **4 karakter** dari nickname provider.

**25 Des 2026 — `v1.0.0` (limit yang benar-benar menghentikan + Claude tanpa T3):**
- Pusher: `state.last` mengingat angka terakhir (24 jam, umur asli tetap) + sidik akun; `claude-cli.mjs` = sumber cadangan Claude lewat `claude -p /usage --safe-mode` resmi (0 token, maks tiap 5 menit; prioritas proses dinaikkan karena lewat Task Scheduler + `conhost --headless` CLI melambat 3–5x) kalau T3 tertutup / cek T3 gagal, cuma kalau akun CLI = akun di T3. Snapshot `q:1` = T3 tertutup. Tes: `--t3-closed` / `SIMULATE_T3_CLOSED=1`.
- Jam: `shared/Usable.mc` (`weekRules`): mingguan habis/satu-satunya jadi angka utama di app, glance, dan watch face; 5h yang terblokir digambar **abu** (hijau redup tetap khusus data lama); notifikasi limit mingguan habis & reset (`nk` `l`/`b`).
- **Gemini tanpa T3**: `agy-cli.mjs` + `login.mjs`; `agy usage --json` resmi di home terpisah per akun `~/.t3-gauge/agy/<instanceId>` (di luar repo). Terbukti dengan dua akun asli (Nopal login 25 Des) dan T3 tertutup 109 menit (26 Des): umumnya segar ≤ ±6 menit. Agent nggak boleh menyalin token, memilih akun, atau memakai folder kredensial T3. Jangan jalankan `agy` dengan home default (menulis ke `~/.gemini`). Dasar resmi & risiko Terms: `docs/riset-t3-usage.md` §6.

- **Caliber: jarum detik menyapu halus** (permintaan Nopal, `caliber/source/Sweep.mc`): Timer 50 ms **cuma boleh dinyalakan di `onExitSleep`** (di `onShow` crash di jam asli, 25 Des; tanpa itu `onUpdate` minta frame sendiri), jam asli 18,5–19,6 fps, dial di `BufferedBitmap` (`drawFace` hanya kalau isinya berubah), ekor cahaya 48°. 3 juri lolos (`docs/desain.md` Putaran 9). FR165 nggak punya `setFill`/alpha. Fps asli: `node watch/logs.mjs --enable --caliber`, baris `[Caliber] ... fps=`.

**Rilis:** `v1.0.0` (25 Des 2026, disetujui Nopal). Tag/rilis berikutnya menunggu yes Nopal.

**28 Des 2026 — developer key baru + build jam `1.0.1` (diagnostik saja, tampilan nggak berubah):**
- Key baru RSA 4096 dipakai semua project Connect IQ di laptop ini; key lama diarsipkan di luar repo untuk rollback. UUID semua app tetap.
- App, Caliber, dan Halo ber-key baru sudah disalin ke jam, **tapi belum terbukti terpasang**: jam memprosesnya setelah USB dicabut, dan belum ada bukti firmware menerima UUID sama dengan key beda. Cek: `node pusher/health.mjs` harus menunjukkan `Watch: v1.0.1`. Kalau tetap `v1.0.0`/hilang: uninstall di jam lalu pasang ulang (Storage ikut hilang), pilihan terakhir balik ke build key lama di arsip.
- Data 25–28 Des: 0 crash baru, Caliber rata-rata 19,5 fps. Baterai turun ±26%/hari (sebelumnya 10–13%); layar always-on menyala, tapi porsi always-on vs jarum halus **belum bisa dipisah**, tunggu data `dm`. Gambar always-on Caliber/Halo sudah hemat (±3–4% piksel, 1x/menit), jadi nggak diubah. Jangan ubah setelan always-on di jam (keputusan Nopal).

**Langkah berikutnya:** verifikasi `v1.0.1` di jam, `CIQ_LOG`, dan log Caliber (`tidur: aod=`); beberapa hari kemudian bandingkan `drain.aod` vs `drain.off`. Opsional: region `sin1`; uninstall `CompSpike` kalau masih tampil.
