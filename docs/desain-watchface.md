# Desain watch face T3 Gauge (`v0.5.0`)

Status: **dibangun dan terverifikasi di Forerunner 165 asli (`v0.5.0`, 17 Des 2026)**. Mockup di bawah dan screenshot simulator memakai angka contoh, bukan data asli.

**Hasil verifikasi di jam asli (17 Des 2026):**
- Watch face berhasil berlangganan complication privat `"T3 Gauge data"` dari app `T3Gauge.prg` (kuota 5 jam Claude + Gemini dan titik peringatan mingguan muncul sesuai data asli, 0 fetch jaringan tambahan, puncak RAM background app 23,2 KB / 60 KB, 0 crash).
- HR dan baterai tampil live dari complication bawaan Garmin; tukar posisi angka/logo saat ketimpa jarum jam/menit bekerja; mode always-on tampil bersih; tahan layar membuka app T3 Gauge (`Complications.exitTo`).
- Gaya EKG **E3** (sapuan monitor) dipilih Nopal setelah dicek langsung di layar AMOLED asli ("sudah pas banget").
- Perbedaan kecil dari mockup awal (berdasarkan review desain & kode): teks kecil (`THU 17`, `BPM`, `PWR`, `LOW`, umur data) memakai bitmap font Roboto Condensed Medium buatan sendiri karena FR165 hanya punya vektor Bold/Regular; jarum subdial berbentuk trapesium berujung 1,2 px agar tidak pudar di sudut diagonal; di AOD angka kuota yang basi diredupkan dan titik HR hilang saat HR kosong.

![Mockup watch face Chronograph: normal, Claude rendah, jarum di atas angka + Gemini habis, data lama, perkiraan setelah reset + tanpa data, always-on](media/watchface-chrono-mockup.png)

## Kenapa

Sekarang untuk melihat kuota harus geser ke glance atau buka app. Nopal mau kuota **langsung kelihatan begitu melirik jam**, tanpa scroll. Glance dan app tetap ada untuk detail; watch face cuma menjawab "masih aman nggak?" dalam sekali lirik.

## Tujuan, bukan tujuan, dan yang harus dihindari

**Tujuan**
- Watch face khusus T3 Gauge: jam, kuota sesi 5 jam Claude + Gemini, **heart rate**, **baterai jam**, serta **hari dan tanggal** (semuanya wajib, keputusan Nopal; hari + tanggal ditegaskan 17 Des 2026: "wajib ada day and date, jangan dihapus").
- Tenang dan estetik; nuansa "engineer/coding" yang halus (angka monospace), bukan gimmick.
- Data HR dan baterai **dari Garmin sendiri** (complication bawaan), kita cuma menata tampilannya (keputusan Nopal).
- App T3 Gauge ikut menyiarkan kuota sebagai **complication**, supaya (a) watch face kita membaca data tanpa ambil data sendiri, dan (b) kalau ternyata didukung, watch face bawaan Garmin / Face It juga bisa menampilkannya.
- **Perkiraan reset offline**: begitu waktu reset sebuah window lewat, tampilkan perkiraan `100%` (ditandai perkiraan) alih-alih `--`, di watch face, glance, dan app. Nggak butuh laptop.
- Watch face cuma kuota **5 jam**; mingguan tetap di glance/app + notifikasi.

**Bukan tujuan**
- Langkah (Nopal: sudah ada di glance bawaan Garmin).
- Proyeksi kuota ("habis jam sekian"): **dibatalkan** (Nopal ragu akurat dan nggak kepake).
- Notifikasi agent T3 selesai / butuh persetujuan: sudah ditangani app T3 Connect di HP yang diteruskan ke jam.
- Penanda "jatah wajar" mingguan di watch face (terlalu detail untuk watch face; boleh dipertimbangkan nanti di halaman detail app).
- Polling kuota dari cloud tanpa laptop (butuh token login di server, token dirotasi, endpoint Antigravity tidak resmi).

**Gagal walaupun jalan secara teknis kalau...**
- Tampilan penuh/ramai sampai butuh dibaca baris per baris.
- HR atau baterai jam hilang/salah, atau jam kalah prioritas dengan dekorasi.
- Baterai jam boros karena watch face dan app sama-sama ambil data.
- Angka lama tampil seolah baru (laptop mati tapi kelihatan "aman").

## Batasan (dicek dari SDK 9.2.0 lokal)

