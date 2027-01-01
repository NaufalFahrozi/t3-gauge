import Toybox.Application;
import Toybox.Lang;
import Toybox.Time;

//! Cadangan setelan jam (Alerts, Alert at, Left/Right slot) di server, menumpang GET /api/usage yang memang sudah
//! ada. Storage app hilang kalau app di-uninstall, dan jam nggak punya tempat lain untuk menyimpannya.
//!
//! Storage: "cT" = kapan setelan terakhir diubah (detik Unix; 1 = server sudah ditanya dan nggak punya cadangan),
//! "cS" = "cT" yang sudah terkirim, "av" = versi app yang terakhir dikenal server.
//! Alur: cT kosong -> header ";ct=0" -> server membalas "cfg" di respons -> diterapkan cuma kalau belum ada setelan
//! yang disentuh. Setelah diubah -> dikirim sampai sukses sekali, lalu diulang tiap request ke-12 (±1 jam).
(:background :glance)
module Cfg {
    //! Setelan baru saja diubah di menu.
    function touch() as Void {
        Application.Storage.setValue("cT", Time.now().value());
    }

    //! Waktu perubahan terakhir, 0 = belum ada setelan apa pun. Setelan dari versi sebelum 1.1.0 ditandai sekarang.
    function time() as Number {
        var t = Application.Storage.getValue("cT");
        if (t instanceof Number) {
            return t as Number;
        }
        var keys = ["nOn", "nAt", "s0", "s1"];
        for (var i = 0; i < keys.size(); i++) {
            if (Application.Storage.getValue(keys[i]) != null) {
                touch();
                return Time.now().value();
            }
        }
        return 0;
    }

    //! Potongan header: versi sebelumnya (sekali setelah update) dan setelan. resend = kirim lagi walau sudah terkirim.
    //! known = jam ini sudah punya statistik, jadi versi yang nggak diketahui berarti update, bukan pasang baru.
    function parts(known as Boolean, resend as Boolean) as String {
        var p = "";
        var av = Application.Storage.getValue("av");
        if (!Diag.APP_VERSION.equals(av)) {
            p = ";uv=" + ((av instanceof String) ? av : (known ? "old" : "none"));
        }
        var t = time();
        if (t == 0) {
            return p + ";ct=0";
        }
        if (t > 1 && (resend || !t.equals(Application.Storage.getValue("cS")))) {
            p += ";ct=" + t + ";sl=" + slot(0) + "," + slot(1);
        }
        return p;
    }

    function slot(i as Number) as String {
        var id = Slots.savedId(i);
        return id == null ? "" : id as String;
    }

    //! Respons 200 yang valid: catat yang sudah terkirim, lalu pulihkan setelan kalau server menyertakannya.
    //! "cfg" dibuang dari data supaya nggak ikut tersimpan di snapshot.
    function received(data as Dictionary) as Void {
        try {
            if (!Diag.APP_VERSION.equals(Application.Storage.getValue("av"))) {
                Application.Storage.setValue("av", Diag.APP_VERSION);
            }
            var c = data.get("cfg");
            data.remove("cfg");
            var t = time();
            if (t == 0) {
                if (c instanceof Dictionary) {
                    restore(c as Dictionary);
                }
            } else if (t > 1 && !t.equals(Application.Storage.getValue("cS"))) {
                Application.Storage.setValue("cS", t);
            }
        } catch (e) {
        }
    }

    function restore(c as Dictionary) as Void {
        var al = c.get("al");
        if (al instanceof Number) {
            Application.Storage.setValue("nOn", al == 1);
        }
        var at = c.get("at");
        if (at instanceof Number && (at as Number) >= 50 && (at as Number) <= 100) {
            Application.Storage.setValue("nAt", at as Number);
        }
        var keys = ["s0", "s1"];
        for (var i = 0; i < 2; i++) {
            var id = c.get(keys[i]);
            if (id instanceof String && (id as String).length() > 0) {
                Application.Storage.setValue(keys[i], id as String);
            }
        }
        var t = c.get("ct");
        Application.Storage.setValue("cT", (t instanceof Number && (t as Number) > 1) ? t as Number : 1);
    }
}
