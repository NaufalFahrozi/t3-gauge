import Toybox.Graphics;
import Toybox.Lang;
import Toybox.Math;
import Toybox.System;
import Toybox.Time;
import Toybox.Time.Gregorian;
import Toybox.Timer;
import Toybox.WatchUi;

//! Watch face "Cermin" (docs/desain-watchface.md, bagian "Desain tampilan"). Koordinat yang nggak
//! tertulis di spec diambil dari docs/media/watchface-chrono-mockup.html (dialBase, subdial, barsMeter,
//! topBlock, bottomBlock, _bar/handsH3, AOD2). Sudut "desain": 0 = jam 12, searah jarum jam.
//!
//! Data: face-shared/FaceData.mc (kuota dari complication privat app T3 Gauge, HR + baterai dari
//! complication bawaan Garmin, data contoh build --sample).
//!
//! Detik menyapu halus: selama layar aktif, Timer 50 ms (minimum Connect IQ) menggambar 20 frame per detik.
//! Ujung jarum bergerak ~58 px per detik, jadi tiap frame bergeser <= 1 px. Supaya satu frame ringan, semua yang di
//! bawah jarum digambar ke buffer (_buf, di graphics pool, bukan heap app). Tick dan angka jam digambar sekali seumur
//! buffer; sesudahnya dial dibagi empat bagian (blok atas, blok bawah, dua subdial) dan cuma bagian yang isinya berubah
//! yang digambar ulang, satu bagian per frame, supaya bangun nggak pernah menunggu semuanya sekaligus.
class T3FaceView extends WatchUi.WatchFace {
    const C = 195;
    const SX = [106, 284];  // pusat subdial kiri / kanan (y = C)

    // Palet (spec "Palet").
    const RH = 0xF2F2EE;    // rhodium
    const TC = 0xD97757;    // terakota
    const HC = 0xA8ACB2;    // jarum subdial
    const LV = [0x2EA066, 0xE5A23D, 0xE5484D];   // level ok / warn / crit
    const DIM = [0x1D6642, 0x8C6120, 0xA83236];  // level redup (basi / perkiraan)
    const DA = [0x1F6B45, 0x7F5A22, 0x7E2A2D];   // busur always-on

    var _data as FaceData;
    var _log as FaceLog;
    var _awake as Boolean = true;
    var _unsure as Boolean = false;  // tampil saat layar belum menyala penuh; dicek lagi tiap gambar

    // Sudut jarum frame ini.
    var _hDeg as Float = 0.0;
    var _mDeg as Float = 0.0;
    // Awal dan akhir sapuan jarum menit selama menit ini (untuk cek jarum menimpa angka/logo/bar).
    var _m0 as Float = 0.0;
    var _m1 as Float = 0.0;

    const FRAME_MS = 50;
    const FREE_MS = 15000;
    var _sweep as Sweep;
    var _timer as Timer.Timer?;
    var _buf as Graphics.BufferedBitmap?;
    var _tick as Number? = null;   // waktu (detik dalam hari) isi dial terakhir dicek; null = harus dicek sekarang
    // Isi terakhir yang sudah diperiksa; selama sama, kuota dan tata letak nggak dihitung ulang tiap detik.
    var _min as Number = -1;
    var _pay as String?;
    var _bat as Number = -1;
    var _age as Number = 0;        // umur data tertua yang sedang tampil basi (detik)
    var _hr as Number?;
    var _key as String = "";       // kosong = _buf belum berisi tick
    // Isi tiap bagian (TOP, BOT, SUB, SUB + 1) yang seharusnya tampil dan yang sudah ada di _buf.
    enum { TOP, BOT, SUB }
    var _want as Array<Array?> = [null, null, null, null] as Array<Array?>;
    var _has as Array<String> = ["", "", "", ""] as Array<String>;
    var _need as Array<String> = ["", "", "", ""] as Array<String>;
    var _dirty as Boolean = true;  // mungkin ada bagian yang belum sama dengan _need

    // Ekor cahaya jarum detik: TRAIL ruas @ 4 derajat (= 8 detik) tepat di luar tick menit, memudar kuadratik ke
    // hitam. Saat layar bangun ekornya tumbuh dulu selama GROW_MS.
    const TRAIL = 12;
    const GROW_MS = 800;
    var _trail as Array<Number>;
    var _t0 as Number = 0;         // System.getTimer() saat bangun

    var _fDate as WatchUi.FontResource;
    var _fLbl as WatchUi.FontResource;
    var _fTag as WatchUi.FontResource;
    var _fQuota as WatchUi.FontResource;
    var _fQuota3 as WatchUi.FontResource;
    var _fTilde as WatchUi.FontResource;
    var _fHr as WatchUi.FontResource;
    var _fBatt as WatchUi.FontResource;
    var _fAod as WatchUi.FontResource;
    var _fAodHr as WatchUi.FontResource;
    var _logo as Array<WatchUi.BitmapResource?> = new [8] as Array<WatchUi.BitmapResource?>;