- `fr165` punya tipe `watchFace` dengan batas memori 128 KB (`compiler.json`).
- Complication: modul `Toybox.Complications` (API 4.2.0) mendukung Forerunner 165. Device app boleh menerbitkan sampai 4 complication (`ComplicationPublisher`); hanya watch face yang boleh berlangganan (`ComplicationSubscriber`, permission ini ditolak compiler untuk `watch-app`). Akses `private` = hanya app dengan developer key yang sama; `public`/`protected` wajib ikon SVG dan elemen `faceIt` (`Core_Topics/Complications.html`).
- Complication bawaan tersedia untuk `HEART_RATE` (18), `BATTERY` (1) (`Toybox/Complications.html`).
- Watch face digambar ulang tiap 1 menit saat mode hemat daya; mode penuh sebentar setelah pergelangan diangkat. Jadi HR di watch face = per menit, bukan per detik.
- AMOLED always-on: aturan burn-in (sekitar ≤ 10% piksel menyala, piksel nggak boleh menyala statis terlalu lama), dicek lewat `System.getDeviceSettings().requiresBurnInProtection`.
- Font sistem cuma keluarga Roboto. Angka monospace = bitmap font JetBrains Mono (OFL) yang di-subset dengan `watch/tools/make-font.py`.
- **Spike simulator (17 Des 2026):** `Complications.updateComplication()` berhasil dipanggil dari proses background app (`SPIKE BG publish ok`) maupun foreground. Yang belum terbukti: watch face membaca complication `private` dari app lain di jam asli, dan apakah watch face bawaan FR165 / Face It bisa memilih complication app sideload.

## Pendekatan yang dipertimbangkan

| Pendekatan | Untung | Rugi |
|---|---|---|
| 1. Complication saja (pakai watch face bawaan) | Paling murah | Belum pasti watch face bawaan FR165 menampilkan complication pihak ketiga; tampilannya cuma ikon + angka gaya Garmin, tanpa gauge |
| 2. Watch face sendiri yang ambil data sendiri | Tampilan bebas | Dua proses background (app + watch face) ambil data yang sama: boros baterai dan request |
| **3. Watch face sendiri + app menerbitkan complication (dipilih)** | Tampilan bebas, satu sumber data, bonus bisa tampil di watch face lain | Butuh verifikasi langganan complication di jam asli; ada fallback |

Pendekatan 3 dipilih agent (Nopal menyerahkan caranya). **Fallback** kalau di jam asli watch face nggak bisa membaca complication app: watch face ambil data sendiri lewat background (endpoint + token sama, dikompilasi), dan background app tetap jalan karena notifikasi ada di sana. Kalau fallback ini ternyata dibutuhkan, agent **lapor dulu ke Nopal** sebelum membangunnya, karena berarti dua proses ambil data (bertentangan dengan salah satu "gagal kalau" di atas); pilihan yang akan dibawa: terima dobel fetch, atau watch face jadi satu-satunya pengambil data saat aktif. Hasil tes dicatat di `AGENTS.md`.

## Desain tampilan: "Cermin" (chronograph bi-compax, layar 390×390)

**Keputusan Nopal (17 Des 2026):** Chronograph dibangun dulu; Hairline disimpan untuk watch face kedua. Tulisan `T3 GAUGE` dibuang, jarum gaya mekanik ditolak, wajib **HR, baterai, hari, dan tanggal**, empat subdial terlalu penuh, ikon/`%`/`E-F` di baterai ditolak, teks melengkung di pojok atas ditolak. Setelah ronde demi ronde dia pilih desain ini ("gilaaaaa ini keren bangetttt") dan minta HR pakai **gelombang jantung** supaya beda dari bar baterai.

Dipilih bulat tiga juri (Gemini 4 Hydrogen, Gemini 4 Neon, Claude Sonnet 5.5) mengalahkan tri-compax dan varian bi-compax lain, lalu direview menyeluruh oleh Claude Opus 5.5, Gemini 4 Neon, dan Gemini 4 Hydrogen (gaya EKG: sapuan monitor menang 2–1). Riwayat: `docs/desain.md` Putaran 7.

Ide utamanya: **dua lingkaran = kuota AI** (bintang), **sumbu vertikal = tubuh & jam** dalam bahasa yang dicerminkan: atas hari/tanggal + HR + gelombang jantung, bawah bar baterai + angka + label. Merah **hanya** berarti kuota kritis.

