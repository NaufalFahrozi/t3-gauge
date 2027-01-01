import Toybox.Complications;
import Toybox.Lang;
import Toybox.Test;

//! Unit test nilai complication (jalankan: node watch/test.mjs).
(:test)
function test_publish_values(logger as Logger) as Boolean {
    var snap = {
        "t" => 1000,
        "c" => { "s" => [42, 2000], "w" => [63, 9000] },
        "g" => { "s" => [12, 2500] }
    };
    var v = Publish.values(snap, 1500);
    logger.debug("values = " + v);
    var empty = Publish.values(null, 1500);
    return v[0] == 58 && v[1] == 88 && (v[2] as String).equals("3|1000|0|CLAU|1000|42|2000|63|9000|1|GEMI|1000|12|2500|-1|0")
        && empty[0] == null && empty[1] == null && (empty[2] as String).equals("");
}

//! Slot multi-provider: resolvePairWithIds memilih berdasarkan id tersimpan, mencegah duplikat, dan fallback rapi.
(:test)
function test_slots_resolve_pair(logger as Logger) as Boolean {
    var all = [
        { "i" => "claudeAgent", "d" => "c", "n" => "WORK", "k" => 1000, "s" => [20, 2000] },
        { "i" => "antigravity_ultra", "d" => "g", "n" => "ULTR", "k" => 1000, "s" => [5, 2500] },
        { "i" => "antigravity", "d" => "g", "n" => "MAIN", "k" => 1000, "s" => [90, 3000] }
    ] as Array<Dictionary>;
    var pDefault = Slots.resolvePairWithIds(all, null, null);
    var pSame = Slots.resolvePairWithIds(all, "antigravity", "antigravity_ultra");
    var pDup = Slots.resolvePairWithIds(all, "antigravity_ultra", "antigravity_ultra");
    var pMissing = Slots.resolvePairWithIds(all, "gone", "antigravity");
    return Slots.idOf(pDefault[0]).equals("claudeAgent") && Slots.idOf(pDefault[1]).equals("antigravity_ultra")
        && Slots.idOf(pSame[0]).equals("antigravity") && Slots.idOf(pSame[1]).equals("antigravity_ultra")
        && Slots.sameFamily(pSame[0], pSame[1])
        && !Slots.sameFamily(pDefault[0], pDefault[1])
        && Slots.idOf(pDup[0]).equals("antigravity_ultra") && Slots.idOf(pDup[1]).equals("claudeAgent")
        && Slots.idOf(pMissing[0]).equals("claudeAgent") && Slots.idOf(pMissing[1]).equals("antigravity");
}

//! Provider tanpa angka kuota (kredit API, belum terbaca) nggak jadi halaman dan nggak mengambil slot; yang punya satu
//! window saja tetap ada. Semua kosong = daftar kosong, bukan halaman "No data".
(:test)
function test_slots_without_quota(logger as Logger) as Boolean {
    var credit = { "i" => "opencode", "d" => "o", "n" => "NATE", "k" => 1000 };
    var unread = { "i" => "x", "d" => "x", "n" => "X", "k" => 0, "s" => [-1, 0], "w" => [-1, 0] };
    var weekly = { "i" => "antigravity", "d" => "g", "n" => "COLE", "k" => 1000, "w" => [43, 9000] };
    var claude = { "i" => "claudeAgent", "d" => "c", "n" => "DINK", "k" => 0, "s" => [10, 0] };
    var mixed = { "v" => 1, "t" => 1000, "p" => [credit, weekly, unread, claude] };
    var none = { "v" => 1, "t" => 1000, "p" => [credit, unread] };
    var all = Slots.list(mixed);
    var pair = Slots.resolvePair(none);
    return all.size() == 2 && Slots.idOf(all[0]).equals("antigravity") && Slots.idOf(all[1]).equals("claudeAgent")
        && Slots.indexOfSlot(mixed, 0) == 0 && Slots.indexOfSlot(mixed, 1) == 1 && Slots.indexOfSlot(none, 0) == -1
        && Slots.list(none).size() == 0 && pair[0] == null && pair[1] == null;
}

//! Basi per provider: Claude dicek barusan (t ikut segar), Gemini terakhir dicek 40 menit lalu -> Gemini
//! null walau t global segar; reset Gemini yang sudah lewat tetap 100 (perkiraan pasti benar).
(:test)
function test_publish_stale_per_provider(logger as Logger) as Boolean {
    var now = 10000;
    var snap = {
        "t" => now - 60,
        "c" => { "k" => now - 60, "s" => [42, now + 3000] },
        "g" => { "k" => now - 2400, "s" => [12, now + 3000] }
    };
    var v = Publish.values(snap, now);
    var reset = {
        "t" => now - 60,
        "c" => { "k" => now - 60, "s" => [42, now + 3000] },
        "g" => { "k" => now - 2400, "s" => [12, now - 5] }
    };
    var r = Publish.values(reset, now);
    logger.debug("values = " + v + " reset = " + r);
    return v[0] == 58 && v[1] == null && r[0] == 58 && r[1] == 100;
}

//! Nilai kosong selalu membawa unit UNIT_INVALID, supaya unit "%" dari update sebelumnya nggak tertinggal.
(:test)
function test_publish_numeric(logger as Logger) as Boolean {
    var none = Publish.numeric(null);
    var some = Publish.numeric(58);
    return "--".equals(none[:value]) && none[:unit] == Complications.UNIT_INVALID
        && some[:value] == 58 && "%".equals(some[:unit]);
}