    function initialize() {
        WatchFace.initialize();
        _data = new FaceData();
        _log = new FaceLog("c", _data);
        _sweep = new Sweep();
        _trail = [] as Array<Number>;
        for (var i = 0; i < TRAIL; i++) {
            var k = 100 * (TRAIL - i) / TRAIL;
            _trail.add(Trk.fade(TC, k * k / 100));
        }
        // Roboto Condensed Medium bitmap (fr165 cuma punya vektor Bold/Regular): 15 px hari+tanggal, 12 px label, 13 px tag subdial.
        _fDate = WatchUi.loadResource(Rez.Fonts.Date) as WatchUi.FontResource;
        _fLbl = WatchUi.loadResource(Rez.Fonts.Label) as WatchUi.FontResource;
        _fTag = WatchUi.loadResource(Rez.Fonts.Tag) as WatchUi.FontResource;
        _fQuota = WatchUi.loadResource(Rez.Fonts.Quota) as WatchUi.FontResource;
        _fQuota3 = WatchUi.loadResource(Rez.Fonts.Quota3) as WatchUi.FontResource;
        _fTilde = WatchUi.loadResource(Rez.Fonts.Tilde) as WatchUi.FontResource;
        _fHr = WatchUi.loadResource(Rez.Fonts.Hr) as WatchUi.FontResource;
        _fBatt = WatchUi.loadResource(Rez.Fonts.Batt) as WatchUi.FontResource;
        _fAod = WatchUi.loadResource(Rez.Fonts.Aod) as WatchUi.FontResource;
        _fAodHr = WatchUi.loadResource(Rez.Fonts.AodHr) as WatchUi.FontResource;
    }

    //! Gambar jadi dari caliber/tools/make-dial.py, dimuat saat pertama dipakai.
    enum { SUB_BASE, SUB_NONE, SUB_SPENT, ECG, WAIT = 9 }
    var _pic as Array<WatchUi.BitmapResource?> = new [12] as Array<WatchUi.BitmapResource?>;
    function pic(i as Number) as WatchUi.BitmapResource {
        if (_pic[i] == null) {
            _pic[i] = WatchUi.loadResource([Rez.Drawables.Sub, Rez.Drawables.SubNone, Rez.Drawables.SubSpent, Rez.Drawables.Ecg1, Rez.Drawables.Ecg2,
                Rez.Drawables.Ecg3, Rez.Drawables.Ecg1Dim, Rez.Drawables.Ecg2Dim, Rez.Drawables.Ecg3Dim,
                Rez.Drawables.Wait1, Rez.Drawables.Wait2, Rez.Drawables.Wait3][i]) as WatchUi.BitmapResource;
        }
        return _pic[i] as WatchUi.BitmapResource;
    }

    //! Logo dimuat saat pertama dipakai: biasanya cuma dua keluarga provider yang tampil.
    function logo(i as Number) as WatchUi.BitmapResource {
        if (_logo[i] == null) {
            _logo[i] = WatchUi.loadResource([
                Rez.Drawables.LogoClaude,
                Rez.Drawables.LogoClaudeDim,
                Rez.Drawables.LogoGemini,
                Rez.Drawables.LogoGeminiDim,
                Rez.Drawables.LogoCodex,
                Rez.Drawables.LogoCodexDim,
                Rez.Drawables.LogoOther,
                Rez.Drawables.LogoOtherDim
            ][i]) as WatchUi.BitmapResource;
        }
        return _logo[i] as WatchUi.BitmapResource;
    }

    // ---------------------------------------------------------------- data (complication)

    function onShow() as Void {
        _data.show();
        _log.show();
        _tick = null;
        _t0 = System.getTimer();
        // Balik dari glance/app bisa terjadi tanpa onExitSleep, dan bisa juga saat layarnya sudah redup.
        if (Sample.CLOCK < 0 && System has :getDisplayMode) {
            _awake = displayOn();
            _unsure = !_awake;
            if (_awake) {
                _log.wake();
            }
        }
    }

    function onHide() as Void {
        stopSweep();
        _log.sleep();
    }

    //! Dipanggil T3FaceApp.onStop: watch face diganti atau dimatikan dengan wajar.
    function stop() as Void {
        _log.stop();
    }

    function openApp() as Boolean {
        return _data.openApp();
    }

    function onExitSleep() as Void {
        _awake = true;
        _unsure = false;
        _tick = null;
        _t0 = System.getTimer();
        _log.wake();
        _data.findQuota();
        startSweep();
        WatchUi.requestUpdate();
    }

    function displayOn() as Boolean {
        return Sample.CLOCK < 0 && System has :getDisplayMode && System.getDisplayMode() == System.DISPLAY_MODE_HIGH_POWER;
    }

    //! Cuma dipanggil dari onExitSleep. Timer.start() di mode hemat daya membuat watch face crash dan nggak bisa
    //! ditangkap try; di FR165 asli itu terjadi di onShow walaupun getDisplayMode() sudah HIGH_POWER. onExitSleep
    //! satu-satunya tempat yang dijamin docs (WatchUi/WatchFace). Muncul tanpa onExitSleep (balik dari glance/app):
    //! onUpdate yang meminta frame berikutnya sendiri, paling lama FREE_MS supaya nggak pernah menguras baterai.
    function startSweep() as Void {
        if (_timer != null || Sample.CLOCK >= 0 || buffer() == null) {
            return;
        }
        var t = new Timer.Timer();
        t.start(method(:onFrame), FRAME_MS, true);
        _timer = t;
    }

    function stopSweep() as Void {
        if (_timer != null) {
            (_timer as Timer.Timer).stop();
            _timer = null;
        }
    }

    function onFrame() as Void {
        WatchUi.requestUpdate();
    }

