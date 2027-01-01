import Toybox.Graphics;
import Toybox.Lang;
import Toybox.Math;
import Toybox.System;
import Toybox.Time;
import Toybox.Time.Gregorian;
import Toybox.WatchUi;

//! Watch face T3 Gauge Halo: jam digital 24 jam, dua kolom kuota besar dengan jam reset-nya, dan busur bezel sisa kuota
//! (kiri slot 0, kanan slot 1). Data: face-shared/FaceData.mc. Kolom angka: face-shared/Column.mc. Telemetri:
//! face-shared/FaceLog.mc. Geometri murni: Hair.mc.
class HairView extends WatchUi.WatchFace {
    const C = 195;

    const RH = 0xF2F2EE;
    const TC = 0xD97757;
    const LV = [0x2EA066, 0xE5A23D, 0xE5484D];   // ok / warn / crit
    const DIM = [0x1D6642, 0x8C6120, 0xA83236];  // basi / perkiraan

    // Garis dasar tiap baris dan pusat kolom kuota (C +- SLOT).
    const Y_DATE = 88;
    const Y_CLOCK = 184;
    const Y_HEAD = 214;
    const Y_NUM = 265;
    const Y_RESET = 291;
    const Y_VITAL = 333;
    const SLOT = 70;

    var _data as FaceData;
    var _log as FaceLog;
    var _col as Column;
    var _awake as Boolean = true;
    var _unsure as Boolean = false;  // tampil saat layar belum menyala penuh; dicek lagi tiap gambar

    var _fClock as WatchUi.FontResource;
    var _fClockAod as WatchUi.FontResource?;   // dimuat saat always-on pertama kali dipakai
    var _fDate as WatchUi.FontResource;

    function initialize() {
        WatchFace.initialize();
        _data = new FaceData();
        _log = new FaceLog("h", _data);
        _col = new Column();
        _fClock = WatchUi.loadResource(Rez.Fonts.Clock) as WatchUi.FontResource;
        _fDate = WatchUi.loadResource(Rez.Fonts.Date) as WatchUi.FontResource;
    }

    function onShow() as Void {
        _data.show();
        _log.show();
        // Balik dari glance/app bisa terjadi tanpa onExitSleep, dan bisa juga saat layarnya sudah redup.
        if (Sample.CLOCK < 0 && System has :getDisplayMode) {
            _awake = displayOn();
            _unsure = !_awake;
            if (_awake) {
                _log.wake();
            }
        }
    }

    function displayOn() as Boolean {
        return System has :getDisplayMode && System.getDisplayMode() == System.DISPLAY_MODE_HIGH_POWER;
    }

    function onHide() as Void {
        _log.sleep();
    }

    //! Dipanggil HairApp.onStop: watch face diganti atau dimatikan dengan wajar.
    function stop() as Void {
        _log.stop();
    }

    function openApp(side as Number) as Boolean {
        return _data.openApp(side);
    }

    function onExitSleep() as Void {
        _awake = true;
        _unsure = false;
        _log.wake();
        _data.findQuota();
        WatchUi.requestUpdate();
    }

    function onEnterSleep() as Void {
        _awake = false;
        _unsure = false;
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
        if (dc has :setAntiAlias) {
            dc.setAntiAlias(true);
        }
        dc.setColor(Graphics.COLOR_BLACK, Graphics.COLOR_BLACK);
        dc.clear();

        var clock = System.getClockTime();
        var h = clock.hour;
        var m = clock.min;
        var sec = (h * 60 + m) * 60 + clock.sec;
        if (Sample.CLOCK >= 0) {
            h = Sample.CLOCK / 100;
            m = Sample.CLOCK % 100;
            sec = (h * 60 + m) * 60;
        }
        var nowM = Time.now();
        var now = nowM.value();
        var info = Gregorian.info(nowM, Time.FORMAT_SHORT);
        var dow = info.day_of_week as Number;
        var date = [FaceText.dow(dow), (info.day as Number).format("%d"), FaceText.mon(info.month as Number)];
        var s = _data.slots(now);
        var t = [FaceText.reset(s[0], now, sec, dow), FaceText.reset(s[1], now, sec, dow)];
        var vit = _data.vitals();
        var same = s[0].fam == s[1].fam;

        if (!_awake && System.getDeviceSettings().requiresBurnInProtection) {
            drawAod(dc, h, m, s, t, same, date, vit[0], vit[1]);
            _log.aod(System.getTimer() - began);
            return;
        }

        drawDate(dc, C, Y_DATE, date, Dial.oldest(s));
        drawClock(dc, C, Y_CLOCK, h, m, false);
        for (var i = 0; i < 2; i++) {
            drawArc(dc, i, s[i]);
            _col.draw(dc, C + (i == 0 ? -SLOT : SLOT), Y_HEAD, Y_NUM, Y_RESET, s[i], t[i][0], t[i][1], same);
        }
        drawVitals(dc, C, Y_VITAL, vit[0], vit[1], false);
        if (_awake) {
            _log.frame(System.getTimer() - began, Dial.oldest(s));
        }
    }

