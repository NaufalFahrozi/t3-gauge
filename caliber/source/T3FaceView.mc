import Toybox.Graphics;
import Toybox.Lang;
import Toybox.Math;
import Toybox.System;
import Toybox.Time;
import Toybox.Time.Gregorian;
import Toybox.Timer;
import Toybox.WatchUi;

//! Watch face T3 Gauge Caliber: analog, dengan waktu reset kuota langsung di skala jam (docs/desain.md, v1.1).
//! Sudut "desain": 0 = jam 12, searah jarum jam.
//!
//! Tiap provider punya orbit tipis (kiri = luar, kanan = dalam): busurnya mulai di jarum jam dan berakhir di logo
//! provider itu. Begitu jarum jam sampai di logo, kuotanya penuh lagi. Skala 12 jam cukup untuk sesi 5 jam; reset yang
//! lebih jauh dari 12 jam nggak digambar karena posisinya akan menipu.
//!
//! Data: face-shared/FaceData.mc. Kolom angka: face-shared/Column.mc. Telemetri: face-shared/FaceLog.mc.
//!
//! Detik menyapu halus: selama layar aktif, Timer 50 ms (minimum Connect IQ) menggambar 20 frame per detik. Semua yang
//! di bawah jarum ada di buffer (_buf, di graphics pool, bukan heap app). Tick dan angka jam digambar sekali seumur
//! buffer; sesudahnya cuma bagian dalam dial yang digambar ulang, dan cuma kalau isinya berubah.
class T3FaceView extends WatchUi.WatchFace {
    const C = 195;

    const RH = 0xF2F2EE;    // rhodium
    const TC = 0xD97757;    // terakota
    const LV = [0x2EA066, 0xE5A23D, 0xE5484D];   // level ok / warn / crit
    const DIM = [0x1D6642, 0x8C6120, 0xA83236];  // level redup (basi)

    // Tata letak (px). Tiap kolom kuota berada utuh di bawah poros, atau di atasnya kalau tempat itu tertimpa jarum.
    // Baris = [jarak kolom dari sumbu tengah, tengah logo, baseline angka, baseline jam reset].
    const LOW = [57, 211, 260, 284];
    const HIGH = [73, 107, 155, 179];
    const BOTH = [62, 112, 160, 184];   // dua-duanya di atas: tanggal + HR pindah ke bawah, kolom merapat ke tengah
    const ORBIT = [151, 137];   // + 12 px latar logo = tetap di dalam INNER
    const INNER = 163;      // semua di dalam jari-jari ini digambar ulang, di luarnya tick yang tetap
    const Y_DATE = [92, 252];            // di atas / di bawah poros
    const HR_DY = 31;
    const Y_BATT = 314;
    const HOUR_LEN = 95;
    const MIN_LEN = 168;

    var _data as FaceData;
    var _log as FaceLog;
    var _col as Column;
    var _awake as Boolean = true;
    var _unsure as Boolean = false;  // tampil saat layar belum menyala penuh; dicek lagi tiap gambar

    // Sudut jarum frame ini, dan awal menit ini (untuk isi dial yang cuma berubah tiap menit).
    var _hDeg as Float = 0.0;
    var _mDeg as Float = 0.0;
    var _bars as Array< Array< Array<Graphics.Point2D> > >?;   // bentuk jarum jam dan menit detik ini
    var _h0 as Float = 0.0;
    var _m0 as Float = 0.0;

    const FRAME_MS = 50;
    const FREE_MS = 15000;
    var _sweep as Sweep;
    var _timer as Timer.Timer?;
    var _buf as Graphics.BufferedBitmap?;
    var _ticks as Boolean = false;  // tick sudah ada di _buf
    var _tick as Number? = null;    // waktu (detik dalam hari) isi dial terakhir dicek; null = harus dicek sekarang
    // Isi terakhir yang sudah diperiksa; selama sama, kuota dan tata letak nggak dihitung ulang tiap detik.
    var _min as Number = -1;
    var _pay as String?;
    var _bat as Number = -1;
    var _hr as Number?;
    var _hrY as Number = 0;         // baseline baris HR yang sedang tergambar
    var _key as String = "";        // isi dial di _buf
    var _age as Number = 0;         // umur data tertua yang sedang tampil basi (detik)

    // Ekor cahaya jarum detik: TRAIL ruas @ 4 derajat (= 8 detik) tepat di luar tick menit, memudar kuadratik ke
    // hitam. Saat layar bangun ekornya tumbuh dulu selama GROW_MS.
    const TRAIL = 12;
    const GROW_MS = 800;
    var _trail as Array<Number>;
    var _t0 as Number = 0;          // System.getTimer() saat bangun

