# Desain UI: glance & app (Forerunner 165)

Catatan keputusan desain tampilan jam: dari mana masukannya, apa yang diambil, apa yang ditolak dan kenapa. Semua screenshot dari simulator Connect IQ (SDK 9.2.0, device `fr165`) dengan **data contoh** (`pusher/sample-snapshot.mjs`), bukan data asli.

## Batasan perangkat (dicek dari SDK lokal)

- Layar bulat 390x390, AMOLED, 16 bit/piksel tanpa palet tetap, alpha blending (`Devices/fr165/compiler.json`).
- Glance: area konten 261x124 px mulai x=110, ikon app 50x50 digambar sistem di kiri (`simulator.json`). Sisi kanan baris atas terpotong lingkaran layar; yang kelihatan cuma ~185 px dari tepi kiri area glance (diukur di simulator: teks yang lebih panjang terpotong).
- Font fr165: xtiny 30 px, tiny 35, small 45, glance 35 (tinggi, `simulator.json`).
- Memori glance 64 KB; hasil akhir terpakai ~10 KB di simulator.

## Riwayat

### Versi 1: teks (14 Des 2026)

Glance `C 9%/78%` (lalu logo + `42%/63%`), app penuh berisi daftar bar + teks Indonesia ("BASI 45m", "5j", "Mg", "1 reset").

### Review ronde 1 (Gemini 4 Neon high + Claude Sonnet 5.5 high)

Dua reviewer independen, kesimpulan mereka hampir sama:

| Masukan | Neon | Sonnet | Diambil? |
|---|---|---|---|
| Teks reset & baris AG pakai abu-abu gelap 0x555555 (kontras ~2,8:1), nyaris nggak kebaca | ya | ya | Ya: 0xAAAAAA untuk teks kedua, 0x2A2A2A/0x333333 untuk track bar |
| Oranye 0xFF5500 terlalu mirip merah; header "Claude" oranye terbaca seperti peringatan | ya | ya | Ya: amber 0xFFAA00, nama provider putih (warna merek cukup di logo) |
| Angka basi 95% jadi abu-abu = bahaya hilang | | ya | Ya: data lama diredupkan tapi warnanya tetap menunjukkan tingkat |
| Window yang sudah reset masih tampil persen lama | | ya | Ya: tampil `--` |
| Hierarki terbalik: judul besar, persen kecil | ya | ya | Ya: judul dibuang |
| Footer error pasti terpotong di bawah layar bulat | ya | ya | Ya: teks dipendekkan |
| `h` (hari) bentrok dengan `h` (hours) di "3h4j" | ya | ya | Ya: sekarang `3d`, `2h14m` (Inggris) |
| 404 terbaca sama dengan "belum ada data" | ya | ya | Ya: "Waiting..." (belum pernah ambil) vs "No data" (server kosong) |
| Reset time di glance kalau genting | ya | ya | Ya: slot kanan glance menunjukkan kapan window terpenuh reset saat >= 70% |
| Tebalkan logo Claude | ya | | **Tidak**: aset logo dipakai apa adanya dari sumber resmi |

### Arahan Nopal setelah ronde 1

1. Semua teks UI bahasa Inggris, singkat dan wajar; jangan "basi" atau terjemahan kaku. Data lama cukup umur ("12m ago") atau redup, bukan label kata.
2. Visual-first: app penuh pakai gauge cincin konsentris per provider (luar = 5 jam, dalam = mingguan, logo di tengah, angka kecil); glance = logo kecil + bar progres tipis; warna = tingkat pemakaian (aman/menengah/hampir habis); teks seminimal mungkin.

### Versi 2: visual (varian untuk ronde 2)

Warna tingkat: hijau 0x33DD77 (< 70%), amber 0xFFAA00 (70-89%), merah 0xFF3030 (>= 90%). Data lama (> 30 menit sejak T3 terakhir mengecek provider itu): warna yang sama di setengah kecerahan + umur kecil.

| Varian | File |
|---|---|
| App A: dua gauge berdampingan | `screenshots/varian/app-A-normal.png`, `app-A-kritis.png`, `app-A-data-lama.png` |
| App B: satu gauge besar per provider (UP/DOWN) | `screenshots/varian/app-B-kritis.png` |
| Glance G0: bar saja | `screenshots/varian/glance-G0-tanpa-angka.png` |
| Glance G1: bar + persen sesi | `screenshots/varian/glance-G1-dengan-angka.png` |
| State genting / data lama / kosong / error | `glance-kritis.png`, `glance-data-lama.png`, `glance-kosong.png`, `app-error.png` |

### Review ronde 2 (Gemini 4 Neon high + Claude Sonnet 5.5 high)

| Masukan | Neon | Sonnet | Keputusan |
|---|---|---|---|
| App: Layout A (dua gauge berdampingan) vs B (per halaman) | A | A | **A**: dua provider kebaca sekali lirik tanpa pencet tombol; di B provider yang kritis bisa tersembunyi di halaman lain, dan logo tenggelam di cincin besar |
| Glance: G0 (bar saja) vs G1 (bar + persen) | G1 | G0 | **G1**: bar 72 px terlalu pendek untuk dibaca tanpa angka (Neon). Kekhawatiran Sonnet (slot kanan bisa persen/reset/umur) diatasi: reset diberi ikon, umur abu-abu polos, persen selalu ada tanda `%` |
| Dua gauge bersentuhan (jarak pusat 166 px = 2x radius luar) | ya | ya | Ya: pusat x=105/285, celah ~17 px |
| Cincin luar tebal (5h), dalam tipis (week) | ya | ya | Ya: luar r=74 w=15, dalam r=53 w=10 |
| Angka "93 · 78" setara, susah dipetakan ke cincin | ya | ya | Ya: sesi `FONT_SMALL` putih, mingguan `FONT_XTINY` abu-abu; diwarnai level kalau >= 70% |
| Umur data muncul 3x dan berwarna amber (bentrok dengan arti 70-89%) | ya | ya | Ya: abu-abu, sekali saja (per provider hanya kalau cuma satu yang lama), footer kosong kalau data segar |
| Track 0x2A2A2A hilang di luar ruangan | ya | ya | Ya: 0x383838 |
| Redup bagi-dua RGB terlalu gelap (merah jadi cokelat) | ya | ya | Ya: warna redup ~60% dipilih manual (0x1F8547 / 0x9F6A00 / 0xA02222) |
| Merah 0xFF3030 sedikit lemah | opsional | opsional | Ya: 0xFF4040 |
| Waktu reset bisa salah window (sesi 96% + mingguan 95% -> yang menahan mingguan) | | ya | Ya: kalau ada window >= 90%, ambil yang reset-nya paling lama |
| "resets 1h19m" mepet bezel; footer error terpotong | ya | ya | Ya: ikon reset digambar (bukan kata "resets"), glance pakai versi ringkas "1h"/"3d", footer error "Offline · 45m" |
| Kredit reset Claude & kuota Claude/GPT via AG nggak tampil | ya | ya | Ya: kredit = titik di bawah logo Claude; halaman 2 (DOWN) = gauge kuota AG + jumlah kredit |
| State kosong: tampilkan cincin kosong + logo, hint START tanpa teks | | ya | Ya: busur kecil di tepi layar dekat tombol START |
| Pesan error putih supaya menonjol | ya | | Ya |
| Bar glance beda tebal (5h lebih tebal) | ya | ya | Ya: 8 px / 6 px |

### Masukan Nopal sebelum ronde 3

