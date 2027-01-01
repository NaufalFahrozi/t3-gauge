import Toybox.Application;
import Toybox.Lang;

//! Resolusi daftar provider & dua slot terpilih (kiri = 0, kanan = 1) untuk background (Publish,
//! Alerts), glance, dan app penuh. Mendukung snapshot v0.7.0 (`p: [{i,d,n,k,s,w,...}]`) maupun
//! snapshot legacy (`c`/`g`). Pilihan slot disimpan di Application.Storage ("s0", "s1").
(:background :glance)
module Slots {
    //! Semua provider yang tersedia di snapshot sebagai Array<Dictionary> yang masing-masing punya
    //! `i` (instanceId), `d` (family "c"/"g"/"x"/"o"), `n` (displayName), plus `k`/`s`/`w`/`r`/`x`/`o`.
    function list(snap as Dictionary?) as Array<Dictionary> {
        var out = [] as Array<Dictionary>;
        if (snap == null) {
            return out;
        }
        var p = snap.get("p");
        if (p instanceof Array && (p as Array).size() > 0) {
            var arr = p as Array;
            for (var i = 0; i < arr.size(); i++) {
                var item = arr[i];
                if (item instanceof Dictionary) {
                    var d = item as Dictionary;
                    if (d.get("i") instanceof String && (d.get("i") as String).length() > 0 && hasQuota(d)) {
                        out.add(d);
                    }
                }
            }
            return out;
        }
        var c = legacyEntry(snap, "c", "claudeAgent", "c", "Claude");
        if (c != null && hasQuota(c)) {
            out.add(c);
        }
        var g = legacyEntry(snap, "g", "antigravity", "g", "Gemini");
        if (g != null && hasQuota(g)) {
            out.add(g);
        }
        return out;
    }

    //! true kalau provider punya angka kuota. Yang cuma berisi kredit API atau belum pernah terbaca nggak pernah jadi
    //! halaman kosong. (Akun yang gagal dicek sebentar tetap ada: pusher mengirim angka terakhirnya.)
    function hasQuota(p as Dictionary) as Boolean {
        return Usable.used(p.get("s"), 0) >= 0 || Usable.used(p.get("w"), 0) >= 0;
    }

    //! Posisi provider slot kiri/kanan di list(), -1 kalau kosong. Untuk membuka halaman detailnya.
    function indexOfSlot(snap as Dictionary?, slot as Number) as Number {
        var all = list(snap);
        var id = idOf(resolvePair(snap)[slot]);
        for (var i = 0; i < all.size(); i++) {
            if (idOf(all[i]).equals(id)) {
                return i;
            }
        }
        return -1;
    }

    function legacyEntry(snap as Dictionary, key as String, id as String, fam as String, name as String) as Dictionary? {
        var raw = snap.get(key);
        if (!(raw instanceof Dictionary)) {
            return null;
        }
        var src = raw as Dictionary;
        var out = { "i" => id, "d" => fam, "n" => name } as Dictionary;
        var fields = ["k", "s", "w", "r", "x", "o"];
        for (var i = 0; i < fields.size(); i++) {
            var fk = fields[i] as String;
            var v = src.get(fk);
            if (v != null) {
                out.put(fk, v);
            }
        }
        return out;
    }

    function savedId(idx as Number) as String? {
        try {
            var v = Application.Storage.getValue(idx == 0 ? "s0" : "s1");
            if (v instanceof String && (v as String).length() > 0) {
                return v as String;
            }
        } catch (e) {
        }
        return null;
    }

    //! Cari provider berdasarkan instanceId di list.
    function findById(all as Array<Dictionary>, id as String?) as Dictionary? {
        if (id == null || id.length() == 0) {
            return null;
        }
        for (var i = 0; i < all.size(); i++) {
            var p = all[i];
            if (id.equals(idOf(p))) {
                return p;
            }
        }
        return null;
    }

    //! Dua provider untuk slot kiri (0) dan kanan (1) — bisa null kalau snapshot kosong/cuma 1 provider.
    //! Untuk snapshot legacy (tanpa `p`), pertahankan posisi c kiri / g kanan walau salah satu null.
    function resolvePair(snap as Dictionary?) as Array<Dictionary?> {
        if (snap == null) {
            return [null, null] as Array<Dictionary?>;
        }
        var rawP = snap.get("p");
        if (!(rawP instanceof Array) || (rawP as Array).size() == 0) {
            return [
                legacyEntry(snap, "c", "claudeAgent", "c", "Claude"),
                legacyEntry(snap, "g", "antigravity", "g", "Gemini")
            ] as Array<Dictionary?>;
        }
        return resolvePairWithIds(list(snap), savedId(0), savedId(1));
    }

