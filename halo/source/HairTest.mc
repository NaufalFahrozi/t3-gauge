import Toybox.Lang;
import Toybox.Test;

function nearF(a as Numeric, b as Numeric) as Boolean {
    var d = a.toFloat() - b.toFloat();
    return d < 0.01 && d > -0.01;
}

//! Busur simetris: 0% di bawah (202/158), 50% di jam 9/3, 100% di atas (338/22); di luar 0..100 dipotong.
(:test)
function test_hair_arc_deg(logger as Logger) as Boolean {
    return nearF(Hair.arcDeg(0, 0), 202) && nearF(Hair.arcDeg(0, 50), 270) && nearF(Hair.arcDeg(0, 100), 338)
        && nearF(Hair.arcDeg(1, 0), 158) && nearF(Hair.arcDeg(1, 50), 90) && nearF(Hair.arcDeg(1, 100), 22)
        && nearF(Hair.arcDeg(0, -5), 202) && nearF(Hair.arcDeg(1, 140), 22)
        && nearF(Hair.arcDeg(0, 58) + Hair.arcDeg(1, 58), 360);
}

//! Derajat drawArc (0 = jam 3, berlawanan jarum jam): Claude 0% di 248, 100% di 112; Gemini 0% di 292, 100% di 68.
(:test)
function test_hair_arc_ciq(logger as Logger) as Boolean {
    var c = Hair.arcCiq(0, 100);
    var g = Hair.arcCiq(1, 100);
    var g50 = Hair.arcCiq(1, 50);
    return nearF(c[0], 248) && nearF(c[1], 112) && nearF(g[0], 292) && nearF(g[1], 68) && nearF(g50[1], 0);
}

(:test)
function test_hair_bead(logger as Logger) as Boolean {
    var ok = Hair.bead(58);
    var lo = Hair.bead(11);
    var cr = Hair.bead(10);
    var z = Hair.bead(0);
    // Lubang (luar - cincin) selalu >= 2,6 px supaya bead tetap berlubang di semua state.
    return nearF(ok[0], 4.5) && nearF(ok[1], 1.6) && nearF(lo[0], 4.5) && nearF(cr[0], 4.0) && nearF(cr[1], 1.4)
        && nearF(z[0], 4.0) && cr[0] - cr[1] >= 2.59 && ok[0] - ok[1] >= 2.59;
}

//! Selalu 24 jam dengan nol di depan.
(:test)
function test_hair_clock_text(logger as Logger) as Boolean {
    var a = Hair.clockText(9, 5);
    var b = Hair.clockText(23, 48);
    var c = Hair.clockText(0, 0);
    return a[0].equals("09") && a[1].equals("05") && b[0].equals("23") && b[1].equals("48")
        && c[0].equals("00") && c[1].equals("00");
}

//! Jam simetris terhadap pusat di kedua mode: titik dua tepat di x = 195, sel nggak bertumpuk, glyph di
//! tengah sel, dan seluruh jam muat di layar.
(:test)
function test_hair_digit_layout(logger as Logger) as Boolean {
    var cx = Hair.C;
    var ks = [Hair.ACTIVE, Hair.AOD];
    for (var j = 0; j < 2; j++) {
        var k = ks[j];
        var left = Hair.digitX(cx, 0, k);
        var right = Hair.digitX(cx, 3, k) + k[0];
        var colonL = Hair.digitX(cx, 1, k) + k[0];
        var colonR = Hair.digitX(cx, 2, k);
        logger.debug("digits " + left + ".." + right + " colon " + colonL + ".." + colonR);
        if (!(left + right == 2 * cx && colonL + colonR == 2 * cx && colonR - colonL == k[1]
            && Hair.digitX(cx, 1, k) - Hair.digitX(cx, 0, k) == k[0]
            && (Hair.glyphX(cx, 0, k) * 2 + k[2] - (left * 2 + k[0])).abs() <= 1
            && left > 0 && right < 390)) {
            return false;
        }
    }
    return true;
}

//! Jam always-on lebih kecil tapi garis tengah digitnya sama dengan mode aktif.
(:test)
function test_hair_clock_base(logger as Logger) as Boolean {
    var by = 209;
    var a = Hair.clockBase(by, Hair.ACTIVE);
    var b = Hair.clockBase(by, Hair.AOD);
    return a == by && (2 * b - Hair.AOD[3] - (2 * a - Hair.ACTIVE[3])).abs() <= 1;
}

(:test)
function test_hair_group_left(logger as Logger) as Boolean {
    return Hair.groupLeft(131, 40) == 111 && Hair.groupLeft(259, 41) == 239 && Hair.groupLeft(195, 0) == 195;
}

//! Layout kolom kuota tumpuk Hairline (Label-Top, 0 dot/bar tambahan, weekly <= 10% lewat warna label/logo):
//! blok 34 px (236..269) tepat di tengah koridor jam (209) -> baris vital (~296): 27 px di atas, 27 px di bawah.
(:test)
function test_hair_stacked_clearances(logger as Logger) as Boolean {
    var clockBottom = 209;
    var yQuota = 270;
    var logoTop = yQuota - 34;
    var logoBottom = logoTop + 14;
    var numTop = yQuota - 13;
    var numBottom = yQuota - 1;
    var vitalTop = 296;
    return (logoTop - clockBottom) >= 24
        && (numTop - logoBottom) >= 6
        && (vitalTop - numBottom) >= 24;
}