- Angka di bawah cincin kegedean, mepet ke cincin, dan nggak jelas mana 5h mana week. Angka tetap ada, tapi jauh lebih kecil.
- Cincin dipertahankan. Refinement kecil boleh kalau kedua reviewer sepakat.
- Minimalis bukan berarti membuang info. Semua info tetap ada; yang dipoles proporsi dan hierarki.
- Dari sisi pengguna:
  - Pertanyaan utama saat melirik: "masih aman, dan kapan reset?" Jadi waktu reset harus kelihatan.
  - Arti cincin harus jelas sejak pertama pakai.
  - Angka mingguan penting saat tinggi, nggak penting saat rendah.
  - Kalau layak, notifikasi saat mepet.
  - Glance harus terbaca dalam 1 detik.
- Font custom boleh diuji. Kalau peningkatannya nggak jelas, pakai font bawaan.

### Varian ronde 3 (`screenshots/varian/ronde3/`)

| Varian | Isi |
|---|---|
| A | Angka kecil di bawah cincin `42% \| 63%` (vector font Roboto Condensed 22 px; font bawaan terkecil XTINY = 30 px). 5h terang, week redup. |
| B | Hanya angka 5 jam |
| C | Tanpa angka (pembanding) |
| D | = A dengan bitmap font custom Barlow Condensed (OFL, subset digit). Memori app +0,3 KB (16,9 → 17,2 dari 763 KB); glance nggak berubah |

Juga di ronde ini:
- Titik putih di bawah logo Claude (jumlah kredit reset) dihapus dari halaman 1 dan dipindah ke halaman 2, karena artinya nggak jelas.
- Halaman 2 dibuat tanpa label kalimat.
- Error diberi ikon.

### Review ronde 3 (Gemini 4 Neon high + Claude Sonnet 5.5 high)

| Topik | Neon | Sonnet | Keputusan |
|---|---|---|---|
| Layout angka | A | A | **A**. B membuang angka mingguan, C membuang angka |
| Font | D, "peningkatan jelas": stroke Roboto tipis di AMOLED, terutama angka merah | A, "peningkatan nggak jelas" | **Font sistem.** Pendapat reviewer terbelah, jadi dipakai aturan Nopal: font bawaan kalau peningkatannya nggak jelas. Keluhan Neon soal stroke tipis dijawab dengan **Roboto Condensed Bold** untuk angka 5h. Barlow nggak ikut di-build; generatornya tetap di `watch/tools/make-font.py` |
| Ukuran | 25-26 px | 26 px (5h) / 22 px (week), rata baseline | 26 Bold / 22 Regular, rata baseline |
| Jarak & posisi | Angka lebih dekat ke cincin, gauge naik ke 164 | Jarak sudah cukup; gauge 168 kalau baris reset permanen | Pusat gauge 166, baris angka 270 (±16 px dari cincin), baris reset 298, footer 336 |
| Cincin | biarkan | biarkan | **Tidak diubah** |
| Waktu reset | Saat data lama, waktu reset jangan disembunyikan | Hilang kalau < 70%, dan cuma satu yang tampil kalau 5h dan week sama-sama tinggi | **Baris reset selalu tampil:** `↻ 2h14m \| 3d` (5h \| week), abu-abu < 70%, warna level >= 70%. Tetap tampil saat data lama (waktunya absolut) |
| Umur data | "45m" bisa dikira waktu reset; tampilkan juga di hal 2 | Sama, plus selalu sertakan umur saat error | Footer: ikon jam + `45m ago`, juga di halaman 2. Error: ikon + kata + `· 45m ago` |
| Error 404 saat data masih tampil | `No data` terasa kontradiktif | Ganti `No update` | `No update` kalau data lama masih tampil; `No data` hanya di layar kosong |
| Halaman 2 | Tanpa label artinya samar, GPT nggak terwakili; badge mepet | Sama; tambah `Claude · GPT` | Label `Claude · GPT` di atas cincin, badge digeser ke dalam |
| Kredit reset | `↻ 1` terbaca seperti timer | Sama; ganti `1 reset` | Logo Claude kecil + `1 reset` |
| State kosong + error | Tampilkan hint START juga saat error (untuk retry) | | Ya |
| Glance | Ikon reset mepet ke teks; teks error panjang bisa kepotong | Ikon jam di depan umur supaya beda dari waktu reset | Teks reset digeser 3 px; teks error pakai vector font 22 px; ikon jam + umur |

Tambahan dari masukan pengguna (bukan dari reviewer):
- **Legenda cincin:** label mini abu-abu 16 px `5h` dan `7d` di depan angka. Urutannya sama dengan cincin (luar dulu), jadi arti cincin langsung terbaca tanpa layar bantuan.
- **Hierarki dinamis:**
  - Angka 5h selalu tegas: Bold, putih, atau warna level kalau >= 70%.
  - Angka mingguan redup kalau < 50%, abu-abu kalau 50-69%, dan berwarna level kalau >= 70%.
- **Notifikasi (opsi, default nyala, `NOTIFY=0` di `watch/.env` untuk mematikan):**
  - `Notifications.showNotification` dari background: API 5.1.0, fr165 termasuk perangkat yang didukung, dan sample resmi SDK "Notifications" juga memanggilnya dari temporal event.
  - Muncul sekali saat sesi 5 jam >= 90%, lalu sekali lagi saat sesi itu sudah reset (tampilan: lihat desain ulang di bawah).
  - Nggak ada request tambahan: ikut job background 5 menit yang sudah ada. Status "sudah diberi tahu" disimpan per waktu reset, jadi nggak berulang.
  - Getar langsung (`Attention`) nggak dipakai karena modul itu nggak tersedia di background.
  - Dites di simulator: `screenshots/notifikasi.png`.
  - **Didesain ulang 15 Des 2026** (masukan Nopal: "kayak ga niat", ikon launcher pecah, nggak ada logo provider). Brainstorm Gemini 4 Neon high, Neon dan Claude sama-sama memilih arah "satu cincin tebal + logo":
    - Layout notifikasi fr165 (`simulator.json`): preview = ikon 85x85 + judul (font small, subTitle nggak tampil); dibuka (DOWN) = ikon 56x56 + judul + body (font tiny). Teks selalu putih, jadi **ikon satu-satunya pembawa warna dan identitas**. Ikon lama = launcher 54 px yang di-upscale sistem, makanya pecah.
    - Ikon 85x85 dari `watch/tools/make-notif-icons.py` (render 8x lalu Lanczos, diratakan ke latar hitam): logo resmi 40 px di dalam cincin 10 px. Peringatan = cincin merah 92% di atas track abu (90-99%) atau merah penuh (100%); reset = panah refresh hijau, atau kuning kalau 7d masih >= 90%. Cincin hijau penuh sengaja nggak dipakai karena di app cincin penuh artinya habis. Delapan bitmap (`scope="background"`), sistem yang memuatnya.
    - Judul dua baris untuk sekilas: `Claude · 93%` / `5h resets 1h19m`; reset: `Claude 5h reset` / `Ready to use` atau `7d still 96%`. Body nggak mengulang judul: `Back at 3:26 AM`, `7d 78% · in 2d5h`, reset credit (Claude, `0 reset credits` juga ditampilkan saat peringatan) atau `Claude/GPT 40%` (Gemini), dan sesi 5 jam provider satunya supaya kelihatan cadangannya masih lega.
    - Aksi custom nggak dipakai: aksi bawaan (buka app, tutup) sudah cukup.
    - Ditolak: dua cincin konsentris di ikon (celah 2 px dan logo 22 px saat diperkecil ke 56), badge pojok, glow/gradasi (banding di layar 16 bit), latar berwarna di belakang logo.
    - Dites di simulator dengan notifikasi yang dipicu dari app (build tes sementara): `screenshots/notifikasi.png`, `notifikasi-detail.png`, `notifikasi-reset.png`. Simulator menampilkan bitmap sedikit diperkecil tanpa smoothing sehingga tepinya agak bergerigi; ikon sumbernya halus dan di jam tampil 1:1.
    - **Jalur background dengan ikon baru belum dikonfirmasi di sesi ini:** build tes yang memanggil notifikasi dari `onTemporalEvent` sudah jalan di simulator, tapi temporal event-nya belum terpicu selama ditunggu. Yang sudah terbukti: kompilasi tanpa warning dengan ikon `scope="background"`, dan notifikasi teks dari background sudah jalan di ronde sebelumnya. Cek di jam asli.

