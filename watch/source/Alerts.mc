import Toybox.Application;
import Toybox.Lang;
import Toybox.Notifications;
import Toybox.Time;
import Toybox.Time.Gregorian;

//! Notifikasi opsional (menu Settings di app; default Config.NOTIFY), dipanggil cuma dari background
//! setelah snapshot diterima: sekali saat sesi 5 jam >= threshold terpakai (default 90% = sisa 10%, bisa
//! 80/95 = sisa 20/5% dari menu), dan sekali lagi saat sesi itu sudah reset. Sejak v0.4.0 semua angka
//! di teks notifikasi = SISA kuota (sama dengan app); logika threshold tetap memakai persen terpakai. Nggak ada request tambahan (numpang job 5 menit yang
//! sudah ada). Notifications.showNotification: API 5.1.0, fr165 didukung, butuh permission
//! "Notifications"; sample resmi SDK "Notifications" memanggilnya dari background.
//! https://developer.garmin.com/connect-iq/api-docs/Toybox/Notifications.html
//!
//! Sengaja (:background) saja, bukan (:background :glance) seperti Fetch, supaya ~3 KB bytecode
//! notifikasi nggak ikut termuat di glance. Helper format waktu di sini juga dipakai app penuh
//! (app memuat semua kode).
//!
//! Sejak v1.0.0 limit mingguan juga diberi tahu: sekali saat habis (atau, untuk akun yang cuma punya limit
//! mingguan, saat melewati threshold), dan sekali saat bisa dipakai lagi. Selama mingguan habis, notifikasi
//! 5 jam provider itu diam karena kuotanya toh nggak bisa dipakai.
//!
//! Isi Storage "al": <instanceId> = waktu reset sesi 5 jam yang sudah diberi peringatan (-1 kalau nggak
//! diketahui), "<instanceId>#w" = sama untuk limit mingguan, "m" = bit provider yang notifikasinya mungkin masih ada di jam (1 Claude, 2 Gemini),
//! "mt" = waktu notifikasi terakhir.
(:background)
module Alerts {
    //! Notifikasi provider lain yang lebih tua dari ini dianggap sudah basi (window 5 jamnya sudah
    //! lewat), jadi boleh ikut terhapus :dismissPrevious.
    const KEEP_SEC = 18000;
    //! Waktu reset mingguan yang bergeser kurang dari ini = window yang sama (T3 bisa menghitung ulang).
    const WEEK_SAME_SEC = 21600;
    // Hasil weekStep().
    const WEEK_NONE = 0;
    const WEEK_ALERT = 1;
    const WEEK_BACK = 2;
    const WEEK_MARK = 3;    // simpan waktu reset yang baru diketahui, tanpa notifikasi
    const WEEK_FORGET = 4;  // window berganti diam-diam

    function check(data as Dictionary) as Void {
        if (!Prefs.alertsOn() || !(Toybox has :Notifications)) {
            return;
        }
        var state = {} as Dictionary;
        try {
            var st = Application.Storage.getValue("al");
            if (st instanceof Dictionary) {
                state = st as Dictionary;
            }
        } catch (e) {
        }
        var at = Prefs.alertAt();
        var all = Slots.list(data);
        // Tiap provider dicoba terpisah: exception di satu provider nggak boleh membuat state provider
        // lain (yang notifikasinya sudah tampil) batal disimpan, karena itu memicu notifikasi dobel
        // 5 menit kemudian.
        var changed = false;
        for (var i = 0; i < all.size() && i < 16; i++) {
            try {
                changed = alertFor(state, data, all, i, at) || changed;
            } catch (e) {
            }
        }
        if (changed) {
            try {
                Application.Storage.setValue("al", state as Dictionary<Application.Storage.KeyType, Application.Storage.ValueType>);
            } catch (e) {
            }
        }
    }

