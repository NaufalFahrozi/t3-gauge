# Changelog

All notable changes to this project are listed here. Versions follow [Semantic Versioning](https://semver.org/).

## [1.1.0] - 2027-01-02

Sharper, much lighter watch faces keeping the `v1.0.1` layout, a wake-up heart-wave pulse on Caliber, clearer glance and detail pages, automatic settings backup/restore across reinstalls, and per-face telemetry for both Caliber and Halo.

### Watch faces
- **Sharper, same layout:** the Caliber dial, subdials, and heart-rate wave are pre-rendered at 8× and downscaled (`caliber/tools/make-dial.py`), all 10 battery bars are an even 4 px, small bitmap fonts snap letter stems to whole pixels on both Caliber and Halo (`watch/tools/make-font.py`), and Caliber's diagonal hands have smoother half-pixel edges.
- **Caliber wake heart-wave pulse:** when the screen wakes, a bright dot traces the EKG waveform once from left to right at your live BPM (about 1 s), then settles into the steady trace.
- **Much lighter to draw:** both Caliber and Halo use an off-screen buffer and only redraw parts that changed, load only active provider logos, and Caliber computes hand polygons once per second instead of 20 times per second. Simulator benchmarks vs `v1.0.1`: Caliber slowest wake frame `13.4 → 4.7 ms`, ordinary frame `0.9 → 0.8 ms`, always-on `5.4 → 1.6 ms`; Halo ordinary frame `4.2 → 0.1 ms`, slowest wake frame `8.0 → 3.1 ms`.
- **Fixed:** Caliber's second hand no longer clips the hour/minute hands when sweeping over them; both faces dim properly again after returning from a glance.

### Watch app & glance
- **Clearer glance:** each row now shows the controlling window, percent left, and reset countdown (`5h 58% ↻2h`) above two full-width (`146 px`) progress bars, with an amber clock icon when stale.
- **Clearer detail pages:** `"5h left"` / `"7d left"` paired with larger percentages, a dedicated reset row with local 24-hour reset time on the left and countdown on the right, an amber stale-age footer matching the watch faces, and page dots hidden when only one provider is active.
- **Settings backup & restore (`Cfg.mc` + endpoint):** on-watch `Alerts`, `Alert at`, and `Left`/`Right` slot picks are backed up in Upstash Redis when changed and restored automatically after a clean reinstall; default values never overwrite an existing backup.

### Pusher
- Credit-only providers without quota windows are skipped so they never mask stale data or take up a slot.
- Fixed the Claude CLI fallback taking 29–44 s (and timing out) when Task Scheduler starts the pusher in a hidden console: it now runs slightly above normal priority and finishes in 7–10 s.

### Diagnostics
- **Unified per-face telemetry (`face-shared/FaceLog.mc`):** both Caliber and Halo write compact 2-hour summaries (`F1` rows) when logging is enabled (`node watch/logs.mjs --enable`), analyzed alongside server battery samples by `node watch/face-report.mjs`. `node watch/logs.mjs` pulls `.TXT` and rotated `.BAK` logs for the app and both faces.
- **Screen-mode & charging tracking** (introduced in watch build `1.0.1` and expanded in `1.1.0`): `X-T3G-Diag` reports display mode (`dm`: awake, always-on, off) and charging state so `/api/diag` and `health.mjs` separate always-on drain from screen-off drain and exclude charging spans cleanly.

## [1.0.0] - 2026-12-25

The watch now tells you about the limit that actually stops you, and numbers can keep updating while T3 Code is closed: Claude right away, Gemini after a one-time sign-in per account. The Caliber watch face also gets a smoothly sweeping second hand.

### Weekly limits
- **A used-up weekly limit is no longer hidden behind a full 5-hour ring.** When an account's weekly quota hits 0% left, the overview shows `7d 0% left` with its reset day and time, the 5-hour ring and bar turn grey, the detail page says `Paused by weekly limit`, the glance shows `0%` with the weekly countdown, and both watch faces show `0` with their weekly-critical mark.
- **Accounts that only report a weekly limit** (no 5-hour window) show a single ring or bar with the weekly percentage instead of `--`, on the overview, glance, detail page, slot picker and both watch faces.
- **New notifications:** weekly limit used up, and weekly limit reset. Weekly-only accounts also alert at your `Alert at` level. 5-hour alerts stay silent while the weekly limit blocks the account anyway.

### Without T3 Code
- T3 Code stays the primary source. When it is closed, or its Claude check keeps failing for about 7 minutes, the pusher asks the official Claude Code CLI for its `/usage` report (`pusher/claude-cli.mjs`), at most every 5 minutes. The report is answered by the CLI itself: 0 turns, 0 tokens. Measured on the author's laptop: about 3.5 s, 3.2 s of CPU time and 200 MB peak memory per check when started by hand, 16-32 s when started by Task Scheduler.
- The CLI account must match the account T3 Code reports for that provider (compared as a hash, before and after the check); otherwise the numbers are not used. The pusher never reads credentials, and the CLI runs with `--safe-mode` (no hooks, plugins or MCP servers) and without saving a session.
- **Antigravity (opt-in):** `node pusher/login.mjs --account <name>` runs the official `agy login` once in a private folder for that account (`~/.t3-gauge/agy`), checks that it is the same account T3 Code shows, and from then on the pusher can ask `agy usage --json` when T3 Code is closed (`pusher/agy-cli.mjs`). It never touches `~/.gemini`, the Windows credential store or T3 Code's own logins. Verified with two real accounts: same reset times as T3 Code, percentages within 1 point, about 3.6 s per check, and no changes to the other logins. The browser profile that the sign-in leaves behind is deleted automatically. Until you sign in, Gemini accounts keep their last T3 Code numbers, dimmed and labelled `T3 closed` with their age.
- Each account has its own check interval and backoff, so one failing account never delays another. An account swapped in T3 Code drops the old account's numbers.
- `CLAUDE_CLI=off` / `AGY_CLI=off` turn a fallback off, `CLAUDE_BIN` / `AGY_BIN` point to another CLI path, and `--t3-closed` simulates a closed T3 Code for testing.

### Caliber watch face
- **The second hand now sweeps smoothly** instead of ticking once a second. While the screen is awake it is redrawn 20 times a second, the fastest timer Connect IQ allows, so the tip moves about 1 px per frame. The minute hand creeps along with it. Measured on a real Forerunner 165: 18.5-19.6 frames per second over full 10-second wake-ups, about 26 ms per frame.
- The second hand has a bright head and an 8-second light trail around the edge, the same look as the heart-rate trace. The trail grows in over 0.8 s when the screen wakes.
- Cleaner center: a ring pinion, and the hour and minute hands no longer stick out behind it.
- Everything under the hands is drawn once into an off-screen buffer and only refreshed when it changes, which keeps each frame light. The always-on screen still updates once a minute and has no second hand.
- `node watch/logs.mjs --enable --caliber` records the real frame rate on the watch each time the screen goes to sleep.

### Fixed
- Providers no longer vanish from the watch (shifting the slots) when a T3 Code check fails briefly: the last known limits are kept for up to 24 hours with their real check time, so they still turn stale after 30 minutes.
- Reset credits no longer flicker on and off when T3 Code leaves them out of a response, which also removes needless uploads.
- The glance showed a nearly spent weekly percentage (`5%`) when the 5-hour window was already at `0%`; the spent window now wins.
- An empty `0%` ring or bar uses a darker red track, so it no longer looks filled.
- The footer says `T3 closed` for a stale provider even when another provider is still fresh (snapshot field `q`).

### Diagnostics
- `/api/diag` and `health.mjs` recognize the weekly notifications (`l`, `b`); `health.mjs` also reports how often the Claude and `agy` fallbacks ran and how long they took.

## [0.7.1] - 2026-12-19

Renamed both watch faces from internal design codenames to their proper product names: **T3 Gauge Caliber** (formerly "Cermin" / `T3 Gauge Face`) and **T3 Gauge Halo** (formerly "Hairline" / `T3 Gauge Hairline`).

- **Watch faces &amp; PRGs:** `AppName` updated to `T3 Gauge Caliber` (`caliber/` -> `T3GaugeCaliber.prg`) and `T3 Gauge Halo` (`halo/` -> `T3GaugeHalo.prg`). Both UUIDs are unchanged, and `watch/install.mjs` automatically cleans up legacy `T3GaugeFace.prg` and `T3GaugeHairline.prg` on sideload so updates replace cleanly in place.
- **CLI &amp; docs:** primary flags are now `--caliber` and `--halo` across `watch/build.mjs`, `watch/install.mjs`, and `watch/test.mjs` (`--face` and `--hairline` remain as backwards-compatible aliases). Regenerated anatomy &amp; architecture SVGs (`caliber-anatomy-*.svg`, `halo-anatomy-*.svg`, `architecture-*.svg`), renamed watch face screenshots (`caliber-*.png`, `halo-*.png`), and updated `README.md` and design docs.

## [0.7.0] - 2026-12-19

Full multi-provider & multi-account support (multiple Claude, Antigravity/Gemini, Codex/OpenAI, and generic providers), an on-watch Left/Right slot picker, 4-character same-family register labels on both watch faces, and Hairline's unified Label-Top stacked layout with color-coded weekly alerts. Verified on a real Garmin Forerunner 165 (`fw 29.52`, Connect IQ `5.2.0`): app background peak RAM `29.5 KB / 60 KB`, glance `34.2 KB / 60 KB`, app `57.7 KB / 764 KB`, `0` crashes; plus 204 automated tests (70 Node + 59 endpoint + 18 app + 28 Cermin + 29 Hairline) and simulator visual verification.

### Pusher & snapshot
- Automatic multi-provider discovery from `~/.t3/caches/*.json` (`discoverProviders`): finds every enabled, limit-reporting provider (skipping disabled or empty warning instances), extracts session/weekly windows generically by `kind`/duration, and caps at 8 providers.
- Snapshot `v: 1` adds an optional `p` array (`[{i, d, n, k, s, w, r?, x?, o?}]`) while keeping legacy top-level `c`/`g` for backwards compatibility. Optional `CLAUDE_INSTANCE_ID`, `GEMINI_INSTANCE_ID`, and `PROVIDERS` env vars in `pusher/.env` control primary legacy slots and explicit filtering.
- `contentKey` deduplicates across `p[]` (stripping `k` and bucketing reset jitter to 5 minutes). `pusher/sample-snapshot.mjs` emits a 4-provider sample `p[]`.

### Endpoint & health
- `POST`/`PUT /api/usage` validates the optional `p` array (`i` 1..32, `d` in `c|g|x|o`, `n` 1..16, numeric `k`, max 16 entries).
- `X-T3G-Diag` (`nk`) and `/api/diag` + `health.mjs` now recognize `x` (Codex) and `o` (Other) notification provider codes alongside `c` and `g`.

### Watch app (`watch/`)
- Shared `Slots.mc` resolves the active provider list and the user's selected Left (`s0`) / Right (`s1`) slots across background, glance, and app (with legacy `c`/`g` fallback).
- **On-watch slot picker (`Settings` -> `Left slot` / `Right slot`)**: assign any discovered provider to Left or Right right on the watch (with automatic swap to prevent duplicates), immediately republishing the complication so both watch faces update in sync.
- Dynamic detail pages (`1..N` for every active provider), dynamic page dots, 4 family logos (`Claude`, `Gemini`, `Codex`, `Other`, lazy-loaded in glance), 4-character tags when both overview/glance slots share a family, and multi-provider background alerts with per-provider `:dismissPrevious` bitmask, 20 native 56×56 RGBA notification icons, and `"Open"` deep-linking by `instanceId`.
- `Diag.APP_VERSION` is `0.7.0`.

### Shared & watch faces (`shared/`, `face/`, `hairline/`)
- Private complication payload **v3** (`3|t|f0|l0|k0|...|f1|l1|k1|...`) carries each slot's family code (`0..3`) and uppercase 1..4-character nickname tag (`Quota.families`, `Quota.tags`). `Quota.decode` remains backwards-compatible with v1 and v2.
- Both **Cermin** and **Hairline** now ship with 4 balanced monochrome icon sets (Claude, Gemini, official OpenAI/Codex blossom, and a generic hexagon mark) rendered with clean 16-bpp alpha (`automaticPalette="false" dithering="none"`).
- Design reviewed across independent 3-judge panels (Claude Opus + Gemini Helium + Gemini Neon) and finalized with owner feedback:
  - **Mixed-family slots** stay pure logos with zero text (on Hairline, stacked symmetrically above the 5-hour numeral on the same vertical axis as same-family mode).
  - **Same-family slots** (e.g. two Antigravity accounts side by side) replace the duplicate logo with crisp **4-character uppercase nicknames**: in-subdial Roboto Condensed Medium 13 px register labels on Cermin (respecting hand-collision swap, ≥7 px red-dot clearance, and AOD), and stacked JetBrains Mono Medium 11 px labels centered above the 5-hour numeral on Hairline (`27 px` clear above & below, zero extra dots/bars, preserved in AOD).
  - **Hairline weekly-critical (`7d ≤ 10%`)**: signals cleanly by shifting the provider icon or 4-character label itself to crimson `#E5484D` (keeping the quota block 100% free of extra dots or divider bars).
- New watch face simulator test states in `watch/build.mjs`: `--sample codex|other|same|samew`.

### Docs
- Added theme-aware animated Hairline anatomy diagrams (`docs/media/hairline-anatomy-{dark,light}.svg` via `docs/tools/make_hairline_svgs.py`), upgraded `docs/media/architecture-{dark,light}.svg` for multi-provider discovery and v3 complications, refreshed 18 simulator screenshots (including Codex, same-family 4-char Cermin & Hairline, updated Label-Top Hairline gallery, and on-watch slot picker), and updated `README.md` and `docs/desain-watchface.md` with verified FR165 `v0.7.0` hardware metrics.

## [0.6.0] - 2026-12-18

A second watch face (**Hairline**), fresher Gemini numbers, honest per-provider staleness on the watch faces, and battery drain tracking. Verified on a real Garmin Forerunner 165: app background peak RAM `24.0 KB / 60 KB`, app `47.8 KB`, every fetch `200`, `0` crashes; both watch faces installed side by side.

### Watch faces
- **T3 Gauge Hairline** (new, `hairline/`): a digital instrument face with a 24-hour JetBrains Mono clock, thin bezel arcs (Claude left, Gemini right) with hollow beads, logo + number quota readouts, heart rate, battery, and day/date. Always-on uses a Thin 88 px clock, keeps the date, tints a 5-hour quota at `≤ 10%` left in dim red, and shifts on a ±6 px grid (`~4.2%` lit pixels in the simulator). Touch and hold opens the T3 Gauge app. Reviewed by three independent design judges before release. Build, test, and install: `node watch/build.mjs --hairline [--sample <state>]`, `node watch/test.mjs --hairline`, `node watch/install.mjs --hairline`.
- **Cermin**: the red weekly-critical dot moved from the top-right of the number to the subdial's vertical axis, right under the pivot (between the pivot and the number), so the subdial stays symmetric.
- Staleness is judged per provider: when only Gemini's data is old, only Gemini's subdial/arc dims and the age label appears; fresh Claude data no longer makes old Gemini numbers look current. The public complications (Claude/Gemini 5-hour left) go blank for a stale provider the same way.
- Shared watch face code moved to `face-shared/` (complication subscription, open-app, drawing helpers) and `shared/Dial.mc`.

### Watch app
- Private complication payload **v2** (`2|t|ck|...|gk|...`) carries each provider's own check time. Watch faces still read the v0.5.0 payload (v1), but a v0.5.0 face cannot read v2, so install the app and faces together.
- The payload is encoded once per publish instead of twice.
- `Diag.APP_VERSION` is `0.6.0`. Background polling stays at 5 minutes (data freshness comes before battery).

### Pusher
- Gemini (Antigravity) data is much fresher. T3 skips an Antigravity usage probe that starts within 300 s of the previous one, and runs the probe asynchronously after the RPC returns, so the old pusher often asked too early and read the cache before the probe finished, then backed off for up to 30 minutes. The pusher now asks only after the throttle window, waits up to 15 s for the probe to land, counts late probes as successes, and uses `fresh: true` only after two refreshes in a row produce no probe. On the real setup, 100% of runs since the fix saw Gemini data younger than 10 minutes (previously 13% were older than 30 minutes).
- `events.jsonl` adds `targets`, `fresh`, and `waitMs`.

### Endpoint & health
- Hourly watch battery history (14-day ring buffer in one Redis hash, about one extra command per hour) and a drain rate in `%/day` for 24 hours and 7 days that skips charging and long gaps, in `GET /api/diag` (`batteryHistory`, raw series with `?battery=N`) and in `health.mjs` (`Drain`).
- Checked hosting regions: the function and Redis are both in `iad1`; moving both to `sin1` would save about 0.3 s per request but needs a new Redis database, so it is deferred.

### Docs
- README showcases both watch faces (Hairline section, refreshed Cermin screenshots with the new dot, a "only Gemini stale" state), `hero.webp` and the Cermin anatomy SVGs redrawn with the dot under the pivot, and the architecture diagram lists both faces. 137 automated tests (68 Node + 16 app + 26 Cermin + 27 Hairline).

## [0.5.0] - 2026-12-17

Dedicated chronograph watch face (**T3 Gauge Face**, "Cermin" design), complication bridge from the companion app, offline reset estimates, and a refreshed README visual showcase. Verified on a real Garmin Forerunner 165 (`fw 29.52`, Connect IQ `5.2.0`): private complication subscription works with 0 extra fetches (`23.2 KB / 60 KB` app background peak RAM, `0` crashes), live Garmin HR and battery display properly, hand auto-swap keeps numbers legible, Always-On Display renders cleanly, and touch-and-hold launches the T3 Gauge app.

### Watch face (new, `face/`)
- **T3 Gauge Face** ("Cermin" design, `docs/desain-watchface.md`): bi-compax chronograph with Claude (9 o'clock) and Gemini (3 o'clock) 270° subdials showing 5-hour quota left, day/date plus live heart rate with a sweeping monitor EKG trace (`1`/`2`/`3` beats by HR zone, flat line off-wrist) at 12 o'clock, a 10-bar battery meter at 6 o'clock, and rhodium block hands with a `3 px` black halo and terracotta cursor tip.
- Red is reserved exclusively for critical quota (`≤ 10%` left or weekly critical dot); high heart rate (`≥ 145 BPM`) shifts to terracotta, and low battery shifts to amber (`≤ 20%`) / orange `LOW` (`≤ 10%`). Subdial numerals automatically swap above the hub whenever the main hands cross them.
- Always-on layout with skeleton hands, dimmed thin quota arcs, and a 4-step burn-in shift (`~2–3.5%` lit pixels in the simulator). Touch and hold anywhere on the dial opens the T3 Gauge app (`Complications.exitTo`).
- Quota comes from the companion app through a private complication (`"T3 Gauge data"`, `0` extra network fetches); heart rate and battery come from Garmin's native complications. Fonts: JetBrains Mono (plain zero) and Roboto Condensed Medium bitmap subsets (both OFL).
- Build, test, and install: `node watch/build.mjs --face [--sample <state>]`, `node watch/install.mjs --face`, `node watch/test.mjs --face` (16 unit tests).

### Watch app
- Publishes three complications: Claude and Gemini 5-hour quota left (public, for compatible watch faces) and a private data payload for T3 Gauge Face. Published after every background run, glance fetch, and foreground app fetch (`23.2 KB / 60 KB` background peak RAM verified on FR165).
- After a window's reset time passes without new data, the app and glance show a dimmed estimated `~100%` instead of `--`. Notifications are unchanged.
- `Diag.APP_VERSION` is `0.5.0`.

### Shared & tooling
- `shared/Quota.mc`: payload encode/decode and display rules shared by the app and watch face, with Connect IQ Run No Evil unit tests (`node watch/test.mjs` — 8 app tests + 16 face tests).
- `pusher/sample-snapshot.mjs --reset-passed`; `watch/tools/make-font.py --plain-zero --wght`.
- Quota projections are cancelled (owner decision).

### Docs & README showcase
- Upgraded `docs/media/hero.webp` (`60 FPS`, 2x supersampled, transparent RGBA, `1.25 MB`, 9.6s seamless loop): Cermin watch face with sweeping second hand, live EKG, quota drain, Always-On Display, touch-and-hold launch ripple, app pages, and critical alert.
- Added theme-aware animated watch face anatomy diagrams (`docs/media/face-anatomy-{dark,light}.svg` via `docs/tools/make_face_svgs.py`) and upgraded the 2-tier v0.5.0 architecture diagram (`docs/media/architecture-{dark,light}.svg` via `docs/tools/make_arch_svgs.py`).
- Extended `docs/tools/capture_sim.py` with `SS_FACE=1` (plus `shared/` app support and forced Always-On capture) and added 7 simulator watch face screenshots (`docs/screenshots/face-*.png`). Always restores `simulator.ini` and stops the dev server cleanly even on error.
- Rebuilt `README.md` with the Watch Face showcase, real hardware engineering metrics, and updated dual-PRG setup steps.

## [0.4.0] - 2026-12-16

Every percentage on the watch now shows the quota **left** instead of the quota used, counting down from 100% to 0% like a battery or Body Battery. The snapshot contract, endpoint, and telemetry are unchanged (they still carry percent used); the watch converts at display time.

### Watch
- Page 1: ring arcs are the quota left (a full ring is untouched and drains back toward 12 o'clock), with `5h 58% left` and `7d 37%` readouts. At `≤ 30%` left the weekly row adds its compact reset (`7d 22% · 2d`).
- Pages 2 and 3: `58% left` next to each `5-hour` / `Weekly` label and bars that show the quota left; the `Claude & GPT in Antigravity` line is also in percent left.
- Glance: both bars drain like a battery and the percentage is what's left (`58%`); at `≤ 30%` left it shows the lowest window with its reset (`7% ↻1h`, `28% ↻3d`).
- Colors keep their meaning: green above 30% left, amber at 11–30%, red at 10% or less. A spent window (0% left) gets a dim red track, so "empty because it's used up" doesn't look like "empty because there's no data".
- Notifications: `Claude 5h · 7% left` / `Resets 20:12` (or `Limit reached` / `Running low` when the reset time is unknown), body lines in percent left, and `7d only 4% left` on a 5-hour reset while the week is nearly spent. Regenerated the alert icons to match the rings: short amber arc for `warn`, short red arc for `crit`, empty dim red ring for `full`.
- Reset clock times always use the 24-hour format (`Resets 18:28 · in 1h19m`, `Fri 22:08`) on every page and in notifications, whatever the watch's 12/24-hour setting.
- **Settings > Alert at** shows `5h at 10% left` and cycles 20% / 10% / 5% left. The threshold is still stored as percent used (80 / 90 / 95), so an existing setting carries over with no migration.
- **Settings > Diagnostics** shows alerts and notification events in percent left (`Claude 7% left · 2h ago`, `C alert · 8% left`, `7d low`).
- `Diag.APP_VERSION` is `0.4.0`. Quota projections, previously planned as 0.4.0, move to 0.5.0 and are still on hold.

### Pusher
- Percent rounding now returns 0 or 100 only for values that really are 0 or 100 (99.6% used is sent as 99, 0.3% as 1), so the watch never shows `0% left` while there is still quota. Added a unit test.

### Docs
- Refreshed the simulator screenshots, `hero.webp`, the dial anatomy SVGs, and the README for the countdown display; design notes are in `docs/desain.md` (round 6).

## [0.3.3] - 2026-12-16

Richer telemetry and logging: enough data to debug, measure performance, and decide on future UI/UX and features. No UI changes besides two new rows in **Settings > Diagnostics**.

### Watch
- `X-T3G-Diag` is now built in priority order within a 240-byte budget (server cap 256). Once a pair does not fit, every lower-priority pair is skipped too (no priority inversion) and pairs are never cut mid-value; only `ec` shrinks step by step (3 → 2 → 1 codes), and when it has to shrink, `fw`/`cq` are left out. A fresh watch sends ~120–180 bytes with every field; after about a month of use (example numbers) the header is 237 bytes with `ec` down to 2 codes and no `fw`/`cq`.
- New fields: `wt` (watch clock, for clock-skew checks), `nk`/`nt` (last notification: provider, kind `a` threshold alert / `r` 5h reset / `w` 5h reset while 7d is still >= 90%, percent, time), `al`/`at` (alert settings), `bs` (background runs skipped while the phone was disconnected), `pv`/`ux` (cumulative page 1/2/3 views, START presses, Settings/Diagnostics opens, notification `Open` actions, glance shows), `ec` (top 3 error codes), `fw`/`cq` (firmware and Connect IQ version; moved ahead of the UI counters every 12th request, including the first).
- UI counters live in a new app-only `UiStats` module (no background/glance bytecode), are counted in memory (app requests send the live values), and are saved to their own Storage key `"ui"` that only the app writes, once when the view hides or the app stops (`AppBase.onStop`, so leaving straight from a menu is covered). Repeated START presses add no flash writes, and there is no read-modify-write of `"dg"` that could overwrite background data. Glance shows are held in memory and added to the tiny `"gs"` key when the glance fetches, hides (at most once per minute) or stops.
- A background tick while the phone is disconnected now does a single `"dg"` write (the skip counter rides on the one-time `-104` record). Opening the app from a notification's `Open` counts the page once. A notification percent above 100 is clamped to 100.
- Notification events in the ring buffer now carry the provider; **Settings > Diagnostics** gains `Last alert` and `Usage` rows, and `Alerts sent` shows BLE skips.
- `Diag.APP_VERSION` is `0.3.3`. Build stats: background code 8.4 → 9.8 KB, glance code 12.1 → 13.5 KB. Simulator memory at `recordFetch` (same Storage, old vs new): background 19.5 → 21.4 KB, glance 25.4 → 27.1 KB (limit ~60 KB).
- Verified in the simulator that app memory does not leak: with 50 automatic START refreshes, memory at `recordFetch` grows ~50 B per request only until the 16-event ring buffer is full (42.8 KB) and then stays flat; idle memory stays at 40.4 KB.

### Endpoint
- Strict whitelist and validation for the new keys (type, range, length); headers from 0.3.0–0.3.2 watches are still accepted.
- `GET /api/diag` summary adds `lastNotif` (translated), `ui`, `clockSkewSec` (`rx - wt`: latest/min/max/count), `firmware`, `settings`, `bleSkips`, and `topErrors`.

### Pusher
- New local usage history `pusher/out/history.jsonl` (gitignored, rotated at 1 MB): one line whenever the snapshot content changes (5-minute reset rounding, same as the PUT dedupe), independent of the heartbeat.
- `events.jsonl` adds a refresh breakdown (`issueMs` for `t3 auth session issue`, `rpcMs` for WebSocket refresh + `getConfig`, `revokeMs`) and `cacheAgeBy` (cache age per provider at run start). Tokens are never logged.
- `health.mjs` shows all of the above (last alert, UI usage, settings, clock skew, firmware, BLE skips, top errors, refresh breakdown, cache age, history line count) and adds `--history [hours]` (peak %, times reaching >= 90%, resets per provider, where a reset is a reset time moving >= 10 min past the last known one, idle `[0,0]` samples included, or a >= 30-point drop such as a reset credit, without double counting; `--raw` for the lines). `dev-server.mjs` prints the received `X-T3G-Diag` header and its length.

## [0.3.2] - 2026-12-15

Notification overhaul for Forerunner 165 after real-watch testing (icons, anti-stale copy, edge-case hardening, and deep-link `Open` action).

### Watch
- Regenerated all 10 notification icons at native `56×56` RGBA (`watch/tools/make-notif-icons.py`, `automaticPalette="false" dithering="none" compress="true"`, compiled as 16-bpp + alpha plane `flags=0x001f`) to prevent cropping and black square halos on Garmin OS notification gradients; updated track `#4A4A4A`, `crit` sweep to `86%` (clearer gap vs `full`), `28 px`/`24 px` logo scale, and `54°` reset arrow gap.
- Replaced stale countdowns in notifications with absolute local clock/date times: 2-line alert title (`Claude 5h · 93%` / `Resets 8:12 PM`, or `Limit reached` / `Limit high` when reset is unknown) and compact 3-line body (dropped duplicate `Back at ...`; `7d` shows absolute reset time only at `≥ 70%`; Claude shows `No reset credits` when `0`; Gemini shows the governing `Claude/GPT 5h`/`7d` window on a single line; backup provider switches to `7d <pw>%` at `≥ 90%` unless `5h` is higher, so no line wraps awkwardly on the round screen). Shared `whenText`/`dateText` moved to `Alerts` and delegated from `Fmt`.
- Hardened reset notifications: suppresses false `Ready to use` when a shifted window (`≥ 10 min` later) is already at `50%..at-1%` (e.g., reset credit or offline rollover); shows `Waiting for update` when snapshot is not yet refreshed (`pFresh < 0`), and omits redundant `5h 0%` when `pFresh == 0` (with a `5h 0%` fallback if body would otherwise be empty).
- Added native `"Open"` notification action (`:data` + `:actions` with 3-tier fallback in `Alerts.post`) and foreground `Notifications.registerForNotificationMessages` handler (`T3GaugeView.onNotifMessage`) that jumps straight to the matching provider's detail page (Claude page 2, Gemini page 3).
- Bumped watch diagnostics version (`Diag.APP_VERSION`) to `0.3.2` and refreshed `docs/screenshots/notifikasi*.png` and `docs/desain.md`.

### Notes
- The watch names an app's Storage and `System.println` log after the PRG file name used at its *first* install (per app UUID), and deleting the `.prg` over USB does not uninstall it. A watch that first got this app as `AiUsage.prg` keeps writing `AiUsage.DAT`/`AiUsage.TXT`. For a clean `T3Gauge` name, remove the app on the watch ("Delete from device") and sideload again; this resets on-watch settings and diagnostics.

## [0.3.1] - 2026-12-15

Hardening batch across the watch app, pusher, and endpoint (audit follow-up to 0.3.0).

### Watch
- Notifications no longer wipe each other: `:dismissPrevious` (which clears *all* of the app's notifications and defaults to `true`) is only used when every notification that may still be on the watch belongs to the same provider, so an unread Claude alert survives a later Gemini alert. Notification code moved to a background-only `Alerts` module.
- Alert state is saved only after `showNotification` actually succeeds (per provider, so one failure can't skip saving the other), preventing duplicate alerts five minutes later; warnings with an unknown reset time now require provider data checked within the last 30 minutes.
- Fetch errors are ignored only when that request *started* before the last success (start time travels through `makeWebRequest`'s `:context`), so a failed START right after a refresh is shown; stale callbacks no longer stop the spinner of a newer request or log a fake latency. Snapshots with the same `t` but older `rx` are rejected.
- `makeWebRequest` exceptions are caught (reported as local code `-9003`), and every background path ends in exactly one `Background.exit(null)`.
- Battery/flash: spinner at 200 ms using a cached snapshot instead of reading Storage every frame, no auto-refresh when returning from the Settings menu, identical snapshots (`t` and `rx`) are not rewritten, background no longer writes `"at"`, and background skips the web request while the phone is disconnected (logged once as `-104`).
- Error labels for `-200..-202`/`-102` (`Bad request`), `-401` (`Bad data`), `-402` (`Too large`), `-403` (`Low memory`) and `-1000` (`Storage full`) instead of `Offline`; negative data age is clamped to `now`; `k == 0` handled the same for staleness and age; `Claude & GPT in Antigravity` dims with stale data; the Recent events count only counts valid entries.
- Glance-only code trimmed: app-only helpers moved from `Store` to a new `Fmt` module and `Prefs` is background-only (glance bytecode 9.96 KB to 6.14 KB).

### Pusher
- `rpc.call()` now checks `readyState === OPEN` before `send()` and rejects pending calls when the socket errors or closes, so a closed T3 socket fails immediately instead of hanging for the full 30-45 s timeout.
- `state.json` is validated field by field (`normalizeState`): non-object JSON, non-finite timestamps and wrongly typed fields are dropped instead of producing `NaN` cooldowns that never expire.
- A backwards system clock no longer freezes the refresh cooldown or the 10-minute heartbeat: negative elapsed time counts as expired.
- Error messages keep the cause of `fetch failed` (`ENOTFOUND`, `ECONNRESET`, ...) in the log, `events.jsonl` and `health.mjs`, via `describeError()` which still goes through `redact()`. `redact()` in both `push.mjs` and `health.mjs` explicitly covers `?t=`/`&t=` and `X-Read-Token`.
- T3 refresh is now per provider (`server.refreshProviders {limitsOnly, instanceId}`; the full-provider refresh only runs when `instanceId` is omitted) and backs off 3, 6, 12, 24, 30 min when a refresh fails or does not advance `checkedAt` (T3 throttling its Antigravity probe). Genuinely stale data is still sent as-is, so the watch keeps seeing it as stale. New `REFRESH_MAX_COOLDOWN_SEC` (default 1800).
- T3 closed (`server-runtime.json` missing or the port not answering) is recorded as an idle skip (`refreshSkip: "t3-closed"`, stat `t3Closed`) instead of `refreshErr`, and no `t3 auth session issue` is spawned. `health.mjs` reports it separately.
- The dedupe key rounds reset times to 5 minutes (only for the key; the payload is unchanged), so second-level jitter in `resetsAt` no longer defeats the 10-minute heartbeat dedupe. The first run after upgrading sends one extra snapshot because the key format changed.
- A network-level PUT failure (for example right after the laptop wakes up) is retried once after 3 s, within the first 90 s of the run.

### Endpoint
- `PUT`/`POST /api/usage` now requires `"v": 1` and a finite numeric `"t"`; anything else is rejected with `400 invalid_snapshot_schema` (a body such as `{}` can no longer overwrite the stored snapshot).
- The snapshot store and the diag store share one Upstash `Redis` client (`getDefaultRedis()`); both stores accept an injected client for tests.
- `api/usage.ts` exports `PATCH` and `DELETE`, so they get the JSON `405` + `Allow` like `api/diag.ts`.
- `GET /api/usage` reads the token from `Authorization: Bearer` first, then `X-Read-Token`, and only then `?t=` (kept for compatibility). The README example now uses the header.

## [0.3.0] - 2026-12-15

Renamed the project to **T3 Gauge** and added end-to-end diagnostics, piggybacked remote watch telemetry, and USB log tooling.

### Changed
- Renamed the project to **T3 Gauge**: repo `t3-gauge`, app name on the watch, endpoint `t3-gauge.vercel.app`, Redis key `t3-gauge:latest`, source files `T3Gauge*.mc` and build output `T3Gauge.prg`. The app UUID is unchanged, so on-watch settings carry over, and `watch/install.mjs` also removes the old `AiUsage.prg` so the app is never installed twice.

### Watch
- Added lightweight diagnostics module (`Diag.mc`, stored under Storage key `"dg"`, < 2 KB) tracking cumulative request ok/error counts, fetch latency (last/max), peak RAM per process (`bg`/`glance`/`app`), live battery, notification count, last error + error histogram, 16-event ring buffer, and compact `System.println` lines.
- Piggybacked compact ASCII telemetry (`X-T3G-Diag`) on existing `GET /api/usage` requests (zero extra BLE calls), with an automatic 24-hour fallback disabling the header if Garmin Connect ever rejects it (`-200` / `-102`).
- Added **Settings > Diagnostics** on-watch menu (Requests, Latency, Last error, Peak RAM, Alerts sent, Recent events, Reset stats with native confirmation).
- Added `--profile` flag (`monkeyc -k`) to `watch/build.mjs` for on-device `.PRF` hardware profiling.
- Added Windows MTP log utility (`node watch/logs.mjs [--enable|--disable]`) to pull and summarize `CIQ_LOG.YAML`/`.BAK`, `ERR_LOG.txt`, `T3Gauge.TXT`, and `.PRF` into `watch/out/logs/`.

### Endpoint
- Added strict `X-T3G-Diag` header ingestion on authenticated `GET /api/usage` (`endpoint/lib/diag.ts`, `endpoint/lib/store.ts`): bounded wait so a slow Redis write never stalls the watch, stored in a 200-entry Redis ring buffer (`t3-gauge:diag:watch`).
- Added `GET /api/diag` (`endpoint/api/diag.ts`, `PUSH_SECRET` required) returning snapshot metadata, latest watch telemetry, aggregated summary (avg/p95/max latency, peak RAM, battery range, last error), and recent events, plus 22 unit tests (`endpoint/test/diag.test.ts`).

### Pusher & CI
- Added structured JSONL event logging (`pusher/out/events.jsonl`, 1 MB rotation) and cumulative counters in `state.json` to `pusher/push.mjs` (skipping `--dry-run` so tests never pollute production telemetry, with atomic read-merge-write).
- Added end-to-end health CLI (`node pusher/health.mjs [--json] [--local-only] [--hours N]`) combining local pusher stats, remote `/api/diag`, and pulled watch USB logs, with unit tests (`pusher/health.test.mjs`).
- Updated CI to run all `pusher/*.test.mjs` tests and `--help` smoke checks for `health.mjs` and `logs.mjs`; updated Upstash/Vercel quota math in `docs/kuota-layanan.md`.

## [0.2.0] - 2026-12-15

Major UI overhaul (3-page layout, on-watch Settings, redesigned alerts), Windows MTP installer, and refreshed docs/CI.

### Watch
- Rebuilt app layout into 3 clear pages after real-watch testing on Forerunner 165:
  - Page 1 (overview): larger typography (`5h` 38 px Bold, `↻` reset countdown, `7d` with compact reset at ≥ 70% such as `7d 78% · 2d`), thicker inner weekly ring, rounded arc caps so 1% stays visible, and a compact footer showing `Laptop off` vs `T3 closed` when data goes stale.
  - Page 2 (Claude details): labelled `5-hour` and `Weekly` bars with absolute local reset clock times (`Resets 4:34 AM · in 2h13m`), plus remaining reset credits with purpose and expiry (`refills 5h & 7d · until Dec 20`).
  - Page 3 (Gemini details): labelled `5-hour` and `Weekly` bars with absolute reset clock times, plus `Claude & GPT in Antigravity` only when actually used (> 0%).
- Glance now always keeps the percentage visible: from 70% up, the reset countdown is appended beside it (`93% ↻1h`, fitting up to `100% ↻59m`) instead of replacing the percentage; stale data adds a dimmed clock icon.
- Added on-watch **Settings** menu (hold UP): toggle notifications on/off and cycle the 5h alert threshold (`80%` / `90%` / `95%`), stored in `Application.Storage`.
- Redesigned and hardened notifications: 85x85 icons with the provider logo inside a ring (amber at 80–89%, red at 90–99%, full red at 100%, green/amber refresh arrow on reset, `dithering="none"`), two-line title, compact summary body, automatic fallback without `:icon` if rejected in background, and deduplication/freshness fixes.
- Added Windows MTP sideload installer (`node watch/install.mjs [--build]`) that replaces `GARMIN/Apps/AiUsage.prg` without manual Explorer steps.

### Pusher
- Include Claude's next reset credit expiry timestamp (`x`) in snapshots when available.
- Added `--laptop-off` and `--t3-closed` flags (implying `--stale`) plus `--pct` validation to `pusher/sample-snapshot.mjs`.
- Added `--help` / `-h` support across CLI scripts (`pusher/push.mjs`, `pusher/sample-snapshot.mjs`, `watch/build.mjs`, `watch/install.mjs`) and unit tests for `buildSnapshot` (`pusher/push.test.mjs`).

### Docs & CI
- Overhauled `README.md` with refreshed v1 simulator captures, a 60 fps true-color `hero.webp` walkthrough, and theme-aware dark/light SVGs for dial anatomy and pipeline architecture.
- Upgraded CI to Node 24-native `actions/checkout@v7` and `actions/setup-node@v7`, added pusher unit tests and CLI help smoke checks, added `.github/dependabot.yml` and `.gitattributes`, and ignored Python cache files in `.gitignore`.

## [0.1.0] - 2026-12-15

First public release.

### Watch (Forerunner 165)
- Glance with a provider logo, thin session and weekly bars, and a right-hand slot for the percentage, the reset time (from 70%) or the data age.
- Full app with two concentric ring gauges per provider, `5h | 7d` numbers and an always-visible reset row.
- Page 2 with the Claude/GPT quota used through Antigravity and the remaining Claude reset credits.
- Near real-time refresh: on open, on START, when the glance is shown (at most once a minute) and from a 5-minute background job.
- Stale-data dimming after 30 minutes, short error labels, and optional two-line notifications at 90% and on reset.

### Pusher (laptop)
- Reads T3 Code's cached limits, refreshes them through the local server with a short-lived read-only token when they are older than 3 minutes, and pushes a ~160-byte snapshot only when it changes (plus a 10-minute heartbeat).
- Task Scheduler scripts to run it every minute while signed in.

### Endpoint (Vercel + Upstash Redis)
- `GET/PUT /api/usage` storing one snapshot, with separate write and read tokens.

### Known limits
- Tested in the Connect IQ simulator; first sideload to a real watch is in progress.
- The read token is compiled into the `.prg`, so builds are personal and no binary is attached to releases.

[Unreleased]: https://github.com/NaufalFahrozi/t3-gauge/compare/v0.4.0...HEAD
[0.4.0]: https://github.com/NaufalFahrozi/t3-gauge/compare/v0.3.3...v0.4.0
[0.3.3]: https://github.com/NaufalFahrozi/t3-gauge/compare/v0.3.2...v0.3.3
[0.3.2]: https://github.com/NaufalFahrozi/t3-gauge/compare/v0.3.1...v0.3.2
[0.3.1]: https://github.com/NaufalFahrozi/t3-gauge/compare/v0.3.0...v0.3.1
[0.3.0]: https://github.com/NaufalFahrozi/t3-gauge/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/NaufalFahrozi/t3-gauge/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/NaufalFahrozi/t3-gauge/releases/tag/v0.1.0