### Review ronde 4: konfirmasi lewat skenario pengguna (Gemini 4 Neon high + Claude Sonnet 5.5 high)

| Skenario | Neon | Sonnet |
|---|---|---|
| Lirik glance 1 detik saat genting | lulus | lulus |
| Buka app pagi: aman? kapan reset? | lulus | lulus |
| Pengguna baru paham cincin 5h/7d | lulus | lulus (tipis) |
| Saat genting, yang penting paling menonjol | lulus | lulus |
| Data lama / error nggak salah baca jadi waktu reset | lulus | lulus |
| Halaman 2 jelas | kurang: kredit reset menempel ke kuota AG, logo Claude dobel | kurang: "1 reset" ambigu |
| Notifikasi cukup tanpa buka app | kurang: subTitle nggak tampil, waktu reset hilang | kurang: sama, dan notifikasi reset bisa menyesatkan kalau mingguan masih tinggi |
| Keterbacaan label 16 px | kurang: naikkan ke 18-19 px, lebih terang | belum terbukti, cek di jam |

Sonnet menyatakan desainnya **layak final** setelah notifikasi dibereskan. Neon menyatakan layak final setelah tiga perbaikan.

Yang dipakai (semuanya disepakati dua reviewer, kecuali yang ditandai):
- Judul notifikasi dua baris dengan waktu reset: `Claude 5h 93%` / `resets in 1h19m`. Di simulator `\n` dirender sebagai baris baru; di jam asli belum dicek.
- Notifikasi reset nggak bilang lega kalau mingguan >= 90%: `Claude 5h reset` / `week still 96%`. (Sonnet)
- Halaman 2:
  - Kredit jadi `1 reset credit`, diberi garis pemisah dan jarak.
  - Badge Claude di logo Gemini dilepas, karena label `Claude · GPT` sudah menjelaskan. (Neon)
- Label `5h`/`7d` naik dari 16 ke 18 px, dengan warna 0xAAAAAA (sebelumnya 0x888888).
- Ikon reset ikut warna waktu 5 jam di sebelahnya. Hint START juga muncul saat error. (Neon, catatan kecil)

## Desain v0.1.0 (setelah ronde 4)

> Catatan: file PNG utama (`glance.png`, `glance-kritis.png`, `app.png`, `app-kritis.png`, `app-data-lama.png`, `app-error.png`) kini sudah diperbarui ke tampilan **putaran 5** di bawah; empat file arsip ronde 4 (`app-halaman2.png`, `app-kosong.png`, `app-loading.png`, `glance-kosong.png`) tetap disimpan untuk riwayat.

| | Normal | Genting | Data lama | Error / kosong |
|---|---|---|---|---|
| Glance | `screenshots/glance.png` | `screenshots/glance-kritis.png` | `screenshots/glance-data-lama.png` | `screenshots/glance-kosong.png` |
| App | `screenshots/app.png` | `screenshots/app-kritis.png` | `screenshots/app-data-lama.png` | `screenshots/app-error.png`, `screenshots/app-kosong.png` |

Lainnya: halaman 2 `screenshots/app-halaman2.png`, loading `screenshots/app-loading.png`, notifikasi `screenshots/notifikasi.png`.

Ringkasnya:
- **Glance:** logo 28 px + bar sesi (8 px) dan mingguan (6 px). Slot kanan berisi salah satu:
  - persen sesi;
  - ikon reset + `1h`/`3d` berwarna, kalau ada window >= 70%;
  - ikon jam + umur, kalau datanya lama.
  Saat kosong: bar kosong + kata error singkat.
- **App halaman 1:** dua gauge konsentris (cincin tidak diubah). Di bawah tiap gauge ada `5h 42% | 7d 63%` lalu `↻ 2h14m | 3d`. Footer hanya muncul untuk spinner, error, atau data lama.
- **App halaman 2:** `Claude · GPT`, cincin kuota model pihak ketiga di Antigravity (logo Gemini), angka dengan format yang sama, garis pemisah, lalu logo Claude + `1 reset credit`. Kuota ini nggak punya waktu reset dari T3.
- **Font:** vector font sistem Roboto Condensed (Bold 26 / Regular 22 / Regular 18 untuk label). Perangkat tanpa vector font memakai FONT_XTINY.
- **Teks:** bahasa Inggris, pendek: `5h`, `7d`, `45m ago`, `No update`, `No data`, `Offline`, `Timeout`, `No HTTPS`, `Bad data`, `Auth failed`, `Server error`, `Claude · GPT`, `1 reset credit`.

Catatan:
- Semua diuji di simulator, belum di jam asli. Kecerahan AMOLED asli dan keterbacaan di bawah matahari perlu dicek langsung.
- Ikon error "koneksi" (HP dicoret) dan "akses" (gembok) belum bisa dimunculkan di simulator. Yang sudah tampil cuma tipe server/data.

## Refresh hampir realtime

- App dibuka: data lama langsung tampil, lalu app minta data baru. Selama menunggu, muncul spinner kecil abu-abu di footer, tanpa teks. START = ambil lagi (sudah terverifikasi di jam asli). Screenshot (server lokal sengaja dibuat lambat): `screenshots/app-loading.png`.
- Glance: minta data sendiri saat tampil, maksimal sekali per 60 detik, tanpa indikator.

## Putaran 5: perbaikan setelah uji di jam asli (15 Des 2026)

Setelah `v0.1.0` disideload ke Forerunner 165 asli, ada empat masalah nyata di layar fisik 1,2":
1. **Halaman 2 lama bikin bingung total:** menumpuk kuota `Claude · GPT` di dalam Antigravity (selalu 0% kalau nggak dipakai) dengan `1 reset credit` Claude tanpa penjelasan konteks.
2. **Halaman 1 terlalu kecil di layar asli:** label `5h`/`7d` 18 px dan baris reset `↻ 2h25m | 3d` terlalu kecil dan ambigu; cincin Gemini 1% terlihat seperti cincin mati; cincin mingguan tipis susah terbaca.
3. **Glance menghilangkan persen saat >= 70%:** slot kanan mengganti angka persen dengan `↻ 2h`, jadi angka utamanya justru hilang saat paling penting.
4. **App sideload nggak punya halaman setelan di Garmin Connect**, jadi notifikasi nggak bisa diubah tanpa build ulang.