    //! Buffer dial seukuran layar, atau null kalau graphics pool penuh (dial digambar langsung, detik per detik).
    function buffer() as Graphics.BufferedBitmap? {
        if (_buf == null) {
            try {
                _buf = Graphics.createBufferedBitmap({:width => 2 * C, :height => 2 * C}).get() as Graphics.BufferedBitmap?;
                _key = "";
                _tick = null;
            } catch (e) {
            }
        }
        return _buf;
    }

    function onEnterSleep() as Void {
        _awake = false;
        _unsure = false;
        stopSweep();
        _log.sleep();
        WatchUi.requestUpdate();
    }

    // ---------------------------------------------------------------- gambar

    function onUpdate(dc as Graphics.Dc) as Void {
        var began = System.getTimer();
        if (_unsure && displayOn()) {
            _awake = true;
            _unsure = false;
            _log.wake();
        }
        var clock = System.getClockTime();
        var h = clock.hour;
        var m = clock.min;
        var s = clock.sec;
        // Detik pecahan; -1 = tanpa jarum detik. Dipanggil juga saat tidur supaya fasenya tetap cocok.
        var f = _sweep.at(s, began) / 1000.0;
        if (Sample.CLOCK >= 0) {
            h = Sample.CLOCK / 100;
            m = Sample.CLOCK % 100;
            s = Sample.SEC;
            f = s.toFloat();
        }
        // Jarum menit ikut merayap; di always-on (sekali per menit) tepat di menitnya.
        var mf = Sweep.minute(m, s, _awake ? f : -1.0);
        _hDeg = Geo.hourDeg(h, mf);
        _mDeg = Geo.minDeg(mf);
        _m0 = Geo.minDeg(m);
        _m1 = _m0 + 6.0;

        if (!_awake && System.getDeviceSettings().requiresBurnInProtection) {
            clear(dc);
            drawAod(dc, m);
            _log.aod(System.getTimer() - began);
            return;
        }

        var buf = buffer();
        if (buf == null) {
            clear(dc);
            check(h * 60 + m);
            drawDial(dc);
            for (var i = 0; i < 4; i++) {
                drawPart(dc, i);
            }
        } else {
            // Isi dial cuma dicek sekali per detik; frame lain tinggal menyalin buffer.
            var tick = (h * 60 + m) * 60 + s;
            if (_tick == null || tick != _tick) {
                _tick = tick;
                check(h * 60 + m);
            }
            paint(buf);
            dc.drawBitmap(0, 0, buf);
            if (dc has :setAntiAlias) {
                dc.setAntiAlias(true);
            }
        }
        if (Look.PULSE) {
            drawPulse(dc);
        }
        drawHands(dc, _awake ? f : -1.0);
        _log.frame(System.getTimer() - began, _age);
        if (_timer == null && buf != null && _awake && began - _t0 < FREE_MS && displayOn()) {
            WatchUi.requestUpdate();
        }
    }

    function clear(dc as Graphics.Dc) as Void {
        if (dc has :setAntiAlias) {
            dc.setAntiAlias(true);
        }
        dc.setColor(Graphics.COLOR_BLACK, Graphics.COLOR_BLACK);
        dc.clear();
    }

    //! Hitung isi dial yang seharusnya tampil. Dipanggil tiap detik, jadi kuota dan tata letak (yang mahal) cuma dihitung
    //! saat menit, payload, atau baterai berubah.
    function check(min as Number) as Void {
        var vit = _data.vitals();
        var hr = vit[0];
        var batt = vit[1];
        var pay = _data.rawPayload();
        if (min != _min || batt != _bat || _key.length() == 0 || !(pay == null ? _pay == null : pay.equals(_pay))) {
            _min = min;
            _bat = batt;
            _pay = pay;
            _hr = hr;
            var nowM = Time.now();
            var info = Gregorian.info(nowM, Time.FORMAT_SHORT);
            var q = _data.quota(nowM.value());
            var fam = _data.families();
            var tg = _data.tags();
            var same = fam[0] == fam[1];
            _age = q[8];
            want(TOP, [FaceText.dow(info.day_of_week as Number), (info.day as Number).format("%d"), hr, minuteHits(C, 103, 121, 38)]);
            want(BOT, [batt, _age > 0 ? FaceText.age(_age) : null, minuteHits(C, 276, 288, 40)]);
            for (var i = 0; i < 2; i++) {
                var o = i * Dial.N;
                want(SUB + i, [q[o], q[o + 1] == 1, q[o + 2], q[o + 3] == 1, fam[i] * 2, tg[i], same, marks(SX[i], same)]);
            }
        } else if (hr != _hr) {
            _hr = hr;
            var w = _want[TOP] as Array;
            want(TOP, [w[0], w[1], hr, w[3]]);
        }
    }

    function want(i as Number, v as Array) as Void {
        _want[i] = v;
        _need[i] = v.toString();
        _dirty = true;
    }

    //! Perbarui buffer: satu bagian per frame selama jarum detik berjalan (bagian berikutnya menyusul 50 ms kemudian),
    //! selain itu semuanya sekaligus.
    function paint(buf as Graphics.BufferedBitmap) as Void {
        var fresh = _key.length() == 0;
        if (!fresh && !_dirty) {
            return;
        }
        for (var i = 0; i < 4; i++) {
            if (fresh || !_need[i].equals(_has[i])) {
                var bd = buf.getDc();
                if (fresh) {
                    clear(bd);
                    drawDial(bd);
                    _key = "ok";
                    _has = ["", "", "", ""] as Array<String>;
                    fresh = false;
                } else {
                    wipe(bd, i);
                }
                drawPart(bd, i);
                _has[i] = _need[i];
                if (_timer != null) {
                    return;
                }
            }
        }
        _dirty = false;
    }

