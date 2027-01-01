import Toybox.Graphics;
import Toybox.Lang;
import Toybox.Math;
import Toybox.Notifications;
import Toybox.System;
import Toybox.Timer;
import Toybox.WatchUi;

//! Tampilan penuh, layar bulat 390x390 (fr165). Keputusan desain: docs/desain.md (putaran 5).
//! Sejak v0.4.0 semua angka dan gauge menunjukkan SISA kuota, hitung mundur seperti baterai
//! (cincin/bar penuh = belum terpakai); warna tetap menurut tingkat pemakaian.
//!   Halaman 1 (ringkasan): dua gauge cincin konsentris berdampingan (Claude kiri, Gemini kanan):
//!              cincin luar tebal = sesi 5 jam, dalam = mingguan, logo di tengah. Di bawahnya tiga
//!              baris pendek yang masing-masing berlabel: "5h 58% left" (besar), "↻ 2h14m" (kapan sesi
//!              5 jam reset), "7d 37%".
//!   Halaman 2/3 (detail Claude / detail Gemini): baris berlabel "5-hour" dan "Weekly", masing-masing
//!              "58% left" + bar + "Resets 04:34 · in 2h13m" (jam lokal 24 jam + sisa waktu), lalu info khusus
//!              provider: reset credit Claude + kedaluwarsanya, kuota Claude/GPT di Antigravity (cuma
//!              kalau pernah terpakai).
//!   Footer: spinner saat mengambil data, ikon + kata singkat kalau error, status data lama
//!           ("Laptop off" / "T3 closed" / umur).
//! Dibuka -> langsung ambil data baru (data lama tetap tampil). START = ambil lagi (sudah dites di jam
//! asli), UP/DOWN = ganti halaman, tahan UP (menu) = setelan notifikasi.
//! Snapshot & kode error di-cache (_snap/_err) supaya frame spinner nggak membaca Storage; cache
//! dimuat ulang saat dibuka/kembali tampil, saat request selesai, dan saat proses lain menulis
//! Storage (T3GaugeApp.onStorageChanged/onBackgroundData -> reload()).
class T3GaugeView extends WatchUi.View {
    private var _loading as Boolean = false;
    private var _loadStart as Number = 0;  // System.getTimer() request yang sedang berjalan (juga id-nya)
    private var _spin as Number = 0;
    private var _timer as Timer.Timer?;
    private var _page as Number = 0;
    private var _autoDone as Boolean = false;  // auto-refresh cuma sekali per app dibuka
    private var _snap as Dictionary? = null;
    private var _err as Number? = null;

    const SPIN_MS = 200;  // 5 frame/dtk: putaran 2,4 dtk tetap mulus, separuh beban gambar ulang 100 ms

    // Indeks keluarga: 0 Claude, 1 Gemini, 2 Codex, 3 Other.
    private var _logosBig as Array<WatchUi.BitmapResource>;
    private var _logosSm as Array<WatchUi.BitmapResource>;

    // Font: vector font sistem Roboto Condensed (getVectorFont, API 4.2.x, didukung fr165; face dari
    // Devices/fr165/simulator.json). Ukuran dinaikkan setelah foto jam asli (15 Des 2026): label 18 px
    // dan angka 26 px terlalu kecil di layar 1,2". Perangkat tanpa vector font jatuh ke font bawaan.
    private var _bigFont as Graphics.FontType = Graphics.FONT_SMALL;   // persen 5 jam di halaman 1, 38 px Bold
    private var _valFont as Graphics.FontType = Graphics.FONT_SMALL;   // persen di halaman detail, 46 px Bold
    private var _titleFont as Graphics.FontType = Graphics.FONT_TINY;  // nama provider, 28 px Bold
    private var _numFont as Graphics.FontType = Graphics.FONT_XTINY;   // baris kedua, 25 px
    private var _lblFont as Graphics.FontType = Graphics.FONT_XTINY;   // label & keterangan, 23 px
    private var _footFont as Graphics.FontType = Graphics.FONT_XTINY;  // footer di tepi bawah layar bulat, 20 px

    // Posisi vertikal halaman 1: pusat gauge, tiga baris teks, footer, titik halaman.
    const GY = 150;
    const ROW_A = 258;
    const ROW_B = 291;
    const ROW_C = 319;
    const ROW_FOOT = 349;
    const ROW_DOTS = 375;