    //! Mengembalikan true kalau state berubah. state[key] hanya ditulis setelah notifikasi benar-benar
    //! tampil, jadi kalau showNotification gagal, alert dicoba lagi di tick berikutnya (bukan hilang,
    //! bukan dobel).
    //! Window dianggap sama kalau waktu reset-nya bergeser < 10 menit (T3 bisa menghitung ulang
    //! beberapa detik); window 5 jam berikutnya pasti berjarak jauh lebih dari itu.
    //!
    //! Tampilan (layout notifikasi fr165): ikon 56x56 RGBA native 1:1 + judul 2 baris anti-basi
    //! (jam reset absolut, bukan countdown yang langsung basi) + body 3 baris ringkas + aksi "Open"
    //! untuk membuka halaman detail provider terkait. Ikon dibuat watch/tools/make-notif-icons.py.
    function alertFor(state as Dictionary, data as Dictionary, all as Array<Dictionary>, idx as Number, at as Number) as Boolean {
        var prov = all[idx];
        var id = Slots.idOf(prov);
        var fam = Slots.familyOf(prov);
        var name = Slots.nameOf(prov);
        var key = id.length() > 0 ? id : fam;
        var s = prov.get("s");
        var nowW = Time.now().value();
        // Akun yang cuma punya limit mingguan diperingatkan di threshold yang sama dengan sesi 5 jam.
        if (weekAlert(state, data, all, idx, Usable.used(s, nowW) >= 0 ? 100 : at, nowW)) {
            return true;
        }
        if (!(s instanceof Array) || s.size() < 2 || !(s[0] instanceof Number) || !(s[1] instanceof Number)) {
            return false;
        }
        var p = s[0] as Number;
        var reset = s[1] as Number;
        var now = Time.now().value();
        var mark = (reset > 0) ? reset : -1;
        // Kompatibel dengan state lama ("c"/"g") saat transisi dari v0.6.0.
        var prev = state.get(key);
        if (prev == null && (key.equals("claudeAgent") || key.equals("antigravity"))) {
            prev = state.get(fam);
        }
        var same = (prev instanceof Number) && (
            (prev as Number) == -1 ||
            ((prev as Number) > 0 && (
                (mark == -1 && (prev as Number) > now) ||
                (mark > 0 && ((mark - (prev as Number)).abs() < 600))
            )));
        // Limit mingguan yang waktu reset-nya belum lewat (-1 kalau nggak ada / sudah lewat).
        var w = prov.get("w");
        var pw = -1;
        var wReset = 0;
        if (w instanceof Array && w.size() >= 2 && w[0] instanceof Number) {
            var wr = w[1];
            if (!(wr instanceof Number && (wr as Number) > 0 && (wr as Number) <= now)) {
                pw = w[0] as Number;
                wReset = (wr instanceof Number) ? wr as Number : 0;
            }
        }
        if (pw >= 100) {
            // Mingguan habis: "5h low" / "Ready to use" sama-sama nggak berguna. Jejak sesi lama dibuang.
            if (prev instanceof Number && (((prev as Number) > 0 && (prev as Number) <= now) || (p >= 0 && p < 50))) {
                state.remove(key);
                state.remove(fam);
                return true;
            }
            return false;
        }
        if (p >= at && (reset == 0 || reset > now)) {
            // Waktu reset nggak diketahui: persen terpakai tinggi dari data basi bisa saja sudah reset, jadi
            // peringatan cuma dikirim kalau T3 baru saja mengecek provider ini (<= 30 menit).
            if (reset == 0 && !fresh(prov, data, now)) {
                return false;
            }
            if (!same) {
                // Judul = 2 baris anti-basi (jam reset absolut di baris 2); body ringkas 3 baris
                // tanpa mengulang jam reset (mingguan, info tambahan, provider cadangan).
                var body = weekText(pw, wReset, now);
                body = joinLine(body, extraText(prov, fam, true));
                body = joinLine(body, otherText(all, key, now));
                var line2 = (reset > now) ? "Resets " + clockText(reset) : (p >= 100 ? "Limit reached" : "Running low");
                if (!show(state, key, idx, now,
                        name + " 5h · " + leftText(p) + " left\n" + line2,
                        "5h limit", alertIcon(fam, p), body)) {
                    return false;
                }
                state.put(key, mark);
                Diag.recordNotif(fam, 1, p);
                return true;
            }
            // Sebelumnya waktu reset belum diketahui (-1), sekarang sudah ada -> simpan diam-diam supaya
            // notifikasi reset tetap bisa terpicu saat waktunya lewat tanpa spam alert kedua.
            if (prev instanceof Number && (prev as Number) == -1 && mark > 0) {
                state.put(key, mark);
                return true;
            }
            return false;
        }
        // Reset dini / reset credit: window baru sudah bergeser >= 10 menit dari window yang dulu
        // diperingatkan dan pemakaian sudah >= 50% (tapi masih < at) -> hapus jejak diam-diam,
        // jangan kirim "Ready to use" palsu.
        if (prev instanceof Number && (prev as Number) > 0 && mark > now && mark - (prev as Number) >= 600 && p >= 50 && p < at) {
            state.remove(key);
            state.remove(fam);
            return true;
        }
        // Reset: waktu reset yang diperingatkan sudah lewat, atau persen terpakai turun jelas (-1 = nggak
        // diketahui, bukan tanda reset).
        if (prev instanceof Number && (((prev as Number) > 0 && (prev as Number) <= now) || (p >= 0 && p < 50))) {
            // Jangan bilang "lega" kalau limit mingguan (yang belum lewat waktu reset-nya) masih hampir habis
            // (>= 90% terpakai = sisa <= 10%).
            var weekHigh = pw >= 90;
            // Kalau reset terpicu oleh prev <= now tapi snapshot belum di-refresh (reset <= now),
            // jangan tampilkan persen 5h basi di bawah judul "Ready to use".
            var pFresh = (reset > 0 && reset <= now) ? -1 : p;
            var info = "";
            if (pFresh < 0) {
                info = "Waiting for update";
            } else if (pFresh > 0) {
                info = "5h " + leftText(pFresh) + " left" + (reset > now ? " · next " + clockText(reset) : "");
            }
            info = joinLine(info, weekText(pw, wReset, now));
            info = joinLine(info, extraText(prov, fam, false));
            if (weekHigh) {
                info = joinLine(info, otherText(all, key, now));
            }
            if (info.length() == 0) {
                info = "5h 100% left";
            }
            if (!show(state, key, idx, now,
                    name + " 5h reset\n" + (weekHigh ? "7d only " + leftText(pw) + " left" : "Ready to use"),
                    weekHigh ? "7d running low" : "5h reset", resetIcon(fam, weekHigh), info)) {
                return false;
            }
            state.remove(key);
            state.remove(fam);
            Diag.recordNotif(fam, weekHigh ? 3 : 2, pFresh);
            return true;
        }
        return false;
    }