**Palet**: rhodium `#F2F2EE`, terakota `#D97757` (pip jam 12, ujung jarum menit, jarum detik, kepala EKG), jarum subdial `#A8ACB2`; level kuota `#2EA066` / `#E5A23D` / `#E5484D`, redup `#1D6642` / `#8C6120` / `#A83236`.

**Dial**: rehaut r=193 1 px `#222`; minute track 1 px `#686868` r=184–190; indeks datar 3,5 px `#D8D8D4` r=166–183 (jam 6: r=172–183; tanpa jam 3/9), jam 12 ganda 3 px (±2,2°, r=160–183) + pip terakota r=2 di r=188.

**Subdial kuota** (Claude x=106, Gemini x=284, y=195, r=60): isi `#0B0C0E`, bingkai 2 px `#282B30`, 4 cincin halus `#15171A`; skala 270° dari 225° (0%) ke 135° (100%); jalur r=55 tebal 3 `#202226` + redline 0–10% `#4A1719` + isi warna level (redup saat basi/perkiraan); tick tiap 10% (tick 0/50/100 poligon 1,6 px `#808080`). Urutan: logo monokrom 18 px (0,8, Gemini 0,96 karena bintangnya lebih tipis; redup kalau jarum utama melintas; disembunyikan kalau sudah pindah ke bawah dan tetap tertimpa) → jarum subdial (trapesium, ujung r-16 selebar 1,2 px supaya nggak hilang di sudut diagonal, `#A8ACB2`, warna level ≤ 30%) → hub → angka 24 px (21 px kalau 3 digit) `#EDEDEA` di cy+43, warna level ≤ 30%. Tukar angka/logo kalau jarum utama melintasi kotak angka. **Titik merah r=3,5 (outline 1 px `#0B0C0E`) di sumbu tengah subdial, tepat di bawah poros jarum (cy+14, di antara poros dan angka; cy+12 saat angka pindah ke atas) kalau sisa mingguan ≤ 10%.** (Dulu di kanan atas angka; dipindah 18 Des 2026 atas permintaan Nopal supaya simetris.) Habis: jalur `#3A1214`, angka merah. Tanpa data: `--` `#555`. Perkiraan: angka abu `#7A7A76` + tilde superscript 13 px `#8A8A8A` di kiri atas angka.

**Blok atas (tubuh/waktu)**
- Hari + tanggal: Roboto Condensed Medium 15 px tracking 2, baseline y=66, hari `#9CA0A6`, tanggal `#F2F2EE`.
- HR: angka 22 px Medium `#DCDBD6` (terakota `#D97757` kalau ≥ 145, **tidak pernah merah**) + `BPM` 12 px tracking 1,6 `#8E8A86`, grup di-center di baseline y=96. HR nggak ada: `--` `#555`.
- **Gelombang jantung** (sapuan monitor): lebar 72 px (x=159–231), baseline y=114, satu detak PQRST dengan puncak R 10 px ke atas; jumlah detak **1 (< 75), 2 (75–124), 3 (≥ 125)**, gelombang P dibuang saat ≥ 2 detak. Warna menurut posisi x: 0–35% `#502C22` 1 px, 35–72% `#8A4A38` 1 px, 72–100% `#D97757` 2 px; titik kepala r=2,2 `#F2C4B4` di ujung kanan. Saat jarum menit melintas: tabel redup mockup `#321A15` / `#522C22` / `#7A4232`, titik `#9E7668`. HR nggak ada: garis datar 1 px `#343840` + titik r=1,5 `#4E535C`.

**Blok bawah (baterai)**
- 10 bar (lebar 3,6, celah 4, tinggi 7, bar kepala 10) di y=282: nyala `#7C8188`, kepala `#C8CCD2`, mati `#2E323A`; amber `#E5A23D` ≤ 20%, oranye `#E07B39` ≤ 10% (**bukan merah**).
- Angka 20 px Medium `#B4B8BE` (warna ikut bar saat ≤ 20%) baseline y=311.
- Label 12 px tracking 2,4 baseline y=330: `PWR` `#858990`; `LOW` `#E07B39` saat ≤ 10%; **`45M AGO` amber saat data kuota basi** (> 30 menit). Basi dinilai **per provider** (`k`), jadi cuma subdial provider yang basi yang redup (juga di always-on); label menampilkan umur provider basi yang paling tua, sama dengan footer halaman 1 app.

