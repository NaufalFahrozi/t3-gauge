import Toybox.Lang;
import Toybox.Test;

//! Simulasi 70 detik pada 20 fps dengan fase jam yang nggak diketahui: jarum nggak pernah mundur, nggak pernah
//! meloncat, dan setelah detik pertama berganti posisinya tepat.
(:test)
function test_sweep_never_jumps_and_locks_on(logger as Logger) as Boolean {
    var sw = new Sweep();
    var phase = 730;                 // jam asli = timer + 730 ms
    var prev = -1.0;
    var ok = true;
    for (var t = 100000; t < 170000; t += 50) {
        var real = (t + phase) % 60000;
        var ms = sw.at(real / 1000, t);
        if (prev >= 0) {
            var step = ms - prev;
            if (step < -30000) {
                step += 60000;
            }
            // 50 ms per frame, paling cepat ~2,8x sebentar saat menyusul fase (0,85 derajat).
            ok = ok && step >= 49.0 && step <= 140.0;
        }
        prev = ms;
        if (t > 105000) {
            var err = (ms - real).abs();
            ok = ok && (err <= 51.0 || err >= 59949.0);
        }
    }
    logger.debug("fase akhir " + sw._off);
    return ok;
}

//! Jarum menit merayap tanpa loncat melewati pergantian menit, termasuk saat fase detiknya masih disusul.
(:test)
function test_minute_hand_never_jumps(logger as Logger) as Boolean {
    var ok = Sweep.minute(10, 0, 59.95) < 10.0 && Sweep.minute(10, 0, 59.95) > 9.99
        && Sweep.minute(9, 59, 0.02) > 10.0 - 0.001 && Sweep.minute(9, 59, 0.02) < 10.01
        && Sweep.minute(10, 30, 30.0) == 10.5 && Sweep.minute(10, -1, -1.0) == 10.0;
    var sw = new Sweep();
    var prev = -1.0;
    for (var t = 100000; t < 300000; t += 50) {
        var real = t + 730;
        var s = (real / 1000) % 60;
        var mf = Sweep.minute((real / 60000) % 60, s, sw.at(s, t) / 1000.0);
        ok = ok && (prev < 0 || (mf - prev > 0 && mf - prev < 0.003));
        prev = mf;
    }
    return ok;
}

(:test)
function test_sweep_snaps_after_clock_change_and_timer_wrap(logger as Logger) as Boolean {
    var sw = new Sweep();
    sw.at(10, 5000);
    var a = sw.at(40, 5050);         // jam diatur ulang
    var b = sw.at(40, -2147483000);  // timer 32-bit berputar jadi negatif
    return a >= 40000.0 && a < 41000.0 && b >= 40000.0 && b < 41000.0;
}
