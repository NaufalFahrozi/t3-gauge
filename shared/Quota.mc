import Toybox.Lang;

//! Logika kuota murni, dipakai app T3 Gauge (menerbitkan complication) dan watch face (membacanya).
//! Tanpa Storage/WatchUi/Time supaya bisa jalan di proses background app dan di watch face, dan
//! gampang dites. Semua persen di payload = TERPAKAI (sama dengan snapshot); dibalik jadi sisa di sini.
//!
//! Payload complication privat (versi 3), dipisah "|":
//!   3|t|f0|l0|k0|5u0|5r0|7u0|7r0|f1|l1|k1|5u1|5r1|7u1|7r1
//! t = waktu cek T3 terbaru di antara provider (detik Unix), fN = kode keluarga slot N
//! (0 Claude, 1 Gemini, 2 Codex, 3 lain), lN = tag 1..4 huruf/angka kapital (mis. MAIN/ULTR),
//! kN = waktu cek provider slot N, xNu = persen terpakai (-1 = nggak ada), xNr = waktu reset (0 = nggak diketahui).
//! Versi 2 (v0.6.0): 2|t|ck|c5u|c5r|c7u|c7r|gk|g5u|g5r|g7u|g7r (f = [0,1], tag = ["CLAU","GEMI"]).
//! Versi 1 (v0.5.0): 1|t|c5u|c5r|c7u|c7r|g5u|g5r|g7u|g7r (xk = t). decode() menerima v1, v2, dan v3
//! supaya watch face baru + app lama nggak blank.
//! (:appOnly) = penerbit payload, dibuang dari build watch face (excludeAnnotations di monkey.jungle-nya).
(:background)
module Quota {
    const STALE_SEC = 1800;  // sama dengan Store.STALE_SEC di app: > 30 menit = basi
    const VERSION = 3;
    const FAM_CLAUDE = 0;
    const FAM_GEMINI = 1;
    const FAM_CODEX = 2;
    const FAM_OTHER = 3;
    //! Indeks hasil decode(): blok slot i (0 kiri, 1 kanan) mulai di 1 + i * 5 berisi
    //! [k, 5h terpakai, 5h reset, 7d terpakai, 7d reset].
    const PROV = 5;

    //! Kode keluarga dari field `d` snapshot ("c"/"g"/"x"/"o") -> 0..3.
    (:appOnly)
    function familyCode(d as Object?) as Number {
        if (d instanceof String) {
            var s = d as String;
            if (s.equals("c")) {
                return FAM_CLAUDE;
            }
            if (s.equals("g")) {
                return FAM_GEMINI;
            }
            if (s.equals("x")) {
                return FAM_CODEX;
            }
        }
        return FAM_OTHER;
    }

    //! Tag 1..4 karakter kapital alfanumerik (A-Z, 0-9) untuk subdial/baris kuota watch face
    //! (keputusan Nopal: 4 karakter sesuai nickname provider, mis. MAIN/ULTR).
    (:appOnly)
    function tagOf(name as Object?, fam as Number) as String {
        var out = "";
        if (name instanceof String) {
            var chars = (name as String).toCharArray();
            for (var i = 0; i < chars.size() && out.length() < 4; i++) {
                var c = chars[i].toNumber();
                if (c >= 97 && c <= 122) {
                    c -= 32;  // a-z -> A-Z
                }
                if ((c >= 65 && c <= 90) || (c >= 48 && c <= 57)) {
                    out += c.toChar().toString();
                }
            }
        }
        if (out.length() > 0) {
            return out;
        }
        if (fam == FAM_CLAUDE) {
            return "CLAU";
        }
        if (fam == FAM_GEMINI) {
            return "GEMI";
        }
        return fam == FAM_CODEX ? "CODX" : "AI";
    }

    //! Snapshot (format v1 pusher) -> payload v3 dengan slot default (c kiri, g kanan).
    (:appOnly)
    function encode(snap as Dictionary?, now as Number) as String {
        if (snap == null) {
            return "";
        }
        var c = snap.get("c");
        var g = snap.get("g");
        return encodeSlots(snap, (c instanceof Dictionary) ? c as Dictionary : null,
            (g instanceof Dictionary) ? g as Dictionary : null, FAM_CLAUDE, "CLAU", FAM_GEMINI, "GEMI", now);
    }

