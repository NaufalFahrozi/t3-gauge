# AGENTS.md: t3-gauge

Instruksi proyek sekaligus serah terima antar thread/model (Claude & Gemini). Baca ini dulu sebelum kerja. **Repo ini publik** (github.com/naufalfahrozi/t3-gauge): apa pun yang di-commit bisa dibaca siapa saja.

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
- Telemetri (v0.3.3): jam kirim `X-T3G-Diag` (urut prioritas, budget 240 B; begitu satu pasangan nggak muat, sisanya dilewati, cuma `ec` yang menyusut 3→2→1) berisi counter fetch/latency/RAM + `wt` (jam tangan → skew `rx - wt`), `nk`/`nt` notif terakhir, `al`/`at`, `bs` skip BLE, `dm` mode layar (0 menyala, 1 always-on, 2 mati; dari v1.0.1, dipakai `drain.aod`/`drain.off`), `pv`/`ux` counter UI (modul app-only `UiStats`, di memori lalu key `"ui"` yang cuma ditulis app saat hide/`onStop`; glance tampil ditahan lalu ke key `"gs"`), `ec` top error, `fw`/`cq`. `/api/diag` menerjemahkannya (`lastNotif`, `ui`, `clockSkewSec`, ...). Pusher: `events.jsonl` (+ `issueMs`/`rpcMs`/`revokeMs`, `cacheAgeBy`) dan `history.jsonl` (baris tiap isi snapshot berubah); `node pusher/health.mjs [--history [jam]]`. Semua di `pusher/out/` (gitignored).
- `endpoint/`: Vercel Function `GET/POST/PUT /api/usage` (validasi ketat `v === 1` & `t` numerik pada `PUT`/`POST`, JSON `405` untuk `PATCH`/`DELETE`, prioritas token `GET`: `Authorization: Bearer` > `X-Read-Token` > `?t=`) dan `GET /api/diag` (`PUSH_SECRET`), berbagi satu klien Upstash Redis (`getDefaultRedis()`). **Live:** `https://t3-gauge.vercel.app/api/usage` (secret di `endpoint/.env.local`, sudah disalin ke `pusher/.env` dan `watch/.env`, semuanya gitignored). Project Vercel `t3-gauge` tersambung ke repo GitHub (Root Directory `endpoint`), jadi **setiap push ke `main` otomatis deploy production**; `vercel deploy` dari folder `endpoint/` gagal karena Root Directory. Kontraknya di `endpoint/README.md`; ubah dengan hati-hati karena jam bergantung padanya.
- `watch/`: Monkey C, `type="watch-app"` + glance. Background temporal event tiap 5 menit -> skip web request jika BLE disconnected (`-104`), kalau terhubung `makeWebRequest` GET `Config.SNAPSHOT_URL` (header `Authorization: Bearer READ_TOKEN` + `X-T3G-Diag`) -> `Fetch.persist` tulis `Application.Storage` langsung dari background (API 3.2+, skip tulis ulang jika `t` & `rx` sama) -> `Alerts.mc` (background-only, bitmask `:dismissPrevious` per provider agar notif Claude & Gemini tidak saling hapus) -> tepat satu `Background.exit(null)` -> `onStorageChanged`/`onBackgroundData` gambar ulang. Selain itu glance request sendiri saat tampil (maks 1x/60 dtk, Storage `at`) dan app request saat dibuka (kecuali sukses < 10 dtk lalu atau balik dari Settings, Storage `ok`) + tiap START (spinner 200 ms memakai cache view, bukan baca Storage tiap frame). Helper format app dipisah ke `Fmt.mc` agar bytecode glance hemat. Gagal ambil data: snapshot lama tetap, error diabaikan hanya jika request mulai sebelum sukses terakhir (`:context`). `WatchUi` hanya dipanggil kalau proses punya UI (`_hasUi` di `T3GaugeApp`).
- Desain tampilan (putaran 5 + putaran 6 `v0.4.0`): **semua angka & gauge di jam = persen SISA, hitung mundur 100→0 seperti baterai** (keputusan Nopal; snapshot/endpoint/Diag tetap persen terpakai, dibalik cuma di tampilan lewat `Store.leftOf`/`pctText`/`leftText` & `Alerts.leftText`; threshold & warna tetap dari persen terpakai: hijau sisa > 30%, amber 11–30%, merah ≤ 10%; track cincin/bar merah redup `Store.trackColor` saat sisa 0%). Glance = logo + bar sisa sesi/mingguan (46 px) + persen sisa permanen (`58%`, atau `7% ↻1h` mulai sisa ≤ 30%, atau ikon jam + persen redup saat data lama); app hal 1 = dua gauge konsentris (busur = sisa; cincin dalam 13 px, ujung bulat agar 1% terlihat) + `5h 58% left` (38 px Bold) + `↻ 2h14m` + `7d 37%` (atau `7d 22% · 2d` saat sisa ≤ 30%); hal 2 = detail Claude (bar `5-hour`/`Weekly` + jam reset lokal + `1 reset credit` & kedaluwarsanya); hal 3 = detail Gemini (bar `5-hour`/`Weekly` + `Claude & GPT in Antigravity` cuma kalau > 0%); footer (20 px) = spinner / ikon error + kata + umur / `Laptop off` vs `T3 closed` + umur; menu Settings di jam (tahan UP, `Settings.mc`) untuk toggle `Alerts` dan putar `Alert at` (`5h at 20/10/5% left`; disimpan tetap sebagai terpakai 80/90/95 di Storage `nAt`). Notifikasi opsional dari background dengan 10 ikon 56x56 RGBA (`warn`/`crit`/`full`/`reset`/`resetw`, `automaticPalette="false" dithering="none" compress="true"` -> 16-bpp + alpha plane `flags=0x001f`, fallback 3 lapis), teks anti-basi berjam lokal **24 jam selalu** (`Alerts.clockText`, tanpa AM/PM apa pun setelan jam), dan aksi START `"Open"` yang langsung membuka halaman detail provider terkait (`Notifications.registerForNotificationMessages` di foreground). Detail & alasan: `docs/desain.md`. Jangan ubah arah desain tanpa Nopal.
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
# ukur & bandingkan watch face di simulator (Windows; rev = commit, "." = folder kerja, ".:pulse" = dengan varian)
python docs/tools/bench_faces.py caliber 3120d26 .   # ms per gambar, heap (3120d26 = v1.0.1)
python docs/tools/cycle_faces.py [--rev <commit>] <folder> caliber normal low normal@0722 normal:aod   # potret banyak state (env LOOK=pulse)
python docs/tools/diff_faces.py <folder lama> <folder baru>   # beda piksel
# visual README (Windows, Python + opencv/numpy/Pillow; angka contoh saja)
python docs/tools/capture_sim.py     # screenshot simulator -> docs/screenshots (SS_CALIBER=1, SS_HALO=1, SS_ONLY=..., SS_OUT=...)
python docs/tools/render_hero.py     # docs/media/hero.webp (60 FPS watch face + app); cek: docs/tools/check_hero.py
python docs/tools/make_dial_svgs.py     # docs/media/dial-anatomy-{dark,light}.svg
python docs/tools/make_caliber_svgs.py  # docs/media/caliber-anatomy-{dark,light}.svg
python docs/tools/make_halo_svgs.py     # docs/media/halo-anatomy-{dark,light}.svg
python docs/tools/make_arch_svgs.py     # docs/media/architecture-{dark,light}.svg
```

SDK yang dipakai saat ini: Connect IQ SDK 9.2.0 (`%APPDATA%\Garmin\ConnectIQ\Sdks\connectiq-sdk-win-9.2.0-...`).

Simulator: fr165 menolak `http://` (`-1001 SECURE_CONNECTION_REQUIRED`). Untuk tes dengan dev-server lokal, set `UseHttpsRequirements=0` di `%APPDATA%\Garmin\ConnectIQ\simulator.ini` saat simulator tertutup (sama dengan menu Settings > Use Device HTTPS Requirements), lalu kembalikan. Tampilan penuh app: build salinan tanpa `getGlanceView` di folder sementara.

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