    var _fDate as WatchUi.FontResource;

    function initialize() {
        WatchFace.initialize();
        _data = new FaceData();
        _log = new FaceLog("c", _data);
        _col = new Column();
        _sweep = new Sweep();
        _trail = [] as Array<Number>;
        for (var i = 0; i < TRAIL; i++) {
            var k = 100 * (TRAIL - i) / TRAIL;
            _trail.add(Ink.fade(TC, k * k / 100));
        }
        _fDate = WatchUi.loadResource(Rez.Fonts.Date) as WatchUi.FontResource;
    }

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

    function openApp(side as Number) as Boolean {
        return _data.openApp(side);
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

    function onEnterSleep() as Void {
        _awake = false;
        _unsure = false;
        stopSweep();
        _log.sleep();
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
                _ticks = false;
                _tick = null;
            } catch (e) {
            }
        }
        return _buf;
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
        _h0 = Geo.hourDeg(h, m);
        _m0 = Geo.minDeg(m);
        var sec = (h * 60 + m) * 60 + (s < 0 ? 0 : s);

        if (!_awake && System.getDeviceSettings().requiresBurnInProtection) {
            clear(dc);
            drawAod(dc, m, sec);
            _log.aod(System.getTimer() - began);
            return;
        }

        var buf = buffer();
        if (buf == null) {
            clear(dc);
            drawTicks(dc);
            drawFace(dc, sec, true);
            _bars = null;
        } else {
            // Isi dial cuma dicek sekali per detik; frame lain tinggal menyalin buffer.
            if (_tick == null || sec != _tick) {
                _tick = sec;
                _bars = null;
                var bd = buf.getDc();
                if (bd has :setAntiAlias) {
                    bd.setAntiAlias(true);
                }
                if (!_ticks) {
                    clear(bd);
                    drawTicks(bd);
                    _ticks = true;
                }
                drawFace(bd, sec, false);
            }
            dc.drawBitmap(0, 0, buf);
            if (dc has :setAntiAlias) {
                dc.setAntiAlias(true);
            }
        }
        drawHands(dc, _awake ? f : -1.0);
        if (_awake) {
            _log.frame(System.getTimer() - began, _age);
        }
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

    //! Isi dial di bawah jarum (selain tick). all = gambar semuanya (dc layar tanpa buffer). Dipanggil tiap detik, jadi
    //! kuota dan tata letak cuma dihitung saat menit, payload, atau baterai berubah; HR cukup barisnya sendiri.
    function drawFace(dc as Graphics.Dc, sec as Number, all as Boolean) as Void {
        var vit = _data.vitals();
        var pay = _data.rawPayload();
        var min = sec / 60;
        if (all || _key.length() == 0 || min != _min || vit[1] != _bat || !(pay == null ? _pay == null : pay.equals(_pay))) {
            _min = min;
            _bat = vit[1];
            _pay = pay;
            if (drawInner(dc, sec, vit[0], vit[1], all)) {
                _hr = vit[0];
                return;
            }
        }
        if (vit[0] != _hr) {
            _hr = vit[0];
            dc.setColor(Graphics.COLOR_BLACK, Graphics.COLOR_BLACK);
            dc.fillRectangle(C - 29, _hrY - 19, 62, 21);
            drawHr(dc, _hr);
        }
    }