    //! Snapshot + dua provider terpilih untuk slot kiri (0) dan kanan (1) -> payload v3.
    //! defF0/defL0/defF1/defL1 dipakai kalau dict provider nggak punya field `d`/`n` (snapshot legacy) atau null.
    //! Kalau limit mingguan yang menentukan (Usable.weekRules), bidang 5 jam diisi limit mingguan itu: watch
    //! face menampilkan "0" + tanda mingguan kritis, bukan "100" yang nggak bisa dipakai atau "--".
    (:appOnly)
    function encodeSlots(snap as Dictionary?, p0 as Dictionary?, p1 as Dictionary?,
            defF0 as Number, defL0 as String, defF1 as Number, defL1 as String, now as Number) as String {
        if (snap == null) {
            return "";
        }
        var t = numOr(snap.get("t"), 0);
        var out = VERSION.format("%d") + "|" + t.format("%d");
        var slots = [p0, p1];
        var defF = [defF0, defF1];
        var defL = [defL0, defL1];
        var wins = ["s", "w"];
        for (var i = 0; i < 2; i++) {
            var pd = slots[i] as Dictionary?;
            var fam = (pd != null && pd.get("d") != null) ? familyCode(pd.get("d")) : defF[i] as Number;
            var tag = (pd != null && pd.get("n") != null) ? tagOf(pd.get("n"), fam) : tagOf(defL[i], fam);
            var k = (pd != null) ? numOr(pd.get("k"), 0) : 0;
            out += "|" + fam.format("%d") + "|" + tag + "|" + (k > 0 ? k : t).format("%d");
            var week = pd != null && Usable.weekRules(pd.get("s"), pd.get("w"), now);
            for (var j = 0; j < 2; j++) {
                var w = (pd != null) ? pd.get(week ? "w" : wins[j]) : null;
                var used = -1;
                var reset = 0;
                if (w instanceof Array && (w as Array).size() >= 2) {
                    var arr = w as Array<Object?>;
                    used = numOr(arr[0], -1);
                    reset = numOr(arr[1], 0);
                }
                out += "|" + used.format("%d") + "|" + reset.format("%d");
            }
        }
        return out;
    }

    //! Pisah string dipisah "|"; null kalau ada bagian kosong atau input kosong.
    function splitParts(s as String?) as Array<String>? {
        if (s == null || s.length() == 0) {
            return null;
        }
        var parts = [] as Array<String>;
        var rest = s;
        while (true) {
            var i = rest.find("|");
            var part = (i == null) ? rest : rest.substring(0, i);
            if (part == null || part.length() == 0) {
                return null;
            }
            parts.add(part);
            if (i == null) {
                break;
            }
            rest = rest.substring(i + 1, rest.length());
            if (rest == null) {
                return null;
            }
        }
        return parts;
    }

    //! Payload v3 (atau v2/v1) -> [t, k0, 5u0, 5r0, 7u0, 7r0, k1, 5u1, 5r1, 7u1, 7r1] (lihat PROV);
    //! null kalau kosong, versi lain, atau rusak. kN <= 0 (atau payload v1) = t.
    function decode(s as String?) as Array<Number>? {
        var parts = splitParts(s);
        if (parts == null || parts.size() < 10) {
            return null;
        }
        var ver = parts[0].toNumber();
        if (ver == null) {
            return null;
        }
        var out = [] as Array<Number>;
        if (ver == 1 && parts.size() == 10) {
            var nums = parseNums(parts, 1, 9);
            if (nums == null) {
                return null;
            }
            out = [nums[0], nums[0], nums[1], nums[2], nums[3], nums[4], nums[0], nums[5], nums[6], nums[7], nums[8]] as Array<Number>;
        } else if (ver == 2 && parts.size() == 12) {
            var nums = parseNums(parts, 1, 11);
            if (nums == null) {
                return null;
            }
            out = nums;
        } else if (ver == VERSION && parts.size() == 16) {
            var t = parts[1].toNumber();
            var f0 = parts[2].toNumber();
            var l0 = parts[3];
            var b0 = parseNums(parts, 4, 5);
            var f1 = parts[9].toNumber();
            var l1 = parts[10];
            var b1 = parseNums(parts, 11, 5);
            if (t == null || f0 == null || f1 == null || b0 == null || b1 == null
                    || f0 < 0 || f0 > FAM_OTHER || f1 < 0 || f1 > FAM_OTHER
                    || l0.length() > 4 || l1.length() > 4) {
                return null;
            }
            out = [t, b0[0], b0[1], b0[2], b0[3], b0[4], b1[0], b1[1], b1[2], b1[3], b1[4]] as Array<Number>;
        } else {
            return null;
        }
        for (var p = 1; p < out.size(); p += PROV) {
            if (out[p] <= 0) {
                out[p] = out[0];
            }
        }
        return out;
    }