    //! Keputusan notifikasi mingguan (murni, supaya bisa dites). prev = waktu reset yang sudah diperingatkan
    //! (null belum pernah, -1 nggak diketahui), pw = persen terpakai (-1 nggak ada / reset sudah lewat).
    function weekStep(prev as Object?, pw as Number, reset as Number, at as Number, now as Number) as Number {
        var had = prev instanceof Number;
        var p = had ? prev as Number : 0;
        if (pw >= at) {
            if (had && p == -1) {
                return reset > 0 ? WEEK_MARK : WEEK_NONE;
            }
            // Tanpa waktu reset, window-nya masih sama selama reset yang diperingatkan belum lewat.
            var same = had && (reset > 0 ? (reset - p).abs() < WEEK_SAME_SEC : p > now);
            return same ? WEEK_NONE : WEEK_ALERT;
        }
        if (!had) {
            return WEEK_NONE;
        }
        // p == -1: waktu resetnya baru diketahui setelah lewat.
        if ((p > 0 && p <= now) || (pw >= 0 && pw < 50) || (p == -1 && pw < 0 && reset > 0 && reset <= now)) {
            return WEEK_BACK;
        }
        // Sisa sedikit di bawah threshold (mis. 100 -> 99) di window yang sama bukan window baru: jejaknya disimpan
        // supaya nggak memicu peringatan kedua.
        return (pw >= 0 && p > 0 && reset - p >= WEEK_SAME_SEC) ? WEEK_FORGET : WEEK_NONE;
    }

