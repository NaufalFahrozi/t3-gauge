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

    //! Sudut desain -> derajat drawArc Connect IQ (0° = jam 3, berlawanan jarum jam), 0..359.
    function ciq(deg as Numeric) as Number {
        var d = (90 - deg.toFloat()).toNumber() % 360;
        return d < 0 ? d + 360 : d;
    }

    //! Skala subdial 270° dari 225° (0%) searah jarum jam.
    function subAngle(pct as Numeric) as Float {
        return 225.0 + 270.0 * pct.toFloat() / 100.0;
    }

    function hourDeg(h as Number, m as Numeric) as Float {
        return (((h % 12) + m / 60.0) * 30.0).toFloat();
    }

    function minDeg(m as Numeric) as Float {
        return (m * 6.0).toFloat();
    }

    //! true kalau jarum (dari pusat layar, panjang len) melintasi kotak [boxCx-halfW .. boxCx+halfW] x
    //! [boxTop .. boxBottom]. Yang dicek titik tiap 3 px sepanjang jarum (k = 0, 3, 6, ...), dihitung sebagai selang k
    //! per sumbu supaya nggak perlu loop.
    function handHits(deg as Numeric, len as Number, boxCx as Number, boxTop as Number, boxBottom as Number, halfW as Number) as Boolean {
        var a = Math.toRadians(deg.toFloat());
        var s = [0.0, len.toFloat()] as Array<Float>;
        return cut(s, Math.sin(a).toFloat(), boxCx - halfW - CX, boxCx + halfW - CX) && cut(s, -Math.cos(a).toFloat(), boxTop - CY, boxBottom - CY)
            && Math.ceil(s[0] / 3.0) * 3 <= s[1];
    }

    //! Persempit selang k di s ke lo <= d * k <= hi; false kalau jadi kosong.
    function cut(s as Array<Float>, d as Float, lo as Number, hi as Number) as Boolean {
        if (d.abs() < 0.0001) {
            return lo <= 0 && hi >= 0;
        }
        var k0 = (d > 0 ? lo : hi) / d;
        var k1 = (d > 0 ? hi : lo) / d;
        if (k0 > s[0]) {
            s[0] = k0;
        }
        if (k1 < s[1]) {
            s[1] = k1;
        }
        return s[0] <= s[1];
    }
}