    //! Kode keluarga [f0, f1] dari payload v3; fallback [0, 1] (Claude, Gemini) untuk v1/v2/kosong.
    function families(s as String?) as Array<Number> {
        var parts = splitParts(s);
        if (parts != null && parts.size() == 16) {
            var ver = parts[0].toNumber();
            var f0 = parts[2].toNumber();
            var f1 = parts[9].toNumber();
            if (ver == VERSION && f0 != null && f1 != null
                    && f0 >= 0 && f0 <= FAM_OTHER && f1 >= 0 && f1 <= FAM_OTHER) {
                return [f0, f1] as Array<Number>;
            }
        }
        return [FAM_CLAUDE, FAM_GEMINI] as Array<Number>;
    }

    //! Tag 1..4 karakter [l0, l1] dari payload v3; fallback ["CLAU", "GEMI"] untuk v1/v2/kosong.
    function tags(s as String?) as Array<String> {
        var parts = splitParts(s);
        if (parts != null && parts.size() == 16) {
            var ver = parts[0].toNumber();
            if (ver == VERSION && parts[3].length() <= 4 && parts[10].length() <= 4) {
                return [parts[3], parts[10]] as Array<String>;
            }
        }
        return ["CLAU", "GEMI"] as Array<String>;
    }

    function parseNums(parts as Array<String>, start as Number, count as Number) as Array<Number>? {
        var out = [] as Array<Number>;
        for (var i = 0; i < count; i++) {
            var v = parts[start + i].toNumber();
            if (v == null) {
                return null;
            }
            out.add(v);
        }
        return out;
    }

    //! Sisa sesi 5 jam yang ditampilkan: [sisa 0..100 atau -1, 1 kalau perkiraan setelah reset].
    //! Window yang waktu reset-nya sudah lewat dianggap penuh lagi (perkiraan); reset 0 = nggak diketahui.
    function left5(used as Number, reset as Number, now as Number) as Array<Number> {
        if (used < 0) {
            return [-1, 0];
        }
        if (reset > 0 && reset <= now) {
            return [100, 1];
        }
        return [clampLeft(used), 0];
    }

    //! Umur data (detik): 0 kalau t sedikit di depan jam tangan, 999999 kalau nggak diketahui.
    function age(t as Number, now as Number) as Number {
        if (t <= 0) {
            return 999999;
        }
        var d = now - t;
        return d < 0 ? 0 : d;
    }

    //! Nilai complication publik (cuma angka, nggak bisa ditandai "perkiraan" atau "basi"):
    //! 100 kalau reset sudah lewat, null kalau nggak ada data atau data basi, selain itu sisa.
    //! t = waktu cek provider ITU (xk dari decode), bukan t global: Claude yang segar nggak boleh
    //! membuat angka Gemini lama tampil seolah terkini.
    (:appOnly)
    function publicValue(used as Number, reset as Number, t as Number, now as Number) as Number? {
        if (used < 0) {
            return null;
        }
        if (reset > 0 && reset <= now) {
            return 100;
        }
        if (age(t, now) > STALE_SEC) {
            return null;
        }
        return clampLeft(used);
    }

    function clampLeft(used as Number) as Number {
        return used >= 100 ? 0 : (used <= 0 ? 100 : 100 - used);
    }

    //! Angka dari JSON (Number/Long/Float) -> Number; selain itu fallback.
    function numOr(o as Object?, fallback as Number) as Number {
        if (o instanceof Number) {
            return o as Number;
        }
        if (o instanceof Long || o instanceof Float || o instanceof Double) {
            return (o as Long or Float or Double).toNumber();
        }
        return fallback;
    }
}
