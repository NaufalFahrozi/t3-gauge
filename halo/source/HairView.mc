import Toybox.Graphics;
import Toybox.Lang;
import Toybox.Math;
import Toybox.System;
import Toybox.Time;
import Toybox.Time.Gregorian;
import Toybox.WatchUi;

//! Watch face "Hairline instrument" (docs/desain-watchface.md, bagian Hairline; mockup
//! docs/media/watchface-hairline-mockup.png): busur bezel tipis kiri Claude / kanan Gemini, jam digital
//! JetBrains Mono Light 24 jam, tanggal kapital bertracking, grup logo + angka kuota, HR + baterai.
//! Data: face-shared/FaceData.mc (sama dengan Cermin). Geometri murni: Hair.mc.
class HairView extends WatchUi.WatchFace {
    const C = 195;

    // Palet keluarga T3 Gauge (sama dengan Cermin): rhodium, terakota, level kuota normal / redup.
    const RH = 0xF2F2EE;
    const TC = 0xD97757;
    const LV = [0x2EA066, 0xE5A23D, 0xE5484D];   // ok / warn / crit
    const DIM = [0x1D6642, 0x8C6120, 0xA83236];  // basi / perkiraan

    // Garis dasar (baseline) tiap baris dan slot kolom kuota (C ± SLOT).
    // Tata letak seragam (keputusan Nopal + review 3 juri v0.7.0): label/logo di atas, angka 5h tepat
    // di bawahnya pada satu sumbu vertikal, 100% bersih tanpa dot/garis tambahan; sisa mingguan <= 10%
    // ditandai lewat perubahan warna label/logo menjadi merah #E5484D.
    // Koridor antara jam (209) dan baris vital (~296) = 87 px; blok 34 px (236..269) tepat di tengah
    // (27 px di atas, 27 px di bawah).
    const Y_DATE = 104;
    const Y_CLOCK = 209;
    const Y_QUOTA = 270;
    const Y_VITAL = 308;
    const SLOT = 64;
    const LOGO = 14;
    const LOGO_DY = 34;     // top logo = Y_QUOTA - 34 = 236 (236..250, 7 px di atas puncak angka 257)
    const TAG_DY = 22;      // baseline tag = Y_QUOTA - 22 = 248 (optik sejajar dengan pusat logo 243)
    const TAG_TR = 1.4;

    var _data as FaceData;
    var _log as FaceLog;
    var _awake as Boolean = true;
    var _buf as Graphics.BufferedBitmap?;
    // Isi yang sedang ada di _buf.
    var _min as Number = -1;
    var _pay as String?;
    var _hr as Number?;
    var _batt as Number = -1;
    var _age as Number = 0;          // umur data tertua yang tampil basi (detik)
    var _unsure as Boolean = false;  // tampil saat layar belum menyala penuh; dicek lagi tiap gambar

    var _fClock as WatchUi.FontResource;
    var _fClockAod as WatchUi.FontResource;
    var _fDate as WatchUi.FontResource;
    var _fNum as WatchUi.FontResource;
    var _fVital as WatchUi.FontResource;
    var _fLbl as WatchUi.FontResource;
    var _logo as Array<WatchUi.BitmapResource?> = new [12] as Array<WatchUi.BitmapResource?>;

    function initialize() {
        WatchFace.initialize();
        _data = new FaceData();
        _log = new FaceLog("h", _data);
        _fClock = WatchUi.loadResource(Rez.Fonts.Clock) as WatchUi.FontResource;
        _fClockAod = WatchUi.loadResource(Rez.Fonts.ClockAod) as WatchUi.FontResource;
        _fDate = WatchUi.loadResource(Rez.Fonts.Date) as WatchUi.FontResource;
        _fNum = WatchUi.loadResource(Rez.Fonts.Num) as WatchUi.FontResource;
        _fVital = WatchUi.loadResource(Rez.Fonts.Vital) as WatchUi.FontResource;
        _fLbl = WatchUi.loadResource(Rez.Fonts.Label) as WatchUi.FontResource;
    }

    //! Logo dimuat saat pertama dipakai: biasanya cuma dua keluarga provider yang tampil.
    function logo(i as Number) as WatchUi.BitmapResource {
        if (_logo[i] == null) {
            _logo[i] = WatchUi.loadResource([
                Rez.Drawables.LogoClaude,
                Rez.Drawables.LogoClaudeDim,
                Rez.Drawables.LogoClaudeCrit,
                Rez.Drawables.LogoGemini,
                Rez.Drawables.LogoGeminiDim,
                Rez.Drawables.LogoGeminiCrit,
                Rez.Drawables.LogoCodex,
                Rez.Drawables.LogoCodexDim,
                Rez.Drawables.LogoCodexCrit,
                Rez.Drawables.LogoOther,
                Rez.Drawables.LogoOtherDim,
                Rez.Drawables.LogoOtherCrit
            ][i]) as WatchUi.BitmapResource;
        }
        return _logo[i] as WatchUi.BitmapResource;
    }