**Aturan watch face (Nopal, 1 Jan 2027; mengalahkan skor juri atau agent mana pun):**
- Face cuma untuk sekali lirik dan jam tetap yang paling besar. Detail tempatnya di glance & app. Di face **dilarang** (juga saat kuota habis): jam reset, hitung mundur, label 5h/7d, kata FULL/EMPTY, teks baru apa pun, tulisan besar.
- Dasarnya tampilan `v1.0.1`. **Elemen yang ada di `v1.0.1` (gelombang jantung, 10 bar baterai, dst.) nggak boleh dihapus tanpa disebut jelas ke Nopal dulu.** Keputusan yang mengubah tampilan ditanyakan ke Nopal, bukan dijawab agent/juri.
- Kualitas gambar dan kelancaran di atas hemat memori, asal nggak crash, baterai aman, dan frame nggak lebih berat. Tiap update harus ada perbaikan yang kelihatan/terukur vs rilis sebelumnya; yang nggak terbukti lebih baik dibuang. Jangan slop: satu ide per perubahan.

- **Repo publik, jadi jangan commit secret atau data pribadi**: token T3, `PUSH_SECRET`, `READ_TOKEN`, URL ber-token, developer key Garmin (`*.der`), snapshot asli (`pusher/out/`), angka usage asli, path/username laptop. Dokumentasi & screenshot pakai `pusher/sample-snapshot.mjs`. Sebelum commit: `git status` + grep secret.
- **Jangan deploy, publish ke Connect IQ Store, atau mendaftarkan Task Scheduler tanpa izin Nopal.** Yang sudah diizinkan: repo GitHub publik ini dengan commit & push rutin, dan deploy `endpoint/` ke Vercel oleh thread endpoint.
- Logo Claude/Gemini di `watch/resources/drawables/` cuma dari aset resmi, sumbernya dicatat di `watch/resources/drawables/LOGOS.md`. Cek ulang izinnya kalau mau publish.
- Konfigurasi T3 Code read-only dari proyek ini. Token T3 cuma boleh scope `orchestration:read`, TTL pendek, revoke setelah dipakai, jangan pernah di-log.
- Author commit "Naufal Fahrozi" dengan email noreply GitHub (sudah diset di config repo ini), tanpa atribusi/co-author AI.
- Klaim teknis (device id, API level, memori, interval, perilaku `makeWebRequest`) harus dicek ke SDK/docs resmi, jangan dari ingatan; cantumkan sumber.