    //! Limit mingguan satu provider; true kalau state berubah (notifikasi tampil atau jejak diperbarui).
    function weekAlert(state as Dictionary, data as Dictionary, all as Array<Dictionary>, idx as Number, at as Number, now as Number) as Boolean {
        var prov = all[idx];
        var fam = Slots.familyOf(prov);
        var id = Slots.idOf(prov);
        var key = id + "#w";
        var w = prov.get("w");
        var pw = Usable.used(w, now);
        var reset = 0;
        if (pw >= 0) {
            var r = (w as Array)[1];
            reset = (r instanceof Number) ? r as Number : 0;
            if (reset > 0 && reset <= now) {
                pw = -1;
            }
        }
        var step = weekStep(state.get(key), pw, reset, at, now);
        if (step == WEEK_NONE) {
            return false;
        }
        if (step == WEEK_FORGET) {
            state.remove(key);
            return true;
        }
        var mark = reset > 0 ? reset : -1;
        if (step == WEEK_MARK) {
            state.put(key, mark);
            return true;
        }
        var name = Slots.nameOf(prov);
        if (step == WEEK_ALERT) {
            // Tanpa waktu reset, angka tinggi dari data lama bisa saja sudah nggak berlaku.
            if (reset == 0 && !fresh(prov, data, now)) {
                return false;
            }
            if (!show(state, id, idx, now, name + " 7d · " + leftText(pw) + " left\n"
                    + (reset > now ? "Resets " + whenText(reset) : (pw >= 100 ? "Limit reached" : "Running low")),
                    "7d limit", alertIcon(fam, pw), joinLine(extraText(prov, fam, true), otherText(all, id, now)))) {
                return false;
            }
            state.put(key, mark);
            Diag.recordNotif(fam, 4, pw);
            return true;
        }
        var ps = Usable.used(prov.get("s"), now);
        var body = pw >= 0 ? "7d " + leftText(pw) + " left" : "Waiting for update";
        if (ps >= 0) {
            body = joinLine(body, "5h " + leftText(ps) + " left");
        }
        if (!show(state, id, idx, now, name + " 7d reset\n" + (ps >= 90 ? "5h only " + leftText(ps) + " left" : "Ready to use"),
                "7d reset", resetIcon(fam, ps >= 90), body)) {
            return false;
        }
        state.remove(key);
        // Sesi 5 jam yang ikut reset sudah tercakup di notifikasi ini: jangan kirim "5h reset" lagi 5 menit kemudian.
        var trail = [id, fam];
        for (var i = 0; i < trail.size(); i++) {
            var p5 = state.get(trail[i]);
            if (p5 instanceof Number && (((p5 as Number) > 0 && (p5 as Number) <= now) || (ps >= 0 && ps < 50))) {
                state.remove(trail[i]);
            }
        }
        Diag.recordNotif(fam, 5, pw);
        return true;
    }

    //! true kalau T3 mengecek provider ini <= 30 menit lalu (`k`, fallback `t` snapshot).
    function fresh(prov as Dictionary, data as Dictionary, now as Number) as Boolean {
        var k = prov.get("k");
        if (!(k instanceof Number) || (k as Number) <= 0) {
            k = data.get("t");
        }
        return k instanceof Number && (k as Number) > 0 && now - (k as Number) <= 1800;
    }

    //! :dismissPrevious menghapus SEMUA notifikasi app ini yang masih ada (dan default-nya true kalau
    //! nggak diisi; SDK docs Toybox/Notifications showNotification). Jadi true cuma dipakai kalau
    //! notifikasi yang mungkin masih ada hanya milik provider yang sama (alert lamanya memang basi);
    //! kalau ada notifikasi provider lain yang belum lewat KEEP_SEC, dipakai false supaya nggak ikut
    //! terhapus sebelum dibaca.
    function show(state as Dictionary, key as String, idx as Number, now as Number, title as String, subTitle as String,
            icon as ResourceId, body as String) as Boolean {
        var bit = 1 << idx;
        var m = state.get("m");
        var mt = state.get("mt");
        var mask = (m instanceof Number) ? m as Number : 0;
        if (!(mt instanceof Number) || now - (mt as Number) > KEEP_SEC || now < (mt as Number)) {
            mask = 0;
        }
        var dismiss = (mask & (~bit)) == 0;
        if (!post(title, subTitle, icon, body, key, dismiss)) {
            return false;
        }
        state.put("m", dismiss ? bit : (mask | bit));
        state.put("mt", now);
        return true;
    }

    //! Notifications.showNotification dengan fallback berjenjang:
    //! 1) :icon + :data + :actions, 2) tanpa :icon, 3) tanpa :icon & :actions.
    //! false hanya kalau ketiganya gagal (exception nggak pernah keluar dari sini).
    function post(title as String, subTitle as String, icon as ResourceId, body as String, key as String, dismiss as Boolean) as Boolean {
        var actions = [{ :label => "Open", :data => key }] as Array<Notifications.Action>;
        try {
            Notifications.showNotification(title, subTitle, {
                :icon => icon,
                :body => body,
                :data => key,
                :actions => actions,
                :dismissPrevious => dismiss
            });
            return true;
        } catch (e) {
        }
        try {
            Notifications.showNotification(title, subTitle, {
                :body => body,
                :data => key,
                :actions => actions,
                :dismissPrevious => dismiss
            });
            return true;
        } catch (e) {
        }
        try {
            Notifications.showNotification(title, subTitle, {:body => body, :dismissPrevious => dismiss});
            return true;
        } catch (e) {
        }
        return false;
    }