    // ---------------------------------------------------------------- data (complication)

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

    function onHide() as Void {
        _log.sleep();
    }

    //! Dipanggil HairApp.onStop: watch face diganti atau dimatikan dengan wajar.
    function stop() as Void {
        _log.stop();
    }

    function displayOn() as Boolean {
        return System.getDisplayMode() == System.DISPLAY_MODE_HIGH_POWER;
    }

    function openApp() as Boolean {
        return _data.openApp();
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
        var clock = System.getClockTime();
        var h = clock.hour;
        var m = clock.min;
        if (Sample.CLOCK >= 0) {
            h = Sample.CLOCK / 100;
            m = Sample.CLOCK % 100;
        }
        if (!_awake && System.getDeviceSettings().requiresBurnInProtection) {
            clear(dc);
            drawFace(dc, h, m, true);
            _log.aod(System.getTimer() - began);
            return;
        }
        var buf = buffer();
        if (buf == null) {
            clear(dc);
            drawFace(dc, h, m, false);
        } else {
            refresh(buf, h, m);
            dc.drawBitmap(0, 0, buf);
        }
        _log.frame(System.getTimer() - began, _age);
    }

    //! Buffer seukuran layar di graphics pool (bukan heap app), atau null kalau penuh.
    function buffer() as Graphics.BufferedBitmap? {
        if (_buf == null) {
            try {
                _buf = Graphics.createBufferedBitmap({:width => 2 * C, :height => 2 * C}).get() as Graphics.BufferedBitmap?;
                _min = -1;
            } catch (e) {
            }
        }
        return _buf;
    }

    //! Sistem meminta gambar tiap detik, padahal isinya cuma berubah saat menit, kuota, atau HR/baterai berganti.
    function refresh(buf as Graphics.BufferedBitmap, h as Number, m as Number) as Void {
        var pay = _data.rawPayload();
        var vit = _data.vitals();
        if (h * 60 + m != _min || !(pay == null ? _pay == null : pay.equals(_pay))) {
            _min = h * 60 + m;
            _pay = pay;
            var dc = buf.getDc();
            clear(dc);
            drawFace(dc, h, m, false);
        } else if (vit[0] != _hr || vit[1] != _batt) {
            var dc = buf.getDc();
            dc.setColor(Graphics.COLOR_BLACK, Graphics.COLOR_BLACK);
            dc.fillRectangle(C - 90, Y_VITAL - 17, 180, 22);
            drawVitals(dc, C, Y_VITAL, vit[0], vit[1], false);
        }
        _hr = vit[0];
        _batt = vit[1];
    }

    function clear(dc as Graphics.Dc) as Void {
        if (dc has :setAntiAlias) {
            dc.setAntiAlias(true);
        }
        dc.setColor(Graphics.COLOR_BLACK, Graphics.COLOR_BLACK);
        dc.clear();
    }

    function drawFace(dc as Graphics.Dc, h as Number, m as Number, aod as Boolean) as Void {
        var nowM = Time.now();
        var info = Gregorian.info(nowM, Time.FORMAT_SHORT);
        var date = [FaceText.dow(info.day_of_week as Number), (info.day as Number).format("%d"), FaceText.mon(info.month as Number)];

        // Kuota per slot (Dial.quota): [sisa 5h, perkiraan, sisa 7d, basi] x slot 0, slot 1 + umur
        // provider basi paling tua (detik, 0 = semua segar).
        var q = _data.quota(nowM.value());
        var fam = _data.families();
        var tg = _data.tags();
        var same = fam[0] == fam[1];
        var vit = _data.vitals();
        if (aod) {
            drawAod(dc, h, m, q, fam, tg, same, date, vit[0], vit[1]);
            return;
        }
        _age = q[8];
        for (var i = 0; i < 2; i++) {
            var o = i * Dial.N;
            drawArc(dc, i, q[o], q[o + 1] == 1, q[o + 3] == 1);
        }
        drawDate(dc, C, Y_DATE, date, q[8], false);
        drawClock(dc, C, Y_CLOCK, h, m, false);
        for (var i = 0; i < 2; i++) {
            var o = i * Dial.N;
            drawQuota(dc, C, Y_QUOTA, i, q[o], q[o + 1] == 1, q[o + 2], q[o + 3] == 1, false, fam[i], tg[i], same);
        }
        drawVitals(dc, C, Y_VITAL, vit[0], vit[1], false);
    }

