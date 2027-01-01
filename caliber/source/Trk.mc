import Toybox.Graphics;
import Toybox.Lang;
import Toybox.Math;

//! Teks bertracking pecahan (label BPM / PWR / umur) dan warna redup, cuma dipakai Caliber.
module Trk {
    //! Lebar teks bertracking: tracking cuma di antara karakter (len - 1), bukan setelah yang terakhir,
    //! supaya teks yang di-center nggak bergeser ke kiri.
    function trackedWidth(dc as Graphics.Dc, font as Graphics.FontType, s as String, tr as Float) as Float {
        var n = s.length();
        return dc.getTextWidthInPixels(s, font) + (n > 1 ? tr * (n - 1) : 0.0);
    }

    //! Teks bertracking (letter-spacing) di-center di x; segs digambar berurutan dengan warna masing-masing.
    function tracked(dc as Graphics.Dc, x as Numeric, baseline as Numeric, font as Graphics.FontType, segs as Array<String>, colors as Array<Number>, tr as Float) as Void {
        var all = "";
        for (var i = 0; i < segs.size(); i++) {
            all += segs[i];
        }
        var cur = x - trackedWidth(dc, font, all, tr) / 2;
        for (var i = 0; i < segs.size(); i++) {
            cur = trackedAt(dc, cur, baseline, font, segs[i], colors[i], tr);
        }
    }

    //! Gambar per karakter mulai x; mengembalikan x setelah karakter terakhir (+ tracking).
    function trackedAt(dc as Graphics.Dc, x as Numeric, baseline as Numeric, font as Graphics.FontType, s as String, color as Number, tr as Float) as Float {
        dc.setColor(color, Graphics.COLOR_TRANSPARENT);
        var cur = x.toFloat();
        var chars = s.toCharArray();
        for (var i = 0; i < chars.size(); i++) {
            var ch = chars[i].toString();
            Ink.textB(dc, Math.round(cur), baseline, font, ch, Graphics.TEXT_JUSTIFY_LEFT);
            cur += dc.getTextWidthInPixels(ch, font) + tr;
        }
        return cur;
    }

    //! Warna dikali pct/100 di atas hitam (pengganti opacity).
    function fade(c as Number, pct as Number) as Number {
        return ((((c >> 16) & 0xFF) * pct / 100) << 16) | ((((c >> 8) & 0xFF) * pct / 100) << 8) | ((c & 0xFF) * pct / 100);
    }
}
