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
    //! [boxCx-halfW .. boxCx+halfW] x [boxTop .. boxBottom]. Dicek tiap 3 px sepanjang jarum.
    function handHits(deg as Numeric, len as Number, boxCx as Number, boxTop as Number, boxBottom as Number, halfW as Number) as Boolean {
        var a = Math.toRadians(deg.toFloat());
        var dx = Math.sin(a);
        var dy = -Math.cos(a);
        for (var k = 0; k <= len; k += 3) {
            var x = CX + dx * k;
            var y = CY + dy * k;
            if (x >= boxCx - halfW && x <= boxCx + halfW && y >= boxTop && y <= boxBottom) {
                return true;
            }
        }
        return false;
    }
}