    //! Busur bezel satu provider: jalur 0..100%, tick 0/50/100 di sebelah dalam, isi 0..v warna level
    //! (redup kalau basi/perkiraan), bead berlubang di ujung isi. v = sisa 0..100 atau -1 (nggak ada data).
    function drawArc(dc as Graphics.Dc, side as Number, v as Number, est as Boolean, stale as Boolean) as Void {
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
            dc.fillPolygon(Ink.rect(C, C, Hair.arcDeg(side, p), 164, 170, 0.75));
        }
        if (none) {
            return;
        }

        var lv = Dial.level(v);
        var col = (stale || est) ? DIM[lv] : LV[lv];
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

    //! "THU 17 DEC" kapital bertracking; kalau ada provider basi, " · 45M" amber (umur provider basi paling tua).
    function drawDate(dc as Graphics.Dc, cx as Number, y as Number, date as Array<String>, age as Number, aod as Boolean) as Void {
        // Jarak huruf (3 px) sudah ada di font: lebar sebuah kata termasuk 3 px setelah huruf terakhirnya.
        var main = date[0] + " " + date[1] + " " + date[2];
        var suffix = age > 0 ? FaceText.ageShort(age) : "";
        var w = dc.getTextWidthInPixels(main + suffix, _fDate) - 3 + (age > 0 ? 25 : 0);
        var x = Math.round(cx - w / 2.0).toNumber();
        var grey = aod ? 0x6E7278 : 0x9CA0A6;
        x = word(dc, x, y, date[0] + " ", grey);
        x = word(dc, x, y, date[1], aod ? 0x8A8C90 : 0xDCDCD8);
        x = word(dc, x, y, " " + date[2], grey);
        if (age > 0) {
            // Titik pemisah di tengah celah 28 px.
            dc.setColor(aod ? 0x4A4A47 : 0x6A6A6A, Graphics.COLOR_TRANSPARENT);
            dc.fillCircle(x + 11, y - 5, 1.5);
            word(dc, x + 25, y, suffix, aod ? 0x8C6120 : LV[1]);
        }
    }

    function word(dc as Graphics.Dc, x as Number, y as Number, s as String, color as Number) as Number {
        dc.setColor(color, Graphics.COLOR_TRANSPARENT);
        Ink.textB(dc, x, y, _fDate, s, Graphics.TEXT_JUSTIFY_LEFT);
        return x + dc.getTextWidthInPixels(s, _fDate);
    }

    //! Label 11 px (lebar tiap huruf LBL px) dengan jarak huruf pecahan tr, mulai x.
    const LBL = 7;
    function label(dc as Graphics.Dc, x as Float, y as Number, s as String, color as Number, tr as Float) as Void {
        dc.setColor(color, Graphics.COLOR_TRANSPARENT);
        for (var i = 0; i < s.length(); i++) {
            Ink.textB(dc, Math.round(x), y, _fLbl, s.substring(i, i + 1) as String, Graphics.TEXT_JUSTIFY_LEFT);
            x += LBL + tr;
        }
    }