    // Halaman detail: kolom kiri/kanan isi (lebar 250 px, muat di layar bulat dari y=80 s/d 300).
    const DX1 = 70;
    const DX2 = 320;

    function initialize() {
        View.initialize();
        _logosBig = [
            WatchUi.loadResource(Rez.Drawables.LogoClaudeBig) as WatchUi.BitmapResource,
            WatchUi.loadResource(Rez.Drawables.LogoGeminiBig) as WatchUi.BitmapResource,
            WatchUi.loadResource(Rez.Drawables.LogoCodexBig) as WatchUi.BitmapResource,
            WatchUi.loadResource(Rez.Drawables.LogoOtherBig) as WatchUi.BitmapResource
        ];
        _logosSm = [
            WatchUi.loadResource(Rez.Drawables.LogoClaude) as WatchUi.BitmapResource,
            WatchUi.loadResource(Rez.Drawables.LogoGemini) as WatchUi.BitmapResource,
            WatchUi.loadResource(Rez.Drawables.LogoCodex) as WatchUi.BitmapResource,
            WatchUi.loadResource(Rez.Drawables.LogoOther) as WatchUi.BitmapResource
        ];
        if (Graphics has :getVectorFont) {
            var big = Graphics.getVectorFont({:face => ["RobotoCondensedBold", "RobotoRegular"], :size => 38});
            var val = Graphics.getVectorFont({:face => ["RobotoCondensedBold", "RobotoRegular"], :size => 46});
            var title = Graphics.getVectorFont({:face => ["RobotoCondensedBold", "RobotoRegular"], :size => 28});
            var num = Graphics.getVectorFont({:face => ["RobotoCondensedRegular", "RobotoRegular"], :size => 25});
            var lbl = Graphics.getVectorFont({:face => ["RobotoCondensedRegular", "RobotoRegular"], :size => 23});
            var foot = Graphics.getVectorFont({:face => ["RobotoCondensedRegular", "RobotoRegular"], :size => 20});
            if (big != null && val != null && title != null && num != null && lbl != null && foot != null) {
                _bigFont = big;
                _valFont = val;
                _titleFont = title;
                _numFont = num;
                _lblFont = lbl;
                _footFont = foot;
            }
        }
        reload();
    }

    //! Muat ulang cache snapshot & error dari Storage.
    function reload() as Void {
        _snap = Store.snapshot();
        _err = Store.lastError();
        var n = pageCount();
        if (_page >= n) {
            _page = 0;
        }
    }

    //! Jumlah halaman aktif: 1 ringkasan + 1 halaman detail per provider yang punya kuota.
    private function pageCount() as Number {
        return 1 + Slots.list(_snap).size();
    }

    private function pageBucket(page as Number) as Number {
        return page > 2 ? 2 : page;
    }

    //! Tiap app dibuka: ambil data baru, kecuali baru saja sukses (mis. glance barusan mengambil).
    //! onShow juga terpanggil saat kembali dari menu Settings; itu nggak memicu request BLE lagi.
    function onShow() as Void {
        reload();
        if (_loading) {
            startSpin();
        } else if (!_autoDone) {
            _autoDone = true;
            // Telemetri UI: halaman yang tampil saat app dibuka.
            UiStats.bump(UiStats.PAGE + pageBucket(_page));
            if (Fetch.secondsSince("ok") >= Fetch.APP_MIN_SEC) {
                refresh();
            } else {
                // Snapshot baru saja disimpan glance (proses glance nggak menerbitkan complication):
                // terbitkan sekarang supaya watch face langsung kebagian.
                Publish.update();
            }
        }
    }

    function onHide() as Void {
        stopSpin();
        UiStats.flush();
    }

    //! Dipanggil T3GaugeApp.onStop: app bisa keluar langsung dari menu (Settings/Diagnostics) tanpa
    //! onHide view ini terpanggil lagi.
    function flushStats() as Void {
        UiStats.flush();
    }

    //! Request foreground. Kalau callback nggak pernah datang (mestinya selalu datang, minimal
    //! dengan kode timeout), setelah 40 dtk tombol START boleh mencoba lagi.
    function refresh() as Void {
        if (_loading && System.getTimer() - _loadStart < 40000) {
            return;
        }
        _loading = true;
        _loadStart = System.getTimer();
        startSpin();
        WatchUi.requestUpdate();
        try {
            Fetch.request("a", _loadStart, method(:onReceive));
        } catch (e) {
            _loading = false;
            stopSpin();
            WatchUi.requestUpdate();
        }
    }