    //! Hapus satu bagian (subdial menghapus dirinya sendiri). Keempatnya nggak bersinggungan satu sama lain maupun dengan tick.
    function wipe(dc as Graphics.Dc, i as Number) as Void {
        if (dc has :setAntiAlias) {
            dc.setAntiAlias(true);
        }
        dc.setColor(Graphics.COLOR_BLACK, Graphics.COLOR_BLACK);
        if (i == TOP) {
            dc.fillRectangle(C - 80, 48, 160, 76);
        } else if (i == BOT) {
            dc.fillRectangle(C - 50, 275, 100, 60);
        }
    }

    function drawPart(dc as Graphics.Dc, i as Number) as Void {
        var w = _want[i] as Array;
        if (i == TOP) {
            drawTop(dc, w[0] as String, w[1] as String, w[2] as Number?, w[3] as Boolean);
        } else if (i == BOT) {
            drawBottom(dc, w[0] as Number, w[1] as String?, w[2] as Boolean);
        } else {
            drawSub(dc, SX[i - SUB], w[0] as Number, w[1] as Boolean, w[2] as Number, w[3] as Boolean, w[4] as Number, w[5] as String,
                w[6] as Boolean, w[7] as Number);
        }
    }

    //! Tick, angka jam, dan cincin tepi: satu gambar yang dirender di ukuran aslinya (caliber/tools/make-dial.py), cuma
    //! dimuat sebentar untuk mengisi buffer.
    function drawDial(dc as Graphics.Dc) as Void {
        dc.drawBitmap(0, 0, WatchUi.loadResource(Look.STEEL ? Rez.Drawables.DialSteel : Rez.Drawables.Dial) as WatchUi.BitmapResource);
    }