    //! Busur bezel satu provider: jalur 0..100%, tick 0/50/100 di sebelah dalam, isi 0..v warna level
    //! (redup kalau basi/perkiraan), bead berlubang di ujung isi. v = sisa 0..100 atau -1 (nggak ada data).
    function drawArc(dc as Graphics.Dc, side as Number, s as Slot) as Void {
        var v = s.left;
        var none = v < 0;
        var spent = !none && v <= 0;
        var dir = side == 0 ? Graphics.ARC_CLOCKWISE : Graphics.ARC_COUNTER_CLOCKWISE;
        var r = Hair.ARC_R;

        dc.setPenWidth(Hair.ARC_W);
        dc.setColor(spent ? 0x3A1214 : (none ? 0x222222 : 0x2A2A2A), Graphics.COLOR_TRANSPARENT);
        var full = Hair.arcCiq(side, 100);
        dc.drawArc(C, C, r, dir, full[0], full[1]);

        dc.setColor(none ? 0x2E2E2E : 0x4A4A4A, Graphics.COLOR_TRANSPARENT);
        for (var p = 0; p <= 100; p += 50) {
            dc.fillPolygon(Ink.rect(C, C, Hair.arcDeg(side, p), 165, 170, 0.75));
        }
        if (none) {
            return;
        }

        var lv = Dial.level(v);
        var col = (s.stale || s.est) ? DIM[lv] : LV[lv];
        dc.setColor(col, Graphics.COLOR_TRANSPARENT);
        if (v > 0) {
            var a = Hair.arcCiq(side, v);
            dc.drawArc(C, C, r, dir, a[0], a[1]);
        }
        var rad = Math.toRadians(Hair.arcDeg(side, v));
        var bx = C + r * Math.sin(rad);
        var by = C - r * Math.cos(rad);
        var bead = Hair.bead(v);
        dc.fillCircle(bx, by, bead[0]);
        dc.setColor(Graphics.COLOR_BLACK, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(bx, by, bead[0] - bead[1]);
    }

    //! "FRI 1 JAN"; kalau ada provider basi, umur data yang paling tua ikut ditulis amber: "FRI 1 · 45M AGO".
    function drawDate(dc as Graphics.Dc, cx as Number, y as Number, date as Array<String>, age as Number) as Void {
        var tr = 1.0;
        if (age <= 0) {
            Ink.tracked(dc, cx, y, _fDate, [date[0] + " ", date[1], " " + date[2]], [0x9CA0A6, RH, 0x9CA0A6], tr);
            return;
        }
        Ink.tracked(dc, cx, y, _fDate, [date[0] + " ", date[1] + "  ", FaceText.age(age)], [0x9CA0A6, RH, LV[1]], tr);
    }

    //! Jam digital 24 jam: digit di sel tetap (Hair.glyphX), titik dua = dua lingkaran di x = cx, simetris
    //! terhadap garis tengah digit. by = baseline mode aktif; always-on lebih kecil di garis tengah yang sama.
    function drawClock(dc as Graphics.Dc, cx as Number, by as Number, h as Number, m as Number, aod as Boolean) as Void {
        var t = Hair.clockText(h, m);
        var s = t[0] + t[1];
        var k = aod ? Hair.AOD : Hair.ACTIVE;
        if (aod && _fClockAod == null) {
            _fClockAod = WatchUi.loadResource(Rez.Fonts.ClockAod) as WatchUi.FontResource;
        }
        var font = (aod ? _fClockAod : _fClock) as WatchUi.FontResource;
        var base = Hair.clockBase(by, k);
        dc.setColor(aod ? 0x8A8A86 : RH, Graphics.COLOR_TRANSPARENT);
        for (var i = 0; i < 4; i++) {
            Ink.textB(dc, Hair.glyphX(cx, i, k), base, font, s.substring(i, i + 1) as String, Graphics.TEXT_JUSTIFY_LEFT);
        }
        var mid = base - k[3] / 2.0;
        var gap = k[3] * 0.18;
        dc.setColor(aod ? 0x4A4A4A : 0x6A6A6A, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(cx, mid - gap, aod ? 2.5 : 3.0);
        dc.fillCircle(cx, mid + gap, aod ? 2.5 : 3.0);
    }

    //! Hati + HR dan ikon baterai + persen, satu baris di tengah. HR tinggi terakota (bukan merah), baterai amber
    //! <= 20% dan oranye <= 10%: merah cuma untuk kuota kritis.
    function drawVitals(dc as Graphics.Dc, cx as Number, y as Number, hr as Number?, batt as Number, aod as Boolean) as Void {
        var f = aod ? _col.fAodSmall : _col.fVital;
        var hv = FaceText.vital(hr);
        var bv = batt.format("%d");
        var wh = dc.getTextWidthInPixels(hv, f);
        var wb = dc.getTextWidthInPixels(bv, f);
        var x = cx - (18 + wh + 24 + 26 + wb) / 2;
        var bc = FaceText.battColor(batt);

        Column.heart(dc, x, y, hr == null ? 0x3A3A3A : (aod ? 0x5E3426 : TC));
        dc.setColor(hr == null ? 0x555555 : (aod ? 0x7A7A76 : ((hr as Number) >= 145 ? TC : 0xC8CACC)), Graphics.COLOR_TRANSPARENT);
        Ink.textB(dc, x + 18, y, f, hv, Graphics.TEXT_JUSTIFY_LEFT);
        x += 18 + wh + 24;
        Column.battery(dc, x, y, batt, aod ? 0x4A4E54 : (bc >= 0 ? bc : 0x8A8E94));
        dc.setColor(aod ? (batt <= 20 ? 0x8C6120 : 0x7A7A76) : (bc >= 0 ? bc : 0xC8CACC), Graphics.COLOR_TRANSPARENT);
        Ink.textB(dc, x + 26, y, f, bv, Graphics.TEXT_JUSTIFY_LEFT);
    }

    //! Always-on (AMOLED, requiresBurnInProtection): tata letak sama tanpa busur, jam Thin 88 px abu di garis tengah yang
    //! sama, semua digeser +-6 px tiap menit (Shift.grid).
    function drawAod(dc as Graphics.Dc, h as Number, m as Number, s as Array<Slot>, t as Array<Array<String>>, same as Boolean,
            date as Array<String>, hr as Number?, batt as Number) as Void {
        var off = Shift.grid(m, 6);
        var cx = C + off[0];
        var dy = off[1];
        _col.label(dc, cx, Y_DATE + dy, date[0] + " " + date[1] + " " + date[2], 0x82868C);
        drawClock(dc, cx, Y_CLOCK + dy, h, m, true);
        for (var i = 0; i < 2; i++) {
            _col.drawAod(dc, cx + (i == 0 ? -SLOT : SLOT), Y_HEAD + 4 + dy, Y_NUM + dy, Y_RESET - 4 + dy, s[i], t[i][0], same);
        }
        drawVitals(dc, cx, Y_VITAL + dy, hr, batt, true);
    }
}

class HairDelegate extends WatchUi.WatchFaceDelegate {
    var _view as HairView;

    function initialize(view as HairView) {
        WatchFaceDelegate.initialize();
        _view = view;
    }

    //! Tahan (touch and hold) angka kuota = detail provider itu, tahan di tempat lain = app T3 Gauge.
    function onPress(e as WatchUi.ClickEvent) as Boolean {
        var xy = e.getCoordinates();
        var side = Press.side(xy[0], xy[1]);
        // Di Halo kolom kuota ada di bawah jam digital.
        side = (side >= 0 && xy[1] < 195) ? Press.APP : side;
        return side == Press.OUTSIDE ? false : _view.openApp(side);
    }
}
