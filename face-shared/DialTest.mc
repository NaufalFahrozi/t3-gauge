import Toybox.Lang;
import Toybox.Test;

function sameNums(a as Array<Number>, b as Array<Number>) as Boolean {
    if (a.size() != b.size()) {
        return false;
    }
    for (var i = 0; i < a.size(); i++) {
        if (a[i] != b[i]) {
            return false;
        }
    }
    return true;
}

(:test)
function test_dial_no_data(logger as Logger) as Boolean {
    return sameNums(Dial.quota(null, 1000), [-1, 0, -1, 0, -1, 0, -1, 0, 0]);
}

//! Claude segar, Gemini dicek 45 menit lalu: cuma subdial Gemini yang basi, label = umur Gemini.
(:test)
function test_dial_stale_per_provider(logger as Logger) as Boolean {
    var now = 100000;
    var p = "2|" + (now - 60) + "|" + (now - 60) + "|42|" + (now + 3000) + "|63|" + (now + 90000)
        + "|" + (now - 2700) + "|12|" + (now + 3000) + "|95|" + (now + 90000);
    var q = Dial.quota(Quota.decode(p), now);
    logger.debug("q = " + q);
    return sameNums(q, [58, 0, 37, 0, 88, 0, 5, 1, 2700]);
}

//! Dua-duanya basi: label = yang paling tua. Perkiraan reset tetap per window walau basi.
(:test)
function test_dial_both_stale_oldest_age(logger as Logger) as Boolean {
    var now = 100000;
    var p = "2|" + (now - 3000) + "|" + (now - 3000) + "|42|" + (now - 10) + "|-1|0"
        + "|" + (now - 7200) + "|12|" + (now + 3000) + "|-1|0";
    var q = Dial.quota(Quota.decode(p), now);
    logger.debug("q = " + q);
    return sameNums(q, [100, 1, -1, 1, 88, 0, -1, 1, 7200]);
}

//! Provider tanpa data 5h ("--") nggak menyalakan label umur; payload v1 dinilai pakai t untuk keduanya.
(:test)
function test_dial_none_and_v1(logger as Logger) as Boolean {
    var now = 100000;
    var none = "2|" + (now - 60) + "|" + (now - 60) + "|42|0|-1|0|" + (now - 9000) + "|-1|0|-1|0";
    var v1 = "1|" + (now - 2000) + "|42|0|-1|0|12|0|-1|0";
    var a = Dial.quota(Quota.decode(none), now);
    var b = Dial.quota(Quota.decode(v1), now);
    logger.debug("none = " + a + " v1 = " + b);
    return sameNums(a, [58, 0, -1, 0, -1, 0, -1, 0, 0]) && sameNums(b, [58, 0, -1, 1, 88, 0, -1, 1, 2000]);
}

(:test)
function test_dial_level(logger as Logger) as Boolean {
    return Dial.level(100) == 0 && Dial.level(31) == 0 && Dial.level(30) == 1 && Dial.level(11) == 1
        && Dial.level(10) == 2 && Dial.level(0) == 2;
}

//! Mingguan yang menentukan (habis, atau satu-satunya limit) sudah disalin app ke bidang 5 jam payload.
(:test)
function test_dial_week_rules(logger as Logger) as Boolean {
    var d = Quota.decode("3|900|1|MAIN|900|100|9000|100|9000|1|ULTR|900|57|8000|57|8000");
    return sameNums(Dial.quota(d, 1000), [0, 0, 0, 0, 43, 0, 43, 0, 0]) && Dial.quota(d, 9000)[0] == 100;
}

//! Payload di-decode ulang cuma kalau isinya berubah, dan hasilnya ikut berganti.
(:test)
function test_face_data_cache(logger as Logger) as Boolean {
    var d = new FaceData();
    d._payload = "3|900|1|MAIN|900|42|2000|63|9000|1|ULTR|900|12|2000|5|9000";
    var a = d.quota(1000);
    var tag = d.tags()[1];
    d._payload = "3|900|0|CLAU|900|50|2000|63|9000|1|GEMI|900|12|2000|5|9000";
    var b = d.quota(1000);
    return a[0] == 58 && tag.equals("ULTR") && b[0] == 50 && d.families()[0] == 0 && d.tags()[1].equals("GEMI");
}

//! Umur data basi dicatat sekali per bangun, di gambar pertama; bangun yang punya gambar > 200 ms dihitung sekali.
(:test)
function test_face_log(logger as Logger) as Boolean {
    var log = new FaceLog("c", new FaceData());
    log.wake();
    log.frame(5, 2700);
    log.frame(250, 2701);
    log.frame(260, 2701);
    log.sleep();
    log.wake();
    log.frame(5, 0);
    log.sleep();
    return log._n[FaceLog.STALE] == 1 && log._n[FaceLog.AGE] == 2700 && log._n[FaceLog.FRAMES] == 4 && log._n[FaceLog.SLOW] == 1;
}