Perubahan putaran 5 (diverifikasi di simulator + review kode final):
- **Arsitektur 3 halaman:**
  - **Halaman 1 (ringkasan):** dua gauge konsentris dengan cincin dalam dipertebal (10 → 13 px) dan ujung busur membulat (`cap = (w - 1) / 2`) supaya 1% tetap tampak sebagai titik. Tipografi dinaikkan: `5h 42%` (38 px Bold), `↻ 2h14m` (25 px), `7d 63%` (25 px; kalau >= 70% ikut reset ringkas 1 satuan seperti `7d 78% · 2d` supaya nggak terpotong layar bulat).
  - **Halaman 2 (detail Claude):** logo + judul `Claude`, blok `5-hour` dan `Weekly` dengan bar lebar + jam reset absolut lokal (`Resets 4:34 AM · in 2h13m`, `Resets Fri 7:32 AM · in 3d4h`), plus sisa reset credit dengan penjelasan & tanggal kedaluwarsa (`1 reset credit` / `refills 5h & 7d · until Dec 20`, field `x` baru dari pusher).
  - **Halaman 3 (detail Gemini):** logo + judul `Gemini`, blok `5-hour` dan `Weekly` serupa, plus `Claude & GPT in Antigravity` **hanya tampil jika pernah terpakai (> 0%)**.
  - **Footer pintar (20 px):** membedakan `Laptop off · 46m ago` (`rx` > 15 mnt) vs `T3 closed · 45m ago` (`rx` baru tapi `t` lama), memakai durasi ringkas 1 satuan saat ada prefix agar muat di chord bawah layar bulat.
- **Glance:** persen selalu tampil (Roboto Condensed Bold 30 px); bar dirapatkan ke 46 px supaya kasus terlebar `100% ↻59m` nggak terpotong bezel kanan. Saat data lama, ikon jam + persen redup.
- **Menu Settings di jam (`Settings.mc`, tahan UP):** `Menu2` native untuk toggle `Alerts` (mematikan toggle ikut membersihkan jejak alert `"al"` agar nggak memicu notif reset basi saat dinyalakan lagi) dan putar threshold `Alert at` (`80%` / `90%` / `95%`).
- **Hardening notifikasi (dari review Gemini Neon):** 10 ikon 85x85 (`dithering="none"`, tambah varian `warn` amber 82% untuk threshold 80%, kepala panah reset diperkecil & logo reset 36 px agar celahnya lega), `showNotif` dengan fallback otomatis tanpa `:icon`, perbaikan persen basi saat reset, `otherText` cek window kadaluwarsa, deduplikasi reset `0` vs valid, dan `Fetch.persist` return boolean agar snapshot lama nggak memicu `checkAlerts`. Jalur `onTemporalEvent` dengan `:icon` masih perlu dicek di jam asli.
- **Screenshot simulator v1 (putaran 5):** seluruh screenshot tampilan aktif di `docs/screenshots/` di-refresh langsung dari simulator dengan alpha transparan bersih (500×750): `glance.png`, `glance-kritis.png`, `glance-data-lama.png`, `app.png`, `app-kritis.png`, `app-claude.png`, `app-gemini.png`, `app-settings.png`, `app-data-lama.png`, `app-error.png`, `notifikasi.png`, `notifikasi-detail.png`, dan `notifikasi-reset.png` (empat file arsip ronde 4 — `app-halaman2.png`, `app-kosong.png`, `app-loading.png`, `glance-kosong.png` — tetap disimpan untuk riwayat). Animasi hero README memakai WebP 60 fps (`docs/media/hero.webp`) menggantikan GIF 6-frame lama (`rings.gif`).

## v0.3.1: hardening watch (tanpa perubahan arah desain)

Tampilan sengaja nyaris sama; yang berubah cuma perilaku di balik layar dan beberapa kasus tepi.

- **Notifikasi nggak saling hapus:** `:dismissPrevious` di `showNotification` menghapus *semua* notifikasi app ini (dan default-nya `true`; SDK docs `Toybox/Notifications`). Sekarang `true` cuma dipakai kalau notifikasi yang mungkin masih ada di jam hanya milik provider yang sama; alert Claude yang belum dibaca nggak ikut hilang saat alert Gemini datang (kecuali sudah lebih dari 5 jam, saat isinya pasti basi). Kode notifikasi pindah ke `Alerts.mc` (cuma background).
- **Alert nggak dobel / nggak dari data basi:** state `"al"` cuma ditulis setelah notifikasi benar-benar tampil, dan peringatan dengan waktu reset nggak diketahui cuma dikirim kalau T3 mengecek provider itu <= 30 menit lalu.
- **Error START nggak dibungkam:** error cuma diabaikan kalau request-nya *dimulai* sebelum sukses terakhir (waktu mulai dibawa lewat `:context` `makeWebRequest`); callback request lama nggak mematikan spinner request baru.
- **Hemat baterai & flash:** spinner 200 ms (dulu 100 ms) dan frame-nya nggak membaca Storage; balik dari menu Settings nggak memicu request BLE; snapshot yang sama persis (`t` & `rx`) nggak ditulis ulang; background nggak menulis `"at"`; background melewati request saat HP nggak tersambung (dicatat sekali sebagai `-104`).
- **Label error:** `-200..-202`/`-102` = `Bad request`, `-401` = `Bad data`, `-402` = `Too large`, `-403` = `Low memory`, `-1000` = `Storage full` (dulu semuanya `Offline`). Umur negatif (jam tangan sedikit di belakang laptop) jadi `now`, bukan footer hilang; teks `Claude & GPT in Antigravity` ikut redup saat data lama.

## v0.3.2: perbaikan notifikasi setelah uji jam asli (15 Des 2026)

Audit SDK & UX setelah notifikasi `v0.3.1` tampil di Forerunner 165 asli menemukan empat masalah nyata: ikon 85×85 RGB hitam ter-crop dan menampilkan kotak hitam di atas gradien latar OS; judul countdown (`5h resets 1h19m`) langsung basi begitu notifikasi didiamkan beberapa menit; body mengulang jam reset (`Back at ...`) dan memakai countdown mingguan (`in 2d4h`); dan tombol START belum punya aksi untuk langsung membuka detail provider terkait.

- **10 ikon 56×56 RGBA native 1:1 (`watch/tools/make-notif-icons.py`, `drawables.xml`):**
  - Ukuran diturunkan ke `56×56` (`pad=1` → diameter luar `54 px`, `RING_W=6` → lubang dalam `42 px`, logo `28 px` untuk alert dan `24 px` untuk reset) dan **tidak lagi diratakan ke RGB hitam** — disimpan langsung RGBA dengan `automaticPalette="false" dithering="none" compress="true"` sehingga terkompilasi sebagai 16-bpp + alpha plane (`flags=0x001f`, 0 palette) dan menyatu mulus di atas gradien notifikasi Garmin OS tanpa kotak hitam maupun crop.
  - Track kosong dinaikkan ke `#4A4A4A`, sweep `crit` diturunkan ke `86%` (celah ~15 px agar jelas beda dari `full` 100% di AMOLED), dan kepala panah reset disesuaikan (`gap=54`, `L=1.75w`, `Wd=1.1w`). Logo resmi hi-res di-composite langsung di skala target 28/24 px.
