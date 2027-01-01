import Toybox.Lang;
import Toybox.Test;

//! Unit test Run No Evil untuk Quota. Jalankan: node watch/test.mjs (simulator dibuka otomatis).

function sameArray(a as Array<Number>?, b as Array<Number>?) as Boolean {
    if (a == null || b == null) {
        return a == null && b == null;
    }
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

//! Claude punya k sendiri; Gemini tanpa k (fallback ke t), mingguan Gemini nggak ada.
(:appOnly)
function sampleSnap() as Dictionary {
    return {
        "t" => 1000,
        "c" => { "k" => 990, "s" => [42, 2000], "w" => [63, 9000] },
        "g" => { "s" => [12, 2500] }
    };
}

(:test :appOnly)
function test_encode_decode_roundtrip(logger as Logger) as Boolean {
    var s = Quota.encode(sampleSnap(), 0);
    logger.debug("payload = " + s);
    var fam = Quota.families(s);
    var tg = Quota.tags(s);
    return s.equals("3|1000|0|CLAU|990|42|2000|63|9000|1|GEMI|1000|12|2500|-1|0")
        && sameArray(Quota.decode(s), [1000, 990, 42, 2000, 63, 9000, 1000, 12, 2500, -1, 0])
        && sameArray(fam, [0, 1])
        && tg[0].equals("CLAU") && tg[1].equals("GEMI")
        && Quota.encode(null, 0).equals("");
}

(:test :appOnly)
function test_encode_slots_multi_provider_and_tags(logger as Logger) as Boolean {
    var snap = { "t" => 2000 };
    var p0 = { "d" => "g", "n" => "MAIN", "k" => 1990, "s" => [42, 3000], "w" => [95, 9000] };
    var p1 = { "d" => "g", "n" => "ULTR", "k" => 1995, "s" => [12, 3500], "w" => [20, 9500] };
    var s = Quota.encodeSlots(snap, p0, p1, 0, "CLAU", 1, "GEMI", 0);
    var fam = Quota.families(s);
    var tg = Quota.tags(s);
    return s.equals("3|2000|1|MAIN|1990|42|3000|95|9000|1|ULTR|1995|12|3500|20|9500")
        && sameArray(Quota.decode(s), [2000, 1990, 42, 3000, 95, 9000, 1995, 12, 3500, 20, 9500])
        && sameArray(fam, [1, 1])
        && tg[0].equals("MAIN") && tg[1].equals("ULTR")
        && Quota.tagOf("my-agent!", 3).equals("MYAG")
        && Quota.tagOf("---", 2).equals("CODX");
}

//! Provider hilang: k = t, window -1|0; k 0 di payload (app/encoder lain) juga jatuh ke t.
(:test :appOnly)
function test_encode_missing_provider(logger as Logger) as Boolean {
    var s = Quota.encode({ "t" => 500, "c" => { "k" => 0, "s" => [10, 0] } }, 0);
    return s.equals("3|500|0|CLAU|500|10|0|-1|0|1|GEMI|500|-1|0|-1|0")
        && sameArray(Quota.decode("2|500|0|10|0|-1|0|-3|-1|0|-1|0"), [500, 500, 10, 0, -1, 0, 500, -1, 0, -1, 0]);
}

//! Payload v1 (v0.5.0) dan v2 (v0.6.0) tetap terbaca supaya face baru + app lama nggak blank.
(:test)
function test_decode_accepts_v1_and_v2(logger as Logger) as Boolean {
    var v1 = "1|1000|42|2000|63|9000|12|2500|-1|0";
    var v2 = "2|1000|990|42|2000|63|9000|1000|12|2500|-1|0";
    return sameArray(Quota.decode(v1), [1000, 1000, 42, 2000, 63, 9000, 1000, 12, 2500, -1, 0])
        && sameArray(Quota.decode(v2), [1000, 990, 42, 2000, 63, 9000, 1000, 12, 2500, -1, 0])
        && sameArray(Quota.families(v2), [0, 1])
        && Quota.tags(v2)[0].equals("CLAU");
}

(:test)
function test_decode_rejects_garbage(logger as Logger) as Boolean {
    return Quota.decode(null) == null
        && Quota.decode("") == null
        && Quota.decode("4|1|2|3|4|5|6|7|8|9|10|11") == null
        && Quota.decode("3|1|2|3|4|5|6|7|8|9|10|11") == null
        && Quota.decode("3|100|9|MAIN|100|1|2|3|4|1|ULTR|100|5|6|7|8") == null
        && Quota.decode("3|100|1|TOOLONG|100|1|2|3|4|1|ULTR|100|5|6|7|8") == null
        && Quota.decode("1|1|2") == null
        && Quota.decode("1|a|2|3|4|5|6|7|8|9") == null
        && Quota.decode("1||2|3|4|5|6|7|8|9") == null
        && Quota.decode("1|1|2|3|4|5|6|7|8|9|10") == null
        && Quota.decode("2|1|2|3|4|5|6|7|8|9") == null
        && Quota.decode("2|1|2|3|4|5|6|7|8|9|10|11|12") == null
        && Quota.decode("2|1|2|3|4|5|6|7|8|9|10|") == null;
}

(:test)
function test_left5_reset_boundaries(logger as Logger) as Boolean {
    return sameArray(Quota.left5(42, 1000, 1000), [100, 1])
        && sameArray(Quota.left5(42, 0, 1000), [58, 0])
        && sameArray(Quota.left5(42, 2000, 1000), [58, 0])
        && sameArray(Quota.left5(-1, 0, 1000), [-1, 0])
        && sameArray(Quota.left5(-1, 500, 1000), [-1, 0])
        && sameArray(Quota.left5(120, 2000, 1000), [0, 0]);
}

(:test)
function test_age_future_is_zero(logger as Logger) as Boolean {
    return Quota.age(1100, 1000) == 0
        && Quota.age(0, 1000) == 999999
        && Quota.age(400, 1000) == 600;
}

(:test :appOnly)
function test_public_value(logger as Logger) as Boolean {
    return Quota.publicValue(42, 2000, 1000, 1500) == 58
        && Quota.publicValue(42, 1200, 1000, 1500) == 100
        && Quota.publicValue(42, 9000, 1000, 1000 + 1801) == null
        && Quota.publicValue(-1, 0, 1000, 1000) == null
        && Quota.publicValue(120, 9000, 1000, 1000) == 0;
}