**Jarum H3 "blok"**: batang rhodium berujung persegi dengan **halo hitam 3 px**. Jam: panjang 95, lebar 6,5. Menit: 168, lebar 4, ujung 10 px terakota, merayap terus (bukan loncat tiap menit). Keduanya tanpa buntut di belakang poros. Poros cincin: r=7,5 rhodium, r=5 hitam, titik pusat r=3 (terakota saat detik aktif). **Detik (cuma saat layar aktif): menyapu halus 20 frame per detik** (Timer 50 ms = minimum Connect IQ, ujungnya ~1 px per frame), garis 1,8 px terakota r=-24 sampai 190, halo hitam 1,5 px, kepala r=2,5 `#F2C4B4` di r=191, dan ekor cahaya 48° (8 detik) r=190–192 tepat di luar tick yang memudar kuadratik ke hitam (bahasa yang sama dengan gelombang jantung). Saat layar bangun ekornya tumbuh 0,8 detik. FR165 nggak mendukung isian transparan (`setFill`), jadi ekornya sengaja nggak menimpa tick. Bar baterai dan gelombang jantung diredupkan (0,45) kalau tertimpa jarum menit; angka dan label tetap terang.

**Always-on**: 12 tick 1,5 px `#585854`; jarum kerangka (outline 1,5 px `#989892`, isi hitam supaya menutupi busur di belakangnya) + cincin pusat; busur kuota 1,5 px warna redup (`#1F6B45` / `#7F5A22` / `#7E2A2D`, hilang saat basi) + angka 18 px `#8E8E8A` (`#585854` saat basi; pindah ke atas hub kalau tertimpa jarum; perkiraan pakai tilde superscript seperti mode aktif); hari + tanggal `#82868C`; HR 20 px `#7A7A76` dengan titik kecil `#7A4232` di kirinya (titik hilang kalau HR nggak ada; tanpa gelombang); baterai 18 px (`#8C6120` ≤ 20%). Digeser (0,0) → (4,0) → (4,4) → (0,4) tiap menit.

**Interaksi**: tap watch face membuka app T3 Gauge (`Complications.exitTo`).

**Catatan jujur**: seperti jam analog mana pun, jarum kadang menutupi teks atas (sekitar menit :58–:02) atau bawah (:28–:32); halo hitam 3 px menjaga keterbacaannya, dan cuma bar/gelombang yang diredupkan.

Mockup: `media/watchface-chrono-mockup.png`, sumber koordinat `media/watchface-chrono-mockup.html` (angka contoh).

## Watch face kedua: "Hairline instrument" (`hairline/`)

Arah yang dipilih bulat juri di ronde sebelumnya dan disukai Nopal juga ("simpan, siapa tahu mau ganti sesuai mood"). Spec awal: busur bezel tipis kiri Claude / kanan Gemini (R=177, tebal 4, span 136°, bead berlubang, tick 0/50/100), jam digital JetBrains Mono Light 100 px dengan titik dua custom, tanggal kapital bertracking, grup logo monokrom + angka 18 px, HR + baterai; data lama = umur amber di baris tanggal; always-on = jam abu + angka, geser ±6 px. Mockup: `media/watchface-hairline-mockup.png`.

**Status (18 Des 2026): dibangun, dinilai 3 juri (semua "kirim setelah perbaikan wajib", perbaikan diterapkan), dan terpasang di Forerunner 165 asli berdampingan dengan Cermin (`v0.6.0`).** App "T3 Gauge Hairline", UUID `840dbcb3e74f42e0bbd4a793fc46a1ad` (beda dari Cermin, jadi bisa dipasang berdampingan), PRG `T3GaugeHairline.prg`. Data dan logika sama persis dengan Cermin: complication privat app (`face-shared/FaceData.mc`, payload v2, basi per provider, perkiraan `~100`) + HR/baterai complication bawaan Garmin, 0 fetch jaringan sendiri. Tahan layar (r ≤ 150) membuka app T3 Gauge.

