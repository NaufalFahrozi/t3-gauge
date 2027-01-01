import Toybox.Lang;
import Toybox.Math;

//! Gelombang jantung di blok atas. Gambarnya (ecg1..3.png) dibuat caliber/tools/make-dial.py.
module Ecg {
    //! Jumlah detak: 1 (< 75), 2 (75-124), 3 (>= 125).
    function beats(hr as Number) as Number {
        return hr < 75 ? 1 : (hr < 125 ? 2 : 3);
    }

    //! Tinggi gelombang (R = 1) di u detak dari awal; rumusnya sama dengan beat() di make-dial.py.
    function at(u as Float, n as Number) as Float {
        u -= u.toNumber();
        if (u > 0.40 && u < 0.60) {
            return u < 0.44 ? (0.40 - u) * 3.75 : (u < 0.50 ? -0.15 + (u - 0.44) * 19.1667 : (u < 0.56 ? 1 - (u - 0.50) * 24.1667 : (u - 0.60) * 11.25));
        }
        var p = (u - 0.24) / 0.035;
        var t = (u - 0.82) / 0.055;
        return ((n > 1 ? 0.0 : 0.20 * Math.pow(2.71828, -p * p)) + 0.25 * Math.pow(2.71828, -t * t)).toFloat();
    }
}