    //! context = waktu mulai request itu. Callback request lama (mis. -2 BLE_HOST_TIMEOUT yang baru
    //! pulang setelah spinner dilepas dan START ditekan lagi) tetap dicatat dengan latency-nya sendiri,
    //! tapi nggak mematikan spinner request yang sedang berjalan.
    function onReceive(responseCode as Number, data as Dictionary or String or Null, context as Object) as Void {
        var start = Fetch.ctxStart(context);
        if (start == _loadStart) {
            _loading = false;
            stopSpin();
        }
        Fetch.persist(responseCode, data, start);
        Diag.recordFetch("a", Fetch.resultCode(responseCode, data), System.getTimer() - start, false);
        Publish.update();
        reload();
        WatchUi.requestUpdate();
    }

    //! Spinner cuma berputar selama request (biasanya 1-3 dtk), lalu timer dimatikan.
    private function startSpin() as Void {
        if (_timer == null) {
            _timer = new Timer.Timer();
            (_timer as Timer.Timer).start(method(:onSpin), SPIN_MS, true);
        }
    }

    private function stopSpin() as Void {
        if (_timer != null) {
            (_timer as Timer.Timer).stop();
            _timer = null;
        }
    }

    function onSpin() as Void {
        // Callback yang nggak pernah datang (BLE timeout bisa 60-70 dtk): lepas spinner setelah 40 dtk.
        if (System.getTimer() - _loadStart >= 40000) {
            _loading = false;
            stopSpin();
        }
        _spin = (_spin + 1) % 12;
        WatchUi.requestUpdate();
    }

    function flip(step as Number) as Boolean {
        var n = pageCount();
        _page = (_page + step + n) % n;
        UiStats.bump(UiStats.PAGE + pageBucket(_page));
        WatchUi.requestUpdate();
        return true;
    }

    //! Buka detail provider slot kiri (0) / kanan (1).
    function openSlot(slot as Number) as Void {
        setPage(1 + Slots.indexOfSlot(_snap, slot));
    }

    function setPage(page as Number) as Void {
        if (page >= 0 && page < pageCount()) {
            // Dibuka lewat "Open": onShow belum jalan (_autoDone false) dan akan menghitung halaman ini
            // sendiri, jadi jangan dihitung dua kali.
            if (page != _page && _autoDone) {
                UiStats.bump(UiStats.PAGE + pageBucket(page));
            }
            _page = page;
            WatchUi.requestUpdate();
        }
    }

    //! Dipanggil saat user menekan aksi "Open" di notifikasi: langsung buka halaman detail
    //! provider terkait (cocokkan instanceId atau fallback kode family c/g). Didaftarkan di T3GaugeApp.getInitialView().
    function onNotifMessage(message as Notifications.NotificationMessage) as Void {
        if (message.type == Notifications.NOTIFICATION_MESSAGE_TYPE_SELECTED) {
            var key = (message.data instanceof String) ? message.data : message.action;
            if (key instanceof String) {
                UiStats.bump(UiStats.OPEN);
                var k = key as String;
                var all = Slots.list(_snap);
                for (var i = 0; i < all.size(); i++) {
                    if (k.equals(Slots.idOf(all[i]))) {
                        setPage(1 + i);
                        return;
                    }
                }
                for (var i = 0; i < all.size(); i++) {
                    if (k.equals(Slots.familyOf(all[i]))) {
                        setPage(1 + i);
                        return;
                    }
                }
            }
        }
    }

    function onUpdate(dc as Graphics.Dc) as Void {
        dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_BLACK);
        dc.clear();
        if (dc has :setAntiAlias) {
            dc.setAntiAlias(true);
        }
        var snap = _snap;
        var err = _err;

