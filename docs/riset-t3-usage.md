# Riset: data usage/limit AI dari T3 Code

Dicek langsung di laptop pemilik repo pada 14 Des 2026, T3 Code Nightly `0.1.17-nightly.20261212.6120`, server lokal `http://127.0.0.1:3773`. Semua token/secret disensor, dan **semua angka usage di dokumen ini angka contoh**, bukan data asli. Konfigurasi T3 nggak diubah sama sekali; token yang dipakai untuk tes berumur 5 menit, scope `orchestration:read`, dan langsung di-revoke.

## TL;DR

- T3 punya angka limit untuk **Claude** dan **Antigravity (Gemini)**. Provider lain di laptop ini mati.
- Cara paling gampang: baca file cache `~/.t3/caches/claudeAgent.json` dan `antigravity.json`, field `usageLimits`. Nggak butuh token.
- Cara "resmi"-nya (yang dipakai halaman Usage T3): RPC WebSocket `server.getConfig` / `server.refreshProviders`. Balasan `getConfig` **~897 KB**, jadi jam jangan pernah baca itu langsung.
- **Belum ada** endpoint HTTP atau MCP tool resmi untuk usage di T3 (PR #28212 dan penggantinya #31644 dua-duanya ditutup tanpa merge).
- Angka Antigravity **beneran bergerak**: tadinya 0%/0%, lalu naik beberapa persen begitu Gemini dipakai.

## 1. Provider dan field yang tersedia

Bentuk `usageLimits` (sama di cache dan di respons RPC):

```ts
{
  checkedAt: string,               // ISO, kapan T3 terakhir ngecek
  windows: Array<{
    id: string, kind: "session" | "weekly", label: string,
    usedPercent: number,           // 0..100
    resetsAt?: string,             // ISO, bisa nggak ada
    windowDurationMins: number     // 300 = 5 jam, 10080 = 7 hari
  }>,
  resetCredits?: {...},            // khusus Claude
  unavailable?: { reason: "unsupported" | "probeFailed" | ... }
}
```

| Provider (instanceId) | Window | Reset time | Catatan |
|---|---|---|---|
| Claude (`claudeAgent`) | `five_hour` (Session), `seven_day` (Weekly) | ada dua-duanya | plus `resetCredits` (jumlah "Full reset" yang bisa dipakai + kedaluwarsanya). T3 mengambilnya dari `api.anthropic.com/api/oauth/usage` pakai login Claude Code. |
| Antigravity (`antigravity`) | `gemini-5h`, `gemini-weekly`, `3p-5h` ("Claude and GPT session"), `3p-weekly` | ada untuk window Gemini, **nggak ada** untuk window 3p | Angkanya ada, bukan kosong. |
| OpenCode | – | – | `unavailable.reason = "unsupported"` (dan provider-nya mati). |
| Codex, Cursor, Kiro, Muse, Pi, fx, Copilot | – | – | provider mati, `usageLimits` null/nggak ada. |

### Soal Gemini yang "kosong" di widget HP

Thread T3 "Android Widget Missing Gemini Usage Limits" menyimpulkan widget mobile T3 cuma menampilkan Codex dan Claude (daftar provider di-hardcode), jadi Antigravity nggak muncul di widget HP walaupun datanya ada di app. Status di GitHub (dicek 14 Des 2026): PR [pingdotgg/t3code#50195](https://github.com/pingdotgg/t3code/pull/50195) "show all limit-reporting providers in the usage widget" masih **open**; issue #40060 (versi iOS) **closed**. Klaim soal nama file yang di-hardcode berasal dari thread itu dan belum saya cek di kode. Untuk proyek ini nggak masalah, karena kita baca datanya langsung dari T3 di laptop.

### Tes: apakah angka Antigravity bergerak?

Tiga kali baca dalam ~20 menit: dua bacaan pertama Gemini sesi & mingguan sama-sama 0%; setelah dua thread Gemini (Antigravity) mulai kerja, bacaan ketiga naik jadi beberapa persen di dua window itu, sementara angka Claude ikut naik sesuai pemakaian. Jadi probe Antigravity di T3 memang jalan; 0% di awal itu karena Gemini belum dipakai minggu itu. Window `3p-*` tetap 0% karena belum ada pemakaian Claude/GPT lewat Antigravity.

Catatan: `refreshProviders {limitsOnly:true}` langsung memperbarui `checkedAt` Claude, tapi Antigravity nggak (lihat subbagian berikut: throttle 5 menit + probe asinkron). Watch menilai "basi" dari umur snapshot, dan `k` (waktu cek) tetap ikut dikirim per provider.

Dicek di bundle server T3 terpasang (Nightly 15 Des 2026, `server.asar`): handler `server.refreshProviders` dengan `limitsOnly:true` menjalankan `refreshUsageLimits(instanceId, {fresh})` dan **hanya kalau `instanceId` kosong** ikut menjalankan refresh status semua provider. Jadi `limitsOnly` + `instanceId` per provider lebih ringan daripada `limitsOnly` saja. Kalau T3 versi lain menolak payload ber-`instanceId`, pusher jatuh ke `{limitsOnly:true}` global satu kali.

### Throttle & probe asinkron Antigravity (dicek 18 Des 2026)

Dicek di bundle server T3 Code Nightly `0.1.17-nightly.20261217.6373` (`%LOCALAPPDATA%\Programs\t3code\resources\server.asar`, file `apps/server/dist/server-*.mjs` dan `runtimeLayer-*.mjs`; nama fungsi di bawah adalah nama span Effect yang ada di bundle, variabelnya ter-minify), lalu dicocokkan dengan `server.trace.ndjson` T3 dan `pusher/out/events.jsonl`.

Alur `refreshProviders {limitsOnly:true, instanceId:"antigravity"}`:

1. `ProviderRegistry.refreshUsageLimits` → `refreshOneUsage` → `AntigravityProvider.requestUsage({fresh})`.
2. **Tanpa `fresh`**: diteruskan ke `ManagedServerProvider.refreshUsage`, yang menjalankan cek kesehatan provider penuh (`checkAntigravityProvider`, health check ACP dengan timeout 90 dtk). Di ujung cek itu baru `AntigravityProvider.refreshUsage(true)` dipanggil, dan fungsi ini **melewati probe kalau probe terakhir mulai < 300 dtk lalu** (`e&&S!==void 0&&n-S<3e5`, `S` = waktu mulai probe terakhir, siapa pun pemicunya).
3. **Dengan `fresh:true`**: cek kesehatan dilewati, `AntigravityProvider.refreshUsage()` langsung dipanggil tanpa throttle (tetap cuma kalau provider terpasang & login). Ini yang dipakai tombol refresh manual di UI T3. Untuk Claude, `fresh` nggak mengubah apa-apa (`ManagedServerProvider.refreshUsage` mengabaikan argumennya).
4. Probe-nya sendiri **asinkron**: di-fork ke `FiberHandle` (`onlyIfMissing:true, startImmediately:false`), jadi RPC sudah kembali sebelum probe selesai. Probe = spawn CLI `agy usage --json` (Antigravity CLI, token OAuth disalin ke folder sementara, timeout 30 dtk); `checkedAt` = saat probe **mulai**, tapi cache & `getConfig` baru berubah setelah probe selesai. Di trace T3, span `AntigravityProvider.refreshUsage` berdurasi 0 ms dan probe selesai ~4 dtk kemudian.
5. Kondisi lain yang membuat probe dilewati: provider mati, auth API key/agent platform, belum ada akses usage (`needsUsageAccess`), refresh usage lain masih berjalan (`ManagedServerProvider.refreshUsage` dedupe), probe lain masih jalan (`onlyIfMissing`), sesi Antigravity akun lain sedang mulai (`C>0`), health check gagal/timeout (tanpa `fresh`, probe nggak pernah dipanggil), atau T3 sedang mempublikasikan hasil probe (`AntigravityPublishingUsage`).

T3 sendiri juga mengecek provider berkala (`providerHealthRefreshInterval`: profil `balanced` 5 menit, `performance` 1 menit, `battery-saver` 15 menit), tapi hanya selama `BackgroundPolicy.shouldRunScopeWork` mengizinkan: host nggak sedang terkunci/hemat daya sesuai profil dan ada klien T3 yang aktif melapor. Begitu app T3 nggak aktif, cache Antigravity berhenti diperbarui kecuali ada yang minta.

Akibatnya di pusher lama: (a) refresh di umur 180–300 dtk selalu jatuh di jendela throttle (no-op), dan (b) refresh yang **berhasil** memicu probe pun terlihat gagal karena `getConfig` langsung sesudah RPC masih berisi `checkedAt` lama. Hitungan `stuck` Antigravity terus naik (sempat 51), jadi backoff mentok 30 menit permanen dan freshness Gemini sepenuhnya bergantung pada interval T3. Dari 74 refresh Antigravity di log: 28 memicu probe (`checkedAt` 1–6 dtk setelah permintaan), 35 jatuh di throttle (`checkedAt` 185–246 dtk sebelum permintaan), sisanya data nggak cukup.

Penjadwalan pusher sekarang (`pusher/push.mjs`):

- Antigravity baru diminta refresh kalau umurnya ≥ 300 + 20 dtk (`staleAfterMs`), jadi permintaan selalu di luar jendela throttle dan jarak antar-probe tetap ≥ 5 menit.
- Setelah RPC, pusher membaca ulang file cache (bukan `getConfig` ~900 KB) sampai 15 dtk sampai `checkedAt` maju. Probe yang selesai lebih lambat lagi dihitung sukses di run berikutnya (`reconcileStuck`: `checkedAt` ≥ waktu percobaan).
- Backoff cuma untuk refresh yang benar-benar nggak menghasilkan probe. Setelah 2 kali beruntun begitu, pusher memakai `fresh:true` (sekali per jeda backoff) supaya probe tetap jalan walau health check T3 bermasalah; frekuensinya tetap nggak lebih sering dari interval probe T3 sendiri karena threshold umur & backoff di atas tetap berlaku.
- Simulasi ulang di timeline 1.500 run terakhir (asumsi probe yang diminta selalu jalan): umur Gemini < 5 menit 85%, 5–10 menit 15%, > 10 menit 0% (pusher lama: 55,6% < 10 menit). Belum terverifikasi: episode probe yang nggak jalan berjam-jam (17 Des pagi, trace T3-nya sudah terotasi) apakah tertolong `fresh:true` atau memang akun Antigravity sedang logout.

## 2. Ukuran dan bentuk JSON

| Sumber | Ukuran |
|---|---|
| `server.getConfig` (respons penuh) | 897.514 byte, ~98% isinya daftar model/skill Claude |
| `~/.t3/caches/claudeAgent.json` | ~139 KB |
| `~/.t3/caches/antigravity.json` | ~6,5 KB |
| blok `usageLimits` saja | ~300–700 byte per provider |
| snapshot ringkas dari `pusher/` | **~160 byte** |

Contoh `usageLimits` (bentuk asli, angka contoh; field `auth` di file cache berisi email & workspaceId dan sengaja nggak disalin):

```json
{
  "checkedAt": "2026-12-14T12:25:53.680Z",
  "windows": [
    {"id": "five_hour", "kind": "session", "label": "Session", "usedPercent": 42,
     "resetsAt": "2026-12-14T17:10:00.843Z", "windowDurationMins": 300},
    {"id": "seven_day", "kind": "weekly", "label": "Weekly", "usedPercent": 63,
     "resetsAt": "2026-12-18T00:00:00.843Z", "windowDurationMins": 10080}
  ],
  "resetCredits": {
    "availableCount": 1, "nextExpiresAt": "2026-12-20T00:00:00.000Z",
    "nextCreditId": "<credit-id>",
    "options": [{"creditId": "<credit-id>", "label": "Full reset",
      "description": "Refills your 5-hour and weekly limits.",
      "availableCount": 1, "expiresAt": "2026-12-20T00:00:00.000Z"}]
  }
}
```

```json
{
  "checkedAt": "2026-12-14T12:22:30.692Z",
  "windows": [
    {"id": "gemini-5h", "kind": "session", "label": "Session", "usedPercent": 12,
     "resetsAt": "2026-12-14T17:22:37.000Z", "windowDurationMins": 300},
    {"id": "gemini-weekly", "kind": "weekly", "label": "Weekly", "usedPercent": 5,
     "resetsAt": "2026-12-21T10:39:26.000Z", "windowDurationMins": 10080},
    {"id": "3p-5h", "kind": "session", "label": "Claude and GPT session", "usedPercent": 0, "windowDurationMins": 300},
    {"id": "3p-weekly", "kind": "weekly", "label": "Claude and GPT weekly", "usedPercent": 0, "windowDurationMins": 10080}
  ]
}
```

Snapshot ringkas (format `v:1`, semua waktu detik Unix UTC, reset `0` = nggak diketahui, persen `-1` = nggak ada):

```json
{"v":1,"t":1797252106,
 "c":{"k":1797252086,"s":[42,1797260206],"w":[63,1797529306],"r":1},
 "g":{"k":1797252066,"s":[12,1797268306],"w":[5,1797770506],"o":[0,0]}}
```

`t` = waktu cek T3 terbaru di antara provider (bukan waktu kirim, supaya data dari T3 yang sudah mati tetap kelihatan basi di jam), `k` = T3 terakhir ngecek provider itu, `s`/`w` = [persen, reset] sesi 5 jam / mingguan, `r` = sisa reset credit Claude, `o` = persen window Claude/GPT lewat Antigravity.

## 3. Cara mengambil data dari T3

### a. File cache (dipakai pusher, tanpa token)

`~/.t3/caches/<instanceId>.json` → `.usageLimits`. T3 menulis ulang file ini tiap kali selesai ngecek. Kekurangannya: T3 cuma ngecek ulang berkala selama ada client aktif (app T3 terbuka), jadi bisa basi; lihat `checkedAt`.

### b. WebSocket RPC (protokol Effect RPC, sudah dites)

1. Ambil origin dari `~/.t3/userdata/server-runtime.json` (`origin`, mis. `http://127.0.0.1:3773`).
2. Token: `t3 auth session issue --scope orchestration:read --ttl 5m --label ... --json` → `{sessionId, token, ...}`. CLI `t3` nggak ada di PATH bash; launcher-nya `~/.t3/bin/t3.cmd`. Launcher ini menjalankan exe T3 sebagai Node (`ELECTRON_RUN_AS_NODE=1`) dengan `server.asar` (~265 MB), jadi tiap panggilan CLI lumayan mahal: dari `events.jsonl` pusher (432 refresh, sampai 18 Des 2026) issue token median ~2,1 dtk, p90 ~4,9 dtk, dan timeout 40 dtk hanya saat laptop sedang sangat sibuk (berkelompok di jam-jam tertentu); revoke median ~2,4 dtk. Nggak ada cara resmi menerbitkan token tanpa CLI, jadi ini dibiarkan.
3. Konek `ws://127.0.0.1:3773/ws?orchestrationProtocol=2` dengan header `Authorization: Bearer <token>`.
4. Kirim satu baris JSON per request:
   `{"_tag":"Request","id":"0","tag":"server.getConfig","payload":{},"headers":[]}`
   Balasan: `{"_tag":"Exit","requestId":"0","exit":{"_tag":"Success","value":{...}}}`.
5. `t3 auth session revoke <sessionId>`.

| Method | Payload | Waktu | Hasil |
|---|---|---|---|
| `server.getConfig` | `{}` | ~50 ms | snapshot memori, `providers[].usageLimits` |
| `server.refreshProviders` | `{"limitsOnly":true}` (opsional `instanceId`, `fresh`) | ~0,9–2,7 dtk | cek ulang limit saja, balas `{providers:[]}` |
| `server.refreshProviders` | `{"limitsOnly":true,"instanceId":"antigravity"}` | sama | cek ulang limit **satu provider** saja |
| `server.refreshProviders` | `{}` | puluhan detik | cek ulang semua provider (yang dipakai halaman Usage) |
| `server.getUsageSummary` | `{sinceDay, untilDay, timeZone, ...}` | – | token & biaya per hari/model; **butuh scope `diagnostics:read`**, gagal kalau cuma `orchestration:read` |

Script komunitas [ryoppippi/t3-limits](https://github.com/ryoppippi/t3-limits) memakai cara yang sama (Nushell + websocat).

## 4. Endpoint/MCP resmi?

- **HTTP:** nggak ada. Route HTTP milik server T3 sendiri cuma `/health`, `/api/attachments/upload`, `/api/hooks`, `/api/devices/*`, `/.well-known/t3/*`. Route `/api/experimental/usage/limits` yang muncul di bundle itu milik server OpenCode yang ikut dibundel, bukan T3.
- **MCP:** nggak ada tool usage di build terpasang. [PR #28212](https://github.com/pingdotgg/t3code/pull/28212) (MCP usage-limits tool) ditutup 10 Nov 2026 sebagai duplikat [#31644](https://github.com/pingdotgg/t3code/pull/31644), yang juga ditutup 12 Nov 2026 karena konflik dengan `main`. Belum ada pengganti yang di-merge.
- PR terkait usage yang masih open (14 Des 2026): #50195 (widget mobile tampilkan semua provider), #53530 & #52205 (urutan/dedup limit Antigravity), #50246 (kuota Antigravity & kartu akun), #55230, #50515.

## 5. Arsitektur yang dipilih

```
T3 Code (laptop) ──cache/WS──> pusher/push.mjs ──PUT (Bearer PUSH_SECRET)──> endpoint/ (Vercel + Upstash Redis)
                                     tiap 5 mnt                                          │
                                                                  GET + Bearer READ_TOKEN │
                                    Forerunner 165 (background tiap 5 mnt, via HP) <──────┘
```

Alasan: jam nggak bisa bicara ke laptop langsung, `makeWebRequest` lewat HP **wajib HTTPS** (di simulator fr165 request `http://` ditolak dengan kode `-1001 SECURE_CONNECTION_REQUIRED`), dan memori background/glance cuma 64 KB, jadi payload harus kecil. Detail endpoint ada di `endpoint/README.md` (thread terpisah).

## 6. Sumber cadangan tanpa T3 (dicek 25 Des 2026)

Pertanyaannya: bisa nggak kuota tetap segar waktu T3 ditutup, cuma lewat CLI resmi, tanpa menyentuh token atau setelan?

### Claude: bisa, dipakai mulai v1.0.0

`claude -p "/usage" --safe-mode --tools= --strict-mcp-config --no-session-persistence --output-format stream-json --verbose` (Claude Code 2.1.358) mengeluarkan satu baris `assistant` dengan `usage_report.rate_limits.limits[]`: `kind` (`session`, `weekly_all`, ...), `percent`, `resets_at`. `usage_report` ada sejak Agent SDK 0.3.273 dan masih berstatus eksperimental ([changelog](https://github.com/anthropics/claude-agent-sdk-typescript/blob/main/CHANGELOG.md)); sejak 0.3.277 isinya cuma baris dari jawaban server yang baru, dan kosong kalau pengambilannya gagal. Karena bisa berubah, parser-nya menolak apa pun yang bentuknya berubah (jatuh ke angka terakhir, bukan menebak).

| Yang diukur | Hasil |
|---|---|
| Kuota | `num_turns: 0`, semua hitungan token 0, `total_cost_usd: 0` |
| Waktu | 3,5 dtk (3x: 3.576 / 3.525 / 3.512 ms) dijalankan manual; 16-32 dtk lewat Task Scheduler (4x, penyebab belum dipastikan) |
| CPU | 3,1-3,3 detik waktu CPU per cek, jadi ±1% dari satu core kalau dicek tiap 5 menit |
| RAM | puncak ±200 MB selama cek, lalu prosesnya selesai |
| Tanpa `--safe-mode` | 6,8 dtk, karena hook, plugin, dan MCP pribadi ikut dinyalakan: jangan |

- Akun: `claude auth status --json` (±0,15 dtk) dicocokkan dengan `auth.email` di cache T3, sebagai hash, sebelum dan sesudah cek. Kalau beda, angkanya nggak dipakai.
- Efek samping: nggak ada transkrip sesi baru. CLI tetap menulis catatan internalnya sendiri di `~/.claude`, sama seperti waktu dipakai biasa.
- Statusline juga membawa `rate_limits`, tapi baru terisi setelah ada respons model (memakan kuota) dan butuh mengubah setelan global. Nggak dipakai.

### Antigravity: bisa, setelah login sekali per akun

Kesimpulan awal ("belum bisa") salah: yang kurang cuma login di folder sendiri, dan `agy` punya perintah resminya.

- [Rilis resmi antigravity-cli](https://github.com/google-antigravity/antigravity-cli/releases): `agy usage` (`--json`) ada sejak 1.5.22; `agy login` (`--no-browser`, `--status`) dan `agy logout` sejak 1.5.28. Versi terbaru waktu dicek: 1.6.4 (24 Des 2026), sama dengan yang dibawa T3, jadi binary T3 dijalankan apa adanya dan nggak perlu memasang yang lain.
- Dokumentasi resmi mendukung pemakaian dari skrip: [headless](https://antigravity.google/docs/cli/headless/) ("Headless mode uses your cached credentials") dan [reference](https://antigravity.google/docs/cli/reference/) (`agy usage --json`).
- Satu akun = satu home: `HOME`/`USERPROFILE` diarahkan ke `~/.t3-gauge/agy/<instanceId>` dan `AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1`, supaya login disimpan di folder itu, bukan di keyring Windows yang dipakai bersama. T3 memakai cara yang sama untuk banyak akun ([t3code#55951](https://github.com/pingdotgg/t3code/pull/55951)); dukungan multi-akun bawaan `agy` masih [permintaan terbuka](https://github.com/google-antigravity/antigravity-cli/issues/1695).
- Isolasi diuji di folder kosong (1.6.4): `agy login --status` dan `agy usage --json` menjawab "not signed in" dalam 0,7-1,5 dtk, sedangkan `~/.gemini`, daftar kredensial Windows, dan login T3 nggak berubah. Tiga cek berturut-turut nggak menambah file.
- `node pusher/login.mjs --account <nama>` memanggil `agy login` resmi di folder itu, lalu mencocokkan akunnya dengan T3 (hash email, atau waktu reset mingguan kalau email nggak tersedia). Tanpa kecocokan, folder itu nggak dipakai. Tiap cek berikutnya dicocokkan lagi.
- Parser menolak status selain `SUCCESS`, pecahan di luar 0-1, dan output tanpa window Gemini. Window yang sisanya nggak diketahui dilewati, bukan dianggap 0% atau 100%.

- `agy login` membuka browser dengan home yang sudah dialihkan, jadi browser membuat profil baru (60-120 MB, berisi sesi Google) di folder akun itu. `login.mjs` menghapusnya begitu browsernya ditutup; `agy usage` tetap jalan tanpanya.

**Terbukti dengan dua akun asli (25 Des 2026):** waktu reset sama persis dengan T3, selisih persen di bawah 1 poin, email di log cocok dengan akun di T3, dan `~/.gemini` serta daftar kredensial Windows nggak berubah. Satu cek ±3,6 dtk, dan ukuran folder tetap (±1 MB) setelah dipanggil berulang. Alur penuh sampai endpoint diuji dengan T3 disimulasikan tertutup, lalu dengan T3 yang **benar-benar ditutup** ±3 menit: kedua CLI jalan otomatis lewat Task Scheduler dan angkanya kembali segar.

### Risiko menurut ketentuan Antigravity

[Antigravity Terms](https://antigravity.google/terms) bagian 6 (dibaca 25 Des 2026; halamannya nggak mencantumkan tanggal):

- **Diizinkan:** "using the Antigravity CLI in headless mode". Itu yang dipakai di sini.
- **Dilarang:** memakai kredensial (misalnya token OAuth) di luar runtime resmi, mengakali runtime, dan membagi atau menggabungkan kuota beberapa pengguna. Di sini token nggak dibaca, API nggak dipanggil langsung, dan akun nggak dirotasi: `agy usage` cuma membaca kuota.
- **Nggak diatur tegas:** satu orang dengan beberapa akun. Ada laporan pihak ketiga (belum terverifikasi) bahwa beberapa akun aktif di satu komputer bisa terlihat seperti rotasi kuota. Risiko itu sudah ada sejak akun-akunnya dipakai di T3; cek tambahan tiap 5 menit saat T3 tertutup nggak menghilangkannya.
- **Akibat kalau dianggap melanggar:** akses Antigravity bisa ditangguhkan, bisa banding. Menurut ketentuan itu akun Google-nya nggak ikut terdampak.

`AGY_CLI=off` di `pusher/.env` mematikan jalur ini.
