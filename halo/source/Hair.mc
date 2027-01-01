import Toybox.Lang;
import Toybox.Math;

//! Geometri & format Hairline yang murni (tanpa Dc) supaya bisa dites. Sudut "desain": 0 = jam 12, searah
//! jarum jam. Pusat layar (195, 195). Spec: docs/desain-watchface.md, bagian Hairline.
module Hair {
    const C = 195;

    // Busur bezel: kiri Claude, kanan Gemini, simetris terhadap sumbu vertikal.
    const ARC_R = 177;
    const ARC_W = 4;
    const SPAN = 136;
    //! Sudut 0% (bawah) per sisi; 100% ada SPAN derajat ke atas (Claude searah jarum jam, Gemini berlawanan).
    const BASE = [202, 158];

    //! Metrik jam digital [sel digit, slot titik dua, advance glyph, tinggi digit] per mode. Tiap digit di sel
    //! tetap (advance JetBrains Mono 0,6 em dirapatkan ~2 px) dan titik dua di slot tengah, jadi titik dua selalu
    //! tepat di x = cx dan lebar total nggak berubah tiap menit. Aktif: Light 100 px. Always-on: Thin 88 px
    //! (goresan tipis + sedikit lebih kecil supaya piksel menyala rendah), dipusatkan di garis tengah digit yang sama.
    const ACTIVE = [58, 24, 60, 73];
    const AOD = [51, 22, 53, 64];

    //! Sudut desain untuk persen sisa p (dipotong ke 0..100) di sisi side (0 Claude, 1 Gemini).
    function arcDeg(side as Number, p as Numeric) as Float {
        var v = p.toFloat();
        v = v < 0 ? 0.0 : (v > 100 ? 100.0 : v);
        var d = SPAN * v / 100.0;
        return side == 0 ? BASE[0] + d : BASE[1] - d;
    }

    //! Busur dari 0% ke p sebagai [awal, akhir] derajat drawArc Connect IQ. Keduanya bergerak dari bawah ke
    //! atas: Claude (kiri) searah jarum jam di layar = ARC_CLOCKWISE, Gemini (kanan) = ARC_COUNTER_CLOCKWISE.
    function arcCiq(side as Number, p as Numeric) as [Float, Float] {
        return [Ink.ciqF(arcDeg(side, 0)), Ink.ciqF(arcDeg(side, p))];
    }

    //! Bead berlubang [jari-jari luar, tebal cincin]: sedikit lebih kecil saat kritis (<= 10%) supaya nggak
    //! terbaca "masih banyak", tapi lubangnya (r 2,6) tetap terbaca sebagai bead berlubang, bukan titik pejal.
    function bead(v as Number) as [Float, Float] {
        return v <= 10 ? [4.0, 1.4] : [4.5, 1.6];
    }

    //! "HH", "MM" 24 jam (selalu, apa pun setelan jam): 9:05 -> ["09", "05"].
    function clockText(h as Number, m as Number) as [String, String] {
        return [h.format("%02d"), m.format("%02d")];
    }

    //! x kiri sel digit ke-i (0..3) dari jam yang di-center di cx; k = ACTIVE atau AOD.
    function digitX(cx as Number, i as Number, k as Array<Number>) as Number {
        var left = cx - (k[0] * 4 + k[1]) / 2;
        return left + k[0] * i + (i >= 2 ? k[1] : 0);
    }

    //! x kiri glyph supaya glyph (advance k[2]) center di sel digit ke-i.
    function glyphX(cx as Number, i as Number, k as Array<Number>) as Number {
        return digitX(cx, i, k) + (k[0] - k[2]) / 2;
    }

    //! Garis dasar jam: always-on dipusatkan di garis tengah digit mode aktif (baseline aktif by).
    function clockBase(by as Number, k as Array<Number>) as Number {
        return by - (ACTIVE[3] - k[3]) / 2;
    }
}
