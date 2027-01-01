import Toybox.Lang;
import Toybox.Test;

(:test :appOnly)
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

//! Payload watch face: bidang 5 jam diisi limit mingguan kalau mingguan yang menentukan.
(:test :appOnly)
function test_quota_encodeWeekRules(logger as Logger) as Boolean {
    var p0 = { "d" => "g", "n" => "MAIN", "k" => 900, "s" => [0, 0], "w" => [100, 9000] };
    var p1 = { "d" => "g", "n" => "ULTR", "k" => 900, "w" => [57, 8000] };
    var s = Quota.encodeSlots({ "t" => 900 }, p0, p1, 0, "CLAU", 1, "GEMI", 1000);
    logger.debug(s);
    return s.equals("3|900|1|MAIN|900|100|9000|100|9000|1|ULTR|900|57|8000|57|8000");
}