**Tata letak (390×390, garis dasar):** tanggal y=104, jam y=209, kuota y=255, vital y=308 (blok sedikit di atas tengah supaya jam, informasi nomor satu, duduk di garis mata).
- **Busur**: R=177 tebal 4, Claude 202°→338° (0→100%, naik searah jarum jam), Gemini 158°→22°. Jalur `#2A2A2A` (tanpa data `#222222`, habis `#3A1214`), isi warna level kuota (hijau `#2EA066` > 30% sisa, amber `#E5A23D` 11–30%, merah `#E5484D` ≤ 10%; redup `#1D6642`/`#8C6120`/`#A83236` saat basi atau perkiraan). Bead berlubang di ujung isi: r 4,5 cincin 1,6 px (≤ 10%: r 4,0 cincin 1,4, supaya lubangnya tetap ≥ 2,6 dan nggak tampak pejal). Tick 0/50/100 radial r=164–170, 1,5 px `#4A4A4A`, di sebelah dalam busur.
- **Tanggal**: JetBrains Mono Regular 15 px, tracking 3, `FRI 18 DEC` (hari + bulan `#9CA0A6`, angka tanggal `#DCDCD8`). Ada provider basi: `FRI 18 DEC · 45M`, umur amber = provider basi paling tua (sama dengan label Cermin).
- **Jam**: JetBrains Mono Light 100 px rhodium `#F2F2EE`, **selalu 24 jam** dengan nol di depan (`09:05`). Tiap digit di sel tetap 58 px (advance 60 dirapatkan 2 px) dan titik dua di slot 24 px tepat di tengah layar, jadi jam nggak goyang tiap menit; titik dua = dua lingkaran r=3 `#6A6A6A` di ±18% tinggi digit dari garis tengahnya.
- **Kuota**: grup logo monokrom 14 px (dirender dari logo resmi resolusi tinggi dengan filter area, alas rata dengan alas angka) + celah 6 + angka JetBrains Mono Regular 18 px, di-center di x = 195 ± 64. Angka `#DCDCD8`, warna level saat ≤ 30%, abu `#7A7A76` saat basi/perkiraan (`~100`), `--` `#555`. Titik merah r=3 `#E5484D` di tengah slot provider (x = 195 ± 64), tepat di bawah grup (baseline + 11), kalau sisa mingguan ≤ 10%; disembunyikan di always-on (sama dengan Cermin).
- **Vital**: `62 BPM   78 PWR` di-center: angka Regular 16 px `#B4B8BE` (sengaja sedikit di bawah angka kuota), label Medium 11 px tracking 1,5 `#80848A`. HR ≥ 145 terakota, baterai amber ≤ 20%, oranye + `LOW` ≤ 10% (merah tetap eksklusif kuota kritis).
- **Always-on**: tanpa busur; tanggal `#6E7278`, jam JetBrains Mono **Thin 88 px** `#8A8A86` di garis tengah digit yang sama, logo redup + angka `#7A7A76` (merah redup `#7E2A2D` saat sisa 5 jam ≤ 10% dan datanya segar; basi `#4A4A47`), vital tanpa label dengan titik "detak" terakota redup di kiri HR (seperti Cermin). Semua digeser tiap menit di kisi 3×3 ±6 px (`Shift.grid`: tengah lalu keliling, tiap langkah pindah 6 px). Piksel menyala ~4,2% di simulator (juri 18 Des: 2 dari 3 menerima Thin 88) (diukur dengan cara yang sama dengan Cermin, `SS_RAW=1`; Cermin ~3,6%).

**Penyimpangan dari spec/mockup (keputusan builder, alasan):**
- **Mingguan 7 ruas** di mockup diganti **titik merah** di tengah bawah grup kuota saat sisa mingguan ≤ 10%: ruas mingguan sudah dibuang dari watch face di Ronde 5, dan titik merah adalah bahasa yang sama dengan Cermin.
- **Ikon hati + baterai** di mockup diganti label `BPM`/`PWR`: Nopal menolak ikon baterai (Ronde 8), hati merah melanggar "merah eksklusif kuota kritis", dan label adalah bahasa keluarga Cermin (Ronde 9).
- **Jam always-on lebih kecil (Thin 88 px, bukan 100 px)**: dengan ukuran yang sama (Thin 100 px) piksel menyala ~4,9–5,1% di simulator (Light lebih banyak lagi), di atas target ≲ 3–4%. 88 px di garis tengah yang sama tetap "tata letak sama", cuma sedikit mengecil saat tidur.
- **Tanggal tetap ada di always-on** (mockup always-on tanpa tanggal), karena hari + tanggal wajib.
- **Angka tanggal lebih terang** dari hari/bulan, dan vital sedikit lebih redup dari angka kuota, supaya hierarki jam → kuota → sisanya terbaca sekilas.
- Tanda perkiraan `~` sebaris di depan angka (seperti mockup), bukan superskrip seperti Cermin: di 18 px superskrip terlalu kecil.

