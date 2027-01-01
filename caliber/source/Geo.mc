import Toybox.Lang;
import Toybox.Math;

//! Geometri watch face. Sudut "desain": 0° = jam 12, searah jarum jam (seperti mockup
//! docs/media/watchface-chrono-mockup.html). Pusat layar (195, 195).
module Geo {
    const CX = 195;
    const CY = 195;

    //! Titik di radius r pada sudut desain deg, relatif ke pusat (cx, cy).
    function pt(cx as Numeric, cy as Numeric, r as Numeric, deg as Numeric) as [Float, Float] {
        var a = Math.toRadians(deg.toFloat());
        return [cx + r * Math.sin(a), cy - r * Math.cos(a)] as [Float, Float];
    }

    function hourDeg(h as Number, m as Numeric) as Float {
        return (((h % 12) + m / 60.0) * 30.0).toFloat();
    }

    function minDeg(m as Numeric) as Float {
        return (m * 6.0).toFloat();
    }

    //! true kalau jarum (dari pusat layar, panjang len) melintasi kotak
    //! [boxCx-halfW .. boxCx+halfW] x [boxTop .. boxBottom]: bagian jarum yang ada di rentang x dan di rentang y
    //! kotak harus beririsan.
    function handHits(deg as Numeric, len as Number, boxCx as Number, boxTop as Number, boxBottom as Number, halfW as Number) as Boolean {
        var a = Math.toRadians(deg.toFloat());
        var d = [Math.sin(a), -Math.cos(a)];
        var lo = [boxCx - halfW - CX, boxTop - CY];
        var hi = [boxCx + halfW - CX, boxBottom - CY];
        var from = 0.0;
        var to = len.toFloat();
        for (var i = 0; i < 2; i++) {
            if (d[i].abs() < 0.0001) {
                if (lo[i] > 0 || hi[i] < 0) {
                    return false;
                }
            } else {
                var k0 = lo[i] / d[i];
                var k1 = hi[i] / d[i];
                if (k0 > k1) {
                    var t = k0;
                    k0 = k1;
                    k1 = t;
                }
                from = k0 > from ? k0 : from;
                to = k1 < to ? k1 : to;
            }
        }
        return from <= to;
    }
}
