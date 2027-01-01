import Toybox.Graphics;
import Toybox.Lang;
import Toybox.Math;

//! Helper gambar yang dipakai kedua watch face (Cermin dan Hairline). Sudut "desain": 0 = jam 12,
//! searah jarum jam.
module Ink {
    //! drawText dengan y = garis dasar (baseline), seperti SVG di mockup.
    function textB(dc as Graphics.Dc, x as Numeric, baseline as Numeric, font as Graphics.FontType, s as String, just as Number) as Void {
        dc.drawText(x, baseline - Graphics.getFontAscent(font), font, s, just);
    }

    //! Persegi panjang di sepanjang sudut deg dari radius r0 ke r1, setengah lebar hw (ujung datar).
    function rect(cx as Numeric, cy as Numeric, deg as Numeric, r0 as Numeric, r1 as Numeric, hw as Numeric) as Array<Graphics.Point2D> {
        var a = Math.toRadians(deg.toFloat());
        var dx = Math.sin(a);
        var dy = -Math.cos(a);
        var nx = -dy * hw;
        var ny = dx * hw;
        return [
            [cx + dx * r0 - nx, cy + dy * r0 - ny],
            [cx + dx * r1 - nx, cy + dy * r1 - ny],
            [cx + dx * r1 + nx, cy + dy * r1 + ny],
            [cx + dx * r0 + nx, cy + dy * r0 + ny]
        ] as Array<Graphics.Point2D>;
    }

    //! Sudut desain -> derajat drawArc Connect IQ (0 = jam 3, berlawanan jarum jam), 0 <= d < 360, pecahan dipertahankan.
    function ciqF(deg as Float) as Float {
        var d = 90.0 - deg;
        while (d < 0) {
            d += 360.0;
        }
        while (d >= 360) {
            d -= 360.0;
        }
        return d;
    }
}