**Perlu dicek di jam asli**: keterbacaan Light 100 px dan label 11 px di bawah matahari, warna jalur `#2A2A2A`/habis `#3A1214` di AMOLED, kelembutan busur 4 px (anti-alias `drawArc`), transisi always-on (jam mengecil + geser), langganan complication + tahan untuk membuka app.

## Data

App T3 Gauge (sudah ada) menerbitkan complication setiap kali snapshot disimpan (background `Fetch.persist` dan request foreground), plus setiap temporal event walaupun nggak ada jaringan, supaya perkiraan reset ikut maju:

| id | Akses | Isi | Untuk |
|---|---|---|---|
| 0 | `public` | Claude 5h sisa, angka + unit `%` | watch face bawaan / Face It (kalau didukung) |
| 1 | `public` | Gemini 5h sisa, angka + unit `%` | idem |

| 2 | `private` | String ringkas berversi (`shared/Quota.mc`), sejak v2: `2\|t\|ck\|c5u\|c5r\|c7u\|c7r\|gk\|g5u\|g5r\|g7u\|g7r` = waktu data `t`, lalu per provider waktu cek provider itu (`k` snapshot, fallback `t`) + 5h/7d terpakai + waktu reset. Payload v1 (tanpa `k`, app `v0.5.0`) tetap diterima watch face (`k = t`). | watch face T3 Gauge |

Nilai complication publik nggak bisa menampilkan "perkiraan" atau "redup", jadi aturannya: kalau reset sudah lewat, kirim `100` (perkiraan yang hampir pasti benar); kalau data provider itu lama (> 30 menit sejak T3 terakhir mengecek provider itu, bukan `t` global) dan belum lewat reset, kirim `null` (tampil kosong) daripada angka lama yang kelihatan terkini; selain itu angka sisa. Ini keputusan agent.

Watch face menghitung sendiri yang bergantung waktu (umur data, sudah lewat reset atau belum, hitung mundur) dari angka mentah itu, jadi tetap benar walau app nggak jalan.

## Yang diputuskan Nopal vs agent

- **Nopal**: watch face khusus T3 Gauge; wajib HR + baterai dari Garmin; langkah nggak perlu; tenang/estetik, detail di glance/app; proyeksi kuota batal; perkiraan reset offline oke; complication cukup "berfungsi", watch face harus bagus; wajib ada reviewer desain.
- **Nopal (lanjutan)**: estetika di atas segalanya untuk watch face; 5 jam penuh nggak berarti kalau mingguan tinggal sedikit; reviewer secukupnya biar desain nggak bias.
- **Nopal (lanjutan 2)**: bangun Chronograph dulu, simpan Hairline untuk nanti; watch face cuma kuota 5 jam; buang tulisan T3 GAUGE; jarum jangan gaya jam mekanik; suka subdial baterai di jam 6 (keputusan akhir tata letak diserahkan ke agent + juri).
- **Nopal (lanjutan 3)**: hari + tanggal wajib; empat subdial terlalu penuh; HR pakai gelombang jantung, bar cukup untuk baterai.
- **Agent**: pendekatan 3 + fallback (lapor dulu kalau dipakai); tata letak "Cermin" + gaya EKG sapuan (keputusan juri/reviewer); merah eksklusif kuota (baterai kritis oranye, HR tinggi terakota); titik merah mingguan ≤ 10%; tukar angka/logo saat ketutup jarum; HR + baterai di always-on; JetBrains Mono (angka) + Roboto Condensed (signature/label); complication id 0/1 publik + 2 privat dan aturan nilainya; `~100` untuk perkiraan, per window, notifikasi tidak ikut; HR + baterai tetap ada di always-on.

## Diserahkan ke builder

- Struktur proyek watch face (folder terpisah di repo, build + install ikut skrip yang ada). **UUID sudah ditetapkan: `6268872c3680446395e5e7f244ba65e0`, nama PRG `T3GaugeFace.prg`** (dipakai juga oleh watch face spike yang sudah dipasang di jam, supaya versi asli menimpanya).
- Format string complication privat, ikon SVG complication publik.
- Ukuran persis subset font dan cara gambar busur (anti-alias) di Monkey C.
- Pola geser anti burn-in.
- Tes: build bersih, simulator semua state di atas (pakai `pusher/sample-snapshot.mjs`), screenshot untuk README; review desain + review kode oleh reviewer lain sebelum rilis; verifikasi di jam asli (langganan complication, HR/baterai, always-on, tap ke app).