    //! Subdial kuota 5 jam. v = sisa 0..100 atau -1 (nggak ada data), week = sisa mingguan,
    //! ico = indeks logo() (0 Claude, 2 Gemini, 4 Codex, 6 Other). useTag = true saat dua slot satu
    //! keluarga: logo kembar diganti tag 4 huruf di register subdial (keputusan juri 3/3 Opt A). mark = marks().
    function drawSub(dc as Graphics.Dc, cx as Number, v as Number, est as Boolean, week as Number,
            stale as Boolean, ico as Number, tag as String, useTag as Boolean, mark as Number) as Void {
        var cy = C;
        var r = 60;
        var none = v < 0;
        var lv = none ? 0 : Dial.level(v);
        var dim = stale || est;

        // Piringan, skala, dan jalur busur sudah jadi satu gambar; kotaknya sekaligus menghapus isi lama.
        dc.drawBitmap(cx - 63, cy - 63, pic(none ? SUB_NONE : (v <= 0 ? SUB_SPENT : SUB_BASE)));
        if (v > 0) {
            arc(dc, cx, cy, r - 5, 0, v, dim ? DIM[lv] : LV[lv], 3);
        }

        // Angka pindah ke atas hub (dan logo/tag ke bawah) kalau jarum jam/menit menimpa kotak angka.
        var swap = (mark & 1) != 0;
        var markHit = (mark & 2) != 0;
        var numY = swap ? cy - 14 : cy + 43;
        if (useTag) {
            // Tag 4 huruf register subdial (Roboto Condensed Medium 13 px, cap ~10 px, kecerahan ~180).
            // Saat swap, baseline cy+35 -> tepi atas cy+25, menjaga celah >= 7 px dari titik merah cy+14.
            var tagY = swap ? cy + 35 : cy - 23;
            if (!(swap && markHit)) {
                word(dc, cx, tagY, _fTag, 1, [tag], [(none || stale || markHit) ? 0x5E6268 : 0xB4B8BE]);
            }
        } else {
            var logoY = swap ? cy + 22 : cy - 37;
            // Logo yang sudah pindah ke bawah dan masih tertimpa jarum disembunyikan (tepi alpha-nya
            // membentuk halo di sekitar jarum).
            if (!(swap && markHit)) {
                dc.drawBitmap(cx - 9, logoY, logo(ico + ((none || stale || markHit) ? 1 : 0)));
            }
        }

        if (!none) {
            var nc = dim ? 0x7A7E84 : (v <= 30 ? LV[lv] : HC);
            dc.setColor(nc, Graphics.COLOR_TRANSPARENT);
            dc.fillPolygon(needle(cx, cy, Geo.subAngle(v), r - 16, 9, 2.2));
        }
        dc.setColor(HC, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(cx, cy, 4);
        dc.setColor(Graphics.COLOR_BLACK, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(cx, cy, 2);

        var txt = none ? "--" : v.format("%d");
        var font = txt.length() >= 3 ? _fQuota3 : _fQuota;
        dc.setColor(none ? 0x555555 : (dim ? 0x7A7A76 : (v <= 30 ? LV[lv] : 0xEDEDEA)), Graphics.COLOR_TRANSPARENT);
        Ink.textB(dc, cx, numY, font, txt, Graphics.TEXT_JUSTIFY_CENTER);
        var w = dc.getTextWidthInPixels(txt, font);
        if (est) {
            dc.setColor(0x8A8A8A, Graphics.COLOR_TRANSPARENT);
            Ink.textB(dc, cx - w / 2 - 3, numY - 11, _fTilde, "~", Graphics.TEXT_JUSTIFY_RIGHT);
        }
        // Titik mingguan kritis di sumbu tengah subdial, tepat di bawah poros jarum (keputusan Nopal
        // 18 Des 2026: simetris, bukan di kanan atas angka). Normal: di tengah celah poros (cy+3) dan
        // puncak angka (~cy+25). Saat angka pindah ke atas, titik tetap di bawah poros, di atas logo (cy+22).
        if (!none && week >= 0 && week <= 10) {
            var dy = cy + (swap ? 12 : 14);
            dc.setColor(0x0B0C0E, Graphics.COLOR_TRANSPARENT);
            dc.fillCircle(cx, dy, 4.5);
            dc.setColor(LV[2], Graphics.COLOR_TRANSPARENT);
            dc.fillCircle(cx, dy, 3.5);
        }
    }

    //! Blok atas: hari + tanggal, HR + BPM, gelombang jantung.
    function drawTop(dc as Graphics.Dc, dow as String, day as String, hr as Number?, dim as Boolean) as Void {
        word(dc, C, 66, _fDate, 2, [dow + " ", day], [0x9CA0A6, RH]);

        var none = hr == null;
        var hv = none ? "--" : (hr as Number).format("%d");
        var w1 = dc.getTextWidthInPixels(hv, _fHr);
        var w2 = Trk.trackedWidth(dc, _fLbl, "BPM", 1.6);
        var x = C - (w1 + 5 + w2) / 2;
        dc.setColor(none ? 0x555555 : ((hr as Number) >= 145 ? TC : 0xDCDBD6), Graphics.COLOR_TRANSPARENT);
        Ink.textB(dc, x, 96, _fHr, hv, Graphics.TEXT_JUSTIFY_LEFT);
        Trk.trackedAt(dc, x + w1 + 5, 96, _fLbl, "BPM", 0x8E8A86, 1.6);

        if (none) {
            dc.setPenWidth(1);
            dc.setColor(0x343840, Graphics.COLOR_TRANSPARENT);
            dc.drawLine(C - 36, 114, C + 36, 114);
            dc.setColor(0x4E535C, Graphics.COLOR_TRANSPARENT);
            dc.fillCircle(C + 36, 114, 1.5);
            return;
        }
        dc.drawBitmap(C - 38, 99, pic(ECG + Ecg.beats(hr as Number) - 1 + (dim ? 3 : 0)));
    }

    //! Begitu layar bangun, gelombangnya digambar oleh titik terang dari kiri ke kanan, satu puncak per detak sesuai BPM,
    //! lalu diam sebagai gelombang biasa. Yang belum dilewati tampil redup.
    function drawPulse(dc as Graphics.Dc) as Void {
        var hr = _hr;
        if (hr == null || (_want[TOP] as Array)[3] as Boolean) {
            return;
        }
        var n = Ecg.beats(hr);
        var ms = Sample.CLOCK >= 0 ? 600 * n * Look.PHASE / hr : System.getTimer() - _t0;
        var f = ms * hr / (60000.0 * n);
        if (f < 0 || f >= 1) {
            return;
        }
        var x = (C - 36 + 70 * f).toNumber();
        dc.setColor(Graphics.COLOR_BLACK, Graphics.COLOR_TRANSPARENT);
        dc.fillRectangle(x, 99, C + 38 - x, 30);
        dc.setClip(x, 99, C + 38 - x, 30);
        dc.drawBitmap(C - 38, 99, pic(WAIT + n - 1));
        dc.clearClip();
        dc.setColor(0xF2C4B4, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(x, 114 - 10 * Ecg.at(f * n, n), 2.5);
    }

    //! Blok bawah: 10 bar baterai, angka, label PWR / LOW / umur data kuota.
    //! age = umur provider basi paling tua, null kalau nggak ada yang basi.
    function drawBottom(dc as Graphics.Dc, v as Number, age as String?, dim as Boolean) as Void {
        var bc = FaceText.battColor(v);
        var lit = (v + 5) / 10;
        lit = lit > 10 ? 10 : (lit < 1 && v > 0 ? 1 : lit);
        // Bar 4 px, celah 4 px, semuanya pas di piksel.
        for (var i = 0; i < 10; i++) {
            var lead = i == lit - 1;
            var c = lead ? (bc >= 0 ? bc : 0xC8CCD2) : (i < lit ? (bc >= 0 ? bc : 0x7C8188) : 0x2E323A);
            dc.setColor(dim ? Trk.fade(c, 45) : c, Graphics.COLOR_TRANSPARENT);
            dc.fillRectangle(C - 38 + i * 8, lead ? 276 : 278, 4, lead ? 11 : 7);
        }
        dc.setColor(bc >= 0 ? bc : 0xB4B8BE, Graphics.COLOR_TRANSPARENT);
        Ink.textB(dc, C, 311, _fBatt, v.format("%d"), Graphics.TEXT_JUSTIFY_CENTER);

        var lbl = age != null ? age : (v <= 10 ? "LOW" : "PWR");
        var lc = age != null ? LV[1] : (v <= 10 ? 0xE07B39 : 0x858990);
        Trk.tracked(dc, C, 330, _fLbl, [lbl], [lc], 2.4);
    }

    //! Jarum blok H3: halo hitam 3 px, ujung menit 10 px terakota. Pangkalnya berhenti di poros
    //! cincin, tanpa buntut. Detik (cuma saat bangun): garis tipis + ekor cahaya di tepi, seperti sapuan monitor EKG.
    function drawHands(dc as Graphics.Dc, sec as Float) as Void {
        if (sec >= 0) {
            // Bayangan detik di bawah kedua jarum: di atasnya, jarum menit hilang sekejap tiap kali detik lewat.
            dc.setColor(Graphics.COLOR_BLACK, Graphics.COLOR_TRANSPARENT);
            dc.fillPolygon(Ink.rect(C, C, sec * 6, -26, 182, 2.4));
        }
        if (Look.STEEL) {
            steelHand(dc, _hDeg, 95, 4.25, 2.0, false);
            steelHand(dc, _mDeg, 168, 2.75, 2.25, true);
        } else {
            handBar(dc, _hDeg, 95, 3.25, false);
            handBar(dc, _mDeg, 168, 2.0, true);
        }
        if (sec >= 0) {
            dc.setColor(TC, Graphics.COLOR_TRANSPARENT);
            dc.fillPolygon(Ink.rect(C, C, sec * 6, -24, 190, 0.9));
            drawTrail(dc, sec * 6);
        }
        dc.setColor(RH, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(C, C, 7.5);
        dc.setColor(Graphics.COLOR_BLACK, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(C, C, 5);
        dc.setColor(sec >= 0 ? TC : RH, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(C, C, 3);
    }

    //! Ruas demi ruas dari ekor ke ujung. Titiknya diputar 4 derajat tiap ruas (cos/sin tetap), jadi satu frame cuma
    //! butuh satu sin dan satu cos.
    function drawTrail(dc as Graphics.Dc, deg as Float) as Void {
        var n = TRAIL;
        if (Sample.CLOCK < 0) {
            var dt = System.getTimer() - _t0;
            if (dt >= 0 && dt < GROW_MS) {
                n = TRAIL * dt / GROW_MS;
            }
        }
        var a = Math.toRadians(deg - 4 * n);
        var x = Math.sin(a);
        var y = -Math.cos(a);
        // Dua ruas yang bersebelahan berbagi dua titik.
        var p = [C + 190 * x, C + 190 * y] as Graphics.Point2D;
        var q = [C + 192 * x, C + 192 * y] as Graphics.Point2D;
        for (var i = n - 1; i >= 0; i--) {
            var nx = x * 0.9975641 - y * 0.0697565;
            y = x * 0.0697565 + y * 0.9975641;
            x = nx;
            var p1 = [C + 190 * x, C + 190 * y] as Graphics.Point2D;
            var q1 = [C + 192 * x, C + 192 * y] as Graphics.Point2D;
            dc.setColor(_trail[i], Graphics.COLOR_TRANSPARENT);
            dc.fillPolygon([p, q, q1, p1] as Array<Graphics.Point2D>);
            p = p1;
            q = q1;
        }
        // Kepala terang, sama dengan kepala gelombang jantung.
        dc.setColor(0xF2C4B4, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(C + 191 * x, C + 191 * y, 2.5);
    }

    function handBar(dc as Graphics.Dc, deg as Float, len as Number, hw as Float, tip as Boolean) as Void {
        dc.setColor(Graphics.COLOR_BLACK, Graphics.COLOR_TRANSPARENT);
        dc.fillPolygon(Ink.rect(C, C, deg, 0, len + 3, hw + 3));
        dc.setColor(RH, Graphics.COLOR_TRANSPARENT);
        dc.fillPolygon(Ink.rect(C, C, deg, 0, len, hw));
        if (tip) {
            dc.setColor(TC, Graphics.COLOR_TRANSPARENT);
            dc.fillPolygon(Ink.rect(C, C, deg, len - 10, len, hw));
        }
    }

    //! Jarum baja berpunggung di tengah: cahaya datang dari kiri atas, jadi terang kedua sisinya berganti saat jarum berputar.
    function steelHand(dc as Graphics.Dc, deg as Float, len as Number, hw as Float, halo as Float, tip as Boolean) as Void {
        var a = Math.toRadians(deg);
        var dx = Math.sin(a);
        var dy = -Math.cos(a);
        dc.setColor(Graphics.COLOR_BLACK, Graphics.COLOR_TRANSPARENT);
        dc.fillPolygon(side(dx, dy, 0, len + 2, hw + halo, hw + halo));
        dc.fillPolygon(side(dx, dy, 0, len + 2, -hw - halo, -hw - halo));
        for (var k = -1; k <= 1; k += 2) {
            // Kecerahan sisi = seberapa menghadap cahaya: -1 membelakangi, 1 menghadap.
            var g = (k * (dy + dx)) * 0.7071;
            var v = (236 + (g > 0 ? 19 : 68) * g).toNumber();
            dc.setColor((v << 16) | (v << 8) | (v - 4), Graphics.COLOR_TRANSPARENT);
            dc.fillPolygon(side(dx, dy, 0, len, k * hw, k * hw));
            if (tip) {
                dc.setColor(g >= 0 ? 0xE8886A : 0xA85038, Graphics.COLOR_TRANSPARENT);
                dc.fillPolygon(side(dx, dy, len - 14, len, k * hw, k * hw));
            }
        }
    }

    //! Setengah jarum dari punggung ke satu sisi (w < 0 = kiri), ujungnya meruncing ke punggung.
    function side(dx as Decimal, dy as Decimal, r0 as Numeric, r1 as Numeric, w as Float, cut as Float) as Array<Graphics.Point2D> {
        var nx = -dy * w;
        var ny = dx * w;
        var e = r1 - cut.abs();
        return [
            [C + dx * r0, C + dy * r0],
            [C + dx * r1, C + dy * r1],
            [C + dx * e + nx, C + dy * e + ny],
            [C + dx * r0 + nx, C + dy * r0 + ny]
        ] as Array<Graphics.Point2D>;
    }

    //! Always-on (AMOLED, requiresBurnInProtection): sedikit piksel menyala, semua digeser tiap menit.
    //! Saat 2 slot satu keluarga, tag 4 huruf ikut tampil redup (aturan swap & sembunyi sama) supaya akun tetap
    //! terbedakan tanpa membangunkan jam.
    function drawAod(dc as Graphics.Dc, m as Number) as Void {
        var nowM = Time.now();
        var info = Gregorian.info(nowM, Time.FORMAT_SHORT);
        var dow = FaceText.dow(info.day_of_week as Number);
        var day = (info.day as Number).format("%d");
        var q = _data.quota(nowM.value());
        var fam = _data.families();
        var tg = _data.tags();
        var useTag = fam[0] == fam[1];
        var vit = _data.vitals();
        var hr = vit[0];
        var batt = vit[1];
        var off = Shift.offset(m);
        var cx = C + off[0];
        var cy = C + off[1];

        dc.setColor(0x585854, Graphics.COLOR_TRANSPARENT);
        for (var h = 0; h < 12; h++) {
            if (h == 0) {
                dc.fillPolygon(Ink.rect(cx, cy, -2.2, 174, 182, 0.75));
                dc.fillPolygon(Ink.rect(cx, cy, 2.2, 174, 182, 0.75));
            } else {
                dc.fillPolygon(Ink.rect(cx, cy, h * 30, 174, 182, 0.75));
            }
        }

        for (var i = 0; i < 2; i++) {
            var baseX = SX[i];
            var sx = baseX + off[0];
            var v = q[i * Dial.N];
            var est = q[i * Dial.N + 1] == 1;
            var old = q[i * Dial.N + 3] == 1;
            if (v > 0 && !old) {
                arc(dc, sx, cy, 55, 0, v, DA[Dial.level(v)], 2);
            }
            // Sama dengan mode aktif: angka pindah ke atas pusat subdial kalau tertimpa jarum, tanda
            // perkiraan "~" superskrip di kiri angka. Data basi diredupkan.
            var mark = marks(baseX, useTag);
            var swap = (mark & 1) != 0;
            var ny = cy + (swap ? -14 : 43);
            if (useTag) {
                var ty = cy + (swap ? 35 : -23);
                var th = (mark & 2) != 0;
                if (!(swap && th)) {
                    word(dc, sx, ty, _fTag, 1, [tg[i]], [(v < 0 || old || th) ? 0x4A4A47 : 0x6E7278]);
                }
            }
            var txt = v < 0 ? "--" : v.format("%d");
            dc.setColor(old ? 0x585854 : 0x8E8E8A, Graphics.COLOR_TRANSPARENT);
            Ink.textB(dc, sx, ny, _fAod, txt, Graphics.TEXT_JUSTIFY_CENTER);
            if (est && v >= 0) {
                dc.setColor(old ? 0x4A4A47 : 0x6E6E6A, Graphics.COLOR_TRANSPARENT);
                Ink.textB(dc, sx - dc.getTextWidthInPixels(txt, _fAod) / 2 - 2, ny - 9, _fTilde, "~", Graphics.TEXT_JUSTIFY_RIGHT);
            }
        }

        word(dc, cx, 66 + off[1], _fDate, 2, [dow + " " + day], [0x82868C]);

        var hv = FaceText.vital(hr);
        var hx = cx + 4;
        var hw = dc.getTextWidthInPixels(hv, _fAodHr);
        if (hr != null) {
            // Titik "detak" cuma kalau ada HR; tanpa HR cukup "--".
            dc.setColor(0x7A4232, Graphics.COLOR_TRANSPARENT);
            dc.fillCircle(hx - hw / 2 - 10, 89 + off[1], 2);
        }
        dc.setColor(0x7A7A76, Graphics.COLOR_TRANSPARENT);
        Ink.textB(dc, hx, 96 + off[1], _fAodHr, hv, Graphics.TEXT_JUSTIFY_CENTER);

        dc.setColor(batt <= 20 ? 0x8C6120 : 0x7A7A76, Graphics.COLOR_TRANSPARENT);
        Ink.textB(dc, cx, 311 + off[1], _fAod, batt.format("%d"), Graphics.TEXT_JUSTIFY_CENTER);

        // Jarum kerangka: garis tepi 1,5 px, isi hitam supaya menutupi busur di belakangnya.
        aodHand(dc, cx, cy, _hDeg, 95, 3.25);
        aodHand(dc, cx, cy, _mDeg, 168, 2.0);
        dc.setColor(0x989892, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(cx, cy, 6.75);
        dc.setColor(Graphics.COLOR_BLACK, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(cx, cy, 5.25);
    }

    function aodHand(dc as Graphics.Dc, cx as Number, cy as Number, deg as Float, len as Number, hw as Float) as Void {
        dc.setColor(0x989892, Graphics.COLOR_TRANSPARENT);
        dc.fillPolygon(Ink.rect(cx, cy, deg, 13.25, len + 0.75, hw + 0.75));
        dc.setColor(Graphics.COLOR_BLACK, Graphics.COLOR_TRANSPARENT);
        dc.fillPolygon(Ink.rect(cx, cy, deg, 14.75, len - 0.75, hw - 0.75));
    }

    // ---------------------------------------------------------------- helper gambar

    //! Teks di-center di x yang jarak hurufnya (tr px) sudah ada di font; segs digambar berurutan dengan warnanya.
    function word(dc as Graphics.Dc, x as Number, baseline as Number, font as Graphics.FontType, tr as Number, segs as Array<String>, colors as Array<Number>) as Void {
        var w = -tr;
        for (var i = 0; i < segs.size(); i++) {
            w += dc.getTextWidthInPixels(segs[i], font);
        }
        var at = Math.round(x - w / 2.0);
        for (var i = 0; i < segs.size(); i++) {
            dc.setColor(colors[i], Graphics.COLOR_TRANSPARENT);
            Ink.textB(dc, at, baseline, font, segs[i], Graphics.TEXT_JUSTIFY_LEFT);
            at += dc.getTextWidthInPixels(segs[i], font);
        }
    }

    function hits(boxCx as Number, top as Number, bottom as Number, halfW as Number) as Boolean {
        return Geo.handHits(_hDeg, 95, boxCx, top, bottom, halfW) || minuteHits(boxCx, top, bottom, halfW);
    }

    //! Jarum menit merayap 6 derajat per menit: kotak dianggap tertimpa kalau kena di awal, tengah, atau akhir menit
    //! ini, jadi tata letaknya cuma bisa berubah saat menit berganti.
    function minuteHits(boxCx as Number, top as Number, bottom as Number, halfW as Number) as Boolean {
        return Geo.handHits(_m0, 168, boxCx, top, bottom, halfW) || Geo.handHits(_m0 + 3.0, 168, boxCx, top, bottom, halfW)
            || Geo.handHits(_m1, 168, boxCx, top, bottom, halfW);
    }

    //! Jarum di atas satu subdial: bit 1 = menimpa angka (angka dan logo/tag bertukar tempat), bit 2 = menimpa
    //! logo/tag di tempatnya sekarang.
    function marks(cx as Number, useTag as Boolean) as Number {
        var swap = hits(cx, C + 20, C + 50, 24);
        var hit = useTag ? hits(cx, C + (swap ? 24 : -34), C + (swap ? 37 : -21), 20)
            : hits(cx, C + (swap ? 22 : -37), C + (swap ? 40 : -19), 12);
        return (swap ? 1 : 0) + (hit ? 2 : 0);
    }

    //! Jarum subdial: trapesium dari ekor (lebar 2*hw) ke ujung selebar 2*TIP_HW. Ujung runcing murni
    //! (segitiga) hilang ditelan anti-alias di sudut diagonal.
    const TIP_HW = 0.6;
    function needle(cx as Numeric, cy as Numeric, deg as Numeric, len as Numeric, tail as Numeric, hw as Numeric) as Array<Graphics.Point2D> {
        var a = Math.toRadians(deg.toFloat());
        var dx = Math.sin(a);
        var dy = -Math.cos(a);
        var bx = cx - dx * tail;
        var by = cy - dy * tail;
        var tx = cx + dx * len;
        var ty = cy + dy * len;
        return [
            [bx - dy * hw, by + dx * hw],
            [tx - dy * TIP_HW, ty + dx * TIP_HW],
            [tx + dy * TIP_HW, ty - dx * TIP_HW],
            [bx + dy * hw, by - dx * hw]
        ] as Array<Graphics.Point2D>;
    }

    function line(dc as Graphics.Dc, cx as Numeric, cy as Numeric, deg as Numeric, r0 as Numeric, r1 as Numeric) as Void {
        var p0 = Geo.pt(cx, cy, r0, deg);
        var p1 = Geo.pt(cx, cy, r1, deg);
        dc.drawLine(p0[0], p0[1], p1[0], p1[1]);
    }

    //! Busur skala subdial dari persen p0 ke p1 (searah jarum jam).
    function arc(dc as Graphics.Dc, cx as Numeric, cy as Numeric, r as Numeric, p0 as Numeric, p1 as Numeric, color as Number, w as Number) as Void {
        if (p1 <= p0) {
            return;
        }
        dc.setColor(color, Graphics.COLOR_TRANSPARENT);
        dc.setPenWidth(w);
        dc.drawArc(cx, cy, r, Graphics.ARC_CLOCKWISE, Ink.ciqF(Geo.subAngle(p0)), Ink.ciqF(Geo.subAngle(p1)));
    }
}

class T3FaceDelegate extends WatchUi.WatchFaceDelegate {
    var _view as T3FaceView;

    function initialize(view as T3FaceView) {
        WatchFaceDelegate.initialize();
        _view = view;
    }

    //! Tahan (touch and hold) di area dial (r <= 150 dari pusat) membuka app T3 Gauge.
    function onPress(e as WatchUi.ClickEvent) as Boolean {
        var xy = e.getCoordinates();
        var dx = xy[0] - 195;
        var dy = xy[1] - 195;
        if (dx * dx + dy * dy > 150 * 150) {
            return false;
        }
        return _view.openApp();
    }
}