- **Copywriting anti-basi & edge cases (`Alerts.mc`, `Fmt.mc`):**
  - Judul alert 2 baris memakai jam absolut: `Claude 5h · 93%` / `Resets 8:12 PM` (atau `Limit reached` / `Limit high` bila `reset == 0`).
  - Body ringkas 3 baris (menghapus `Back at ...`): `7d` hanya menyertakan waktu reset absolut `whenText` saat `>= 70%`; Claude memakai `"No reset credits"` saat `alert && r == 0` (konsisten dengan halaman 2); Gemini menampilkan window penentu `Claude/GPT 5h`/`7d` dalam 1 baris; provider cadangan beralih ke `7d <pw>%` bila `7d >= 90%` (kecuali `5h` lebih tinggi) supaya nggak wrap ke 2 baris di layar bulat.
  - Helper `whenText` dan `dateText` dipindah ke `Alerts` (didelegasikan dari `Fmt`) agar zero duplikasi bytecode.
  - Reset dini / reset credit: jika window baru sudah bergeser `>= 10 menit` dari `prev` namun pemakaian sudah `>= 50%` (`< at`), state dibersihkan diam-diam tanpa mengirim `"Ready to use"` palsu. Di body reset: `pFresh < 0` → `"Waiting for update"`; `pFresh == 0` melewati baris `5h 0%` yang redundan (fallback `"5h 0%"` bila body kosong).
- **Aksi tombol START `"Open"` (`Alerts.mc`, `T3GaugeApp.mc`, `T3GaugeView.mc`):**
  - `Alerts.post` mengirim `:data => key` dan `:actions => [{:label => "Open", :data => key}]` dengan fallback 3 lapis (lengkap → tanpa `:icon` → tanpa `:icon` & `:actions`).
  - Foreground (`T3GaugeApp.getInitialView`) mendaftarkan `Notifications.registerForNotificationMessages(view.method(:onNotifMessage))` (0 byte tambahan di background/glance): memilih `"Open"` langsung membuka halaman detail provider terkait (halaman 2 Claude / halaman 3 Gemini).
- **Verifikasi simulator (`fr165`):** jalur background penuh diuji (`Background: b 200`, `n 1 93%`, `n 2 0%`, `n 1 100%`), aksi `"Open"` terverifikasi melompat langsung ke halaman detail Claude & Gemini, RAM background ~19,1/59,9 KB, glance ~24,6/59,9 KB, app ~38,8/763,6 KB. Tiga screenshot `docs/screenshots/notifikasi*.png` diperbarui.

## Putaran 6 (v0.4.0): angka sisa, hitung mundur

**Keputusan Nopal (16 Des 2026):** semua angka di jam dibalik dari persen terpakai (naik 0 → 100) jadi persen sisa (turun 100 → 0).

Alasannya muscle memory. Di jam, angka yang dilirik tiap hari itu baterai dan Body Battery, dan dua-duanya hitung mundur: banyak = aman, dikit = siap-siap. Kalau kuota AI naik sementara angka di sebelahnya turun, tiap lirik harus mikir dulu "ini udah kepakai segini atau tinggal segini?". Itu juga kenapa semuanya dibalik sekaligus: mencampur dua arah di satu layar malah lebih membingungkan daripada salah satunya.

Yang berubah:
- **Halaman 1:** panjang busur = sisa. Cincin penuh = belum terpakai, lalu mengosong balik ke arah jam 12. Teksnya `5h 58% left` dan `7d 37%`; kalau sisa <= 30%, baris mingguan jadi `7d 22% · 2d`.
- **Halaman 2/3:** `58% left` di kanan label, bar = sisa. Baris `Claude & GPT in Antigravity` juga sisa.
- **Glance:** dua bar mengosong seperti baterai, angkanya sisa (`58%`). Mulai sisa <= 30% yang tampil sisa window penentu + reset ringkas (`7% ↻1h`, `28% ↻3d`).
- **Kuota habis:** track cincin/bar jadi merah redup (`0xA02222`, data lama `0x5A1C1C`). Tanpa ini, habis (busur nol) kelihatan sama persis dengan belum ada data (track `0x383838` doang), padahal itu dua kabar yang jauh beda.
- **Notifikasi:** judul `Claude 5h · 7% left`, ikon ikut cincin app: busur amber 18% untuk `warn`, busur merah 10% untuk `crit`, cincin kosong merah redup untuk `full`. Ikon reset (panah hijau/kuning) tetap.
- **Settings & Diagnostics:** `Alert at` jadi `5h at 10% left` (siklus 20/10/5% left), riwayat alert dan event juga dalam sisa.
- **Jam 24 jam selalu (keputusan Nopal, 16 Des 2026):** semua jam reset (halaman detail, notifikasi, baris mingguan) pakai format 24 jam `18:28` / `Fri 22:08` tanpa AM/PM, apa pun setelan 12/24 jam di perangkat. Lebih pendek (nggak ada ` PM`) dan sama dengan cara Nopal baca jam.
- **Pusher:** pembulatan persen nggak boleh lagi membulatkan ke 0 atau 100. Dulu 99,6% terpakai jadi 100 nggak terlalu kerasa, sekarang itu artinya jam bilang `0% left` padahal masih bisa dipakai.

Yang sengaja nggak berubah:
- **Kontrak data.** Snapshot `v:1`, endpoint, dan telemetri tetap persen terpakai; `100 - x` cuma terjadi di jam saat menampilkan. Threshold alert juga tetap disimpan 80/90/95 terpakai, jadi setelan lama terbawa tanpa migrasi.
- **Threshold & warna tetap dihitung dari persen terpakai.** Titik pindahnya sama persis dengan dulu, cuma kalau dibaca dari sisi sisa jadi: hijau > 30%, amber 11–30%, merah <= 10%.
- **Kata `left` cuma dipasang di tempat yang muat dan perlu:** angka 5h di halaman 1, angka di halaman detail, dan judul notifikasi. Glance, baris `7d`, baris Antigravity, dan body notifikasi tanpa `left` supaya nggak terpotong layar bulat atau wrap; konteksnya sudah dibawa angka di dekatnya.
- **Layout.** Posisi, font, ukuran cincin, dan struktur 3 halaman sama dengan putaran 5.

Catatan buat yang baca putaran-putaran di atas: semua contoh angka, arti busur/bar, dan ikon di sana ditulis waktu jam masih menampilkan persen terpakai, jadi sekarang bacanya terbalik. Misalnya "warna = tingkat pemakaian" masih benar soal dari mana warnanya dihitung, tapi merah sekarang muncul saat angkanya kecil. Dan alasan lama "cincin hijau penuh sengaja nggak dipakai karena di app cincin penuh artinya habis" sudah nggak berlaku: di app sekarang cincin hijau penuh justru artinya belum terpakai. Teks lamanya dibiarkan sebagai riwayat.

Screenshot aktif di `screenshots/` diambil ulang dari simulator dengan data contoh yang sama; `media/hero.webp` dan `media/dial-anatomy-*.svg` ikut dibuat ulang.

## Putaran 7 (v0.5.0, draf): watch face

Desain lengkap dan keputusan: `docs/desain-watchface.md`. Mockup: `media/watchface-mockup.png` (angka contoh). Dua ronde review desain dari model berbeda.

### Review ronde 1 (Gemini 4 Hydrogen high) atas 3 konsep

Konsep: **A Instrument** (busur bezel terbelah kiri Claude / kanan Gemini, luar 5h, dalam 7d, garis skala), **B Statusline** (baris ala terminal dengan bar 10 segmen), **C Orbit** (cincin penuh Claude 5h + Gemini 5h, titik menit, sparkline HR).

