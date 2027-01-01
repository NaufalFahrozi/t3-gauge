<div align="center">

# T3 Gauge

**Your AI limits, right on your wrist.**

A read-only Garmin Connect IQ **glance**, **companion app**, and two **watch faces** for the **Forerunner 165** that track how much of your AI usage limits you have left—auto-discovering every active **Claude**, **Gemini (Antigravity)**, **Codex**, and custom multi-account provider from [T3 Code](https://github.com/pingdotgg/t3code), with an on-watch **Left / Right slot picker** synced to both watch faces over a private complication with zero extra fetches.

[![CI](https://img.shields.io/github/actions/workflow/status/naufalfahrozi/t3-gauge/ci.yml?branch=main&style=flat-square&label=CI)](https://github.com/naufalfahrozi/t3-gauge/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/naufalfahrozi/t3-gauge?style=flat-square&label=Release)](https://github.com/naufalfahrozi/t3-gauge/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue?style=flat-square)](LICENSE)
![Forerunner 165](https://img.shields.io/badge/Device-Forerunner_165-30363D?style=flat-square)
![Connect IQ SDK 9.2](https://img.shields.io/badge/Connect_IQ-9.2-007CC3?style=flat-square&logo=garmin&logoColor=white)

[Watch Faces](#watch-faces) · [Watch App &amp; Glance](#watch-app--glance) · [Controls](#controls) · [How It Works](#how-it-works) · [Engineering](#engineering) · [Setup](#setup) · [Docs](#docs)

<br>

<img src="docs/media/hero.webp" width="320" alt="60 FPS preview on Garmin Forerunner 165: Caliber chronograph watch face with live EKG and draining quota subdials, Always-On Display, touch-and-hold launch into T3 Gauge app pages, and critical alert notification">

*60 FPS live preview · **Caliber** chronograph watch face (sweeping EKG &amp; quota drain) → Always-On Display → touch &amp; hold into the app → detail pages &amp; alert*

</div>

---

## Watch Faces

Two faces share the same data, colors, and rules: red only ever means critical quota, stale data dims per provider, and touch &amp; hold opens the app. Pick one to match your mood: **Caliber** is an analog chronograph with a heartbeat, **Halo** is a big digital clock framed by two thin bezel quota arcs.

### Caliber

A calm, horological bi-compax chronograph built so you can check your AI runway at a glance—without scrolling into a glance or opening an app. Two `270°` subdials carry the **5-hour quota left** for whichever two providers you assign to your **Left &amp; Right slots** (default Claude + Gemini); the vertical axis mirrors your body and watch vitals: day/date + live heart rate with a sweeping monitor EKG at 12 o'clock, and a 10-bar battery meter at 6 o'clock.

| Active · Normal | Critical Quota &amp; High HR | Weekly Alert &amp; Empty | Always-On Display |
|:---:|:---:|:---:|:---:|
| <img src="docs/screenshots/caliber-normal.png" width="185" alt="Caliber watch face in normal state: Claude 58% left, Gemini 88% left, 62 BPM with single-beat EKG, 78% battery"> | <img src="docs/screenshots/caliber-low.png" width="185" alt="Caliber watch face under load: Claude 10% left in red, 148 BPM in terracotta with 3-beat EKG, battery 17% in amber"> | <img src="docs/screenshots/caliber-weekly.png" width="185" alt="Caliber watch face showing Claude 88% with a red weekly alert dot and Gemini at 0% on a dim red track"> | <img src="docs/screenshots/caliber-aod.png" width="185" alt="Caliber Always-On Display: skeleton outline hands, dimmed quota arcs, date, HR dot, and battery using ~3% lit pixels"> |

<details>
<summary>More Caliber states: multi-provider (Codex), same-family 4-char registers, stale &amp; offline estimate</summary>

<br>

| Multi-Provider · Codex | Same-Family · 4-Char Tags | Same-Family · Hand Swap &amp; 7d Dot | Only Gemini Stale |
|:---:|:---:|:---:|:---:|
| <img src="docs/screenshots/caliber-codex.png" width="175" alt="Caliber watch face showing Claude on the left subdial and official OpenAI/Codex monochrome mark on the right subdial"> | <img src="docs/screenshots/caliber-same.png" width="175" alt="Caliber watch face with two same-family accounts distinguished by crisp 4-character register labels MAIN and ULTR inside the subdials"> | <img src="docs/screenshots/caliber-samew.png" width="175" alt="Caliber watch face at 08:20 showing hand auto-swap with 4-character tags and symmetric red weekly critical dots"> | <img src="docs/screenshots/caliber-gstale.png" width="175" alt="Watch face where only the Gemini subdial is dimmed while Claude stays bright, with a 46M AGO amber footer"> |

| Stale Data (`> 30m`) | Offline Reset Estimate &amp; Hand Auto-Swap | No Data Yet |
|:---:|:---:|:---:|
| <img src="docs/screenshots/caliber-stale.png" width="175" alt="Stale watch face with both subdials dimmed and a 46M AGO amber footer"> | <img src="docs/screenshots/caliber-est.png" width="175" alt="Watch face at 20:00: Claude ~100 estimated reset automatically swaps above the hub to clear the hour hand, battery 7% orange LOW"> | <img src="docs/screenshots/caliber-empty.png" width="175" alt="Watch face without snapshot data showing clean dashes on both subdials"> |

</details>

<br>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/caliber-anatomy-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="docs/media/caliber-anatomy-light.svg">
  <img src="docs/media/caliber-anatomy-light.svg" width="980" alt="Anatomy of the Caliber watch face on Garmin Forerunner 165: day/date, live HR with sweeping EKG, Claude and Gemini 5-hour subdials, weekly critical dot, 10-bar battery meter, and rhodium block hands">
</picture>

- **Multi-provider &amp; 4-char same-family registers:** supports 4 monochrome icon families (**Claude**, **Gemini**, **Codex/OpenAI**, and a neutral hexagon fallback). When your Left &amp; Right slots are different families, the subdials stay logo-only with zero text; when both slots share a family (e.g., two Antigravity accounts), the duplicate icon is replaced inside each subdial by its uppercase **4-character provider nickname** in Roboto Condensed Medium (`13 px`), following the exact same hand-collision swap and Always-On rules.
- **Color discipline:** red is reserved exclusively for critical AI quota (`≤ 10%` left or the weekly critical dot). High heart rate shifts to warm terracotta (`≥ 145 BPM`) and low battery shifts to amber (`≤ 20%`) / orange `LOW` (`≤ 10%`).
- **Super-smooth sweeping second hand:** redrawn 20 times a second while the screen is awake (about 1 px per step at the tip), with a bright head and an 8-second light trail around the edge. The minute hand creeps along with it, and the always-on screen stays still to save power.
- **Sweeping EKG trace:** scales cleanly with heart rate—`1` beat resting (`< 75`), `2` beats active (`75–124`), `3` beats intense (`≥ 125`), and a flat grey line when off-wrist. On wake, a bright dot traces the waveform once at your live BPM before settling.
- **Zero-obstruction legibility:** rhodium block hands carry a `3 px` black halo, bars and EKG dim automatically when the minute hand sweeps across them, and subdial numerals flip above the pinion whenever a hand crosses the bottom of a subdial.
- **Weekly critical dot:** when a provider's 7-day quota drops to `≤ 10%` left, a small red dot appears on that subdial's vertical axis, right under the needle pivot and above the number, so it sits symmetrically on the dial.
- **Per-provider stale data:** freshness is judged for each slot separately (`> 30m` since T3 last checked that provider). If only one slot is stale, only its subdial dims (in Always-On too) and the footer label (`46M AGO`) shows the age of the oldest stale provider.
- **Offline reset estimate:** once a window's reset timestamp passes without a laptop sync, the watch displays a dimmed `~100` estimate instead of going blank.
- **AMOLED Always-On &amp; tap-to-open:** skeleton hands and dimmed thin arcs keep lit pixels around `2–3.5%` with a 4-step minute burn-in shift. Touch and hold anywhere on the dial to launch the full T3 Gauge app.
- **Public complications included:** the companion app also publishes `T3 Claude 5h` (Left slot) and `T3 Gemini 5h` (Right slot) public complications for compatible watch faces.

### Halo

The quiet one. The time is the biggest thing on screen, in 24-hour JetBrains Mono, and the quota hugs the bezel as two thin arcs for your **Left &amp; Right slots**, full at `100%` left and draining toward the bottom as you spend it, with a hollow bead at the tip. Under the clock sit two clean **Label-Top** columns—each slot's monochrome logo (or uppercase **4-character nickname** when both slots share a family) centered cleanly above its 5-hour percent left with zero extra dots or divider bars, followed by live heart rate and watch battery.

| Active · Normal | Critical Quota &amp; High HR | Weekly Alert &amp; Empty | Always-On Display |
|:---:|:---:|:---:|:---:|
| <img src="docs/screenshots/halo-normal.png" width="185" alt="Halo watch face showing 10:09 with Label-Top Claude 58 left and Gemini 88 left, green bezel arcs, 62 BPM and 78 PWR"> | <img src="docs/screenshots/halo-low.png" width="185" alt="Halo watch face at 14:27 with the left arc almost empty in red and 10 in red, right 50, 148 BPM in terracotta, battery 17 in amber"> | <img src="docs/screenshots/halo-weekly.png" width="185" alt="Halo watch face at 12:01 with the Claude icon glowing crimson for weekly <= 10% over 88 and Gemini at 0 on a dim red empty arc"> | <img src="docs/screenshots/halo-aod.png" width="185" alt="Halo Always-On Display showing a thin grey 23:48, the date, dimmed Label-Top quota columns and vitals, with no arcs"> |

<details>
<summary>More Halo states: same-family 4-char tags, Codex, stale data &amp; offline estimate</summary>

<br>

| Same-Family · 4-Char Tags | Same-Family · Weekly Alert | Multi-Provider · Codex | Only Right Slot Stale |
|:---:|:---:|:---:|:---:|
| <img src="docs/screenshots/halo-same.png" width="175" alt="Halo with two same-family accounts showing clean stacked MAIN / 58 and ULTR / 88 columns"> | <img src="docs/screenshots/halo-samew.png" width="175" alt="Halo at 08:20 with MAIN and ULTR labels glowing crimson to indicate 7-day quota <= 10% left with zero extra dots or bars"> | <img src="docs/screenshots/halo-codex.png" width="175" alt="Halo showing Claude on the left and Codex on the right"> | <img src="docs/screenshots/halo-gstale.png" width="175" alt="Halo where only the right arc and column are dimmed, with 46M in amber next to the date"> |

| Stale Data (`> 30m`) | Offline Reset Estimate | No Data Yet |
|:---:|:---:|:---:|
| <img src="docs/screenshots/halo-stale.png" width="175" alt="Halo with dimmed arcs and an amber 46M next to the date"> | <img src="docs/screenshots/halo-est.png" width="175" alt="Halo at 20:00 with left slot shown as an estimated ~100 after its reset time passed, right as dashes, battery 7 with orange LOW"> | <img src="docs/screenshots/halo-empty.png" width="175" alt="Halo without snapshot data showing dashes for both slots"> |

</details>

<br>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/halo-anatomy-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="docs/media/halo-anatomy-light.svg">
  <img src="docs/media/halo-anatomy-light.svg" width="980" alt="Anatomy of the T3 Gauge Halo watch face on Garmin Forerunner 165: fixed-cell 24-hour clock, thin bezel quota arcs with hollow beads, unified Label-Top provider slots, color-coded weekly alert, and live heart rate and battery">
</picture>

- **Unified Label-Top geometry:** whether you pair two different families (`[logo]` over `58`) or two accounts of the same family (`MAIN` over `58`), both columns stay locked on the exact same vertical axes (`27 px` clear below the clock and `27 px` clear above `BPM`/`PWR`).
- **Clean color-coded weekly alert:** instead of crowding the space above `62 BPM 78 PWR` with extra dots or bars, Halo signals `7d ≤ 10%` left by shifting the affected slot's monochrome icon or 4-character label itself to crimson `#E5484D`.
- **Stable clock:** 24-hour time with a leading zero, every digit in a fixed-width cell and the colon locked to the screen center, so the clock never wobbles when digits change.
- **Stale data:** the age (`46M`, amber) goes into the date line, and only the stale slot's arc and column dim.
- **Always-On:** no arcs, a thin grey clock and dimmed stacked columns, shifted on a `3×3` grid every minute against burn-in. About `4%` of the pixels light up in the simulator (Caliber: about `3.6%`).
- **Touch &amp; hold** inside the arcs opens the T3 Gauge app, same as Caliber.

Design notes and the multi-judge review rounds: [docs/desain-watchface.md](docs/desain-watchface.md).

---

## Watch App &amp; Glance

Open the glance or touch and hold the watch face for the full breakdown—both **5-hour** and **weekly** windows, exact 24-hour local reset times, Claude reset credits, third-party model quota in Antigravity, on-watch settings, and diagnostics.

| Glance | Glance · ≤ 30% left | Page 1 · Overview | Page 1 · Near limit |
|:---:|:---:|:---:|:---:|
| <img src="docs/screenshots/glance.png" width="185" alt="Glance with Claude at 58% left and Gemini at 88% left"> | <img src="docs/screenshots/glance-kritis.png" width="185" alt="Glance showing Claude at 7% left with a 1h reset countdown and Gemini at 28% left with a 3d countdown"> | <img src="docs/screenshots/app.png" width="185" alt="Page 1 overview with mostly full green rings, Claude 5h 58% left and Gemini 5h 88% left"> | <img src="docs/screenshots/app-kritis.png" width="185" alt="Page 1 near the limit: Claude 5h 7% left in red and 7d 22% left in amber, Gemini 5h 65% left and 7d 28% left"> |

| Page 2 · Provider detail | Settings (hold UP) | On-watch Slot Picker | Alert notification |
|:---:|:---:|:---:|:---:|
| <img src="docs/screenshots/app-claude.png" width="185" alt="Provider detail page with 7% and 22% left bars, local reset clock times, and reset credit"> | <img src="docs/screenshots/app-settings.png" width="185" alt="On-watch Settings menu with Left slot, Right slot, Alerts toggle, Alert at, and Diagnostics"> | <img src="docs/screenshots/app-slot-picker.png" width="185" alt="On-watch Left slot picker listing discovered providers with live 5-hour quota left"> | <img src="docs/screenshots/notifikasi.png" width="185" alt="Watch notification with the Claude logo inside a nearly empty red ring, Claude 5h · 7% left, Resets 18:41"> |

<details>
<summary>More app states: Gemini detail, stale data, errors &amp; reset notifications</summary>

<br>

| Gemini detail | Stale · Laptop off | Glance · Stale | Error + data age | Reset alert | Opened alert |
|:---:|:---:|:---:|:---:|:---:|:---:|
| <img src="docs/screenshots/app-gemini.png" width="130" alt="Gemini detail page with 65% and 28% left bars and Claude & GPT in Antigravity quota"> | <img src="docs/screenshots/app-data-lama.png" width="130" alt="Dimmed rings with Laptop off · 45m ago footer"> | <img src="docs/screenshots/glance-data-lama.png" width="130" alt="Glance with clock icon and dimmed percentages"> | <img src="docs/screenshots/app-error.png" width="130" alt="Error icon with data age and START retry arc"> | <img src="docs/screenshots/notifikasi-reset.png" width="130" alt="Reset notification with green refresh arrow around Claude logo"> | <img src="docs/screenshots/notifikasi-detail.png" width="130" alt="Expanded notification showing reset clock time, weekly quota left, reset credit, and backup provider left"> |

</details>

**When the weekly limit is what stops you**, the watch says so instead of showing a full 5-hour ring. Accounts that only have a weekly limit get a single ring. And if T3 Code is closed, Claude stays current through its own CLI (Gemini too, after a one-time sign-in per account) while the others dim with their age.

| Weekly limit used up · weekly-only | Detail · paused | Glance · weekly | T3 Code closed |
|:---:|:---:|:---:|:---:|
| <img src="docs/screenshots/app-weekly.png" width="185" alt="Overview: MAIN with 7d 0% left in red, reset Sunday 07:44 and a grey 5-hour ring; ULTR with a single weekly ring at 43% left"> | <img src="docs/screenshots/app-weekly-paused.png" width="185" alt="Detail page: 5-hour 100% left but Paused by weekly limit, Weekly 0% left in red with its reset time"> | <img src="docs/screenshots/glance-weekly.png" width="185" alt="Glance: MAIN 0% with a 2 day reset countdown, ULTR 43% with a single weekly bar"> | <img src="docs/screenshots/app-standalone.png" width="185" alt="Overview with T3 Code closed: Claude still bright at 58% left, Gemini dimmed, footer T3 closed 3h ago"> |

### Reading the app dial

Every percentage across the watch face, glance, app, and notifications shows what you have **left**, counting down `100% → 0%` like a battery. Green stays above `30%` left, amber covers `11–30%`, red marks `≤ 10%`, and a spent `0%` window gets a dim red track.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/dial-anatomy-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="docs/media/dial-anatomy-light.svg">
  <img src="docs/media/dial-anatomy-light.svg" width="980" alt="Anatomy of the concentric ring dial on Garmin Forerunner 165: outer ring is the 5-hour quota left, inner ring is the weekly quota left">
</picture>

- **Glance:** logo (or 4-character tag if both slots share a family), the controlling window + percent left + compact reset countdown (`5h 58% ↻2h`, `7d 0% ↻2d`), and two full-width progress bars (`146 px`, 5-hour on top, weekly below) for your two chosen slots; past-reset windows show dimmed `~100%`, and stale data dims the row with an amber clock icon.
- **Dynamic detail pages (`1..N`):** swipe through every active provider discovered from T3 Code—`5h left` and `7d left` bars with large percentages, a dedicated reset row showing local 24-hour reset time on the left (`18:41` / `Thu 07:44`) and countdown on the right (`in 1h19m`), Claude reset credits with expiry, and `Claude/GPT` quota in Antigravity once used.
- **On-watch slot picker &amp; settings backup:** hold <kbd>UP</kbd> → **Left slot** / **Right slot** to assign any discovered account (with automatic swap if you pick the other slot's provider); immediately republishes the private complication so the glance, overview page, Caliber, and Halo stay in lockstep. All on-watch settings (`Alerts`, `Alert at`, `Left`/`Right` slots) are automatically backed up to the endpoint and restored after a reinstall.
- **Stale footer:** after 30 minutes without a fresh check, rings dim and the footer distinguishes `Laptop off` (no push in `> 15m`) from `T3 closed` (pusher active, T3 Code not checking).
- **Weekly limits:** once the weekly quota is spent, `7d 0% left` and its reset time take over the overview, glance and watch faces, and you get one notification when it runs out and one when it resets.
- **Sync &amp; alerts:** fetches on open (`≥ 10s` cooldown), on `START`, on glance show (`60s` cooldown), and via a 5-minute background job. Optional alerts monitor all active providers with per-provider `:dismissPrevious` bitmasking, 20 native `56×56` RGBA notification icons (Claude, Gemini, Codex, Other), and a <kbd>START</kbd> → **Open** action that deep-links straight to the matching provider page.

---

## Controls

| Surface | Input | Action |
|---|---|---|
| **Watch Faces** | <kbd>Touch &amp; hold</kbd> | Launch the **T3 Gauge** app directly (`Complications.exitTo`; on Halo inside the arcs) |
| **Watch App** | <kbd>START</kbd> | Refresh immediately (shows footer spinner) |
| **Watch App** | <kbd>UP</kbd> / <kbd>DOWN</kbd> | Cycle Overview and dynamic detail pages (`1..N` active providers) |
| **Watch App** | <kbd>Hold UP</kbd> | Open **Settings** (`Left slot`, `Right slot`, `Alerts`, `Alert at` `20%` / `10%` / `5%` left, **Diagnostics**) |
| **Watch App** | <kbd>BACK</kbd> | Exit Settings or return to the glance list |

---

## How It Works

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/architecture-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="docs/media/architecture-light.svg">
  <img src="docs/media/architecture-light.svg" width="980" alt="Two-tier architecture pipeline from T3 Code on laptop through pusher, Vercel + Upstash, and Garmin Connect to the Watch App, private complication v3 bridge, and Caliber & Halo Watch Faces on Forerunner 165">
</picture>

1. **`pusher/`** (Node 22+, zero dependencies) scans `~/.t3/caches/*.json` every minute (`discoverProviders`), automatically picking up every enabled, limit-reporting provider (multiple Claude/Antigravity accounts, Codex, or custom providers) and extracting session/weekly windows generically. When a provider's cache is older than 3 minutes (Antigravity: just past T3's 5-minute probe throttle, waiting up to 15 s for its async probe), it refreshes that provider locally over WebSocket with a 5-minute `orchestration:read` token (revoked right after use, never logged) and `PUT`s a compact snapshot (`p[]` + legacy `c`/`g`, `~450 B` for 3 providers) on change plus a 10-minute heartbeat. If T3 Code is closed or its Claude check fails, Claude's numbers come from the official Claude Code CLI's `/usage` report instead (0 tokens, at most every 5 minutes, only when the CLI is signed in to the same account).
2. **`endpoint/`** (Vercel Function + Upstash Redis) validates and stores the latest snapshot under one key (`≤ 2 KB` cap) and records piggybacked watch telemetry (`X-T3G-Diag`) + 14-day hourly battery history. Writes use `PUSH_SECRET`; watch reads use `READ_TOKEN` ([endpoint/README.md](endpoint/README.md)).
3. **`watch/`** (Monkey C) fetches over HTTPS via Garmin Connect on the phone, persists snapshots to `Application.Storage`, resolves your chosen Left/Right slots (`Slots.mc`), renders the glance + dynamic `1..N` pages, fires multi-provider background alerts, and publishes 3 Connect IQ complications.
4. **`caliber/`, `halo/`, `face-shared/` &amp; `shared/`** (Monkey C) subscribe to the app's private `"T3 Gauge data"` complication (payload **v3** in `shared/Quota.mc`, carrying each slot's family code, 4-character tag, and per-provider check time) plus Garmin's native `HEART_RATE` and `BATTERY` complications—giving both watch faces live quota data with **zero duplicate network requests**.

---

## Engineering

Measured on a real **Garmin Forerunner 165** (`fw 29.52`, Connect IQ `5.2.0`, running `v1.0.0`/`v1.0.1`) and in the Connect IQ `9.2.0` simulator (`v1.1.0`):

| Metric | Value | Notes |
|---|---|---|
| **App background peak RAM** | `31.1 KB / 60 KB` | Real FR165 with multi-provider slots, v3 complication &amp; 20 notif icons |
| **App glance / full peak RAM** | `36.5 KB / 60 KB` · `60.5 KB / 764 KB` | Real FR165 (`0` crashes, lazy-loaded glance logos) |
| **Caliber / Halo peak RAM** | `44.5 KB` · `29 KB / 128 KB` | Simulator peak (`v1.1.0`); includes 8× pre-rendered dial layers &amp; snapped bitmap fonts |
| **Watch face draw time** | `0.8 ms` Caliber · `0.1 ms` Halo | Simulator ordinary frame (`v1.1.0`, partial redraw; wake peak `4.7 ms` / `3.1 ms`) |
| **Always-On lit pixels** | `~2–3.5%` Caliber · `~4%` Halo | Simulator; well under Garmin's ~10% AMOLED burn-in cap, with minute shift |
| **Watch face extra fetches** | `0` | Reads app's private v3 complication (`shared/Quota.mc`) |
| **Snapshot payload** | `~450 B` PUT (3 providers) | Single Redis key (`≤ 2 KB`); piggybacked diagnostics header `≤ 240 B` |
| **Monthly cloud usage** | `~56K / 500K` Redis cmds | Free tier on Vercel + Upstash ([math](docs/kuota-layanan.md)) |
| **Automated tests** | `254` tests passing | `107` Node + `68` endpoint + `79` Connect IQ Run No Evil (`22` app + `30` Caliber + `27` Halo) |

---

## Requirements

- **Garmin Forerunner 165** (`fr165`, non-Music; the Music model uses a separate device ID).
- **Phone** with Bluetooth on and **Garmin Connect** running (on iOS, don't force-close it from the app switcher).
- **Windows laptop** running **T3 Code** with Claude and/or Antigravity signed in. Optional, to stay current while T3 Code is closed: the **Claude Code CLI** signed in to the same Claude account, and a one-time `node pusher/login.mjs` per Gemini account.
- **Node.js 22+**, **Connect IQ SDK 9.2** with a developer key (`.der` outside the repo), and a free **Vercel + Upstash Redis** account.

---

## Setup

1. **Endpoint.**
   Deploy `endpoint/` to Vercel with Upstash Redis attached and set `PUSH_SECRET` and `READ_TOKEN` ([endpoint/README.md](endpoint/README.md)).

2. **Pusher (laptop).**
   Copy `pusher/.env.example` to `pusher/.env`, set `PUSH_URL` and `PUSH_SECRET`, then verify and register the 1-minute Windows Task Scheduler job:

   ```powershell
   node pusher/push.mjs --dry-run --verbose
   node pusher/push.mjs
   powershell -NoProfile -ExecutionPolicy Bypass -File pusher\scheduler\register-task.ps1
   ```

   Remove the task anytime with `pusher\scheduler\unregister-task.ps1`.

   Optional, for Gemini while T3 Code is closed: `node pusher/login.mjs` lists your Antigravity accounts, and `node pusher/login.mjs --account <name>` opens Google sign-in once for that account through the official `agy` CLI. Read the [risks and limits](docs/riset-t3-usage.md#6-sumber-cadangan-tanpa-t3-dicek-25-des-2026) first (Indonesian).

3. **Build Watch App &amp; Watch Faces.**
   Sideloaded apps have no settings screen in Garmin Connect, so `SNAPSHOT_URL` and `READ_TOKEN` are compiled into the app from `watch/.env`. Copy `watch/.env.example` to `watch/.env`, add `SNAPSHOT_URL`, `READ_TOKEN`, and `CIQ_DEV_KEY` (optional: `NOTIFY=0` to disable alerts by default), then build the `.prg` files with the **same developer key** (required so the watch faces can read the app's private complication). Build only the faces you want:

   ```bash
   node watch/build.mjs            # -> watch/bin/T3Gauge.prg (contains READ_TOKEN, keep private)
   node watch/build.mjs --caliber  # -> watch/bin/T3GaugeCaliber.prg (Caliber, no token inside)
   node watch/build.mjs --halo     # -> watch/bin/T3GaugeHalo.prg (Halo, no token inside)
   ```

4. **Install on watch.**
   Close Garmin Express, plug the watch in over USB, and install them via the Windows MTP installer (or copy the `.prg` files to `GARMIN/Apps`):

   ```bash
   node watch/install.mjs            # installs T3Gauge.prg
   node watch/install.mjs --caliber  # installs T3GaugeCaliber.prg (Caliber)
   node watch/install.mjs --halo     # installs T3GaugeHalo.prg (Halo)
   ```

   Pass `--build` later to rebuild and install in one command. Unplug to install, open **T3 Gauge** once so it publishes its initial complication, then pick **T3 Gauge Caliber** or **T3 Gauge Halo** from the watch face picker. The two faces have separate IDs, so both can stay installed and you can switch by mood.

<details>
<summary>Simulator-only mode (no endpoint needed)</summary>

Set only `CIQ_DEV_KEY` in `watch/.env` (leave `SNAPSHOT_URL` empty):

- **Watch Face preview:** build with injected sample data (`normal`, `low`, `weekly`, `stale`, `gstale` for only right slot stale, `est`, `codex`, `same`, `samew`, `blocked`, `blockedmix`, `empty`) into a separate file so release builds are never overwritten (use `--halo` for Halo):
  ```bash
  node watch/build.mjs --caliber --sample normal --run
  node watch/build.mjs --halo --sample samew --run
  ```
- **Watch App preview:**
  1. Write sample data: `node pusher/sample-snapshot.mjs` (`--kritis`, `--stale`, `--laptop-off`, `--t3-closed`, `--reset-passed`, `--weekly-out`, `--standalone`, `--pct=c5,cw,g5,gw`; snapshot values are percent *used*).
  2. Start the local server: `node pusher/dev-server.mjs` (`127.0.0.1:8787`).
  3. Open `simulator.exe` (in your SDK `bin` folder) and turn off *Settings &gt; Use Device HTTPS Requirements* for local HTTP.
  4. Build and launch: `node watch/build.mjs --run`.
- **Unit tests (with simulator open):** `node watch/test.mjs` (app), `node watch/test.mjs --caliber` (Caliber), and `node watch/test.mjs --halo` (Halo).

</details>

<br>

<details>
<summary>Diagnostics, health CLI &amp; USB logs</summary>

- **On watch:** hold <kbd>UP</kbd> → **Diagnostics** for request counts, last/max latency, last error, peak RAM per process, alerts sent, last alert, UI usage counters, 16 recent events, and reset stats.
- **End-to-end health (laptop):** `node pusher/health.mjs` (`--json`, `--local-only`, `--hours 24`, `--history [hours]`) combines local pusher JSONL stats (`pusher/out/events.jsonl`), snapshot history (`pusher/out/history.jsonl`), remote watch telemetry (`GET /api/diag` via `PUSH_SECRET`), and pulled USB logs. It also prints the watch's **battery drain in %/day** (24 h and 7 d windows, charging periods left out), computed from hourly battery samples the endpoint keeps for 14 days (`watch.batteryHistory.drain`).
- **Watch USB logs &amp; per-face telemetry (Windows MTP):** `node watch/logs.mjs` pulls and summarizes `CIQ_LOG.YAML`/`.BAK`, `ERR_LOG.txt`, app logs (`T3Gauge.TXT`), watch face logs (`T3GaugeCaliber.TXT` / `T3GaugeHalo.TXT` + `.BAK`), and `.PRF` into `watch/out/logs/`. Run `--enable` / `--disable` to toggle on-device `System.println` logging, `node watch/face-report.mjs` to combine watch face telemetry with server battery history, or build with `node watch/build.mjs --profile` (`monkeyc -k`) for hardware profiling.

</details>

<br>

<details>
<summary>Multi-provider &amp; multi-account configuration</summary>

Since `v0.7.0`, `pusher/push.mjs` automatically discovers every enabled, limit-reporting provider in `~/.t3/caches/*.json` (multiple Antigravity/Claude accounts, Codex, or custom providers) and sends them in `snap.p[]` alongside legacy `c`/`g`.

- **Default order &amp; nicknames:** each provider uses its T3 Code `displayName` on the watch (and its first 4 uppercase characters as the watch face tag when two slots share a family).
- **Optional overrides in `pusher/.env`:** set `CLAUDE_INSTANCE_ID` / `GEMINI_INSTANCE_ID` to control which instance takes the primary legacy slot and first position within its family, or set `PROVIDERS=id1,id2,...` to pin an explicit allowlist and order.
- **Switching slots on the wrist:** hold <kbd>UP</kbd> in the watch app → **Left slot** / **Right slot** to assign any discovered account without rebuilding or editing `.env`.

</details>

---

## Docs

Design notes and technical research (in Indonesian):

- [Watch face design (Caliber &amp; Halo) &amp; verification](docs/desain-watchface.md)
- [Design decisions &amp; review rounds](docs/desain.md)
- [T3 Code usage data research](docs/riset-t3-usage.md)
- [Connect IQ SDK &amp; memory notes](docs/riset-connectiq.md)
- [Vercel &amp; Upstash free-tier math](docs/kuota-layanan.md)

## License &amp; Trademarks

- [MIT](LICENSE) by **Naufal Fahrozi** for code and docs. Releases ship source only; build your own `.prg` with your endpoint URL and read token.
- Fonts bundled as subsetted bitmaps in `caliber/resources/fonts/` and `halo/resources/fonts/`: **JetBrains Mono** and **Roboto Condensed** ([OFL-1.1](caliber/resources/fonts/OFL.txt)).
- [CHANGELOG.md](CHANGELOG.md) · [SECURITY.md](SECURITY.md)
- Claude, Gemini, and OpenAI/Codex icons belong to Anthropic, Google, and OpenAI ([watch/resources/drawables/LOGOS.md](watch/resources/drawables/LOGOS.md)). Personal sideloaded use only; not affiliated with Garmin, Anthropic, Google, OpenAI, or T3 Code.
