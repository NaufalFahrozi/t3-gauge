import Toybox.Lang;

//! Gelombang jantung di blok atas (docs/desain-watchface.md, "Gelombang jantung").
//! Koordinat satu detak PQRST mengikuti BEAT di docs/media/watchface-chrono-mockup.html.
module Ecg {
    //! Gaya garis: 3 = E3 "sapuan monitor" (spec, warna menurut posisi x, 1/2/3 detak);
    //! 1 = E1 satu detak PQRST seragam #D97757 2 px. Cuma untuk membandingkan di jam asli.
    const STYLE = 3;

    //! [u, v] berselang: u = posisi 0..1 dalam satu detak, v = simpangan (negatif = ke atas, R = -1).
    const BEAT = [0.0, 0.0, 0.18, 0.0, 0.24, -0.2, 0.30, 0.0, 0.40, 0.0, 0.44, 0.15, 0.50, -1.0,
                  0.56, 0.45, 0.60, 0.0, 0.72, 0.0, 0.82, -0.25, 0.92, 0.0, 1.0, 0.0];

    //! Jumlah detak: 1 (< 75), 2 (75-124), 3 (>= 125).
    function beats(hr as Number) as Number {
        return hr < 75 ? 1 : (hr < 125 ? 2 : 3);
    }

    //! Titik polyline [x0, y0, x1, y1, ...] untuk n detak selebar w mulai x0, garis dasar y, puncak R setinggi amp.
    //! Gelombang P dibuang kalau n >= 2 (supaya detak rapat tetap terbaca).
    function points(x0 as Numeric, w as Numeric, y as Numeric, amp as Numeric, n as Number) as Array<Float> {
        var out = [] as Array<Float>;
        var bw = w.toFloat() / n;
        var fx = x0.toFloat();
        var fy = y.toFloat();
        var fa = amp.toFloat();
        var cnt = BEAT.size() / 2;
        for (var k = 0; k < n; k++) {
            for (var i = 0; i < cnt; i++) {
                if ((k > 0 && i == 0) || (n > 1 && (i == 1 || i == 2))) {
                    continue;
                }
                out.add(fx + k * bw + (BEAT[i * 2] as Float) * bw);
                out.add(fy + (BEAT[i * 2 + 1] as Float) * fa);
            }
        }
        return out;
    }
}
