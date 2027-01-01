import Toybox.Graphics;
import Toybox.Lang;
import Toybox.WatchUi;

//! Kolom kuota satu provider, dipakai Caliber dan Halo supaya keduanya terbaca dengan cara yang sama:
//!   baris atas   logo (atau tag 4 huruf kalau dua slot satu keluarga) + "7D 22" kalau sisa mingguan <= 30%,
//!                atau "7D TUE" kalau mingguan yang sedang membatasi
//!   angka        sisa kuota, 48 px. Habis: jam reset mengambil tempatnya, karena itu yang dicari
//!   baris bawah  jam reset berikutnya (EMPTY kalau habis, EST kalau perkiraan, FULL kalau penuh)
//! Merah = sisa <= 10%, amber = 11..30%. Angka basi abu, jam reset tetap terang: waktunya tetap benar tanpa laptop.
class Column {
    const RH = 0xF2F2EE;
    const LV = [0x2EA066, 0xE5A23D, 0xE5484D];
    const GREY = 0x7A7E84;
    const TIME = 0xC4C8CE;

    var fLabel as WatchUi.FontResource;
    var fVital as WatchUi.FontResource;
    var fAod as WatchUi.FontResource;
    var fAodSmall as WatchUi.FontResource;
    var _fQuota as WatchUi.FontResource;
    var _fQuota3 as WatchUi.FontResource;
    var _fSpent as WatchUi.FontResource;
    var _fReset as WatchUi.FontResource;
    var _fTilde as WatchUi.FontResource;
    var _logo as Array<WatchUi.BitmapResource?>;   // keluarga * 2 + redup; dimuat saat pertama dipakai

    function initialize() {
        fLabel = WatchUi.loadResource(Rez.Fonts.Label) as WatchUi.FontResource;
        fVital = WatchUi.loadResource(Rez.Fonts.Vital) as WatchUi.FontResource;
        fAod = WatchUi.loadResource(Rez.Fonts.Aod) as WatchUi.FontResource;
        fAodSmall = WatchUi.loadResource(Rez.Fonts.AodSmall) as WatchUi.FontResource;
        _fQuota = WatchUi.loadResource(Rez.Fonts.Quota) as WatchUi.FontResource;
        _fQuota3 = WatchUi.loadResource(Rez.Fonts.Quota3) as WatchUi.FontResource;
        _fSpent = WatchUi.loadResource(Rez.Fonts.Spent) as WatchUi.FontResource;
        _fReset = WatchUi.loadResource(Rez.Fonts.Reset) as WatchUi.FontResource;
        _fTilde = WatchUi.loadResource(Rez.Fonts.Tilde) as WatchUi.FontResource;
        _logo = [null, null, null, null, null, null, null, null] as Array<WatchUi.BitmapResource?>;
    }

    function logo(fam as Number, dim as Boolean) as WatchUi.BitmapResource {
        var i = fam * 2 + (dim ? 1 : 0);
        if (_logo[i] == null) {
            var ids = [Rez.Drawables.LogoClaude, Rez.Drawables.LogoClaudeDim, Rez.Drawables.LogoGemini, Rez.Drawables.LogoGeminiDim,
                Rez.Drawables.LogoCodex, Rez.Drawables.LogoCodexDim, Rez.Drawables.LogoOther, Rez.Drawables.LogoOtherDim];
            _logo[i] = WatchUi.loadResource(ids[i]) as WatchUi.BitmapResource;
        }
        return _logo[i] as WatchUi.BitmapResource;
    }

    //! Teks keterangan mingguan di samping logo, "" kalau mingguan nggak perlu perhatian.
    static function weekText(s as Slot, resetDay as String) as String {
        if (s.weekly) {
            return resetDay.length() > 0 ? "7D " + resetDay : "7D";
        }
        return (s.week >= 0 && s.week <= 30) ? "7D " + s.week : "";
    }

    //! yTop = tengah baris atas, yNum = baseline angka, yLow = baseline baris bawah. hhmm/day = jam dan hari reset
    //! ("" = nggak ada / hari ini). useTag = dua slot satu keluarga.
    function draw(dc as Graphics.Dc, cx as Number, yTop as Number, yNum as Number, yLow as Number, s as Slot, hhmm as String, day as String, useTag as Boolean) as Void {
        var none = s.left < 0;
        var old = s.stale || s.est;
        drawHead(dc, cx, yTop, s, weekText(s, day), useTag, none || s.stale);

        if (s.spent()) {
            dc.setColor(RH, Graphics.COLOR_TRANSPARENT);
            Ink.textB(dc, cx, yNum - 6, _fSpent, hhmm, Graphics.TEXT_JUSTIFY_CENTER);
            label(dc, cx, yLow, "EMPTY", s.stale ? 0xA83236 : LV[2]);
            return;
        }
        var txt = none ? "--" : s.left.format("%d");
        var font = s.left >= 100 ? _fQuota3 : _fQuota;
        dc.setColor(none ? 0x555555 : (old ? GREY : (s.left <= 30 ? LV[Dial.level(s.left)] : RH)), Graphics.COLOR_TRANSPARENT);
        Ink.textB(dc, cx, yNum - (s.left >= 100 ? 3 : 0), font, txt, Graphics.TEXT_JUSTIFY_CENTER);
        if (s.est) {
            Ink.textB(dc, cx - dc.getTextWidthInPixels(txt, font) / 2 - 1, yNum - 9, _fTilde, "~", Graphics.TEXT_JUSTIFY_RIGHT);
        }
        if (none) {
            return;
        }
        if (s.est) {
            label(dc, cx, yLow, "EST", GREY);
        } else if (s.left >= 100) {
            label(dc, cx, yLow, "FULL", GREY);
        } else if (hhmm.length() > 0) {
            drawReset(dc, cx, yLow, hhmm);
        }
    }

