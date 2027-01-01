import Toybox.Application;
import Toybox.Lang;
import Toybox.Time;

//! Cadangan setelan jam (Alerts, Alert at, Left/Right slot) di server, menumpang GET /api/usage yang memang sudah
//! ada. Storage app hilang kalau app di-uninstall, dan jam nggak punya tempat lain untuk menyimpannya.
//!
//! Storage: "cA" = server sudah menjawab soal cadangan (atau app ini sudah punya setelan dari versi lama), "cT" =
//! kapan setelan terakhir diubah (detik Unix; 1 = belum pernah), "cP" = "cT" di header terakhir, "cS" = "cT" yang
//! sudah terkirim, "av" = versi app yang terakhir dikenal server.
//! Alur: "cA" kosong -> header ";ct=0", setelan belum dikirim (bisa jadi masih default) -> server membalas "cfg" ->
//! yang belum disentuh dipulihkan. Setelah diubah -> dikirim sampai sukses sekali, lalu diulang tiap request ke-12.
(:background :glance)
module Cfg {
    //! Setelan baru saja diubah di menu.
    function touch() as Void {
        Application.Storage.setValue("cT", Time.now().value());
    }

    //! Cadangan sudah beres? Setelan tanpa "cT" berasal dari versi sebelum 1.1.0, jadi milik jam ini.
    function settled() as Boolean {
        if (Application.Storage.getValue("cA") != null) {
            return true;
        }
        if (Application.Storage.getValue("cT") == null) {
            var keys = ["nOn", "nAt", "s0", "s1"];
            for (var i = 0; i < keys.size(); i++) {
                if (Application.Storage.getValue(keys[i]) != null) {
                    touch();
                    Application.Storage.setValue("cA", 1);
                    return true;
                }
            }
        }
        return false;
    }

    //! Potongan header: versi sebelumnya (sekali setelah update) dan setelan. resend = kirim lagi walau sudah terkirim.
    //! known = jam ini sudah punya statistik, jadi versi yang nggak diketahui berarti update, bukan pasang baru.
    function parts(known as Boolean, resend as Boolean) as String {
        var p = "";
        var av = Application.Storage.getValue("av");
        if (!(av instanceof String)) {
            // Ditentukan sekali: request pertama yang gagal sudah mengisi statistik.
            av = known ? "old" : "none";
            Application.Storage.setValue("av", av);
        }
        if (!Diag.APP_VERSION.equals(av)) {
            p = ";uv=" + av;
        }
        if (!settled()) {
            return p + ";ct=0";
        }
        var t = Application.Storage.getValue("cT");
        if (t instanceof Number && (t as Number) > 1 && (resend || !t.equals(Application.Storage.getValue("cS")))) {
            p += ";ct=" + t + ";sl=" + slot(0) + "," + slot(1);
            if (!t.equals(Application.Storage.getValue("cP"))) {
                Application.Storage.setValue("cP", t);
            }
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
            if (!settled()) {
                if (c instanceof Dictionary) {
                    restore(c as Dictionary);
                }
                return;
            }
            var t = Application.Storage.getValue("cP");
            if (t instanceof Number && !t.equals(Application.Storage.getValue("cS"))) {
                Application.Storage.setValue("cS", t as Number);
            }
        } catch (e) {
        }
    }

    //! Cuma key yang masih kosong: yang sudah diubah sejak pasang ulang tetap menang.
    function restore(c as Dictionary) as Void {
        var al = c.get("al");
        if (al instanceof Number && Application.Storage.getValue("nOn") == null) {
            Application.Storage.setValue("nOn", al == 1);
        }
        var at = c.get("at");
        if (at instanceof Number && (at as Number) >= 50 && (at as Number) <= 100
            && Application.Storage.getValue("nAt") == null) {
            Application.Storage.setValue("nAt", at as Number);
        }
        var keys = ["s0", "s1"];
        for (var i = 0; i < 2; i++) {
            var id = c.get(keys[i]);
            if (id instanceof String && (id as String).length() > 0 && Application.Storage.getValue(keys[i]) == null) {
                Application.Storage.setValue(keys[i], id as String);
            }
        }
        if (Application.Storage.getValue("cT") == null) {
            var t = c.get("ct");
            Application.Storage.setValue("cT", (t instanceof Number && (t as Number) > 1) ? t as Number : 1);
        }
        Application.Storage.setValue("cA", 1);
    }
}