| Masukan | Keputusan |
|---|---|
| A paling cepat dibaca dan konsisten dengan app (luar 5h / dalam 7d) | Ya, A jadi dasar |
| B harus dibaca baris per baris (> 2 detik) dan membuang bahasa cincin | Ditolak sebagai arah |
| C mengubah arti cincin konsentris (di app = 5h & 7d satu provider) | Ditolak |
| Garis skala tanpa angka, titik menit, sparkline HR 15 px = dekorasi "biar kelihatan teknis" | Ya, semuanya dibuang |
| Teks 14 px nggak terbaca di layar 1,2"; minimum 18 px | Ya |
| Track `#262626` terlalu gelap di luar ruangan, pakai `#383838` seperti app | Ya |
| Belum ada state data lama dan habis | Ya, ditambahkan |
| Bundle font penuh boros; subset digit saja | Ya, subset per ukuran |

### Arahan Nopal di tengah jalan

Wajib cuma heart rate + baterai jam (langkah dibuang); watch face harus tenang dan estetik, detail cukup di glance/app; boleh 5h saja kalau menurut agent bagus.

### Review ronde 2 (Gemini 4 Neon high) atas v2 (5h saja, mingguan muncul saat genting)

| Masukan | Keputusan |
|---|---|
| Default 5h + mingguan muncul saat ≤ 30% sudah tepat | Dipertahankan |
| Busur mingguan muncul tanpa label = garis misterius | Ya: sub-baris kondisional `7d 22%` / `↻1h12` (yang lebih genting) |
| Isi berat ke bawah, jam 88 px terlalu lebar | Ya: seluruh isi naik ~16 px, jam 80 px |
| Logo 18 px jadi titik buram | Ya: 24 px, grup logo + persen di-center dinamis |
| HR/baterai terlalu terang, hati merah neon bentrok dengan merah kritis | Ya: teks `#B8B8B8`, hati `#C4565A` |
| Data lama jangan menghilangkan tanggal | Ya: `thu 17 · ◷45m` |
| AOD: buang logo berwarna dan busur | Ya |
| Tanggal huruf besar + letter-spacing | **Tidak**: huruf besar renggang itu ciri UI template; huruf kecil monospace lebih cocok dengan nuansa coding |
| Signature: *reserve notch* di 30% + titik dua jam redup | Ya, dua-duanya (fungsional, tanpa teks tambahan) |

### Arahan Nopal setelah ronde 2

Watch face itu "wajah" jam: **estetika di atas segalanya** (indah, elegan, megah), fungsi lengkap cukup di glance/app; minta reviewer secukupnya supaya selera desainer nggak bias. Juga: 5 jam yang baru reset penuh nggak berarti kalau mingguan tinggal sedikit.

### Ronde 3: panel estetika, 4 arah (Gemini 4 Hydrogen, Gemini 4 Neon, Claude Sonnet 5.5, independen)

Arah: **Liquid numerals** (angka jam jadi wadah berisi kuota), **Chronograph** (jarum analog + dua subdial), **Dot matrix** (titik LED + font Doto), **Hairline** (busur tipis + jam ExtraLight).

| Juri | #1 | #2 | #3 | #4 |
|---|---|---|---|---|
| Hydrogen | Chronograph (hybrid dengan Hairline) | Hairline | Dot matrix | Liquid |
| Neon | Hairline (+ skala mikro dari Chronograph) | Chronograph | Liquid | Dot matrix |
| Sonnet | Liquid (+ "sight glass") | Hairline | Dot matrix | Chronograph |

Kritik yang disepakati semua: footer ikon hati + baterai identik di semua konsep = bau template; hijau `#33DD77` terlalu neon (fitness tracker); logo full-color di dial hitam = stiker; pola tanggal → jam → dua kolom angka → footer = kartu dashboard. Dot matrix kalah di semua juri (font titik remuk di 18–20 px).

### Ronde 4: final 3 finalis yang sudah dipoles (juri yang sama, sesi baru)

**Bulat: Hairline instrument.** B (Liquid) kalah karena jam jadi susah dibaca saat kuota rendah (informasi nomor satu disandera informasi nomor lima); C (Chronograph) kalah karena jarum 12 jam melanggar syarat 24 jam dan jarum terus menabrak subdial/teks.

Polesan gabungan (kalau beda pendapat, ikut mayoritas):

| Masukan | Dari | Keputusan |
|---|---|---|
| ExtraLight terlalu kurus di luar ruangan; pakai Light ~100 px | Hydrogen, Neon | Ya |
| Titik dua terlalu redup/turun; dua titik custom lebih terang | Sonnet, Neon | Ya (r=3, `#6A6A6A`) |
| Busur mepet tepi; R 180 → 177, bead lebih kecil, kecil lagi saat ≤ 10% | Hydrogen, Neon | Ya |
| Busur 3 → 4 px | Sonnet | Ya |
| Hapus tick kalibrasi | Sonnet | **Tidak** (2 juri lain mempertahankan, digeser ke dalam dan dicerahkan) |
| Buang 7 ruas mingguan, cukup tag `7D` | Sonnet | **Tidak** (2 juri mempertahankan; ruas diperjelas: track `#383838`, celah 3,4%) |
| Grup logo + angka di-center pada slot tetap | semua | Ya (195 ± 64) |
| Naikkan kontras tanggal/kuota/vitals; hati solid kecil; baterai pakai terminal | semua | Ya |
| Hijau lebih kalem | Hydrogen | Ya (`#35A870`) |
| Ritme vertikal: blok terlalu tinggi, lubang di atas HR | Sonnet | Ya |

### Cek akhir (Gemini 4 Neon) atas versi yang dipoles

Hasil: "hampir siap", 4 hal diperbaiki sebelum dibangun: tag `7D` jadi abu 12 px dengan jarak 8 px (merah + rapat terbaca `67D`); track 7 ruas ikut merah redup saat 0%; saat data lama jam tetap terang dan umur data diberi amber redup tanpa ikon jam yang terlalu kecil; always-on memakai layout jam yang sama dengan mode aktif (bukan satu string yang melar), geser ±6 px, dan HR/baterai diberi ikon abu supaya nggak terbaca empat angka acak (saran membuang vitals di always-on **tidak** diambil karena HR + baterai wajib). Nol bertitik JetBrains Mono diganti nol polos untuk semua angka.

### Ronde 5: Nopal memilih Chronograph

Setelah lihat tiga finalis, Nopal paling suka **Chronograph** ("keren banget sumpah"), minta itu dibangun dulu dan Hairline disimpan untuk watch face kedua. Indikator mingguan 7 ruas dibuang dari watch face (detail mingguan cukup di glance/app). Kritik juri ronde 4 ke Chronograph (subdial sempit, jarum menabrak teks, jarum 12 jam) dijadikan bahan perbaikan.

### Ronde 6: tiga varian Chronograph (Hydrogen, Neon, Sonnet)

Varian: **C1 bi-compax** (subdial 9/3, jendela tanggal + vitals di jam 6), **C2 tri-compax** (subdial baterai di jam 6 dengan HR), **C3 field 24h** (cincin 13–24). **Bulat: C1.** C2 kalah karena baterai dapat bobot visual setara kuota; C3 kalah karena angka 13–24 jadi debu dan vitals melayang.

Gabungan masukan (kalau beda, ikut mayoritas):