    function joinLine(a as String, b as String) as String {
        if (b.length() == 0) {
            return a;
        }
        return a.length() == 0 ? b : a + "\n" + b;
    }

    //! Persen SISA dari persen terpakai: "7%" (0..100), atau "--" kalau nggak diketahui (-1), sama dengan
    //! Store.leftText. Body notifikasi umumnya tanpa kata "left" supaya tiap baris tetap muat 1 baris di
    //! layar bulat: judul alert ("7% left") dan baris 5h notifikasi reset ("5h 85% left") sudah menyebutnya.
    function leftText(p as Number) as String {
        return p < 0 ? "--" : (p >= 100 ? 0 : 100 - p).format("%d") + "%";
    }

    //! Sisa mingguan "7d 37%", atau "7d 22% · Fri 09:00" saat sisa <= 30% (waktu absolut anti-basi;
    //! kosong kalau nggak ada).
    function weekText(pw as Number, wReset as Number, now as Number) as String {
        if (pw < 0) {
            return "";
        }
        return "7d " + leftText(pw) + ((pw >= 70 && wReset > now) ? " · " + whenText(wReset) : "");
    }

    //! Reset credit Claude (saat alert juga "No reset credits": konsisten dengan hal 2 app),
    //! atau kuota Claude/GPT via Antigravity.
    function extraText(prov as Dictionary, key as String, alert as Boolean) as String {
        if (key.equals("c")) {
            var r = prov.get("r");
            if (r instanceof Number) {
                var n = r as Number;
                if (n > 0) {
                    return n.format("%d") + (n == 1 ? " reset credit" : " reset credits");
                }
                if (alert && n == 0) {
                    return "No reset credits";
                }
            }
        } else {
            var o = prov.get("o");
            if (o instanceof Array && o.size() >= 2) {
                var a = (o[0] instanceof Number) ? o[0] as Number : -1;
                var b = (o[1] instanceof Number) ? o[1] as Number : -1;
                if (a > 0 || b >= 70) {
                    if (b >= 70) {
                        return "Claude/GPT " + (a > b ? "5h " + leftText(a) : "7d " + leftText(b));
                    }
                    return "Claude/GPT 5h " + leftText(a);
                }
            }
        }
        return "";
    }

    //! Provider cadangan terbaik selain `key` (persen terpakai paling rendah = sisa terbanyak),
    //! dalam persen sisa: "ULTR 5h 98%", atau window penentu saat 7d >= 90% terpakai.
    function otherText(all as Array<Dictionary>, key as String, now as Number) as String {
        var bestProv = null as Dictionary?;
        var bestUsed = 999;
        var bestPs = -1;
        var bestPw = -1;
        for (var i = 0; i < all.size(); i++) {
            var prov = all[i];
            if (key.equals(Slots.idOf(prov))) {
                continue;
            }
            var ps = -1;
            var s = prov.get("s");
            if (s instanceof Array && s.size() >= 1 && s[0] instanceof Number && (s[0] as Number) >= 0) {
                if (!(s.size() >= 2 && s[1] instanceof Number && (s[1] as Number) > 0 && (s[1] as Number) <= now)) {
                    ps = s[0] as Number;
                }
            }
            var pw = -1;
            var w = prov.get("w");
            if (w instanceof Array && w.size() >= 1 && w[0] instanceof Number && (w[0] as Number) >= 0) {
                if (!(w.size() >= 2 && w[1] instanceof Number && (w[1] as Number) > 0 && (w[1] as Number) <= now)) {
                    pw = w[0] as Number;
                }
            }
            if (ps < 0 && pw < 0) {
                continue;
            }
            var worst = ps > pw ? ps : pw;
            if (worst < bestUsed) {
                bestUsed = worst;
                bestProv = prov;
                bestPs = ps;
                bestPw = pw;
            }
        }
        if (bestProv == null) {
            return "";
        }
        var otherName = Slots.nameOf(bestProv);
        if (bestPw >= 90) {
            return otherName + " " + (bestPs >= 90 && bestPs > bestPw ? "5h " + leftText(bestPs) : "7d " + leftText(bestPw));
        }
        return otherName + (bestPs >= 0 ? " 5h " + leftText(bestPs) : " 7d " + leftText(bestPw));
    }

