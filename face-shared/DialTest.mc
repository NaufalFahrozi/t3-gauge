import Toybox.Lang;
import Toybox.Test;

function slotsOf(p as String?, now as Number) as Array<Slot> {
    return Dial.slots(Quota.decode(p), [0, 1] as Array<Number>, ["A", "B"] as Array<String>, now);
}

//! Cocokkan satu slot: [sisa, perkiraan, sisa 7d, basi, mingguan, reset].
function slotIs(logger as Logger, s as Slot, x as Array) as Boolean {
    var a = [s.left, s.est, s.week, s.stale, s.weekly, s.reset];
    logger.debug(a.toString());
    return a.toString().equals(x.toString());
}

(:test)
function test_dial_no_data(logger as Logger) as Boolean {
    var s = slotsOf(null, 1000);
    return slotIs(logger, s[0], [-1, false, -1, false, false, 0]) && slotIs(logger, s[1], [-1, false, -1, false, false, 0])
        && s[1].fam == 1 && s[1].tag.equals("B") && Dial.oldest(s) == 0;
}

//! Claude segar, Gemini dicek 45 menit lalu: cuma slot Gemini yang basi, umur label = umur Gemini, reset tetap ada.
(:test)
function test_dial_stale_per_provider(logger as Logger) as Boolean {
    var now = 100000;
    var s = slotsOf("2|" + (now - 60) + "|" + (now - 60) + "|42|" + (now + 3000) + "|63|" + (now + 90000)
        + "|" + (now - 2700) + "|12|" + (now + 3000) + "|95|" + (now + 90000), now);
    return slotIs(logger, s[0], [58, false, 37, false, false, now + 3000])
        && slotIs(logger, s[1], [88, false, 5, true, false, now + 3000]) && Dial.oldest(s) == 2700;
}

//! Dua-duanya basi: label = yang paling tua. Reset yang sudah lewat = perkiraan penuh, tanpa jam reset.
(:test)
function test_dial_both_stale_oldest_age(logger as Logger) as Boolean {
    var now = 100000;
    var s = slotsOf("2|" + (now - 3000) + "|" + (now - 3000) + "|42|" + (now - 10) + "|-1|0"
        + "|" + (now - 7200) + "|12|" + (now + 3000) + "|-1|0", now);
    return slotIs(logger, s[0], [100, true, -1, true, false, 0])
        && slotIs(logger, s[1], [88, false, -1, true, false, now + 3000]) && Dial.oldest(s) == 7200;
}

//! Provider tanpa data ("--") nggak menyalakan label umur; payload v1 dinilai pakai t untuk keduanya.
(:test)
function test_dial_none_and_v1(logger as Logger) as Boolean {
    var now = 100000;
    var a = slotsOf("2|" + (now - 60) + "|" + (now - 60) + "|42|0|-1|0|" + (now - 9000) + "|-1|0|-1|0", now);
    var b = slotsOf("1|" + (now - 2000) + "|42|0|-1|0|12|0|-1|0", now);
    return slotIs(logger, a[0], [58, false, -1, false, false, 0]) && slotIs(logger, a[1], [-1, false, -1, false, false, 0])
        && Dial.oldest(a) == 0 && b[0].stale && b[1].stale && Dial.oldest(b) == 2000;
}

//! Mingguan yang menentukan (habis, atau satu-satunya limit) dikenali dari payload dan membawa jam reset mingguan.
(:test)
function test_dial_week_rules(logger as Logger) as Boolean {
    var p0 = { "d" => "g", "n" => "MAIN", "k" => 900, "s" => [0, 0], "w" => [100, 9000] };
    var p1 = { "d" => "g", "n" => "ULTR", "k" => 900, "w" => [57, 8000] };
    var p = Quota.encodeSlots({ "t" => 900 }, p0, p1, 0, "CLAU", 1, "GEMI", 1000);
    var s = slotsOf(p, 1000);
    var later = slotsOf(p, 9000);
    return slotIs(logger, s[0], [0, false, 0, false, true, 9000]) && s[0].spent()
        && slotIs(logger, s[1], [43, false, 43, false, true, 8000]) && !s[1].spent()
        && later[0].left == 100 && later[0].est && !later[0].spent();
}

//! Akun yang belum dipakai (0% tanpa waktu reset di kedua limit) bukan "mingguan yang menentukan".
(:test)
function test_dial_unused_account(logger as Logger) as Boolean {
    var p0 = { "d" => "c", "n" => "MAIN", "k" => 900, "s" => [0, 0], "w" => [0, 0] };
    var s = slotsOf(Quota.encodeSlots({ "t" => 900 }, p0, p0, 0, "CLAU", 0, "CLAU", 1000), 1000);
    return slotIs(logger, s[0], [100, false, 100, false, false, 0]);
}

//! Umur data basi dicatat sekali per bangun, di gambar pertama.
(:test)
function test_face_log_stale(logger as Logger) as Boolean {
    var log = new FaceLog("c", new FaceData());
    log.wake();
    log.frame(5, 2700);
    log.frame(5, 2701);
    log.sleep();
    log.wake();
    log.frame(5, 0);
    return log._stale == 1 && log._age == 2700 && log._frames == 3;
}

(:test)
function test_dial_level(logger as Logger) as Boolean {
    return Dial.level(100) == 0 && Dial.level(31) == 0 && Dial.level(30) == 1 && Dial.level(11) == 1
        && Dial.level(10) == 2 && Dial.level(0) == 2;
}

//! Jam reset dihitung dari jam yang tampil: lewat tengah malam tetap benar, beda 1 detik nggak menggeser menit.
(:test)
function test_dial_reset_clock(logger as Logger) as Boolean {
    var now = 5000000;
    var at = 23 * 3600 + 30 * 60 + 15;
    var a = Dial.localMin(now + 2 * 3600 - 15, now, at);
    var b = Dial.localMin(now + 2 * 3600 - 16, now, at);
    logger.debug(a + " " + Dial.hhmm(a));
    return a == 25 * 60 + 30 && a == b && Dial.hhmm(a).equals("01:30") && Dial.hhmm(9 * 60 + 5).equals("09:05");
}