## Update `v0.7.0` — Multi-provider, label 4 karakter, & Hairline Label-Top (19 Des 2026)

Status: **dibangun, direview 3 juri independen (Claude Opus + Gemini Helium + Gemini Neon), dan terverifikasi di Forerunner 165 asli (`fw 29.52`, Connect IQ `5.2.0`, 0 crash; RAM puncak app bg `29,5 KB / 60 KB`, glance `34,2 KB / 60 KB`, app `57,7 KB / 764 KB`)**.

### Perubahan data & ikon
- **Complication privat v3** (`shared/Quota.mc`): `3|t|f0|l0|k0|s0u|s0r|w0u|w0r|f1|l1|k1|s1u|s1r|w1u|w1r` membawa kode keluarga (`0=Claude, 1=Gemini, 2=Codex, 3=Other`) dan nickname 1–4 karakter huruf besar (`l0`, `l1`) untuk slot Kiri/Kanan yang dipilih Nopal langsung di `Settings` jam (`Left slot` / `Right slot`). `Quota.decode` tetap mundur-kompatibel dengan v1 dan v2.
- **Empat set ikon monokrom** pada Cermin (18 px) dan Hairline (14 px): Claude, Gemini, Codex (blossom resmi OpenAI, rasterisasi native + stroke seimbang), dan Other (heksagon geometris). Semua diekspor dengan kanal alpha asli (`automaticPalette="false" dithering="none"`) supaya menyatu sempurna di permukaan subdial dan AMOLED hitam.

### Keputusan desain (Nopal + 3 juri)
- **Penamaan final (`v0.7.1`, keputusan Nopal):** nama kode desain internal diganti menjadi nama produk resmi: **T3 Gauge Caliber** (`caliber/`, ex-Cermin / `T3 Gauge Face`, `T3GaugeCaliber.prg`, UUID tetap `6268872c3680446395e5e7f244ba65e0`) dan **T3 Gauge Halo** (`halo/`, ex-Hairline / `T3 Gauge Hairline`, `T3GaugeHalo.prg`, UUID tetap `840dbcb3e74f42e0bbd4a793fc46a1ad`).
- **Dua slot beda keluarga (mixed-family)**: tetap **logo murni tanpa teks** di kedua watch face (3/3 juri setuju; menjaga kesederhanaan & simetri).
- **Dua slot satu keluarga (same-family)**, misalnya dua akun Antigravity berdampingan: wajib memakai **4 karakter** huruf besar dari nickname provider (keputusan Nopal, bukan 2 huruf atau titik indeks):
  - **Caliber** (3/3 juri -> Opt A): tag 4 karakter (`Roboto Condensed Medium 13 px`, `tag.fnt`, `#B4B8BE` aktif / redup di AOD) menggantikan logo duplikat tepat di dalam subdial — mengikuti aturan tukar posisi saat jarum melintas, menjaga celah ≥ 7 px di bawah titik merah mingguan (`cy+14`), dan bersembunyi dulu sebelum angka jika tetap tertimpa jarum.
  - **Halo — tata letak Label-Top seragam & penanda mingguan berbasis warna**: Nopal menolak titik merah tambahan maupun bar pemisah di antara identitas provider dan angka kuota ("aku maunya antara icon/nickname dengan kuota nya itu clean, ga usah ada apa apa"). Setelah dua ronde panel 3 juri + pilihan final Nopal, Halo memakai tata letak **Label-Top tumpuk seragam** di kedua mode: ikon 14 px (beda keluarga) atau tag 4 karakter JetBrains Mono Medium 11 px (satu keluarga) duduk terpusat di atas angka kuota (`Y_QUOTA = 270`, ruang kosong 27 px di atas & di bawah blok, 0 titik/bar tambahan, sumbu vertikal terkunci di `cx ± 64`, konsisten di AOD). Saat sisa mingguan `7d ≤ 10%`, **ikon atau tag 4 karakter itu sendiri berubah menjadi merah `#E5484D`** (merah redup `#A83236` saat basi/perkiraan, netral redup di AOD). Diagram anatomi baru: `docs/media/caliber-anatomy-{dark,light}.svg` & `docs/media/halo-anatomy-{dark,light}.svg`.
