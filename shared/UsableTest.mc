import Toybox.Lang;
import Toybox.Test;

(:test)
function test_usable_weekRules(logger as Logger) as Boolean {
    var now = 1000;
    var s = [20, 2000];
    return !Usable.weekRules(s, [99, 5000], now)          // mingguan masih ada sisa: 5 jam yang utama
        && Usable.weekRules(s, [100, 5000], now)          // mingguan habis
        && Usable.weekRules(s, [100, 0], now)             // habis, waktu reset nggak diketahui
        && !Usable.weekRules(s, [100, 1000], now)         // reset mingguan sudah lewat
        && Usable.weekRules(null, [43, 5000], now)        // cuma punya limit mingguan
        && Usable.weekRules([-1, 0], [43, 5000], now)
        && Usable.weekRules(null, [43, 900], now)
        && !Usable.weekRules(s, null, now)
        && !Usable.weekRules(null, null, now);
}

(:test)
function test_quota_encodeWeekRules(logger as Logger) as Boolean {
    // Kiri: mingguan habis walau 5 jam penuh. Kanan: cuma punya limit mingguan (57% terpakai).
    var p0 = { "d" => "g", "n" => "MAIN", "k" => 900, "s" => [0, 0], "w" => [100, 9000] };
    var p1 = { "d" => "g", "n" => "ULTR", "k" => 900, "w" => [57, 8000] };
    var d = Quota.decode(Quota.encodeSlots({ "t" => 900 }, p0, p1, 0, "CLAU", 1, "GEMI", 1000));
    if (d == null) {
        return false;
    }
    logger.debug(d.toString());
    var q = Dial.quota(d, 1000);
    var later = Dial.quota(d, 9000);
    return d[2] == 100 && d[3] == 9000 && d[4] == 100
        && q[0] == 0 && q[2] == 0                          // angka 0 + tanda mingguan kritis
        && q[Dial.N] == 43 && q[Dial.N + 2] == 43
        && later[0] == 100 && later[1] == 1;               // setelah reset: ~100
}