    //! Gambar ulang bagian dalam kalau isinya berubah; return true kalau digambar.
    function drawInner(dc as Graphics.Dc, sec as Number, hr as Number?, batt as Number, all as Boolean) as Boolean {
        var nowM = Time.now();
        var now = nowM.value();
        var info = Gregorian.info(nowM, Time.FORMAT_SHORT);
        var dow = info.day_of_week as Number;
        var day = info.day as Number;
        var s = _data.slots(now);
        var txt = [FaceText.reset(s[0], now, sec, dow), FaceText.reset(s[1], now, sec, dow)];
        var same = s[0].fam == s[1].fam;
        var at = places(same && (Column.weekText(s[0], txt[0][1]).length() > 0 || Column.weekText(s[1], txt[1][1]).length() > 0));
        var yDate = at[0] == BOTH ? Y_DATE[1] : Y_DATE[0];
        _age = Dial.oldest(s);

        // Busur orbit ikut jarum jam (0,5 derajat per menit): cukup maju tiap 2 menit, jadi kunci memakai menit / 2.
        var key = day + "," + batt + "," + at[0][0] + "," + at[1][0] + FaceText.age(_age);
        for (var i = 0; i < 2; i++) {
            var q = s[i];
            key += "|" + q.fam + q.tag + q.left + q.est + q.stale + q.week + txt[i] + (hasOrbit(q, now) ? sec / 120 : "");
        }
        if (!all && key.equals(_key)) {
            return false;
        }
        _key = key;
        if (!all) {
            dc.setColor(Graphics.COLOR_BLACK, Graphics.COLOR_BLACK);
            dc.fillCircle(C, C, INNER);
        }
        for (var i = 0; i < 2; i++) {
            if (hasOrbit(s[i], now)) {
                drawOrbit(dc, ORBIT[i], s[i], Dial.localMin(s[i].reset, now, sec));
            }
            var a = at[i];
            _col.draw(dc, colX(i, a), a[1], a[2], a[3], s[i], txt[i][0], txt[i][1], same);
        }
        if (_age > 0) {
            Ink.tracked(dc, C, yDate, _fDate, [FaceText.dow(dow) + " ", day.format("%d"), " " + FaceText.ageShort(_age)], [0x9CA0A6, RH, LV[1]], 1.0);
        } else {
            Ink.tracked(dc, C, yDate, _fDate, [FaceText.dow(dow) + " ", day.format("%d")], [0x9CA0A6, RH], 1.0);
        }
        _hrY = yDate + HR_DY;
        drawHr(dc, hr);
        drawBattery(dc, batt);
        return true;
    }

    static function hasOrbit(s as Slot, now as Number) as Boolean {
        return s.reset > 0 && s.left < 100 && s.reset - now < 43200;
    }