    //! Pure helper untuk resolusi slot (gampang dites tanpa Storage).
    function resolvePairWithIds(all as Array<Dictionary>, id0 as String?, id1 as String?) as Array<Dictionary?> {
        if (all.size() == 0) {
            return [null, null] as Array<Dictionary?>;
        }
        var left = findById(all, id0);
        var right = findById(all, id1);
        if (left != null && right != null && idOf(left).equals(idOf(right))) {
            right = null;
        }
        if (left == null) {
            var rid = idOf(right);
            for (var i = 0; i < all.size(); i++) {
                if (!idOf(all[i]).equals(rid)) {
                    left = all[i];
                    break;
                }
            }
            if (left == null) {
                left = all[0];
            }
        }
        if (right == null) {
            var lid = idOf(left);
            for (var i = 0; i < all.size(); i++) {
                if (!idOf(all[i]).equals(lid)) {
                    right = all[i];
                    break;
                }
            }
        }
        return [left, right] as Array<Dictionary?>;
    }

    //! Simpan pilihan slot `idx` (0 kiri, 1 kanan). Kalau `id` sedang dipakai slot sebelahnya,
    //! tukar otomatis supaya kiri dan kanan nggak pernah duplikat identik.
    function setSlot(snap as Dictionary?, idx as Number, id as String) as Void {
        var pair = resolvePair(snap);
        var curThis = idOf(pair[idx]);
        var curOther = idOf(pair[1 - idx]);
        try {
            Application.Storage.setValue(idx == 0 ? "s0" : "s1", id);
            if (id.equals(curOther) && curThis.length() > 0 && !curThis.equals(id)) {
                Application.Storage.setValue(idx == 0 ? "s1" : "s0", curThis);
            }
            Cfg.touch();
        } catch (e) {
        }
    }

    function idOf(p as Dictionary?) as String {
        if (p == null) {
            return "";
        }
        var v = p.get("i");
        return (v instanceof String) ? v as String : "";
    }

    function familyOf(p as Dictionary?) as String {
        if (p == null) {
            return "o";
        }
        var v = p.get("d");
        if (v instanceof String) {
            var s = v as String;
            if (s.equals("c") || s.equals("g") || s.equals("x") || s.equals("o")) {
                return s;
            }
        }
        return "o";
    }

    function nameOf(p as Dictionary?) as String {
        if (p != null) {
            var v = p.get("n");
            if (v instanceof String && (v as String).length() > 0) {
                return v as String;
            }
        }
        return familyLabel(familyOf(p));
    }

    function familyLabel(d as String) as String {
        if (d.equals("c")) {
            return "Claude";
        }
        if (d.equals("g")) {
            return "Gemini";
        }
        return d.equals("x") ? "Codex" : "Other";
    }

    //! true kalau dua provider valid punya keluarga yang sama (mis. dua akun Antigravity sama-sama "g").
    function sameFamily(p0 as Dictionary?, p1 as Dictionary?) as Boolean {
        return p0 != null && p1 != null && familyOf(p0).equals(familyOf(p1));
    }

    //! Indeks keluarga 0..3 ("c"->0, "g"->1, "x"->2, "o"->3).
    function familyIdx(p as Dictionary?) as Number {
        var d = familyOf(p);
        if (d.equals("c")) {
            return 0;
        }
        if (d.equals("g")) {
            return 1;
        }
        return d.equals("x") ? 2 : 3;
    }

    //! Tag 1..4 karakter kapital (A-Z/0-9) untuk tampilan sempit saat dua slot satu keluarga.
    function tag4(p as Dictionary?) as String {
        var name = nameOf(p);
        var chars = name.toCharArray();
        var out = "";
        for (var i = 0; i < chars.size() && out.length() < 4; i++) {
            var c = chars[i].toNumber();
            if (c >= 97 && c <= 122) {
                c -= 32;
            }
            if ((c >= 65 && c <= 90) || (c >= 48 && c <= 57)) {
                out += c.toChar().toString();
            }
        }
        return out.length() > 0 ? out : "AI";
    }
}