        if (snap == null) {
            drawEmpty(dc, err);
            return;
        }
        if (_page == 0) {
            drawMain(dc, snap);
            drawFooter(dc, snap, err, null);
        } else {
            var all = Slots.list(snap);
            var idx = _page - 1;
            var prov = (idx >= 0 && idx < all.size()) ? all[idx] : null;
            drawDetail(dc, snap, prov);
            drawFooter(dc, snap, err, prov);
        }
        pageDots(dc);
    }

    // ---------- halaman 1: ringkasan ----------

    private function drawMain(dc as Graphics.Dc, snap as Dictionary) as Void {
        var pair = Slots.resolvePair(snap);
        var p0 = pair[0];
        var p1 = pair[1];
        var same = Slots.sameFamily(p0, p1);
        column(dc, 105, p0, Store.isProviderStale(snap, p0), _logosBig[p0 != null ? Slots.familyIdx(p0) : 0], same);
        column(dc, 285, p1, Store.isProviderStale(snap, p1), _logosBig[p1 != null ? Slots.familyIdx(p1) : 1], same);
    }

    //! Satu provider: gauge + "5h 58% left" + "↻ 2h14m" + "7d 37%" (semua angka = sisa).
    //! Saat dua slot satu keluarga, tampilkan tag 4 huruf di atas gauge supaya kiri & kanan jelas.
    private function column(dc as Graphics.Dc, x as Number, prov as Dictionary?, stale as Boolean,
            logo as WatchUi.BitmapResource, showTag as Boolean) as Void {
        if (showTag && prov != null) {
            dc.setColor(stale ? Store.COLOR_LABEL : Store.COLOR_TEXT2, Graphics.COLOR_TRANSPARENT);
            dc.drawText(x, 54, _footFont, Slots.tag4(prov), Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);
        }
        var s = Store.window(prov, "s");
        var w = Store.window(prov, "w");
        var ps = Store.pct(s);
        var pw = Store.pct(w);
        // Perkiraan setelah reset (Store.isEst) digambar redup seperti data lama.
        // Mingguan habis: 5 jam nggak bisa dipakai, jadi cincinnya abu dan mingguan naik ke baris besar.
        var week = Store.weekRules(prov);
        var dimS = stale || Store.isEst(s);
        var dimW = stale || Store.isEst(w);
        if (week && ps < 0) {
            // Akun yang cuma punya limit mingguan: satu cincin, tanpa cincin 5 jam kosong.
            ring(dc, x, GY, 72, 16, pw, dimW, false);
            dc.drawBitmap(x - logo.getWidth() / 2, GY - logo.getHeight() / 2, logo);
        } else {
            gauge(dc, x, GY, ps, pw, dimS, dimW, week, logo);
        }
        var pm = week ? pw : ps;
        labelled(dc, x, ROW_A, week ? "7d" : "5h", _lblFont, Store.pctText(week ? w : s), _bigFont,
            sessionColor(pm, week ? dimW : dimS), pm >= 0 ? "left" : "");

        var rs = week ? Fmt.weekResetText(w) : Fmt.resetText(s);
        if (rs.length() > 0) {
            var c = resetColor(pm, stale);
            var tw = dc.getTextWidthInPixels(rs, _numFont);
            var left = x - (16 + 5 + tw) / 2;
            resetIcon(dc, left + 7, ROW_B, c);
            dc.setColor(c, Graphics.COLOR_TRANSPARENT);
            dc.drawText(left + 21, ROW_B, _numFont, rs, Graphics.TEXT_JUSTIFY_LEFT | Graphics.TEXT_JUSTIFY_VCENTER);
        }

        if (week) {
            if (ps >= 0) {
                labelled(dc, x, ROW_C, "5h", _lblFont, Store.pctText(s), _numFont, Store.COLOR_LABEL, "");
            }
            return;
        }
        // Mingguan: kalau sudah >= 70% terpakai (sisa <= 30%, saat itulah dia penting) ikut kapan reset-nya
        // (ringkas 1 satuan supaya kasus terlebar "7d 30% · 59m" nggak terpotong lengkungan layar di y=319;
        // jam lengkap ada di hal detail).
        var wt = Store.pctText(w);
        if (pw >= 70) {
            var rw = Store.resetShort(w);
            if (rw.length() > 0) {
                wt += " · " + rw;
            }
        }
        labelled(dc, x, ROW_C, "7d", _lblFont, wt, _numFont, weekColor(pw, dimW), "");
    }

    // ---------- halaman 2..N: detail per provider ----------

    private function drawDetail(dc as Graphics.Dc, snap as Dictionary, prov as Dictionary?) as Void {
        var stale = Store.isProviderStale(snap, prov);

        // Judul: logo kecil + nama provider (displayName T3, mis. Claude / Gemini / Codex).
        var name = Slots.nameOf(prov);
        var logo = _logosSm[prov != null ? Slots.familyIdx(prov) : 3];
        var tw = dc.getTextWidthInPixels(name, _titleFont);
        var lw = logo.getWidth();
        var left = 195 - (lw + 8 + tw) / 2;
        dc.drawBitmap(left, 46 - logo.getHeight() / 2, logo);
        dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_TRANSPARENT);
        dc.drawText(left + lw + 8, 46, _titleFont, name, Graphics.TEXT_JUSTIFY_LEFT | Graphics.TEXT_JUSTIFY_VCENTER);

        if (prov == null) {
            dc.setColor(Store.COLOR_TEXT2, Graphics.COLOR_TRANSPARENT);
            dc.drawText(195, 170, _numFont, "No data", Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);
            return;
        }
        var s = Store.window(prov, "s");
        var week = Store.weekRules(prov);
        var note = extra(prov);
        var top = note.size() > 0 ? 95 : 108;
        if (week && Store.pct(s) < 0) {
            windowBlock(dc, 150, "7d", Store.window(prov, "w"), stale, false);
        } else {
            windowBlock(dc, top, "5h", s, stale, week);
            windowBlock(dc, top + 101, "7d", Store.window(prov, "w"), stale, false);
        }
        if (note.size() > 0) {
            // Bagian yang dicari (jumlah credit, atau persennya) putih, keterangannya abu.
            var w0 = dc.getTextWidthInPixels(note[0], _lblFont);
            var nx = 195 - (w0 + dc.getTextWidthInPixels(note[1], _lblFont)) / 2;
            var vc = Graphics.TEXT_JUSTIFY_LEFT | Graphics.TEXT_JUSTIFY_VCENTER;
            var credit = prov.get("r") instanceof Number && (prov.get("r") as Number) > 0;
            dc.setColor(credit ? Graphics.COLOR_WHITE : Store.COLOR_TEXT2, Graphics.COLOR_TRANSPARENT);
            dc.drawText(nx, 297, _lblFont, note[0], vc);
            dc.setColor(credit ? Store.COLOR_TEXT2 : Graphics.COLOR_WHITE, Graphics.COLOR_TRANSPARENT);
            dc.drawText(nx + w0, 297, _lblFont, note[1], vc);
        }
    }

    //! Satu baris tambahan halaman detail, cuma kalau ada isinya: reset credit Claude, atau kuota model Claude/GPT yang
    //! dipakai lewat Antigravity.
    private function extra(prov as Dictionary) as Array<String> {
        var r = prov.get("r");
        if (r instanceof Number && (r as Number) > 0) {
            var n = r as Number;
            var x = prov.get("x");
            return [n.format("%d") + (n == 1 ? " reset credit" : " reset credits"),
                (x instanceof Number && (x as Number) > 0) ? " · until " + Fmt.dateText(x as Number) : ""] as Array<String>;
        }
        var o = prov.get("o");
        if (o instanceof Array && o.size() >= 2) {
            var a = (o[0] instanceof Number) ? o[0] as Number : -1;
            var b = (o[1] instanceof Number) ? o[1] as Number : -1;
            if (a > 0 || b > 0) {
                return ["Claude/GPT ", "5h " + Store.leftText(a) + " · 7d " + Store.leftText(b)] as Array<String>;
            }
        }
        return [] as Array<String>;
    }

    //! Satu window di halaman detail: "5h" + sisa besar, bar sisa, lalu jam reset (kiri) dan hitung mundurnya (kanan).
    //! blocked = sesi 5 jam yang nggak bisa dipakai karena mingguannya habis (abu + keterangan).
    private function windowBlock(dc as Graphics.Dc, y as Number, label as String, w as Array?, dataStale as Boolean,
            blocked as Boolean) as Void {
        var p = Store.pct(w);
        var stale = dataStale || Store.isEst(w);
        var vc = Graphics.TEXT_JUSTIFY_VCENTER;
        var base = y + Graphics.getFontAscent(_valFont) / 2 - 1;
        drawBase(dc, drawBase(dc, DX1, base, _titleFont, label, Graphics.COLOR_WHITE) + 7, base, _numFont, "left", Store.COLOR_TEXT2);
        var vt = Store.pctText(w);
        drawBase(dc, DX2 - dc.getTextWidthInPixels(vt, _valFont), base, _valFont, vt, blocked ? Store.COLOR_LABEL : sessionColor(p, stale));

        var by = y + 31;
        dc.setColor(Store.trackColor(p, stale), Graphics.COLOR_TRANSPARENT);
        dc.fillRoundedRectangle(DX1, by - 5, DX2 - DX1, 10, 5);
        var l = Store.leftOf(p);
        if (l > 0) {
            var fill = ((DX2 - DX1) * l) / 100;
            dc.setColor(Store.fillColor(p, stale, blocked), Graphics.COLOR_TRANSPARENT);
            dc.fillRoundedRectangle(DX1, by - 5, fill < 10 ? 10 : fill, 10, 5);
        }

        var ly = y + 55;
        if (blocked || Store.isReset(w)) {
            dc.setColor(Store.COLOR_TEXT2, Graphics.COLOR_TRANSPARENT);
            dc.drawText(DX1, ly, _numFont, blocked ? "Paused by 7d limit" : "Reset, not checked yet", Graphics.TEXT_JUSTIFY_LEFT | vc);
            return;
        }
        var at = Store.resetAt(w);
        var now = Fmt.now();
        if (at > now) {
            // Jam reset pasti benar walau datanya lama, jadi nggak pernah diredupkan.
            resetIcon(dc, DX1 + 8, ly, Store.COLOR_TEXT2);
            dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_TRANSPARENT);
            dc.drawText(DX1 + 22, ly, _numFont, Fmt.whenText(at), Graphics.TEXT_JUSTIFY_LEFT | vc);
            dc.setColor(Store.COLOR_TEXT2, Graphics.COLOR_TRANSPARENT);
            dc.drawText(DX2, ly, _numFont, "in " + Alerts.shortDuration(at - now), Graphics.TEXT_JUSTIFY_RIGHT | vc);
        }
    }

    // ---------- layar kosong ----------

    //! Belum ada data: cincin kosong + logo; spinner, atau ikon + kata singkat kalau error.
    //! Busur dekat tombol START = petunjuk "tekan START untuk ambil data" (juga saat error, untuk retry).
    private function drawEmpty(dc as Graphics.Dc, err as Number?) as Void {
        gauge(dc, 105, GY, -1, -1, false, false, false, _logosBig[0]);
        gauge(dc, 285, GY, -1, -1, false, false, false, _logosBig[1]);
        if (_loading) {
            spinner(dc, 195, ROW_B);
            return;
        }
        if (err != null) {
            iconText(dc, 195, ROW_B, err, Store.errorText(err), Graphics.COLOR_WHITE);
        }
        startHint(dc);
    }

    //! Busur di tepi layar dekat tombol START: petunjuk "tekan START untuk ambil data / coba lagi".
    private function startHint(dc as Graphics.Dc) as Void {
        dc.setColor(Store.COLOR_TEXT2, Graphics.COLOR_TRANSPARENT);
        dc.setPenWidth(4);
        dc.drawArc(195, 195, 188, Graphics.ARC_CLOCKWISE, 40, 20);
        dc.setPenWidth(1);
    }

    // ---------- komponen ----------

    //! Gauge konsentris: cincin luar (tebal) = sesi 5 jam, dalam = mingguan, logo di tengah.
    //! ps/pw = persen terpakai; panjang busur = sisa.
    //! Cincin dalam dipertebal (10 -> 13 px) karena di jam asli susah dibaca.
    private function gauge(dc as Graphics.Dc, x as Number, y as Number, ps as Number, pw as Number,
            dimS as Boolean, dimW as Boolean, blocked as Boolean, logo as WatchUi.BitmapResource) as Void {
        ring(dc, x, y, 72, 16, ps, dimS, blocked);
        ring(dc, x, y, 50, 13, pw, dimW, false);
        dc.drawBitmap(x - logo.getWidth() / 2, y - logo.getHeight() / 2, logo);
    }

    //! Jalur gelap penuh (merah redup kalau kuota habis) + busur SISA searah jarum jam dari jam 12, jadi
    //! cincin mengosong seperti baterai. Ujungnya bulat supaya sisa 1% tetap kelihatan sebagai titik (di
    //! jam asli busur 1% tadinya terlihat seperti cincin mati). p = persen terpakai; -1 = jalur saja.
    private function ring(dc as Graphics.Dc, x as Number, y as Number, r as Number, w as Number, p as Number, stale as Boolean,
            blocked as Boolean) as Void {
        dc.setPenWidth(w);
        dc.setColor(Store.trackColor(p, stale), Graphics.COLOR_TRANSPARENT);
        dc.drawCircle(x, y, r);
        var l = Store.leftOf(p);
        if (l > 0) {
            dc.setColor(Store.fillColor(p, stale, blocked), Graphics.COLOR_TRANSPARENT);
            if (l >= 100) {
                dc.drawCircle(x, y, r);
            } else {
                var end = 90 - (l * 360) / 100;
                dc.drawArc(x, y, r, Graphics.ARC_CLOCKWISE, 90, end < 0 ? end + 360 : end);
                dc.setPenWidth(1);
                var cap = (w - 1) / 2;
                dc.fillCircle(x, y - r, cap);
                var rad = Math.toRadians(end);
                dc.fillCircle(x + (r * Math.cos(rad)).toNumber(), y - (r * Math.sin(rad)).toNumber(), cap);
            }
        }
        dc.setPenWidth(1);
    }

    //! Label abu-abu + nilai (+ akhiran abu-abu opsional), rata baseline, bersama di tengah x: "5h 58% left".
    private function labelled(dc as Graphics.Dc, x as Number, y as Number, label as String, lf as Graphics.FontType,
            value as String, vf as Graphics.FontType, color as Number, suffix as String) as Void {
        var gap = 5;
        var wl = dc.getTextWidthInPixels(label, lf);
        var wv = dc.getTextWidthInPixels(value, vf);
        var ws = suffix.length() > 0 ? gap + dc.getTextWidthInPixels(suffix, lf) : 0;
        var cx = x - (wl + gap + wv + ws) / 2;
        var base = y + Graphics.getFontAscent(vf) / 2 - 1;
        cx = drawBase(dc, cx, base, lf, label, Store.COLOR_TEXT2) + gap;
        cx = drawBase(dc, cx, base, vf, value, color);
        if (ws > 0) {
            drawBase(dc, cx + gap, base, lf, suffix, Store.COLOR_TEXT2);
        }
    }

    private function drawBase(dc as Graphics.Dc, x as Number, base as Number, font as Graphics.FontType, s as String, color as Number) as Number {
        dc.setColor(color, Graphics.COLOR_TRANSPARENT);
        dc.drawText(x, base - Graphics.getFontAscent(font), font, s, Graphics.TEXT_JUSTIFY_LEFT);
        return x + dc.getTextWidthInPixels(s, font);
    }

    private function sessionColor(p as Number, stale as Boolean) as Number {
        if (p < 0) {
            return Store.COLOR_LABEL;
        }
        if (p >= 70) {
            return Store.levelColor(p, stale);
        }
        return stale ? Store.COLOR_TEXT2 : Graphics.COLOR_WHITE;
    }

    //! Mingguan di halaman 1: abu-abu terang selagi < 70% terpakai (sisa > 30%; tetap terbaca di jam asli),
    //! berwarna level kalau sisa <= 30%.
    private function weekColor(p as Number, stale as Boolean) as Number {
        if (p >= 70) {
            return Store.levelColor(p, stale);
        }
        return p < 0 ? Store.COLOR_LABEL : Store.COLOR_TEXT2;
    }

    private function resetColor(p as Number, stale as Boolean) as Number {
        return p >= 70 ? Store.levelColor(p, stale) : Store.COLOR_TEXT2;
    }

    //! Footer: spinner saat loading; error = ikon + kata singkat + umur; data lama = jam + sebab + umur.
    //! Halaman detail (detailProv != null) selalu menunjukkan kapan T3 terakhir mengecek provider itu.
    private function drawFooter(dc as Graphics.Dc, snap as Dictionary, err as Number?, detailProv as Dictionary?) as Void {
        if (_loading) {
            spinner(dc, 195, ROW_FOOT);
            return;
        }
        if (err != null) {
            // 404 saat data lama masih tampil: endpoint kosong, bukan "nggak ada data" di jam.
            var text = (err == 404) ? "No update" : Store.errorText(err);
            var ageAll = Store.ageSec(snap);
            var ago = ageAll >= 60 ? Store.shortDuration(ageAll) + " ago" : "";
            iconText(dc, 195, ROW_FOOT, err, ago.length() > 0 ? text + " · " + ago : text, Graphics.COLOR_WHITE);
            startHint(dc);
            return;
        }
        var age = -1;
        var stale = false;
        if (detailProv != null) {
            age = Store.providerAgeSec(snap, detailProv);
            stale = Store.isProviderStale(snap, detailProv);
        } else if (_page == 0) {
            age = staleAge(snap);
            stale = age >= 0;
        }
        if (age < 0) {
            return;
        }
        var why = stale ? Fmt.staleReason(snap) : "";
        var agoText = (why.length() > 0 && age >= 60) ? Store.shortDuration(age) + " ago" : Fmt.agoText(age);
        var t = (why.length() > 0 ? why + " · " : (detailProv != null && !stale ? "Checked " : "")) + agoText;
        var tw = dc.getTextWidthInPixels(t, _footFont);
        var left = 195 - (14 + 6 + tw) / 2;
        // Umur data lama harus langsung kelihatan: amber, sama dengan "45M AGO" di watch face.
        var c = stale ? Store.COLOR_WARN : Store.COLOR_TEXT2;
        Store.drawClockIcon(dc, left + 7, ROW_FOOT, c);
        dc.setColor(c, Graphics.COLOR_TRANSPARENT);
        dc.drawText(left + 20, ROW_FOOT, _footFont, t, Graphics.TEXT_JUSTIFY_LEFT | Graphics.TEXT_JUSTIFY_VCENTER);
    }

    //! Umur provider lama di halaman 1 (di antara 2 slot terpilih, yang paling tua), -1 kalau semuanya segar.
    private function staleAge(snap as Dictionary) as Number {
        var pair = Slots.resolvePair(snap);
        var age = -1;
        for (var i = 0; i < 2; i++) {
            var p = pair[i];
            if (p != null && Store.isProviderStale(snap, p)) {
                var a = Store.providerAgeSec(snap, p);
                if (a > age) {
                    age = a;
                }
            }
        }
        return age;
    }

    //! Ikon error + teks pendek, berdua di tengah x.
    private function iconText(dc as Graphics.Dc, x as Number, y as Number, err as Number, text as String, color as Number) as Void {
        var tw = dc.getTextWidthInPixels(text, _footFont);
        var left = x - (tw + 30) / 2;
        Fmt.drawErrorIcon(dc, left + 11, y, err, color);
        dc.setColor(color, Graphics.COLOR_TRANSPARENT);
        dc.drawText(left + 30, y, _footFont, text, Graphics.TEXT_JUSTIFY_LEFT | Graphics.TEXT_JUSTIFY_VCENTER);
    }

    //! Busur 270 derajat yang berputar: tanda sedang mengambil data, tanpa teks.
    private function spinner(dc as Graphics.Dc, x as Number, y as Number) as Void {
        var start = 90 - _spin * 30;
        if (start < 0) {
            start += 360;
        }
        var end = start - 270;
        dc.setColor(Store.COLOR_TEXT2, Graphics.COLOR_TRANSPARENT);
        dc.setPenWidth(3);
        dc.drawArc(x, y, 9, Graphics.ARC_CLOCKWISE, start, end < 0 ? end + 360 : end);
        dc.setPenWidth(1);
    }

    private function pageDots(dc as Graphics.Dc) as Void {
        var n = pageCount();
        if (n < 2) {
            return;
        }
        var step = n > 6 ? 11 : 14;
        var x0 = 195 - ((n - 1) * step) / 2;
        for (var i = 0; i < n; i++) {
            dc.setColor(i == _page ? Graphics.COLOR_WHITE : Store.COLOR_DIVIDER, Graphics.COLOR_TRANSPARENT);
            dc.fillCircle(x0 + i * step, ROW_DOTS, 3);
        }
    }

    private function resetIcon(dc as Graphics.Dc, cx as Number, cy as Number, color as Number) as Void {
        dc.setColor(color, Graphics.COLOR_TRANSPARENT);
        dc.setPenWidth(2);
        dc.drawArc(cx, cy, 7, Graphics.ARC_CLOCKWISE, 60, 120);
        dc.setPenWidth(1);
        dc.fillPolygon([[cx + 1, cy - 10], [cx + 7, cy - 7], [cx + 1, cy - 3]]);
    }
}

class T3GaugeDelegate extends WatchUi.BehaviorDelegate {
    private var _view as T3GaugeView;

    function initialize(view as T3GaugeView) {
        BehaviorDelegate.initialize();
        _view = view;
    }

    //! START: ambil data baru (perilaku ini sudah dites di jam asli, jangan diubah).
    function onSelect() as Boolean {
        UiStats.bump(UiStats.START);
        _view.refresh();
        return true;
    }

    function onNextPage() as Boolean {
        return _view.flip(1);
    }

    function onPreviousPage() as Boolean {
        return _view.flip(-1);
    }

    //! Tahan UP (perilaku "menu" di Forerunner): setelan notifikasi.
    function onMenu() as Boolean {
        SettingsMenu.open();
        return true;
    }
}