    //! Ikon peringatan (sisa, seperti cincin app): busur amber 18% (80-89% terpakai, saat threshold 80%),
    //! busur merah 10% (90-99%), atau cincin kosong merah redup (100% terpakai, habis).
    function alertIcon(fam as String, p as Number) as ResourceId {
        if (fam.equals("c")) {
            return p >= 100 ? Rez.Drawables.NotifClaudeFull : (p >= 90 ? Rez.Drawables.NotifClaudeCrit : Rez.Drawables.NotifClaudeWarn);
        }
        if (fam.equals("g")) {
            return p >= 100 ? Rez.Drawables.NotifGeminiFull : (p >= 90 ? Rez.Drawables.NotifGeminiCrit : Rez.Drawables.NotifGeminiWarn);
        }
        if (fam.equals("x")) {
            return p >= 100 ? Rez.Drawables.NotifCodexFull : (p >= 90 ? Rez.Drawables.NotifCodexCrit : Rez.Drawables.NotifCodexWarn);
        }
        return p >= 100 ? Rez.Drawables.NotifOtherFull : (p >= 90 ? Rez.Drawables.NotifOtherCrit : Rez.Drawables.NotifOtherWarn);
    }

    //! Ikon reset: panah refresh hijau, atau kuning kalau limit mingguan masih >= 90% terpakai (sisa <= 10%).
    function resetIcon(fam as String, weekHigh as Boolean) as ResourceId {
        if (fam.equals("c")) {
            return weekHigh ? Rez.Drawables.NotifClaudeResetW : Rez.Drawables.NotifClaudeReset;
        }
        if (fam.equals("g")) {
            return weekHigh ? Rez.Drawables.NotifGeminiResetW : Rez.Drawables.NotifGeminiReset;
        }
        if (fam.equals("x")) {
            return weekHigh ? Rez.Drawables.NotifCodexResetW : Rez.Drawables.NotifCodexReset;
        }
        return weekHigh ? Rez.Drawables.NotifOtherResetW : Rez.Drawables.NotifOtherReset;
    }

    //! Jam lokal 24 jam "14:35" / "06:05", selalu (keputusan Nopal v0.4.0: tanpa AM/PM, apa pun setelan
    //! jam 12/24 di perangkat). Dipakai juga app penuh (whenText).
    function clockText(t as Number) as String {
        var i = Gregorian.info(new Time.Moment(t), Time.FORMAT_SHORT);
        return (i.hour as Number).format("%02d") + ":" + (i.min as Number).format("%02d");
    }

    //! Jam reset absolut, waktu lokal: "16:40" kalau hari ini, "Fri 09:00" kalau dalam seminggu,
    //! selebihnya "Dec 20". Nama hari/bulan dari Gregorian.info FORMAT_MEDIUM (ikut bahasa jam).
    //! Dipakai juga oleh Fmt.whenText di app penuh.
    function whenText(t as Number) as String {
        var nowMoment = Time.now();
        var now = nowMoment.value();
        var i = Gregorian.info(new Time.Moment(t), Time.FORMAT_MEDIUM);
        var today = Gregorian.info(nowMoment, Time.FORMAT_MEDIUM);
        var clock = clockText(t);
        if (i.day == today.day && i.month.equals(today.month) && t - now < 86400) {
            return clock;
        }
        if (t - now < 6 * 86400) {
            return (i.day_of_week as String) + " " + clock;
        }
        return (i.month as String) + " " + (i.day as Number).format("%d");
    }

    //! Tanggal pendek "Dec 20". Dipakai juga oleh Fmt.dateText di app penuh.
    function dateText(t as Number) as String {
        var i = Gregorian.info(new Time.Moment(t), Time.FORMAT_MEDIUM);
        return (i.month as String) + " " + (i.day as Number).format("%d");
    }

    //! "45m" / "1h19m" / "3d5h" / "<1m". Dipakai juga app penuh (halaman detail, menu Diagnostics).
    function shortDuration(sec as Number) as String {
        if (sec < 60) {
            return "<1m";
        }
        if (sec < 3600) {
            return (sec / 60).format("%d") + "m";
        }
        if (sec < 86400) {
            var m = (sec % 3600) / 60;
            return (sec / 3600).format("%d") + "h" + (m > 0 ? m.format("%d") + "m" : "");
        }
        var h = (sec % 86400) / 3600;
        return (sec / 86400).format("%d") + "d" + (h > 0 ? h.format("%d") + "h" : "");
    }
}
