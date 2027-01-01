import Toybox.Lang;

//! Gelombang jantung di blok atas. Gambarnya (ecg1..3.png) dibuat caliber/tools/make-dial.py.
module Ecg {
    //! Jumlah detak: 1 (< 75), 2 (75-124), 3 (>= 125).
    function beats(hr as Number) as Number {
        return hr < 75 ? 1 : (hr < 125 ? 2 : 3);
    }
}
