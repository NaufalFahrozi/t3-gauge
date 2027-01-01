import Toybox.Lang;

//! Sentuhan tahan di watch face: -1 = app T3 Gauge, 0/1 = detail provider slot kiri/kanan.
module Press {
    const OUTSIDE = -2;
    const APP = -1;

    //! Area kuota = dua pertiga tengah layar secara vertikal, di luar jalur tengah (tanggal, HR, baterai, poros).
    function side(x as Number, y as Number) as Number {
        var dx = x - 195;
        var dy = y - 195;
        if (dx * dx + dy * dy > 165 * 165) {
            return OUTSIDE;
        }
        if (dy < -75 || dy > 125 || dx.abs() < 30) {
            return APP;
        }
        return dx < 0 ? 0 : 1;
    }
}
