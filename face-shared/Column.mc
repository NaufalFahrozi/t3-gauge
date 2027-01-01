import Toybox.Graphics;
import Toybox.Lang;
import Toybox.WatchUi;

//! Bagian kecil yang sama di Caliber dan Halo: kuota satu provider, dan baris HR + baterai.
//!
//! Watch face cuma menjawab "jam berapa" dan "masih aman nggak". Jadi per provider: logo (atau tag akun kalau dua slot
//! satu keluarga) + satu angka sisa. Jam reset baru muncul kalau sisanya <= 30%, saat itulah waktunya dicari.
//! Limit mingguan, umur data per provider, dan lainnya ada di glance dan app.
class Column {
    const RH = 0xDCDCD8;
    const LV = [0x2EA066, 0xE5A23D, 0xE5484D];
    const GREY = 0x6A6E74;
    const QUIET = 0x8E9298;

    var fLabel as WatchUi.FontResource;
    var fSmall as WatchUi.FontResource;
    var _fNum as WatchUi.FontResource;
    var _logo as Array<WatchUi.BitmapResource?>;   // keluarga * 2 + redup; dimuat saat pertama dipakai

    function initialize() {
        fLabel = WatchUi.loadResource(Rez.Fonts.Label) as WatchUi.FontResource;
        fSmall = WatchUi.loadResource(Rez.Fonts.Small) as WatchUi.FontResource;
        _fNum = WatchUi.loadResource(Rez.Fonts.Num) as WatchUi.FontResource;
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

    //! Jam reset yang perlu tampil, "" kalau kuotanya masih lega. t = FaceText.reset: [jam, hari kalau bukan hari ini].
    static function resetText(s as Slot, t as Array<String>) as String {
        if (s.left < 0 || s.left > 30 || s.est) {
            return "";
        }
        return t[1].length() > 0 ? t[1] : t[0];
    }

    //! yTop = tengah logo, yNum = baseline angka, yLow = baseline jam reset. useTag = dua slot satu keluarga.
    function draw(dc as Graphics.Dc, cx as Number, yTop as Number, yNum as Number, yLow as Number, s as Slot, when as String,
            useTag as Boolean, aod as Boolean) as Void {
        var old = s.left < 0 || s.stale || s.est;
        if (useTag) {
            label(dc, cx, yTop + 6, s.tag, (old || aod) ? GREY : QUIET);
        } else {
            dc.drawBitmap(cx - 9, yTop - 9, logo(s.fam, old || aod));
        }
        var color = old ? GREY : (aod ? 0x8A8A86 : (s.left <= 30 ? LV[Dial.level(s.left)] : RH));
        dc.setColor(color, Graphics.COLOR_TRANSPARENT);
        Ink.textB(dc, cx, yNum, _fNum, s.left < 0 ? "--" : s.left.format("%d"), Graphics.TEXT_JUSTIFY_CENTER);
        if (when.length() > 0) {
            label(dc, cx, yLow, when, aod ? GREY : 0xA8ACB2);
        }
    }

    function label(dc as Graphics.Dc, cx as Number, y as Number, t as String, color as Number) as Void {
        dc.setColor(color, Graphics.COLOR_TRANSPARENT);
        Ink.textB(dc, cx, y, fLabel, t, Graphics.TEXT_JUSTIFY_CENTER);
    }

    //! Hati + HR dan ikon baterai + persen, satu baris abu di tengah. Baterai amber <= 20%, oranye <= 10%; merah cuma
    //! untuk kuota.
    function vitals(dc as Graphics.Dc, cx as Number, y as Number, hr as Number?, batt as Number) as Void {
        var hv = FaceText.vital(hr);
        var bv = batt.format("%d");
        var wh = dc.getTextWidthInPixels(hv, fSmall);
        var x = cx - (17 + wh + 20 + 25 + dc.getTextWidthInPixels(bv, fSmall)) / 2;
        var bc = FaceText.battColor(batt);
        bc = bc >= 0 ? bc : QUIET;
        heart(dc, x, y, hr == null ? 0x3A3A3A : 0x9A5A45);
        dc.setColor(hr == null ? 0x555555 : QUIET, Graphics.COLOR_TRANSPARENT);
        Ink.textB(dc, x + 17, y, fSmall, hv, Graphics.TEXT_JUSTIFY_LEFT);
        x += 17 + wh + 20;
        battery(dc, x, y, batt, bc == QUIET ? GREY : bc);
        dc.setColor(bc, Graphics.COLOR_TRANSPARENT);
        Ink.textB(dc, x + 25, y, fSmall, bv, Graphics.TEXT_JUSTIFY_LEFT);
    }

    //! Hati kecil sebelum angka HR, selebar 13 px, berdiri di baseline y.
    static function heart(dc as Graphics.Dc, x as Numeric, y as Numeric, color as Number) as Void {
        dc.setColor(color, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(x + 3.5, y - 9, 3.4);
        dc.fillCircle(x + 9.5, y - 9, 3.4);
        dc.fillPolygon([[x + 0.6, y - 7.4], [x + 12.4, y - 7.4], [x + 6.5, y - 0.5]]);
    }

    //! Ikon baterai mendatar 18x10 dengan isi sesuai persen, berdiri 1 px di atas baseline y.
    static function battery(dc as Graphics.Dc, x as Numeric, y as Numeric, pct as Number, color as Number) as Void {
        dc.setColor(color, Graphics.COLOR_TRANSPARENT);
        dc.setPenWidth(1);
        dc.drawRoundedRectangle(x, y - 12, 18, 10, 2);
        dc.fillRectangle(x + 19, y - 9, 2, 4);
        var w = 14 * pct / 100;
        dc.fillRectangle(x + 2, y - 10, w < 1 ? 1 : w, 6);
    }
}
