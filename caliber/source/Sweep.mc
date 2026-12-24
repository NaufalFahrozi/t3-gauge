import Toybox.Lang;

//! Jam milidetik untuk jarum detik yang menyapu halus. System.getClockTime() cuma sampai detik, sedangkan
//! System.getTimer() punya milidetik tapi nggak tahu waktu. Fase keduanya dicocokkan sendiri: tiap kali detik jam
//! membuktikan tebakannya terlalu lambat atau terlalu cepat, fasenya digeser secukupnya, dan pergeseran itu
//! disebar ke beberapa frame supaya jarumnya nggak pernah meloncat.
class Sweep {
    const MIN = 60000;
    //! Koreksi yang lebih besar dari ini = jam baru diatur atau baru dimulai: langsung ke posisi benar.
    const SNAP = 1100;

    var _off as Number? = null;   // milidetik dalam menit = (timer + _off) mod MIN
    var _lag as Float = 0.0;      // koreksi yang belum diperlihatkan

    function initialize() {
    }

    //! Posisi dalam menit ini, 0.0 <= ms < 60000.0. sec = detik jam, t = System.getTimer().
    function at(sec as Number, t as Number) as Float {
        var lo = sec * 1000;
        t = mod(t);
        if (_off == null) {
            _off = mod(lo - t);
        }
        // Selisih tebakan dengan awal detik ini; yang benar selalu 0..999.
        var d = mod(t + (_off as Number) - lo);
        if (d >= MIN / 2) {
            d -= MIN;
        }
        var fix = d < 0 ? -d : (d > 999 ? 999 - d : 0);
        if (fix != 0) {
            _off = mod((_off as Number) + fix);
            _lag = fix.abs() > SNAP ? 0.0 : _lag + fix;
        }
        var ms = mod(t + (_off as Number)) - _lag;
        _lag = _lag.abs() < 1.0 ? 0.0 : _lag * 0.88;
        return ms < 0 ? ms + MIN : (ms >= MIN ? ms - MIN : ms);
    }

    //! Menit pecahan untuk jarum menit: m + f/60. Di sekitar pergantian menit f (yang dihaluskan) bisa masih di menit
    //! sebelumnya atau sudah di menit berikutnya dibanding detik jam s; tanpa koreksi ini jarum menit meloncat 6 derajat.
    static function minute(m as Number, s as Number, f as Float) as Float {
        if (f < 0) {
            return m.toFloat();
        }
        var dm = f - s > 30 ? -1 : (s - f > 30 ? 1 : 0);
        return m + dm + f / 60.0;
    }

    function mod(v as Number) as Number {
        var r = v % MIN;
        return r < 0 ? r + MIN : r;
    }
}