    //! Busur dari jarum jam ke jam reset, berakhir di logo provider. min = menit lokal reset.
    function drawOrbit(dc as Graphics.Dc, r as Number, s as Slot, min as Number) as Void {
        var end = (min % 720) / 2.0;
        var span = end - _h0;
        while (span < 0) {
            span += 360.0;
        }
        // Di bawah ~2 derajat drawArc bisa menggambar lingkaran penuh.
        if (span > 2) {
            dc.setPenWidth(3);
            dc.setColor(s.stale ? DIM[Dial.level(s.left)] : LV[Dial.level(s.left)], Graphics.COLOR_TRANSPARENT);
            dc.drawArc(C, C, r, Graphics.ARC_CLOCKWISE, Ink.ciqF(_h0), Ink.ciqF(end));
        }
        var p = Geo.pt(C, C, r, end);
        dc.setColor(Graphics.COLOR_BLACK, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(p[0], p[1], 12);
        dc.drawBitmap(p[0] - 9, p[1] - 9, _col.logo(s.fam, false));
    }

    function drawTicks(dc as Graphics.Dc) as Void {
        dc.setPenWidth(1);
        dc.setColor(0x686868, Graphics.COLOR_TRANSPARENT);
        for (var i = 0; i < 60; i++) {
            if (i % 5 != 0) {
                var a = Geo.pt(C, C, 184, i * 6);
                var b = Geo.pt(C, C, 190, i * 6);
                dc.drawLine(a[0], a[1], b[0], b[1]);
            }
        }
        dc.setColor(0xD8D8D4, Graphics.COLOR_TRANSPARENT);
        for (var hh = 1; hh < 12; hh++) {
            dc.fillPolygon(Ink.rect(C, C, hh * 30, hh % 3 == 0 ? 166 : 171, 184, 1.75));
        }
        dc.fillPolygon(Ink.rect(C, C, -2.2, 164, 184, 1.5));
        dc.fillPolygon(Ink.rect(C, C, 2.2, 164, 184, 1.5));
    }

    function drawHr(dc as Graphics.Dc, hr as Number?) as Void {
        var hv = FaceText.vital(hr);
        var w = dc.getTextWidthInPixels(hv, _col.fVital);
        var x = C - (w + 19) / 2;
        Column.heart(dc, x, _hrY, hr == null ? 0x3A3A3A : TC);
        dc.setColor(hr == null ? 0x555555 : ((hr as Number) >= 145 ? TC : 0xDCDBD6), Graphics.COLOR_TRANSPARENT);
        Ink.textB(dc, x + 19, _hrY, _col.fVital, hv, Graphics.TEXT_JUSTIFY_LEFT);
    }

    function drawBattery(dc as Graphics.Dc, v as Number) as Void {
        var bc = FaceText.battColor(v);
        var t = v.format("%d");
        var x = C - (dc.getTextWidthInPixels(t, _col.fVital) + 27) / 2;
        Column.battery(dc, x, Y_BATT, v, bc >= 0 ? bc : 0x8A8E94);
        dc.setColor(bc >= 0 ? bc : 0xDCDBD6, Graphics.COLOR_TRANSPARENT);
        Ink.textB(dc, x + 27, Y_BATT, _col.fVital, t, Graphics.TEXT_JUSTIFY_LEFT);
    }

    //! Jarum blok: halo hitam 3 px, ujung menit 10 px terakota. Pangkalnya berhenti di poros cincin, tanpa buntut.
    //! Detik (cuma saat bangun): garis tipis + ekor cahaya di tepi.
    //! Jarum jam dan menit cuma bergeser 0,3 px per detik, jadi bentuknya dihitung sekali per detik (_bars = null).
    function drawHands(dc as Graphics.Dc, sec as Float) as Void {
        if (_bars == null) {
            _bars = [bar(_hDeg, HOUR_LEN, 3.25), bar(_mDeg, MIN_LEN, 2.0)] as Array< Array< Array<Graphics.Point2D> > >;
        }
        var bars = _bars as Array< Array< Array<Graphics.Point2D> > >;
        for (var i = 0; i < 2; i++) {
            dc.setColor(Graphics.COLOR_BLACK, Graphics.COLOR_TRANSPARENT);
            dc.fillPolygon(bars[i][0]);
            dc.setColor(RH, Graphics.COLOR_TRANSPARENT);
            dc.fillPolygon(bars[i][1]);
        }
        dc.setColor(TC, Graphics.COLOR_TRANSPARENT);
        dc.fillPolygon(bars[1][2]);
        if (sec >= 0) {
            dc.setColor(Graphics.COLOR_BLACK, Graphics.COLOR_TRANSPARENT);
            dc.fillPolygon(Ink.rect(C, C, sec * 6, -26, 182, 2.4));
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
        for (var i = n - 1; i >= 0; i--) {
            var nx = x * 0.9975641 - y * 0.0697565;
            var ny = x * 0.0697565 + y * 0.9975641;
            dc.setColor(_trail[i], Graphics.COLOR_TRANSPARENT);
            dc.fillPolygon([
                [C + 190 * x, C + 190 * y], [C + 192 * x, C + 192 * y],
                [C + 192 * nx, C + 192 * ny], [C + 190 * nx, C + 190 * ny]
            ] as Array<Graphics.Point2D>);
            x = nx;
            y = ny;
        }
        dc.setColor(0xF2C4B4, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(C + 191 * x, C + 191 * y, 2.5);
    }

    //! Bentuk satu jarum: halo hitam, badan, ujung 10 px.
    function bar(deg as Float, len as Number, hw as Float) as Array< Array<Graphics.Point2D> > {
        return [Ink.rect(C, C, deg, 0, len + 3, hw + 3), Ink.rect(C, C, deg, 0, len, hw), Ink.rect(C, C, deg, len - 10, len, hw)]
            as Array< Array<Graphics.Point2D> >;
    }

    //! Always-on (AMOLED, requiresBurnInProtection): jarum kerangka, angka, jam reset, hari, HR, baterai. Sedikit piksel
    //! menyala, semua digeser tiap menit.
    function drawAod(dc as Graphics.Dc, m as Number, sec as Number) as Void {
        var nowM = Time.now();
        var now = nowM.value();
        var info = Gregorian.info(nowM, Time.FORMAT_SHORT);
        var dow = info.day_of_week as Number;
        var s = _data.slots(now);
        var vit = _data.vitals();
        var off = Shift.offset(m);
        var cx = C + off[0];
        var cy = C + off[1];
        var dy = off[1];

        dc.setColor(0x6A6A66, Graphics.COLOR_TRANSPARENT);
        for (var h = 1; h < 12; h++) {
            dc.fillPolygon(Ink.rect(cx, cy, h * 30, 173, 182, 0.75));
        }
        dc.fillPolygon(Ink.rect(cx, cy, -2.2, 173, 182, 0.75));
        dc.fillPolygon(Ink.rect(cx, cy, 2.2, 173, 182, 0.75));

        var same = s[0].fam == s[1].fam;
        var at = places(false);
        var yDate = (at[0] == BOTH ? Y_DATE[1] : Y_DATE[0]) + dy;
        var yHr = yDate + HR_DY - 3;
        for (var i = 0; i < 2; i++) {
            var a = at[i];
            _col.drawAod(dc, colX(i, a) + off[0], a[1] + dy, a[2] + dy, a[3] + dy, s[i], FaceText.reset(s[i], now, sec, dow)[0], same);
        }
        _col.label(dc, cx, yDate, FaceText.dow(dow) + " " + (info.day as Number).format("%d"), 0x82868C);
        dc.setColor(0x7A7A76, Graphics.COLOR_TRANSPARENT);
        var hv = FaceText.vital(vit[0]);
        var hw = dc.getTextWidthInPixels(hv, _col.fAodSmall) + 17;
        Column.heart(dc, cx - hw / 2, yHr, 0x5E3426);
        dc.setColor(0x7A7A76, Graphics.COLOR_TRANSPARENT);
        Ink.textB(dc, cx - hw / 2 + 17, yHr, _col.fAodSmall, hv, Graphics.TEXT_JUSTIFY_LEFT);
        dc.setColor(vit[1] <= 20 ? 0x8C6120 : 0x7A7A76, Graphics.COLOR_TRANSPARENT);
        Ink.textB(dc, cx, Y_BATT + dy, _col.fAodSmall, vit[1].format("%d"), Graphics.TEXT_JUSTIFY_CENTER);

        aodHand(dc, cx, cy, _hDeg, HOUR_LEN, 3.25);
        aodHand(dc, cx, cy, _mDeg, MIN_LEN, 2.0);
        dc.setColor(0xA4A49E, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(cx, cy, 6.75);
        dc.setColor(Graphics.COLOR_BLACK, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(cx, cy, 5.25);
    }

    //! Jarum kerangka: garis tepi 1,5 px, isi hitam supaya menutupi yang di belakangnya.
    function aodHand(dc as Graphics.Dc, cx as Number, cy as Number, deg as Float, len as Number, hw as Float) as Void {
        dc.setColor(0xA4A49E, Graphics.COLOR_TRANSPARENT);
        dc.fillPolygon(Ink.rect(cx, cy, deg, 13.25, len + 0.75, hw + 0.75));
        dc.setColor(Graphics.COLOR_BLACK, Graphics.COLOR_TRANSPARENT);
        dc.fillPolygon(Ink.rect(cx, cy, deg, 14.75, len - 0.75, hw - 0.75));
    }

    //! Tempat kedua kolom menit ini: LOW, kecuali jarum lebih banyak menutupi yang di bawah. together = keterangan di
    //! samping logo sedang lebar, jadi dua kolom harus di sisi yang sama supaya nggak berebut tempat dengan tanggal.
    function places(together as Boolean) as Array< Array<Number> > {
        var lo = [cover(0, LOW), cover(1, LOW)];
        var up = [lo[0] > cover(0, HIGH), lo[1] > cover(1, HIGH)];
        if (together && up[0] != up[1]) {
            up[0] = lo[0] + lo[1] > cover(0, BOTH) + cover(1, BOTH);
            up[1] = up[0];
        }
        if (up[0] && up[1]) {
            return [BOTH, BOTH] as Array< Array<Number> >;
        }
        return [up[0] ? HIGH : LOW, up[1] ? HIGH : LOW] as Array< Array<Number> >;
    }

    static function colX(i as Number, a as Array<Number>) as Number {
        return i == 0 ? 195 - a[0] : 195 + a[0];
    }

    //! Seberapa penting yang tertutup jarum: angka 3, jam reset 2, logo 1; jarum jam dihitung dobel karena menutupi
    //! lebih dari satu jam.
    function cover(i as Number, a as Array<Number>) as Number {
        var x = colX(i, a);
        return 3 * hands(x, a[2] - 35, a[2], 30) + 2 * hands(x, a[3] - 16, a[3], 41) + hands(x, a[1] - 9, a[1] + 9, 12);
    }

    function hands(x as Number, top as Number, bottom as Number, halfW as Number) as Number {
        return (Geo.handHits(_h0, HOUR_LEN, x, top, bottom, halfW) ? 2 : 0)
            + ((Geo.handHits(_m0, MIN_LEN, x, top, bottom, halfW) || Geo.handHits(_m0 + 6.0, MIN_LEN, x, top, bottom, halfW)) ? 1 : 0);
    }
}

class T3FaceDelegate extends WatchUi.WatchFaceDelegate {
    var _view as T3FaceView;

    function initialize(view as T3FaceView) {
        WatchFaceDelegate.initialize();
        _view = view;
    }

    //! Tahan (touch and hold) angka kuota = detail provider itu, tahan di tempat lain dalam dial = app T3 Gauge.
    function onPress(e as WatchUi.ClickEvent) as Boolean {
        var xy = e.getCoordinates();
        var side = Press.side(xy[0], xy[1]);
        return side == Press.OUTSIDE ? false : _view.openApp(side);
    }
}