## Progres terakhir

**Keputusan Nopal:** fokus provider Claude + Antigravity (struktur tetap per-provider); sumber data T3 Code; endpoint Vercel + Upstash (live); repo publik + push rutin; logo resmi; teks UI Inggris minimal; visual-first (cincin + bar); hampir realtime; model Gemini cuma Neon/Helium; **`v0.4.0` = angka sisa 100→0 di semua tampilan jam**; jam reset selalu format 24 jam (`18:28`, tanpa AM/PM); **proyeksi kuota dibatalkan**; **`v0.5.0` = watch face khusus T3 Gauge** (wajib HR + baterai jam dari complication bawaan Garmin, tanpa langkah, tenang/estetik, detail tetap di glance/app) + complication dari app + perkiraan reset offline; wajib di watch face: HR, baterai, hari, tanggal; estetika di atas segalanya, empat subdial terlalu penuh; tanpa notifikasi agent T3.
**Diputuskan agent (mandat "urus pokoknya"):** threshold stale 30 menit; Task Scheduler cuma saat login; layout 3 halaman + menu Settings di jam; watch face membaca data lewat complication privat app (bukan fetch sendiri).

**Riwayat ringkas (detail di CHANGELOG & rilis GitHub):** `v0.1.0`–`v0.4.0` (14–16 Des) pusher + endpoint + app jam + diagnostics; `v0.5.0`–`v0.6.0` (17–18 Des) dua watch face + complication privat; `v0.7.x` (19 Des) multi-provider otomatis (`p[]`), picker slot di jam, payload complication **v3**, nama Caliber & Halo; dua akun satu keluarga = tag 4 karakter. Keputusan Nopal: akurasi/freshness di atas baterai (polling tetap 5 menit); **desain watch face dinilai ≥3 juri buta** sebagai masukan, Nopal yang memutuskan. Region `sin1` ditunda. Build simulator **jangan** pakai `watch/.env` asli (cukup `CIQ_DEV_KEY`).

**`v1.0.0` (25 Des 2026, rilis terakhir; tag berikutnya menunggu yes Nopal):**
- Pusher: `claude-cli.mjs` (`claude -p /usage --safe-mode`, 0 token) dan `agy-cli.mjs` + `login.mjs` (home terpisah `~/.t3-gauge/agy/<instanceId>`) jadi sumber cadangan saat T3 tertutup, cuma kalau akunnya sama. Agent nggak boleh menyalin token, memilih akun, atau memakai folder kredensial T3; jangan jalankan `agy` dengan home default. Tes: `--t3-closed`. Detail & risiko Terms: `docs/riset-t3-usage.md` §6.
- Jam: `shared/Usable.mc` (`weekRules`): mingguan habis jadi angka utama; notifikasi mingguan habis & reset (`nk` `l`/`b`).
- Caliber `Sweep.mc`: Timer 50 ms **cuma boleh dinyalakan di `onExitSleep`** (di `onShow` crash di jam asli).

**28 Des 2026, build jam `1.0.1` (diagnostik) + developer key baru** (RSA 4096, key lama diarsipkan di luar repo). Data jam asli 1 Jan: Caliber 19,7 fps, 21 dari 69 bangun punya frame >200 ms (terburuk 302 ms). Jangan ubah setelan always-on di jam (keputusan Nopal).

**1 Jan 2027, cabang `feat/v1.1` (belum di-push, dipasang, atau dirilis):**
- `cb1c486` = titik aman: face `v1.0.1` piksel-identik, tapi cuma bagian yang berubah yang digambar ulang; `866c0a5` lebih ringan lagi; `67c901e` lapisan tajam (dial, subdial, gelombang dirender 8x oleh `caliber/tools/make-dial.py`; font `--snap`; Halo memakai buffer). Desain "tenang" `f3e3489` ditolak Nopal.
- Ikut masuk: simpan/pulihkan setelan, filter provider, log kedua face (`face-shared/FaceLog.mc`, laporan `node watch/face-report.mjs`), glance & detail app lebih jelas.
- Varian Caliber (`docs/desain.md` Putaran 10): dial logam & jarum baja kalah di juri, dibuang (jarum baja masih ada di `ef0d701`). `Look.PULSE` (gelombang digambar sekali, ±1 dtk, seirama BPM saat bangun) disukai 3/3 juri, **mati sampai Nopal setuju**.
- Info Caliber yang tertutup jarum sudah dihitung: nggak ada yang tertutup > 1/4 luasnya lebih dari 3,3% waktu, jadi blok nggak perlu digeser.

**Langkah berikutnya:** Nopal memilih tampilan; lalu pasang di jam dan bandingkan `face-report.mjs` dengan angka `v1.0.1` di atas.