| Masukan | Keputusan |
|---|---|
| Jarum menit 160 px kependekan (kelihatan mainan); 181–184 px sampai minute track | Ya: 183; jam 112 |
| Faset jarum rhodium hangat + baja, bukan putih datar | Ya (`#F2F2EE`/`#6C7076`); outline hitam ditipiskan ke 2,2 px (Neon mau buang, Hydrogen mau 3 px) |
| Indeks bergaris hitam tengah terbaca wireframe; baton bersegi meruncing, indeks 6 pendek, pip terakota di 12 | Ya |
| Arc hijau di luar subdial = ring Apple Watch | Ya: track status masuk ke dalam bingkai + redline permanen 0–10% |
| Angka kuota 15 px terlalu kecil; taruh di celah bawah subdial | Ya: 24 px |
| Kotak tanggal = tombol CSS; hati + baterai = status bar HP | Ya: aperture bevel + trio `BPM` · tanggal · `PWR`, tanpa ikon (merah cuma untuk kuota kritis) |
| Signature dua tingkat `T3` / `GAUGE` | Ya; sub-label `5H QUOTA` (Hydrogen/Neon) **tidak** dipakai, cukup dua tingkat |
| Microprint `LOCAL ▮ HOST` (plesetan SWISS MADE), pemberat jarum detik = kursor blok terminal | Ya, keduanya |
| Snailing nggak kelihatan (Sonnet) vs dicerahkan (Hydrogen/Neon) | Dicerahkan ke `#15171A` |
| Always-on: jarum skeleton, tick tipis, kuota redup, geser tiap menit | Ya |

### Cek akhir (Claude Sonnet): "siap dibangun"

Diperbaiki: angka kuota otomatis tukar posisi dengan logo kalau tertutup jarum jam/menit; 0% = seluruh track merah redup, tanpa data = redline ikut abu; logo digambar setelah jarum subdial dengan backplate; angka + bar baterai ikut amber/merah saat ≤ 20/10%; trio jam 6 sebaris (baseline 294) dengan label 11 px; `~100` dipisah jadi `100` + tilde kecil; always-on ikut aturan basi/perkiraan/tanpa data/habis dan **tetap menampilkan HR + baterai** (wajib bagi Nopal).

### Ronde 7: Nopal minta buang `T3 GAUGE`, ganti jarum mekanik, dan suka subdial baterai

Nopal: tulisan `T3 GAUGE` nggak penting; jarum dauphine "kayak jam beneran, nggak masuk sama tema layar digital"; suka ide subdial baterai di jam 6 tapi juga suka C1+, keputusan diserahkan. Diuji dua layout (L1 bi-compax tanpa signature, L2 tri-compax baterai di 6) × tiga jarum modern (H1 pil berkanal, H2 hairline + cincin, H3 blok + ujung kursor).

| Juri | Layout | Jarum | Mingguan |
|---|---|---|---|
| Hydrogen | L2 (L1 jadi kosong di atas tanpa signature) | H3, ditipiskan | Tidak |
| Neon | L2 | H3, poros jadi bulat, indeks jadi datar | Tidak |
| Sonnet | L2 | H1 tanpa kanal (H3: ujung terakota bisa terbaca peringatan) | Tidak, kecuali titik merah saat ≤ 10% |

Keputusan: **L2 + H3** (mayoritas), ujung terakota dipendekkan ke 10 px; titik merah mingguan ≤ 10% dari Sonnet diambil. Perbaikan gabungan: jarum subdial jadi `#A8ACB2` (dulu sama putihnya dengan jarum utama sehingga di 14:27 melebur), knockout logo dihapus (dulu memotong jarum subdial di nilai 40–60) dan logo diredupkan saat tertimpa jarum, subdial baterai punya ikon baterai + tukar posisi angka, indeks datar, kotak tanggal border datar, `THU` · tanggal · HR sebaris di jam 12, label data basi dipindah ke bawah subdial baterai.

### Ronde 8: Nopal menolak ikon baterai dan cluster jam 12

Nopal: ikon baterai di subdial "jelek banget"; cluster `THU [17] ♡62` "kurang sreg, rombak". Empat konsep: **T1** teks melengkung (tanggal kiri atas, HR kanan atas), **T2** quad (subdial HR 40–180 di jam 12 + jendela tanggal jam 4–5), **T3** angka HR besar di jam 12, **T4** satu baris melengkung.

| Juri | Pilihan | Baterai tanpa ikon |
|---|---|---|
| Sonnet | T2 (satu-satunya yang terasa didesain utuh; teks lengkung 15 px terlalu kecil) | Cukup; `%` 13 px |
| Hydrogen | T1 (siluet tri-compax tetap murni, tengah atas bersih) | Tambah label `BAT` 9 px |
| Neon | T1 (T2 kepenuhan; jarum skala 40–180 cuma bergerak sedikit di HR harian) | Cukup, jangan tambah label; `%` 13 px, center dinamis |

Keputusan: **T1** (mayoritas), dengan kekhawatiran Sonnet soal ukuran dijawab dengan 16 px dan radius ditarik ke r=142 (celah dari indeks). Baterai **tanpa ikon dan tanpa label** (mayoritas), `%` 13 px, angka 16 px saat 100. Always-on menampilkan angka tanggal dan HR melengkung di posisi yang sama supaya nggak lompat saat bangun.

### Ronde 9: Nopal menolak versi lengkung dan fuel gauge, minta eksplorasi tri-compax yang jujur

Nopal menolak teks lengkung dan subdial baterai bergaya mobil (`E/F`), lalu menjelaskan: dia suka bi-compax, tri-compax cuma ingin dicoba, dan area atas bi-compax yang kosong setelah `T3 GAUGE` dibuang harus dimanfaatkan. Neon diminta mendesain mandiri (opsi: quad tanpa tanggal, subdial telemetri HR + tanggal, tumpukan terbuka "Cathedral"), Opus membuat tiga versi (quad, tanggal sebagai angka 12, gabungan). Nopal: empat subdial terlalu penuh; hari + tanggal **wajib**. Dari situ lahir **"Cermin"**: bi-compax, atas gaya Neon C (hari/tanggal + HR), bawah dicerminkan (bar + angka baterai), sehingga baterai terbaca dari bahasa bar tanpa ikon.

| Juri | Pilihan (B1 Cermin / B2 tanggal di 12 / T tri-compax) |
|---|---|
| Sonnet | B1 (T: dial ketiga berebut mata dengan kuota; B2: `17` mencuri peran indeks 12, angka kembar) |
| Hydrogen | B1 (T terasa tiga dial kuota) |
| Neon | B1 (T: baterai jadi "provider AI ketiga"; B2: sup angka 2×2) |

Kesepakatan perbaikan: HR dan baterai harus beda sekilas (label `BPM`/`PWR`), angka HR/baterai lebih kecil dari angka kuota, HR tidak pernah merah, blok didorong keluar dari sapuan jarum jam, bar lebih tebal.

### Ronde 10: HR jadi gelombang jantung, review menyeluruh (Opus, Neon, Hydrogen)

Nopal suka sekali Cermin, minta review lagi dan minta HR pakai **gelombang jantung** (bar cukup untuk baterai). Tiga gaya: E1 satu detak + titik, E2 jumlah detak ikut HR, E3 sapuan monitor memudar.

| Reviewer | EKG | Catatan penting lain |
|---|---|---|
| Opus | E1 (E3 memudar jadi coklat kotor, E2 jadi "cacing") | halo jarum lebih tebal, buang cincin halus subdial, busur AOD lebih redup, titik mingguan lebih besar |
| Hydrogen | E3, maks 3 detak | baterai kritis jangan merah, label lebih terang, HR tinggi terakota |
| Neon | E3, maks 3 detak | baterai kritis oranye + `LOW`, teks mikro 12 px, `~` + 3 digit, jarum AOD berisi hitam |

