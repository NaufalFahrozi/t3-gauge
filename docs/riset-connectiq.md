# Riset & Verifikasi Connect IQ: Forerunner 165 (Non-Music) + SDK Terbaru

Tanggal riset: **14 Desember 2026**  
Target perangkat: **Garmin Forerunner® 165 (versi non-music)**  
SDK terpasang lokal: **Connect IQ SDK 9.2.0** (`connectiq-sdk-win-9.2.0-2026-06-09-92a1605b2`)  
> Dicek ulang 25 Des 2026: SDK terbaru di daftar unduhan resmi sekarang 9.3.1 (proyek ini tetap 9.2.0). Batas yang menentukan desain belum berubah di [docs resmi Background](https://developer.garmin.com/connect-iq/api-docs/Toybox/Background.html): temporal event minimal 5 menit, data `Background.exit` ±8 KB.

SDK terbaru online saat riset awal: **Connect IQ SDK 9.3.0** (rilis ~19–20 Oktober 2026 — [Get the SDK](https://developer.garmin.com/connect-iq/sdk), [Forum SDK 9.3.0](https://forums.garmin.com/developer/connect-iq/f/discussion/446575/sdk-what-else-is-new))

> Catatan verifikasi: Riset ini menggabungkan dokumentasi resmi (`developer.garmin.com`), file konfigurasi & dokumentasi resmi bawaan SDK 9.2.0 + profil device `fr165` di mesin lokal, serta laporan praktisi di Garmin Developer Forums dan repositori GitHub open-source. Di bawah ini setiap klaim diberi label sumber (`[Resmi]`, `[Profil Device Lokal]`, atau `[Komunitas]`) dan hal yang belum bisa dipastikan tanpa uji di jam fisik ditandai terus terang.

---

## 1. Spesifikasi Device (`fr165`), API Level, App Type & Batas Memori

### 1.1 Identitas Device di `manifest.xml` & API Level
- **Device ID di `manifest.xml`:** `fr165` (untuk Forerunner 165 non-music; versi Music pakai `fr165m`) `[Profil Device Lokal: %APPDATA%\Garmin\ConnectIQ\Devices\fr165\compiler.json]`.
- **Hardware Part Number:** `010-02863-20`, WorldWide Part Number: `006-B4432-00` `[Profil Device Lokal: fr165/compiler.json]`.
- **Layar:** `390 x 390` piksel, bulat (`round`), **AMOLED**, touchscreen (`isTouch: true`), `bitsPerPixel: 16`, `alphaBlendingSupport: true`, `ppi: 325` `[Resmi: Compatible Devices]` (`https://developer.garmin.com/connect-iq/compatible-devices`) & `[Profil Device Lokal: fr165/compiler.json, fr165/simulator.json]`.
- **API Level yang didukung:** **5.2** (`deviceGroup: "API level 5.2"`, `connectIQVersion: "5.2.0"`, `firmwareVersion: 2502` di `fr165/compiler.json`) `[Resmi: Compatible Devices & fr165/compiler.json]`.
  - Catatan: Di forum komunitas, `connectIQVersion` di `compiler.json` berarti versi minimum CIQ yang dijamin ada di firmware target saat build, sementara firmware jam bisa saja lebih baru (misal seri firmware 21.x–25.x) `[Komunitas: Garmin Forums, Difference between CIQ and API version]` (`https://forums.garmin.com/developer/connect-iq/f/discussion/420567/difference-between-ciq-and-api-version`).

### 1.2 Dukungan Glance, Widget, Watch-App & Background Service
- **Glance:** **Didukung penuh.** Simbol `Toybox.WatchUi.GlanceView` tersedia di `fr165.api.debug.xml` dan konfigurasi `glance` ada di `fr165/simulator.json` `[Profil Device Lokal]`.
- **Background Service (`Toybox.Background`):** **Didukung penuh.** `Toybox.Background` tersedia sejak API Level 2.3.0 dan Forerunner 165 tercantum eksplisit di daftar `Supported Devices` `[Resmi: Toybox.Background API Docs]` (`https://developer.garmin.com/connect-iq/api-docs/Toybox/Background.html`).
- **Widget vs Watch-App (penting untuk CIQ 4.0+ / 5.x!):**
  - Di `fr165/compiler.json`, daftar `appTypes` **tidak lagi memiliki tipe `widget` terpisah**—yang ada hanya `background`, `datafield`, `glance`, `watchApp`, `watchFace` `[Profil Device Lokal: fr165/compiler.json]`.
  - Sejak **API Level 4.0.0** (termasuk `fr165` di API 5.2), Garmin menggabungkan paradigma widget dan device app ("super apps"). Jika `manifest.xml` memakai `type="widget"`, compiler tetap mem-build-nya sebagai **`watchApp` (device app)** `[Resmi: Entry Points]` (`https://developer.garmin.com/connect-iq/articles/user-experience-guidelines/Entry_Points.html`), `[Komunitas: Garmin Forums - Super apps and widgets in CIQ 4.0 & Bug Report]` (`https://forums.garmin.com/developer/connect-iq/f/discussion/245387/super-apps-and-widgets-in-ciq-4-0`, `https://forums.garmin.com/developer/connect-iq/i/bug-reports/when-app-type-is-widget-in-manifest-xml-and-getglanceview-is-not-overridden-compiler-should-automatically-provide-default-glance-view-for-ciq-4-devices-for-max-portability`).
  - **Konsekuensi wajib:** Di perangkat API 4.0+ (termasuk `fr165`), aplikasi `type="widget"` atau `type="watch-app"` **wajib meng-override `AppBase.getGlanceView()` secara eksplisit** dan mengembalikan `WatchUi.GlanceView` non-null agar muncul di daftar Glance. Jika tidak di-override atau mengembalikan `null`, di perangkat CIQ 4+ tidak muncul glance yang layak (atau hanya ikon launcher tanpa teks di jam fisik dan tidak tampil sebagai glance di simulator) `[Resmi: Core Topics - Glances]` (`https://developer.garmin.com/connect-iq/articles/core-topics/Glances.html`), `[Komunitas: Garmin Forums]` (`https://forums.garmin.com/developer/connect-iq/i/bug-reports/appbase-getglanceview-docs-claim-if-null-is-returned-the-app-name-will-be-used-as-preview-content-in-sim-no-glance-view-is-provided-at-all-on-real-ciq-4-devices-glance-shows-launcher-icon-and-nothing-else-no-app-name`).

### 1.3 Batas Memori di `fr165` (Terverifikasi dari `fr165/compiler.json`)

| Konteks Runtime (`appTypes`) | Batas Memori (`memoryLimit`) | Catatan |
|---|---|---|
| `background` | **65.536 bytes (64 KB)** | Jauh lebih longgar dari jam lama (32 KB), tapi tetap kecil untuk JSON besar `[Profil Device Lokal: fr165/compiler.json]` |
| `glance` | **65.536 bytes (64 KB)** | Menarik: meski non-music, `fr165` dapat **64 KB** (bukan 32 KB seperti jam non-music generasi lama), sama persis dengan `fr165m` `[Profil Device Lokal: fr165/compiler.json vs fr165m/compiler.json]` |
| `watchApp` (foreground full view / widget di CIQ 4+) | **786.432 bytes (768 KB)** | Karena `widget` dikompilasi sebagai `watchApp`, full view mendapat jatah 768 KB `[Profil Device Lokal: fr165/compiler.json]` |
| `watchFace` | **131.072 bytes (128 KB)** | — |
| `datafield` | **262.144 bytes (256 KB)** | — |

Tambahan info kapasitas `fr165` dari `fr165/simulator.json` & `compiler.json`:
- `appStorageCapacity`: `10.485.760` bytes (~10 MB total storage aplikasi) — tapi per nilai `Application.Storage.setValue()` ada batas per-item **32 KB** (lihat bagian 2).
- `launcherIcon`: `54 x 54` px (`fr165/compiler.json`).
- `glance.iconArea`: `50 x 50` px pada `(x=46, y=37)`; `glance.contentArea`: **`261 x 124` px** pada `(x=110, y=0)` (`fr165/simulator.json`).
- `wifiExclusions`: `["normal"]` (`fr165/simulator.json`), artinya `makeWebRequest` normal tidak berjalan lewat Wi-Fi; koneksi bergantung pada BLE ke HP (Garmin Connect Mobile).

> **Catatan VM overhead:** `[Komunitas]` Di forum Garmin (`flowstate`, 2024), memori yang dilaporkan simulator sebagai *available/total* untuk app bisa sedikit lebih kecil dari angka mentah `memoryLimit` di `compiler.json` karena overhead runtime VM `[Komunitas: Garmin Forums]` (`https://forums.garmin.com/developer/connect-iq/f/discussion/387411/what-is-best-practice-to-offer-same-app-for-low-memory-and-high-memory-devices`).

---

## 2. Background Service (`Toybox.Background`) & Cara Oper Data ke Glance

### 2.1 Temporal Event & Batas Minimum 5 Menit
- **Interval minimum 5 menit:** **Terverifikasi benar.** `Background.registerForTemporalEvent(time)` menerima `Time.Moment` atau `Time.Duration`. Jika dijadwalkan kurang dari **5 menit** (`5 * 60` detik) setelah temporal event terakhir, atau dengan `Duration` kurang dari 5 menit, sistem melempar `Toybox.Background.InvalidBackgroundTimeException` `[Resmi: Toybox.Background]` (`https://developer.garmin.com/connect-iq/api-docs/Toybox/Background.html`), `[Resmi: InvalidBackgroundTimeException]` (`https://developer.garmin.com/connect-iq/api-docs/Toybox/Background/InvalidBackgroundTimeException.html`).
- **Pengecualian untuk watch-app/widget:** Dokumentasi resmi menyebut: *"For watch-apps and widgets the 5 minute restriction is cleared on application startup if the event was specified using a `Moment`."* Artinya jika app/widget dibuka oleh user, kamu bisa menjadwalkan `Moment` baru (mis. `Time.now()` atau `lastTime.add(5 min)`), namun tidak ada cara resmi menjalankan background temporal event lebih sering dari tiap 5 menit secara periodik `[Resmi: Toybox.Background]`.
- **Hanya 1 temporal event aktif:** Memanggil `registerForTemporalEvent()` akan menimpa jadwal temporal event sebelumnya `[Resmi: Toybox.Background]`.
- **Timeout proses background = 30 detik:** Proses background akan dimatikan paksa oleh sistem jika tidak memanggil `Background.exit(...)` atau `System.exit()` dalam **30 detik** sejak mulai, atau bisa dimatikan kapan saja jika foreground butuh memori `[Resmi: Backgrounding]` (`https://developer.garmin.com/connect-iq/articles/core-topics/Backgrounding.html`), `[Resmi: AppBase.getServiceDelegate]` (`https://developer.garmin.com/connect-iq/api-docs/Toybox/Application/AppBase.html`).
  - `[Komunitas]` Ada kasus ketika `makeWebRequest` terkena `BLE_HOST_TIMEOUT (-2)` yang durasinya bisa >30 detik (60–70 detik di beberapa laporan), sehingga proses background terbunuh di 30 detik sebelum callback sempat dipanggil `[Komunitas: Garmin Forums Bug Report]` (`https://forums.garmin.com/developer/connect-iq/i/bug-reports/background-process-exits-before-makewebrequest-times-out`).

### 2.2 Batas Ukuran Data di `Background.exit()` & Tipe Data
- **Batas ukuran payload `Background.exit(backgroundData)`:** **Sekitar 8 KB (`approximately 8 KB`)**. Jika melebihi batas ini, sistem melempar `Toybox.Background.ExitDataSizeLimitException` (dan jika di-catch, proses belum exit sehingga bisa retry `Background.exit()` dengan payload lebih kecil atau `null`) `[Resmi: Toybox.Background.exit & ExitDataSizeLimitException]` (`https://developer.garmin.com/connect-iq/api-docs/Toybox/Background/ExitDataSizeLimitException.html`).
- **Tipe data yang valid untuk `Background.exit()`:** `String`, `Number`, `Float`, `Boolean`, `Char`, `Long`, `Double`, `Array`, `Dictionary` (boleh berisi `null` atau tipe-tipe tersebut). Jika tidak ada data baru, kirim `null` — penting: mengirim `null` **tidak menimpa** data sebelumnya yang belum dikonsumsi `onBackgroundData()` `[Resmi: Toybox.Background.exit]`.

### 2.3 Cara Oper Data dari Background ke Glance (dan Jebakannya)
Ada **dua mekanisme resmi** pada API Level 5.2 (`fr165`), dan kombinasi keduanya adalah pola yang paling aman:

1. **`Background.exit(data)` → `AppBase.onBackgroundData(data)`** `[Resmi: AppBase, Backgrounding]`
   - Jika app (atau glance jika glance sedang aktif/live) sedang berjalan saat background selesai, `AppBase.onBackgroundData(data)` langsung dipanggil.
   - Jika app tidak aktif, sistem menyimpan `data` sementara, lalu memanggil `onBackgroundData(data)` tepat setelah `AppBase.onStart()` saat app berikutnya dibuka (entah dibuka sebagai Glance ataupun dibuka sebagai full app) `[Resmi: AppBase.onBackgroundData]` (`https://developer.garmin.com/connect-iq/api-docs/Toybox/Application/AppBase.html`), `[Komunitas: Garmin Forums #417149]` (`https://forums.garmin.com/developer/connect-iq/f/discussion/417149/is-there-a-way-to-detect-if-onstart-is-for-the-background-the-glance-or-the-main-view-process`).
   - **Jebakan:**
     - Data di-reset menjadi `null` begitu dikirim ke `onBackgroundData()`. Jika Glance yang lebih dulu muncul dan menangkap `onBackgroundData()`, lalu user menekan tombol masuk ke Full App, Full App tidak akan menerima data itu lagi kecuali sudah disimpan ke `Application.Storage` `[Resmi: Background.getBackgroundData]` & `[Komunitas]`.
     - Saat `onBackgroundData()` dipanggil dalam mode Glance, kode yang dijalankan **dibatasi dalam memori & scope `(:glance)` (64 KB)**! Jika `onBackgroundData()` memanggil kelas/fungsi yang tidak diberi anotasi `(:glance)`, glance akan crash (`Symbol Not Found` / `Illegal Access`) dan jam diam-diam menampilkan ikon default saja `[Komunitas: Garmin Forums #216563]` (`https://forums.garmin.com/developer/connect-iq/f/discussion/216563/glance-view-and-background-process---design-pattern-needed`), `[Komunitas: garmin-coach-fr255]` (`https://github.com/niuma-phd/garmin-coach-fr255/blob/main/README.md`).
     - Ada juga laporan komunitas di Watch Face (Fenix 7) bahwa `Background.exit(data)` sesekali berhenti mengirim data setelah reboot jam, sehingga banyak dev memilih menulis langsung ke `Application.Storage` dari background `[Komunitas: Garmin Forums Bug Report]` (`https://forums.garmin.com/developer/connect-iq/i/bug-reports/background-exit-stops-working-on-watch-face-in-some-cases`).

2. **`Application.Storage.setValue(key, value)` langsung di `ServiceDelegate` + `AppBase.onStorageChanged()`** `[Resmi: Persisting Data, SDK Sample BackgroundTimer]`
   - Sejak **API Level 3.2.0** (FR165 = 5.2, jadi aman), proses background boleh memanggil `Storage.setValue()`, `Storage.getValue()`, `Storage.deleteValue()` langsung! `[Resmi: Persisting Data]` (`https://developer.garmin.com/connect-iq/articles/core-topics/Persisting_Data.html`).
   - Batas ukuran nilai per key di `Application.Storage`: **`32 KB`** menurut API Reference `Toybox.Application.Storage` & `Persisting Data` (`https://developer.garmin.com/connect-iq/api-docs/Toybox/Application/Storage.html`). *(Catatan kontradiksi docs: salah satu halaman lama Core Topics pernah menyebut 8 KB per key / 128 KB total — dilaporkan di bug tracker komunitas, dan di `fr165` kapasitas storage total `appStorageCapacity` tercantum 10 MB; tetap paling aman menjaga payload JSON ringkas < 4–8 KB)* `[Komunitas: Garmin Forums Bug Report]` (`https://forums.garmin.com/developer/connect-iq/i/bug-reports/storage-setvalue-should-handle-memory-limits-gracefully`).
   - Jika `Storage.setValue()` dipanggil dari background saat foreground/glance sedang aktif bersamaan, `AppBase.onStorageChanged()` akan dipanggil di foreground/glance `[Resmi: Persisting Data, AppBase.onStorageChanged]`.
   - **Pola terbaik (gabungan, dipakai di SDK sample `BackgroundTimer` & repo `garmin-finance`):**
     - Di `ServiceDelegate`: terima respons API → ekstrak/ringkas hanya field yang dibutuhkan → `Storage.setValue("usage_data", summaryDict)` → panggil `Background.exit(true)` (atau timestamp singkat, jauh di bawah 8 KB) agar `onBackgroundData()` ikut membangunkan/memicu `WatchUi.requestUpdate()` di UI jika sedang aktif, sambil tetap punya data persisten di `Storage` untuk Glance maupun Full View! `[Resmi: SDK Sample BackgroundTimerBackground.mc]`, `[Komunitas: garmin-finance]` (`https://github.com/roeaharoni/garmin-finance/blob/main/source/FinanceTrackerApp.mc`).
     - Jangan lupa: di `Storage`, `Dictionary` hanya boleh berisi `String`, `Number`, `Float`, `Long`, `Double`, `Char`, `Boolean`, `Array`, `Dictionary`, `ByteArray`, atau `null` (**tidak boleh `Symbol`**!) `[Resmi: Persisting Data]`.

---

## 3. `Communications.makeWebRequest` (HTTPS, Payload, Header, Error Code, Kondisi HP)

### 3.1 Apakah Wajib HTTPS?
- **Ya, wajib HTTPS di perangkat fisik.** Di jam asli, permintaan `http://` ditolak dengan error **`-1001` (`SECURE_CONNECTION_REQUIRED`)** — atau di sebagian laporan Android mengembalikan `-300` (`NETWORK_REQUEST_TIMED_OUT`) alih-alih `-1001` `[Resmi: Toybox.Communications]` (`https://developer.garmin.com/connect-iq/api-docs/Toybox/Communications.html`), `[Komunitas: Garmin Forums - local non-SSL & Android -300 bug]` (`https://forums.garmin.com/developer/connect-iq/f/discussion/307777/makewebrequest-still-broken-for-local-non-ssl-requests`, `https://forums.garmin.com/developer/connect-iq/i/bug-reports/http-requests-on-android-return--300-instead-of--1001`).
- Di Simulator, ada toggle `Settings > Use Device HTTPS Requirements`; jika dicentang (default mendekati device asli), HTTP biasa juga ditolak `-1001` `[Komunitas: GarminWebRequestTest]` (`https://github.com/abs0/GarminWebRequestTest`), `[Komunitas: openhab-garmin]` (`https://github.com/openhab/openhab-garmin/blob/main/README.md`).
- Sertifikat TLS harus valid dan tepercaya secara publik (mis. Let's Encrypt, Cloudflare, dll.), bukan self-signed tanpa CA tepercaya `[Komunitas: GarminHomeAssistant]` (`https://github.com/house-of-abbey/GarminHomeAssistant/blob/main/README.md`).

### 3.2 Batas Ukuran Respons
- **Tidak ada angka byte pasti yang didokumentasikan secara resmi oleh Garmin** untuk `makeWebRequest` `[Komunitas: Bug Report #162 / Garmin Forums]` (`https://forums.garmin.com/developer/connect-iq/i/bug-reports/request-for-documentation-and-simulator-accuracy-on-makewebrequest-limits`).
- Dari laporan komunitas di jam modern (2023–2026):
  - Error **`-402` (`NETWORK_RESPONSE_TOO_LARGE`)** muncul ketika serialized response melewati batas transport BLE/GCM (laporan komunitas berkisar **~8 KB hingga ~32–44 KB** tergantung model jam, versi firmware, dan Android vs iOS) `[Komunitas: Garmin Forums #414966]` (`https://forums.garmin.com/developer/connect-iq/f/discussion/414966/understanding--402-response-limit-for-makewebrequest`).
  - Error **`-403` (`NETWORK_RESPONSE_OUT_OF_MEMORY`)** terjadi ketika heap proses pemanggil (misal proses background yang cuma **64 KB** di `fr165`) kehabisan RAM saat men-deserialize JSON menjadi object Monkey C (`Dictionary`/`Array`). Di forum, respons JSON **~5–7 KB** saja sudah pernah memicu `-403` di proses background ketika heap sudah terpakai kode lain `[Komunitas: Garmin Forums #329810 & #411443]` (`https://forums.garmin.com/developer/connect-iq/f/discussion/329810/makewebrequest-and-error--403`, `https://forums.garmin.com/developer/connect-iq/f/discussion/411443/makewebrequest-suddenly-returns--403`).
- **Rekomendasi aman untuk `t3-gauge`:** Buat JSON dari `endpoint/` sesingkat mungkin (targetkan **< 1–2 KB**, datar/ringkas tanpa field tak terpakai) seperti contoh `ai-sphere` (~600 byte) `[Komunitas: lostium/ai-sphere]` (`https://github.com/lostium/ai-sphere/blob/main/README.md`).

### 3.3 Content-Type JSON & Bentuk Respons
- Gunakan `:responseType => Communications.HTTP_RESPONSE_CONTENT_TYPE_JSON` pada `options`. Dokumentasi resmi mensyaratkan header HTTP `Content-Type` dari server harus **`application/json`**; jika tidak cocok, memicu `-1002` (`UNSUPPORTED_CONTENT_TYPE_IN_RESPONSE`) atau `-400` `[Resmi: Toybox.Communications]`, `[Komunitas: Garmin Forums #7900]` (`https://forums.garmin.com/developer/connect-iq/f/discussion/7900/makewebrequest-json-error--400-invalid_http_body_in_network_response`).
- **Penting tentang bentuk root JSON:**
  - Pastikan endpoint mengembalikan **JSON Object (`{ ... }`)**, bukan bare JSON string (`"abc"` → gagal `-400`), bukan bare number/boolean, dan sebaiknya **jangan root JSON Array (`[...]`)** sekalipun di beberapa SDK baru Array kadang berhasil di-parse (karena di type definition SDK 9.3.0 pun `Communications.ContentType` secara resmi hanya `Dictionary or String or PersistedContent.Iterator or ByteArray`, belum mencantumkan `Array`) `[Resmi: Toybox.Communications API Docs]`, `[Komunitas: Garmin Forums #434262 & bug string JSON]` (`https://forums.garmin.com/developer/connect-iq/f/discussion/434262/makewebrequest-returns-an-array-even-though-the-documentation-states-it-can-not`, `https://forums.garmin.com/developer/connect-iq/i/bug-reports/bug-makewebrequest-with-http_response_content_type_json-rejects-valid-top-level-json-string-responses`).
  - **Bug khusus iOS dengan HTTP 202/204 kosong atau plain text:**
    - `HTTP_RESPONSE_CONTENT_TYPE_TEXT_PLAIN` bermasalah di Garmin Connect iOS (sering return `-400` jika server mengirim `application/json` atau variasi tertentu) `[Komunitas: Bug Report CIQQA-1662]` (`https://forums.garmin.com/developer/connect-iq/i/bug-reports/bug-report-connectiq-api-web-request-via-gcm-ios-is-not-passing-http-response-as-plain-text`).
    - Respons `202`/`204` dengan body kosong dan tanpa `Content-Type` mengembalikan `-400` di iOS meski sukses di Android/simulator `[Komunitas: Garmin Forums Bug Report]` (`https://forums.garmin.com/developer/connect-iq/i/bug-reports/makewebrequest-202-with-empty-body-and-no-content-type-returns--400-on-ios-202-on-android`).
  - **Pembaruan SDK 9.3.0 (Okt 2026):** `makeWebRequest` kini mendukung opsi `:body as Lang.String or Lang.ByteArray` dan callback memakai typedef `Communications.ContentType` `[Resmi: Toybox.Communications API Docs]`, `[Komunitas: SDK 9.3.0 discussion]` (`https://forums.garmin.com/developer/connect-iq/f/discussion/446575/sdk-what-else-is-new`).

### 3.4 Query Parameter vs Header (Apakah Bisa Kirim `Authorization` Header?)
- **Ya, bisa kirim `Authorization` header (atau custom header seperti `X-Key`).** Header dikirim lewat `options[:headers]` sebagai `Dictionary` `[Resmi: Wearable Programming / Communications.html]`, `[Komunitas: Garmin Forums #285359]` (`https://forums.garmin.com/developer/connect-iq/f/discussion/285359/communications-makewebrequest-returning-401-despite-correct-authorization-token`), `[Komunitas: ai-sphere & garmin-coach-fr255]` (`https://github.com/lostium/ai-sphere/blob/main/garmin/README.md`, `https://github.com/niuma-phd/garmin-coach-fr255/blob/main/README.md`).
- **Aturan penting `parameters` & `:headers`:**
  - Untuk `HTTP_REQUEST_METHOD_GET`, `parameters` (argumen ke-2) **hanya akan ditempel ke URL sebagai query string** dan **tidak boleh sudah di-URL-encode** sebelumnya (`These values should not be URL encoded. Can be null`) `[Resmi: Toybox.Communications]`.
  - Nilai `"Content-Type"` di `:headers` harus memakai konstanta SDK (`Communications.REQUEST_CONTENT_TYPE_URL_ENCODED` atau `Communications.REQUEST_CONTENT_TYPE_JSON`), bukan string mentah; dan pada `GET`, jika tidak diset, default `"Content-Type"` adalah `application/json`. Kesalahan tipe nilai header menyebabkan `-200` (`INVALID_HTTP_HEADER_FIELDS_IN_REQUEST`) `[Resmi: Toybox.Communications]`, `[Komunitas: Garmin Forums #285346]` (`https://forums.garmin.com/developer/connect-iq/f/discussion/285346/communications-makewebrequest-returning--200-invalid-request-header-fields`).
  - **Bug simulator vs jam asli pada query string:** Komunitas menemukan bahwa `%20` manual di query string jalan di simulator tapi gagal HTTP 400 di jam fisik (pakai `parameters` dictionary atau `Communications.encodeURL()`) `[Komunitas: Garmin Forums #406613]` (`https://forums.garmin.com/developer/connect-iq/f/discussion/406613/makewebrequest-works-in-simulator-but-error-400-on-device`).
  - **Ringkasnya:** Mengirim `"Authorization" => "Bearer " + token` atau `"X-API-Key" => key` di `:headers` adalah pola standar dan jauh lebih aman daripada menaruh token di query string URL (tidak tercatat di access log URL).

### 3.5 Daftar Error Code Umum `makeWebRequest`
Angka positif (mis. `200`, `400`, `401`, `403`, `404`, `500`) adalah HTTP status code dari server. Angka **0 atau negatif** adalah error dari Connect IQ / BLE / Garmin Connect Mobile `[Resmi: Toybox.Communications API Docs]`:

| Konstanta | Kode | Arti Resmi | Penyebab Umum di Lapangan `[Komunitas]` |
|---|---:|---|---|
| `UNKNOWN_ERROR` | `0` | Error tidak diketahui | Kadang muncul saat handshake/auth/transport gagal tanpa detail |
| `BLE_ERROR` | `-1` | Error BLE generik | Gangguan link Bluetooth |
| `BLE_HOST_TIMEOUT` | `-2` | Timeout menunggu respons dari host (HP/GCM) | HP tidak merespons / GCM macet; kadang baru balik 60–70s |
| `BLE_SERVER_TIMEOUT` | `-3` | Timeout menunggu respons dari server | Server lambat |
| `BLE_NO_DATA` | `-4` | Respons tanpa data | — |
| `BLE_REQUEST_CANCELLED` | `-5` | Dibatalkan oleh sistem | — |
| `BLE_QUEUE_FULL` | `-101` | Terlalu banyak request paralel | Mengirim beberapa `makeWebRequest` beruntun terlalu cepat tanpa antrean/chaining |
| `BLE_REQUEST_TOO_LARGE` | `-102` | Payload request terlalu besar | — |
| `BLE_UNKNOWN_SEND_ERROR` | `-103` | Gagal kirim lewat BLE | — |
| `BLE_CONNECTION_UNAVAILABLE` | `-104` | **Tidak ada koneksi BLE ke HP / Garmin Connect** | Bluetooth mati, HP jauh, atau **aplikasi Garmin Connect di iOS di-swipe close** |
| `INVALID_HTTP_HEADER_FIELDS_IN_REQUEST` | `-200` | Header request tidak valid | Salah konstanta/tipe di `:headers` |
| `INVALID_HTTP_BODY_IN_REQUEST` | `-201` | Body request tidak valid | Misal kirim `Array` top-level dengan `REQUEST_CONTENT_TYPE_JSON` di versi lama |
| `INVALID_HTTP_METHOD_IN_REQUEST` | `-202` | Method HTTP tidak valid | — |
| `NETWORK_REQUEST_TIMED_OUT` | `-300` | Request timeout sebelum ada respons | Jaringan HP lemot, server down, atau di Android kadang muncul saat HTTP non-SSL ditolak |
| `INVALID_HTTP_BODY_IN_NETWORK_RESPONSE` | `-400` | Body respons tidak valid untuk `responseType` | Server balas HTML/error page/plain text/JSON string saat app minta `HTTP_RESPONSE_CONTENT_TYPE_JSON` |
| `INVALID_HTTP_HEADER_FIELDS_IN_NETWORK_RESPONSE` | `-401` | Header respons HTTP tidak valid | — |
| `NETWORK_RESPONSE_TOO_LARGE` | `-402` | Serialized response terlalu besar | Respons JSON terlalu besar untuk jalur BLE/GCM (~8–44 KB tergantung device/OS) |
| `NETWORK_RESPONSE_OUT_OF_MEMORY` | `-403` | Kehabisan RAM saat memproses respons | Respons terlalu besar untuk heap process pemanggil (apalagi background 64 KB) |
| `STORAGE_FULL` | `-1000` | Filesystem penuh untuk simpan respons | — |
| `SECURE_CONNECTION_REQUIRED` | `-1001` | Wajib HTTPS | URL memakai `http://` di perangkat fisik |
| `UNSUPPORTED_CONTENT_TYPE_IN_RESPONSE` | `-1002` | Content-Type respons tidak didukung/tidak cocok | Server tidak mengirim `Content-Type: application/json` |
| `REQUEST_CANCELLED` | `-1003` | Request dibatalkan sistem | — |
| `REQUEST_CONNECTION_DROPPED` | `-1004` | Koneksi terputus sebelum respons diterima | Putus BLE/internet di tengah jalan |

### 3.6 Perilaku Jika HP Terputus atau Garmin Connect Dibatasi Baterai (Android vs iOS)
- **HP tidak terhubung / Bluetooth putus:** Callback `makeWebRequest` menerima `-104` (`BLE_CONNECTION_UNAVAILABLE`), `-1004` (`REQUEST_CONNECTION_DROPPED`), atau `-2` (`BLE_HOST_TIMEOUT`) `[Resmi: Toybox.Communications]`, `[Komunitas: ai-sphere]`.
- **Android vs iOS (Garmin Connect Mobile):**
  - **iOS:** Aplikasi **Garmin Connect harus aktif/berjalan di background (tidak di-force-close / swipe up)** agar `makeWebRequest` sukses. Jika user menutup app Garmin Connect dari app switcher iOS, request konsisten gagal dengan **`-104`**, dan jika sudah lama di background iOS juga bisa menunda background request `[Komunitas: Garmin Forums #422118]` (`https://forums.garmin.com/developer/connect-iq/f/discussion/422118/makewebrequest-differences-between-ios-and-android-devices`), `[Komunitas: ai-sphere]` (`https://github.com/lostium/ai-sphere/blob/main/garmin/README.md`).
  - **Android:** Request biasanya tetap berjalan walau UI Garmin Connect tidak dibuka sebelumnya, karena layanan BLE background Android tetap hidup — **kecuali** jika OS Android (Xiaomi MIUI/HyperOS, Samsung, Oppo/Vivo, dll.) membunuh/membatasi Garmin Connect dengan battery optimization agresif, yang dalam praktiknya menyebabkan koneksi BLE terputus (`-104` / `-2`). *(Catatan: Garmin tidak mendokumentasikan daftar vendor Android secara resmi, tapi konsekuensi teknisnya langsung mengikuti mekanisme BLE proxy lewat Garmin Connect Mobile).*
- **Implikasi UX:** Jangan pernah menimpa data cache valid yang sudah ada di `Application.Storage` ketika `responseCode != 200`! Simpan `last_ok_ts` dan `last_err_code` terpisah agar glance tetap menampilkan angka terakhir + usia data/indikator offline `[Komunitas: ai-sphere QuotaStore]`.

---

## 4. Glance: Cara Update, Keterbatasan (`liveUpdates` & Refresh Rate), dan Pola Developer

### 4.1 Spesifikasi Glance di Forerunner 165 (`fr165/simulator.json`)
Dari profil `fr165/simulator.json` yang terverifikasi lokal:
- **`liveUpdates`: `true`**
- **`cacheUpdate`: `false`**
- **`contentArea`:** `width: 261`, `height: 124`, `x: 110`, `y: 0` (area gambar `dc` yang diterima `GlanceView.onUpdate(dc)`)
- **`iconArea`:** `width: 50`, `height: 50`, `x: 46`, `y: 37` (digambar oleh sistem memakai `launcherIcon` aplikasi)
- **`memoryLimit` untuk `glance`:** `65536` bytes (`64 KB`)

### 4.2 Apa Arti `liveUpdates: true` vs `Background UI Update`?
Menurut dokumentasi resmi Garmin (`Core Topics > Glances`), ada dua mode lifecycle Glance di perangkat Garmin `[Resmi: Glances]` (`https://developer.garmin.com/connect-iq/articles/core-topics/Glances.html`):
1. **Live UI Update (`liveUpdates: true`, berlaku di `fr165`):**
   - Sistem menjaga `GlanceView` tetap hidup selama berada di daftar glance.
   - Pemanggilan **`WatchUi.requestUpdate()` berfungsi** dan memicu `onUpdate(dc)`!
   - Garmin merekomendasikan update rate **di bawah 1 Hz** demi kelancaran scrolling daftar glance `[Resmi: Glances]`.
   - `GlanceView` juga **boleh** memanggil `Storage.getValue()` maupun `Communications.makeWebRequest()` secara langsung (misal saat `onShow()`), asalkan tetap ringan dan muat di memori 64 KB `[Resmi: Glances]`.
2. **Background UI Update (`liveUpdates: false` pada jam non-music RAM kecil seperti FR245/FR255 non-music):**
   - Sistem hanya menjalankan `onStart() → getGlanceView() → onLayout() → onShow() → onUpdate() → onHide() → onStop()` sesekali (mis. saat terlihat dan minimal 30 detik sejak update terakhir), lalu merender hasilnya ke cache gambar filesystem; `WatchUi.requestUpdate()` diabaikan `[Resmi: Glances]`.
   - **Penting meski `fr165` punya `liveUpdates: true`:** Tetap jaga `AppBase.onStart()` aman dari symbol non-`(:glance)`, karena di mode glance **hanya kode beranotasi `(:glance)` yang dimuat ke memori 64 KB** `[Resmi: Glances, Annotations]`.

### 4.3 Keterbatasan Penting `GlanceView`
- **Tidak menerima input tombol/sentuh di dalam glance:** Hanya berfungsi sebagai kartu pratinjau; tap/select pada kartu akan meluncurkan `getInitialView()` (full app) `[Resmi: Glances, Entry Points]`.
- **Tidak mendukung `WatchUi.Layer` / page control:** Hanya boleh ada 1 `GlanceView`, tanpa `pushView` atau `Layer` `[Resmi: Toybox.WatchUi.GlanceView]` (`https://developer.garmin.com/connect-iq/api-docs/Toybox/WatchUi/GlanceView.html`).
- **Clipping area ketat:** `dc` di `onUpdate(dc)` hanya mencakup `contentArea` (`261 x 124` px di `fr165`); teks yang terlalu lebar akan terpotong keras di batas `dc`, dan sistem sudah menggambar `launcherIcon` di kiri (`iconArea`), jadi teks di `GlanceView` cukup dimulai dekat `x = 0` (dengan sedikit padding) `[Komunitas: TempustGlanceView.mc]` (`https://github.com/tomasmelin/Tempust/blob/main/source/TempustGlanceView.mc`).
- **Font & Karakter:** Hanya karakter ASCII (dan font standar seperti `Graphics.FONT_GLANCE`, `FONT_XTINY`, `FONT_TINY`) yang terjamin aman lintas perangkat; emoji sering tidak muncul `[Komunitas: GarminHomeAssistant Glance.md]` (`https://github.com/house-of-abbey/GarminHomeAssistant/blob/main/examples/Glance.md`), `[Profil Device Lokal: fr165/simulator.json memiliki font glanceFont & glanceNumberFont]`.

### 4.4 Pola Developer untuk Mengupdate Glance dari Data Background
Ada 2 pola utama di ekosistem Connect IQ:

- **Pola A — Background Polling + Storage Cache + Live Nudge (Direkomendasikan untuk `t3-gauge`)**  
  Dipakai oleh `garmin-finance` dan dianjurkan di `Glances.html` ("keep GlanceView quick to load and move work to a Background service"):
  1. `AppBase` (beranotasi `(:background :glance)` jika perlu diakses keduanya) mendaftarkan `Background.registerForTemporalEvent(new Time.Duration(5 * 60))` (atau 10–15 menit untuk hemat baterai) jika belum terdaftar (`Background.getTemporalEventRegisteredTime() == null`).
  2. `ServiceDelegate` (`(:background)`) memanggil `Communications.makeWebRequest(...)` saat `onTemporalEvent()`.
  3. Di callback `makeWebRequest`: jika `responseCode == 200`, tulis data ringkas ke `Application.Storage.setValue(...)`, lalu panggil `Background.exit(true)` (atau `null` jika error, atau simpan status error/timestamp ke `Storage` juga).
  4. `AppBase.onBackgroundData(data)` dan/atau `AppBase.onStorageChanged()` (harus aman di scope `(:glance)`) memanggil `WatchUi.requestUpdate()`.
  5. `GlanceView.onUpdate(dc)` cukup **membaca langsung dari `Application.Storage.getValue(...)`** dan menggambar teks/bar — tampil **instan (0 ms)** tanpa loading spinner saat user scroll glance!
  - **Bonus opsional di `fr165` (`liveUpdates: true`):** Saat user membuka **Full View** (`getInitialView()`), full view bisa memicu *on-demand refresh* (`makeWebRequest` langsung di foreground) atau menekan tombol Select untuk force-refresh tanpa menunggu jadwal 5 menit berikutnya! (Bahkan di `GlanceView.onShow()`, jika data di `Storage` sudah basi > X menit dan `fr165` mendukung `liveUpdates: true`, glance *bisa* memicu `makeWebRequest` langsung, meski memindahkan fetch ke background + manual refresh di full view lebih bersih dan hemat baterai serta menghindari `-403` di glance heap).

- **Pola B — Live Fetch di `GlanceView.onShow()` tanpa Background Service**  
  Dipakai oleh `Tempust` (`TempustGlanceView.mc`): tidak memakai `Background` sama sekali, melainkan langsung memanggil `makeWebRequest` di `GlanceView.onShow()` lalu `WatchUi.requestUpdate()` di callback. Kekurangannya: setiap kali user scroll ke glance, muncul teks `"Loading..."` beberapa detik sampai BLE+HTTPS selesai, dan tidak bekerja di jam dengan `liveUpdates: false`. Untuk kuota AI, **Pola A** jauh lebih enak dipakai harian.

---

## 5. Hal yang Sering Bikin Gagal (Sideload, Developer Key, Manifest, Connect IQ Store)

### 5.1 Apakah Perlu Publish ke Connect IQ Store untuk Pemakaian Pribadi?
- **TIDAK perlu publish ke publik.** Untuk pemakaian pribadi, **sideload file `.prg` lewat USB cukup dan didukung resmi** oleh Garmin (`Monkey C: Build for Device` → salin `.prg` ke folder `GARMIN/APPS` di jam) `[Resmi: Your First Connect IQ App - Side Loading an App]` (`https://developer.garmin.com/connect-iq/articles/connect-iq-basics/Your_First_App.html`), `[Komunitas: ai-sphere]` (`https://github.com/lostium/ai-sphere/blob/main/garmin/README.md`).
- **Kapan baru butuh Connect IQ Store (sebagai *Beta App* privat)?**
  - **HANYA jika kamu ingin mengubah konfigurasi (`<properties>` / `<settings>`) melalui aplikasi Garmin Connect / Connect IQ Store di HP.** Aplikasi yang di-sideload via USB **tidak tersambung** dengan halaman App Settings di HP/Garmin Express `[Resmi: New Developer FAQ]` (`https://forums.garmin.com/developer/connect-iq/w/wiki/4/new-developer-faq`), `[Komunitas: Garmin Forums #6338]` (`https://forums.garmin.com/developer/connect-iq/f/discussion/6338/prg-and-settings`).
  - Solusi jika hanya untuk pribadi tanpa Store: **hardcode** URL endpoint + token/secret (mis. lewat file config yang di-gitignore saat build seperti pola `ai-sphere` dan `garmin-coach-fr255`), atau buat **Beta App** di developer portal Garmin (privat hanya untuk akunmu sendiri, tidak tampil ke publik dan tidak perlu menunggu approval Store untuk kamu download ke jammu sendiri) `[Resmi: Beta Apps]` (`https://developer.garmin.com/connect-iq/articles/core-topics/Beta_Apps.html`), `[Resmi: Publishing to the Store]`.

### 5.2 Developer Key (RSA 4096-bit)
- Compiler `monkeyc` **wajib** menandatangani `.prg` dengan RSA 4096-bit private key (`.der`) `[Resmi: Getting Started]` (`https://developer.garmin.com/connect-iq/articles/connect-iq-basics/Getting_Started.html`).
- **Jangan sampai hilang:** Jam hanya mau meng-update aplikasi (dan mempertahankan `Application.Storage` lama) jika UUID `id` di `manifest.xml` sama **DAN** ditandatangani dengan developer key yang sama persis `[Resmi: Getting Started]`, `[Komunitas: ai-sphere]`.
- **Syarat SDK baru untuk jam firmware terbaru:** Watch firmware modern (2024–2026) mewajibkan sideload `.prg` dikompilasi/ditandatangani dengan SDK **7.4.3 atau lebih baru** (kamu sudah pakai SDK 9.2.0 / 9.3.0, jadi aman; jika tidak, jam menolak dengan `signature check failed` di log) `[Komunitas: Garmin Forums #412961]` (`https://forums.garmin.com/sports-fitness/running-multisport/f/forerunner-965/412961/cannot-sideload-watch-faces/1938634`).

### 5.3 Jebakan Sideload via USB / MTP di Jam Garmin Modern (termasuk FR165)
1. **File `.prg` "menghilang" dari `GARMIN/APPS`:** Pada jam Garmin generasi baru (awal mulanya jam Music, dan kini juga dilaporkan di non-music seperti FR255), setelah kabel USB dicabut, jam memindahkan/menginstal `.prg` dari `GARMIN/APPS` ke storage internal tersembunyi (di MTP cuma terlihat `OUT.BIN`) `[Komunitas: Garmin Forums #367718 & #391547 & FR255 bug report]` (`https://forums.garmin.com/developer/connect-iq/f/discussion/367718/sideload-prg-file-no-longer-working`, `https://forums.garmin.com/developer/connect-iq/f/discussion/391547/where-do-the-app-prg-files-go-now-on-the-devices`, `https://forums.garmin.com/developer/connect-iq/i/bug-reports/sideloaded-watch-faces-cannot-be-removed-from-forerunner-255`).
   - **Artinya untuk update:** Cukup copy `.prg` baru (dengan App ID & dev key yang sama) ke `GARMIN/APPS` lagi lalu cabut USB — jam akan menimpa versi lama `[Komunitas: ai-sphere]`.
   - **Artinya untuk uninstall:** Aplikasi sideload sering tidak muncul di Connect IQ mobile app untuk dihapus; cara menghapusnya biasanya lewat **Garmin Express di PC** atau menu Connect IQ Store di jam (jika muncul), dan menghapus sisa data di `GARMIN/APPS/DATA` & `GARMIN/APPS/SETTINGS` `[Komunitas: Garmin Forums #414590]` (`https://forums.garmin.com/developer/connect-iq/f/discussion/414590/how-to-delete-watch-face-with-all-data`). *(Catatan: perilaku tepat penghapusan sideload `watch-app`/glance di menu firmware terbaru FR165 belum diuji langsung di unit fisik).*
2. **Tutup Garmin Express saat sideload:** Garmin Express dan file manager MTP (Windows Explorer / OpenMTP di Mac) tidak bisa mengakses MTP jam bersamaan — tutup Garmin Express sepenuhnya sebelum copy `.prg` `[Komunitas: Garmin Forums #367718]`.
3. **Nama file & cara baca log (`System.println`):**
   - Crash log otomatis ditulis ke `/GARMIN/APPS/LOGS/CIQ_LOG.YML` (atau `.BAK` / `.TXT`) `[Resmi: New Developer FAQ]`.
   - Untuk melihat output `System.println()` di jam asli, buat file kosong `/GARMIN/APPS/LOGS/<NAMA_PRG>.TXT` sesuai nama `.prg` yang di-sideload (format 8.3; jika pernah instal dari Store dengan App ID sama, nama internalnya bisa berubah jadi 8 karakter acak sesuai yang tercatat di `/GARMIN/GARMINDEVICE.XML`) `[Resmi: New Developer FAQ]`, `[Komunitas: Garmin Forums #360007]` (`https://forums.garmin.com/developer/connect-iq/f/discussion/360007/prg-app-names`).
   - Catatan SDK 9.1.0+: bug sideload `.prg` yang punya lebih dari satu titik di nama file sudah diperbaiki, dan ukuran log app dinaikkan ke 64 KiB di perangkat API 6.0 `[Resmi: SDK History.html v9.1.0]`.

### 5.4 Permission & Anotasi di `manifest.xml` dan Monkey C
- **Manifest permissions wajib:**
  ```xml
  <iq:permissions>
      <iq:uses-permission id="Background"/>
      <iq:uses-permission id="Communications"/>
  </iq:permissions>
  ```
  *(Catatan: `Application.Storage` tidak butuh permission khusus; `Communications` dan `Background` wajib ada untuk `makeWebRequest` dan `ServiceDelegate`)* `[Resmi: Manifest and Permissions]` (`https://developer.garmin.com/connect-iq/articles/core-topics/Manifest_and_Permissions.html`).
- **Anotasi `(:background)` dan `(:glance)`:**
  - Setiap class/fungsi/variabel global yang dipakai saat background jalan **wajib** diberi `(:background)` (termasuk class `AppBase` dan `ServiceDelegate`). Jika tidak, compiler (pada typecheck `informative` ke atas) akan memperingatkan/error atau crash saat runtime `[Resmi: Backgrounding]`.
  - Setiap class/fungsi/variabel yang dipakai di glance **wajib** diberi `(:glance)` (termasuk `getGlanceView()`, `GlanceView`, dan kalau `onBackgroundData`/`onStorageChanged`/`onStart` dipanggil dalam mode glance, pastikan semuanya hanya menyentuh simbol beranotasi `(:glance)`!) `[Resmi: Glances]`, `[Komunitas: Garmin Forums #216563]`.
  - **Jangan panggil `Background.registerForTemporalEvent()` berulang-ulang setiap `onStart()` tanpa cek**, karena akan me-reset timer countdownnya! Cek dulu `Background.getTemporalEventRegisteredTime() == null` (atau cek interval berubah) `[Komunitas: garmin-finance FinanceTrackerApp.mc]`. *(Catatan: contoh snippet di halaman `Backgrounding.html` punya typo `!= null` di salah satu blok kode, sedangkan pola yang benar adalah mendaftar jika `getTemporalEventRegisteredTime() == null`)* `[Resmi vs Komunitas: Backgrounding.html vs FinanceTrackerApp.mc]`.
- **Hati-hati `minApiLevel` / `minSdkVersion`:** Untuk `fr165` saja, set `minApiLevel="5.2.0"` (atau minimal `3.2.0` untuk `Storage` di background + `GlanceView`). Jangan set di bawah `3.1.0` karena bisa memecah entry point `(:glance)` di SDK 9.2.0 `[Komunitas: tomasmelin/Tempust]`.

---

## 6. Contoh App Open-Source di GitHub (Referensi Nyata)

1. **`roeaharoni/garmin-finance`** — Widget/Watch-App + Glance + Background Service + `makeWebRequest` + `Application.Storage`  
   - Repo: https://github.com/roeaharoni/garmin-finance  
   - File kunci: [`manifest.xml`](https://github.com/roeaharoni/garmin-finance/blob/main/manifest.xml), [`source/FinanceTrackerApp.mc`](https://github.com/roeaharoni/garmin-finance/blob/main/source/FinanceTrackerApp.mc), [`source/FinanceWidget.mc`](https://github.com/roeaharoni/garmin-finance/blob/main/source/FinanceWidget.mc), [`source/background/BackgroundService.mc`](https://github.com/roeaharoni/garmin-finance/blob/main/source/background/BackgroundService.mc)  
   - **Kenapa relevan:** Arsitekturnya sangat mirip kebutuhan kita: `BackgroundService` fetch API berurutan (1 request per waktu agar tidak kena `-101`) lalu simpan ke `Application.Storage` dan `Background.exit(null)`, `onBackgroundData` cukup memanggil `WatchUi.requestUpdate()`, dan `GlanceView` (`FinanceWidget`) merender langsung dari cache `Storage` dalam `contentArea` (`261x124`).

2. **`lostium/ai-sphere`** — Watch Face Garmin untuk menampilkan kuota AI (Codex/Claude/Antigravity) dari endpoint JSON statis via HTTPS  
   - Repo: https://github.com/lostium/ai-sphere  
   - File kunci: [`README.md`](https://github.com/lostium/ai-sphere/blob/main/README.md), [`garmin/README.md`](https://github.com/lostium/ai-sphere/blob/main/garmin/README.md), [`docs/design.md`](https://github.com/lostium/ai-sphere/blob/main/docs/design.md)  
   - **Kenapa relevan:** Domain proyeknya hampir identik (menampilkan sisa kuota AI dari JSON ~600 byte via HTTPS + custom header `X-Key` + sideload `.prg` + `Background` tiap 5–15 menit + fallback tampilan saat `-104` / `-1001` / `-1002` tanpa menghapus data cache terakhir). Bedanya ini `watchface`, bukan `glance` + `watch-app`.

3. **`tomasmelin/Tempust`** — Widget/Glance bersih dengan `WatchUi.GlanceView` & `makeWebRequest`  
   - Repo: https://github.com/tomasmelin/Tempust  
   - File kunci: [`manifest.xml`](https://github.com/tomasmelin/Tempust/blob/main/manifest.xml) (sudah mencantumkan `<iq:product id="fr165"/>`), [`source/TempustApp.mc`](https://github.com/tomasmelin/Tempust/blob/main/source/TempustApp.mc), [`source/TempustGlanceView.mc`](https://github.com/tomasmelin/Tempust/blob/main/source/TempustGlanceView.mc)  
   - **Kenapa relevan:** Komentar di `TempustGlanceView.mc` mendokumentasikan langsung trik layout `GlanceView` (posisi `dc` yang sudah di kanan ikon launcher, pemotongan teks dengan `fitTextToWidth`, dan catatan bug SDK 9.2.0 soal `minSdkVersion`).

4. **`house-of-abbey/GarminHomeAssistant`** — Watch-App + Glance + Background Service + Custom HTTP Headers (`Authorization: Bearer ...`)  
   - Repo: https://github.com/house-of-abbey/GarminHomeAssistant  
   - File kunci: [`README.md`](https://github.com/house-of-abbey/GarminHomeAssistant/blob/main/README.md), [`examples/Glance.md`](https://github.com/house-of-abbey/GarminHomeAssistant/blob/main/examples/Glance.md), [`BackgroundService.md`](https://github.com/house-of-abbey/GarminHomeAssistant/blob/main/BackgroundService.md)  
   - **Kenapa relevan:** Banyak dokumentasi pengalaman nyata soal batasan memory Glance, kebutuhan HTTPS valid, handling `-101` (`BLE_QUEUE_FULL` jika request terlalu rapat), dan masalah kompatibilitas ASCII vs emoji di Glance.

5. **`openhab/openhab-garmin`** — Watch-App + Glance + Test Harness E2E dengan SDK 9.x  
   - Repo: https://github.com/openhab/openhab-garmin  
   - File kunci: [`README.md`](https://github.com/openhab/openhab-garmin/blob/main/README.md), [`issues/162`](https://github.com/openhab/openhab-garmin/issues/162) (`makeWebRequest` limits)  
   - **Kenapa relevan:** Referensi struktur proyek Monkey C modern (`monkey.jungle`, scope `background`, unit test `(:test)`).

---

## 7. Yang harus diperhatikan thread pembuat `watch/`

1. **Pakai `id="fr165"` di `manifest.xml` (bukan `fr165m`)**, `minApiLevel="3.2.0"` (atau langsung `5.2.0` kalau memang khusus FR165), permission **`Background`** dan **`Communications`**, serta **`type="watch-app"` (atau `type="widget"` tapi wajib implement `AppBase.getGlanceView()`)** — karena di API 5.2, tidak ada default glance view otomatis.
2. **Jatah memori di `fr165` terhitung lega tapi jangan boros di glance/background:**
   - Glance: **64 KB**, Background: **64 KB**, Full Watch-App: **768 KB**.
   - Tetap pakai anotasi **`(:background)`** untuk semua kode `ServiceDelegate` + `AppBase`, dan **`(:glance)`** untuk `getGlanceView()` + `GlanceView` + handler `onBackgroundData`/`onStorageChanged` + helper storage/drawing-nya. Pastikan `AppBase.onStart()` dan `onBackgroundData()` **tidak pernah** menyentuh class full-app yang tidak punya `(:glance)`.
3. **Arsitektur data paling aman: Background `makeWebRequest` → `Application.Storage` → `GlanceView` baca dari `Storage`.**
   - Interval temporal event minimal **5 menit** (`new Time.Duration(5 * 60)`), dan **cek `Background.getTemporalEventRegisteredTime() == null`** sebelum daftar ulang supaya timer tidak ke-reset tiap buka app/glance.
   - Simpan payload hasil parsing ke `Application.Storage.setValue(...)` langsung dari `ServiceDelegate` (aman di API 5.2, batas nilai 32 KB — jauh lebih lega dari batas `8 KB` milik `Background.exit()`), lalu tutup dengan `Background.exit(true)` (atau `null` jika gagal) dan panggil `WatchUi.requestUpdate()` di `onBackgroundData` / `onStorageChanged` (karena `fr165` punya `liveUpdates: true`).
   - **Jangan hapus cache terakhir kalau `responseCode != 200`!** Simpan `last_ok_ts` dan `last_err` terpisah agar saat HP putus (`-104`) atau Garmin Connect iOS di-kill, glance tetap menampilkan kuota terakhir + label basi/offline.
4. **Pastikan kontrak HTTP cocok dengan `Communications.makeWebRequest`:**
   - **Wajib HTTPS** dengan sertifikat publik valid (HTTP biasa ditolak `-1001` di jam asli).
   - **Kirim JSON Object `{...}` ukuran kecil (< 1–2 KB)** dari `endpoint/` dengan header `Content-Type: application/json`, **bukan** top-level Array atau String, supaya aman dari `-400`, `-402`, dan `-403` di heap background 64 KB.
   - Token auth bisa dikirim lewat header `:headers => { "Authorization" => "Bearer ...", "Content-Type" => Communications.REQUEST_CONTENT_TYPE_JSON }`.
   - Di `FullView`, sediakan tombol/aksi **refresh manual** (panggil `makeWebRequest` langsung dari foreground) supaya user tidak harus menunggu siklus 5 menit kalau butuh cek angka terbaru.
5. **Layout Glance `fr165` itu sempit (`261 x 124` px):**
   - `dc` di `GlanceView.onUpdate()` dimulai tepat di sebelah kanan `launcherIcon` (sistem yang menggambar ikon di `50x50` kiri), jadi gambar teks mulai dekat `x = 0` di `dc`, pakai font ASCII standar (`FONT_GLANCE` / `FONT_XTINY`), dan potong/clamp string agar tidak kepotong keras di tepi kanan.
6. **Sideload & Konfigurasi:**
   - **Tidak perlu publish ke Connect IQ Store** untuk pemakaian pribadi: build `.prg` pakai `monkeyc` / VS Code `Monkey C: Build for Device` dengan RSA 4096-bit developer key (simpan key ini baik-baik, jangan hilang!), tutup Garmin Express di Windows, lalu salin `.prg` ke `GARMIN/APPS` via USB.
   - Karena aplikasi sideload **tidak punya UI App Settings di Garmin Connect HP**, masukkan konfigurasi URL endpoint & auth key saat build (mis. dari file konfigurasi lokal yang di-gitignore saat compile) atau pakai **Beta App** privat di developer portal jika suatu saat butuh ubah URL/token dari HP.
   - Siapkan skrip/catatan agar mudah baca crash log di `/GARMIN/APPS/LOGS/CIQ_LOG.YML` dan buat `/GARMIN/APPS/LOGS/<NAMA>.TXT` jika butuh debug `System.println()` di jam fisik.