    //! Jam digital 24 jam: digit di sel tetap (Hair.glyphX), titik dua = dua lingkaran di x = cx, simetris
    //! terhadap garis tengah digit. by = baseline mode aktif; always-on lebih kecil di garis tengah yang sama.
    function drawClock(dc as Graphics.Dc, cx as Number, by as Number, h as Number, m as Number, aod as Boolean) as Void {
        var t = Hair.clockText(h, m);
        var s = t[0] + t[1];
        var k = aod ? Hair.AOD : Hair.ACTIVE;
        var font = aod ? _fClockAod : _fClock;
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

    //! Kolom kuota terpusat di sx = cx ± SLOT: logo monokrom 14 px (atau tag 4 huruf saat 2 slot 1 keluarga)
    //! di atas, angka sisa 5 jam tepat di bawahnya pada sumbu yang sama — tanpa dot/garis tambahan.
    //! Sisa mingguan <= 10%: label/logo menyala merah #E5484D (redup saat basi; selalu abu di always-on).
    function drawQuota(dc as Graphics.Dc, cx as Number, y as Number, side as Number, v as Number,
            est as Boolean, week as Number, stale as Boolean, aod as Boolean,
            famIdx as Number, tag as String, useTag as Boolean) as Void {
        var none = v < 0;
        var txt = none ? "--" : ((est ? "~" : "") + v.format("%d"));
        var sx = cx + (side == 0 ? -SLOT : SLOT);
        var weekCrit = !aod && !none && week >= 0 && week <= 10;

        if (useTag) {
            var tagCol;
            if (aod) {
                tagCol = none ? 0x3E3E3E : (stale ? 0x4A4A47 : 0x686C72);
            } else if (weekCrit) {
                tagCol = (stale || est) ? DIM[2] : LV[2];
            } else {
                tagCol = (none || stale) ? 0x55585E : 0x80848A;
            }
            label(dc, sx - (LBL * tag.length() + TAG_TR * (tag.length() - 1)) / 2, y - TAG_DY, tag, tagCol, TAG_TR);
        } else {
            var variant = (none || stale || aod) ? 1 : (weekCrit ? 2 : 0);
            dc.drawBitmap(sx - LOGO / 2, y - LOGO_DY, logo(famIdx * 3 + variant));
        }

        var col;
        if (aod) {
            col = none ? 0x3E3E3E : (stale ? 0x4A4A47 : (v <= 10 ? 0x7E2A2D : 0x7A7A76));
        } else if (none) {
            col = 0x555555;
        } else if (stale || est) {
            col = 0x7A7A76;
        } else {
            col = v <= 30 ? LV[Dial.level(v)] : 0xDCDCD8;
        }
        dc.setColor(col, Graphics.COLOR_TRANSPARENT);
        Ink.textB(dc, sx, y, _fNum, txt, Graphics.TEXT_JUSTIFY_CENTER);
    }

    //! "62 BPM   78 PWR" di-center: angka 16 px (sedikit lebih redup dari angka kuota, supaya kuota tetap
    //! yang utama) + label 11 px bertracking. HR tinggi terakota (bukan merah),
    //! baterai amber <= 20% dan oranye + LOW <= 10% (merah eksklusif kuota kritis). Always-on seperti Cermin:
    //! tanpa label (lebih sedikit piksel menyala), HR ditandai titik "detak" kecil di kirinya kalau ada.
    function drawVitals(dc as Graphics.Dc, cx as Number, y as Number, hr as Number?, batt as Number, aod as Boolean) as Void {
        var tr = 1.5;
        var inner = 4;
        var gap = aod ? 24 : 20;
        var hv = FaceText.vital(hr);
        var bv = batt.format("%d");
        var bl = batt <= 10 ? "LOW" : "PWR";
        var wh = dc.getTextWidthInPixels(hv, _fVital);
        var wb = dc.getTextWidthInPixels(bv, _fVital);
        var w1 = aod ? 0 : inner + 3 * LBL + 2 * tr;
        var w2 = w1;
        // Always-on: titik "detak" (r 2 + celah 5) ikut dihitung lebarnya supaya seluruh baris tetap di tengah.
        var dot = (aod && hr != null) ? 9 : 0;
        var x = cx - (dot + wh + w1 + gap + wb + w2) / 2 + dot;

        var lblC = 0x80848A;
        if (dot > 0) {
            dc.setColor(0x7A4232, Graphics.COLOR_TRANSPARENT);
            dc.fillCircle(x - 7, y - 6, 2);
        }
        dc.setColor(aod ? 0x6E6E6A : (hr == null ? 0x555555 : ((hr as Number) >= 145 ? TC : 0xB4B8BE)), Graphics.COLOR_TRANSPARENT);
        Ink.textB(dc, x, y, _fVital, hv, Graphics.TEXT_JUSTIFY_LEFT);
        if (!aod) {
            label(dc, x + wh + inner, y, "BPM", lblC, tr);
        }
        x += wh + w1 + gap;

        var bc = FaceText.battColor(batt);
        dc.setColor(aod ? (batt <= 20 ? 0x8C6120 : 0x6E6E6A) : (bc >= 0 ? bc : 0xB4B8BE), Graphics.COLOR_TRANSPARENT);
        Ink.textB(dc, x, y, _fVital, bv, Graphics.TEXT_JUSTIFY_LEFT);
        if (!aod) {
            label(dc, x + wb + inner, y, bl, batt <= 10 ? 0xE07B39 : lblC, tr);
        }
    }

    //! Always-on (AMOLED, requiresBurnInProtection): tata letak sama dengan mode aktif tanpa busur, jam
    //! JetBrains Mono Thin 88 px abu di garis tengah yang sama, semua digeser ±6 px tiap menit (Shift.grid).
    function drawAod(dc as Graphics.Dc, h as Number, m as Number, q as Array<Number>,
            fam as Array<Number>, tg as Array<String>, same as Boolean,
            date as Array<String>, hr as Number?, batt as Number) as Void {
        var off = Shift.grid(m, 6);
        var cx = C + off[0];
        var dy = off[1];
        drawDate(dc, cx, Y_DATE + dy, date, q[8], true);
        drawClock(dc, cx, Y_CLOCK + dy, h, m, true);
        for (var i = 0; i < 2; i++) {
            var o = i * Dial.N;
            drawQuota(dc, cx, Y_QUOTA + dy, i, q[o], q[o + 1] == 1, q[o + 2], q[o + 3] == 1, true, fam[i], tg[i], same);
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

    //! Tahan (touch and hold) di area dial (r <= 150 dari pusat) membuka app T3 Gauge, sama dengan Cermin.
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