Keputusan: **E3** (mayoritas) dengan threshold detak Hydrogen (1 di bawah 75, jadi saat istirahat tetap satu detak bersih seperti maunya Opus) dan kepala 2 px / ekor 1,2 px; merah eksklusif kuota; label 12 px; titik mingguan r=3,5; angka 3 digit 21 px + tilde superscript; halo jarum 3 px; yang diredupkan saat tertimpa jarum cuma bar/gelombang (angka tetap terang). Cincin halus subdial **dipertahankan** (Neon/Hydrogen memujinya, hanya Opus yang mau membuang).

## Putaran 8 (v1.0.0): limit yang benar-benar menghentikan (25 Des 2026)

Pemicunya data asli: satu akun mingguannya habis selama 19 jam, tapi jam tetap menulis "5h 100% left". Akun lain yang cuma punya limit mingguan tampil sebagai `--`.

Aturannya sekarang satu, `Usable.weekRules`: kalau limit mingguan habis, atau cuma itu yang ada, dialah angka utama.

- **Halaman 1:** `7d 0% left`, hari + jam reset, lalu `5h 100%` kecil. Akun yang cuma punya limit mingguan memakai satu cincin.
- **Glance:** persen mingguan + hitung mundurnya; akun mingguan saja = satu bar di tengah.
- **Detail:** baris 5 jam diberi keterangan `Paused by weekly limit`.
- **Watch face:** kode gambarnya nggak berubah. Nilai yang masuk menjadi 0 dengan penanda kritis mingguan yang sudah ada.

### Review

Juri: Gemini Neon, Gemini Helium, Claude Sonnet, terpisah, dari screenshot simulator dengan angka contoh.

| | Neon | Helium | Sonnet |
|---|---|---|---|
| Watch face (Caliber + Halo) | lolos, 9 | lolos, 8 | lolos, 8 |
| Glance + app, ronde 1 | tolak, 6 | tolak, 7 | tolak, 6 |
| Glance + app, ronde 2 | lolos, 9 | - | tolak, 7 (satu bug, lihat bawah) |

Yang diubah setelah ronde 1:

- Ketiganya menolak hal yang sama: 5 jam yang terblokir digambar hijau redup, padahal hijau redup sudah berarti "data lama", dan cincin hijau penuh mengalahkan angka 0%. Sekarang abu netral (`COLOR_BLOCKED`).
- Dua juri: track merah 0% terlalu terang sampai terbaca sebagai cincin penuh. Digelapkan (`COLOR_EMPTY`).

Setelah ronde 2, Neon dan Sonnet menemukan bug lama di glance: 5 jam habis + mingguan sisa 5% tampil "5%", bukan "0%". Diperbaiki di `Store.fullest` + tes; sesudah itu dicek sendiri di simulator, tanpa ronde juri baru.

Saran opsional yang sengaja nggak diambil: menyebut nama provider di footer `T3 closed`, dan memendekkan jarum subdial Caliber (itu desain lama yang sudah lolos).

## Putaran 9 (v1.0.0): jarum detik Caliber menyapu halus (25 Des 2026)

Nopal: jarum detik yang berdetak tiap detik terasa "out of the place", minta sapuan yang super halus dan wajah yang lebih modern.

**Gerak:** Timer 50 ms (minimum Connect IQ, jadi paling cepat 20 frame per detik). Di simulator terukur ±20 frame per detik, dan posisi jarum selisih paling jauh 0,08 detik dari jam laptop selama 30 detik, termasuk saat menit berganti. Semua yang di bawah jarum disimpan di buffer supaya satu frame ringan. Di Forerunner 165 asli: 18,5–19,6 frame per detik selama layar aktif 10 detik penuh, ±26 ms per frame (`node watch/logs.mjs --enable --caliber`).

**Crash di jam asli (sudah diperbaiki):** `Timer.start` di `onShow` ditolak firmware (`Permission Required`) walaupun `getDisplayMode()` sudah `HIGH_POWER`. Sekarang timer cuma dinyalakan di `onExitSleep`; kalau watch face muncul tanpa itu, `onUpdate` meminta frame berikutnya sendiri (maks 15 detik). Kuota dan layout juga cuma dihitung ulang saat menit atau datanya berubah, karena tadinya satu frame per detik memakan ±87 ms. Terbukti di jam asli setelah versi rilis dipasang: 14 sesi, 0 crash baru (9 di antaranya lewat jalur tanpa `onExitSleep` yang dulu crash), ±21 ms per frame.

**Bentuk:** lima varian dari simulator (A garis lama, B pemberat balok, C tick menyala, F balok + ekor cahaya, G penunjuk mengambang + ekor).

| Juri | Pilihan | Perbaikan wajib |
|---|---|---|
| Sonnet | F | kepala terang di ujung, tick jangan tertimpa ekor, ekor tumbuh saat layar bangun |
| Helium | F (G kedua) | buang balok tebal, ekor 45–54°, kepala bulat kecil |
| Neon | G (F keempat) | ekor 42–48°, tebal 2 px, buang buntut jarum jam/menit |

Keputusan: **F** (2 lawan 1) dengan semua perbaikan di atas. Versi finalnya direview ulang: **ketiganya "layak kirim"**. Yang nggak diambil: membuang cincin halus subdial (dulu sengaja dipertahankan) dan meredupkan indeks jam. Halo nggak diubah: jam digital tanpa detik memang sudah tenang.

Review kode Neon menemukan lima bug, semuanya diperbaiki sebelum dipasang; yang terpenting, jarum menit di always-on bisa menunjuk satu menit terlalu cepat.

## Putaran 10 (v1.1, belum dirilis): v1.0.1 dipertajam (1-2 Jan 2027)

Nopal menolak desain "tenang" (`f3e3489`) karena membuang gelombang jantung, 10 bar baterai, dan subdial, lalu menambah jam reset di face. Dasarnya dikembalikan ke `v1.0.1` piksel demi piksel (`cb1c486`), baru dipertajam.

**Burik di v1.0.1 dan perbaikannya**
| Temuan (diperbesar 4-6x) | Perbaikan |
|---|---|
| Gelombang 1 px patah-patah, tebalnya melompat | Dirender 8x lalu diperkecil (`make-dial.py`) |
| Bar baterai selang-seling 3 dan 4 px | Semua 4 px, celah 4 px |
| Tick bergerigi, poros subdial berbentuk plus, piringan kehijauan | Gambar jadi dengan abu-abu netral untuk RGB565 |
| Batang huruf kecil jadi dua kolom abu-abu | Font `--snap` ke piksel (dua face) |
| Tepi miring jarum bergerigi | Lapisan abu-abu setengah piksel; error terhadap jarum ideal turun 13-39% di tiga dari empat sudut uji, sama di satu sudut |
| Bayangan jarum detik menghapus jarum menit saat lewat | Bayangannya digambar di bawah jarum |

**Juri buta** (Sonnet, Neon, Helium; urutan huruf beda tiap juri)
| | Putaran 1 | Putaran 2 |
|---|---|---|
| Dipertajam vs v1.0.1 | Menang 3/3 (Halo juga 3/3, tipis) | Menang 3/3 |
| Dial logam bergradasi | Slop 3/3 (gradasinya berbintik di RGB565), dibuang | - |
| Jarum baja faset | Nomor 1 di Neon, nomor 2 di dua lainnya | Kalah 3/3 dari yang dipertajam, dibuang |
| Gelombang jantung bergerak | Terus-terusan: ditolak 2 dari 3 | Sekali saat bangun: diterima 3/3 |