    function drawHead(dc as Graphics.Dc, cx as Number, y as Number, s as Slot, wk as String, useTag as Boolean, dim as Boolean) as Void {
        var tagW = useTag ? dc.getTextWidthInPixels(s.tag, fLabel) : 18;
        var wkW = wk.length() > 0 ? dc.getTextWidthInPixels(wk, fLabel) + 6 : 0;
        var x = cx - (tagW + wkW) / 2;
        if (useTag) {
            dc.setColor(dim ? 0x5E6268 : 0xB4B8BE, Graphics.COLOR_TRANSPARENT);
            Ink.textB(dc, x, y + 6, fLabel, s.tag, Graphics.TEXT_JUSTIFY_LEFT);
        } else {
            dc.drawBitmap(x, y - 9, logo(s.fam, dim));
        }
        if (wkW > 0) {
            dc.setColor(s.stale ? GREY : ((s.week >= 0 && s.week <= 30) ? LV[Dial.level(s.week)] : 0x9CA0A6), Graphics.COLOR_TRANSPARENT);
            Ink.textB(dc, x + tagW + 6, y + 6, fLabel, wk, Graphics.TEXT_JUSTIFY_LEFT);
        }
    }

    function label(dc as Graphics.Dc, cx as Number, y as Number, t as String, color as Number) as Void {
        dc.setColor(color, Graphics.COLOR_TRANSPARENT);
        Ink.textB(dc, cx, y, fLabel, t, Graphics.TEXT_JUSTIFY_CENTER);
    }

    //! Panah melingkar kecil + jam reset, di-center bersama.
    function drawReset(dc as Graphics.Dc, cx as Number, y as Number, hhmm as String) as Void {
        var w = dc.getTextWidthInPixels(hhmm, _fReset);
        var x = cx - (w + 17) / 2;
        var gx = x + 6;
        var gy = y - 7;
        dc.setColor(GREY, Graphics.COLOR_TRANSPARENT);
        dc.setPenWidth(2);
        dc.drawArc(gx, gy, 5, Graphics.ARC_CLOCKWISE, 20, 75);
        dc.fillPolygon([[gx + 1, gy - 9], [gx + 1, gy - 1], [gx + 6, gy - 5]]);
        dc.setColor(TIME, Graphics.COLOR_TRANSPARENT);
        Ink.textB(dc, x + 17, y, _fReset, hhmm, Graphics.TEXT_JUSTIFY_LEFT);
    }

    //! Always-on: angka dan jam reset saja, abu, tanpa warna status.
    function drawAod(dc as Graphics.Dc, cx as Number, yTop as Number, yNum as Number, yLow as Number, s as Slot, hhmm as String, useTag as Boolean) as Void {
        if (useTag) {
            label(dc, cx, yTop + 6, s.tag, 0x6E7278);
        } else {
            dc.drawBitmap(cx - 9, yTop - 9, logo(s.fam, true));
        }
        dc.setColor(s.stale ? 0x62666C : 0x9A9A96, Graphics.COLOR_TRANSPARENT);
        Ink.textB(dc, cx, yNum - 5, fAod, s.left < 0 ? "--" : ((s.est ? "~" : "") + s.left), Graphics.TEXT_JUSTIFY_CENTER);
        if (hhmm.length() > 0 && s.left < 100) {
            dc.setColor(0x7E8288, Graphics.COLOR_TRANSPARENT);
            Ink.textB(dc, cx, yLow, fAodSmall, hhmm, Graphics.TEXT_JUSTIFY_CENTER);
        }
    }

    //! Hati kecil sebelum angka HR, selebar 13 px, berdiri di baseline y.
    static function heart(dc as Graphics.Dc, x as Numeric, y as Numeric, color as Number) as Void {
        dc.setColor(color, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(x + 3.5, y - 9, 3.4);
        dc.fillCircle(x + 9.5, y - 9, 3.4);
        dc.fillPolygon([[x + 0.6, y - 7.4], [x + 12.4, y - 7.4], [x + 6.5, y - 0.5]]);
    }

    //! Ikon baterai mendatar 18x10 dengan isi sesuai persen, berdiri 2 px di atas baseline y.
    static function battery(dc as Graphics.Dc, x as Numeric, y as Numeric, pct as Number, color as Number) as Void {
        dc.setColor(color, Graphics.COLOR_TRANSPARENT);
        dc.setPenWidth(1);
        dc.drawRoundedRectangle(x, y - 13, 18, 10, 2);
        dc.fillRectangle(x + 19, y - 10, 2, 4);
        var w = 14 * pct / 100;
        dc.fillRectangle(x + 2, y - 11, w < 1 ? 1 : w, 6);
    }
}
