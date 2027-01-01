import Toybox.Application;
import Toybox.Communications;
import Toybox.Lang;
import Toybox.System;
import Toybox.Time;

//! Request snapshot ke endpoint dan simpan hasilnya. Dipakai background service (tiap 5 menit),
//! glance (saat tampil, dibatasi GLANCE_MIN_SEC) dan app penuh (saat dibuka + tombol START).
//! Glance boleh makeWebRequest: "Most functionality supported in Widget is still supported when
//! running as a Glance, such as accessing application storage and making web requests"
//! (SDK docs Core_Topics/Glances, https://developer.garmin.com/connect-iq/core-topics/glances/),
//! dan Toybox.Communications tercantum untuk konteks Glance di halaman API-nya.
//! Kode notifikasi sengaja di modul Alerts (cuma background) supaya nggak ikut termuat di glance.
(:background :glance)
module Fetch {
    const ERR_NO_URL = -9001;       // kode lokal: Config.SNAPSHOT_URL kosong
    const ERR_BAD_PAYLOAD = -9002;  // kode lokal: HTTP 200 tapi bukan snapshot (nggak ada "v")
    const ERR_REQUEST = -9003;      // kode lokal: makeWebRequest melempar exception (opsi ditolak)
    const ERR_NO_LINK = -104;       // BLE_CONNECTION_UNAVAILABLE: dipakai juga saat background melewati request
    const GLANCE_MIN_SEC = 60;      // glance request paling sering tiap 60 dtk (dari percobaan/sukses terakhir)
    const APP_MIN_SEC = 10;         // app nggak auto-refresh kalau baru sukses < 10 dtk lalu

    //! Detik sejak waktu yang disimpan di key Storage ("at" = percobaan glance/app terakhir,
    //! "ok" = sukses terakhir dari proses mana pun). Kalau jam sempat mundur (selisih negatif),
    //! dianggap sudah lama supaya refresh nggak terblokir.
    function secondsSince(key as String) as Number {
        var t = Application.Storage.getValue(key);
        if (!(t instanceof Number)) {
            return 999999;
        }
        var d = Time.now().value() - t;
        return d < 0 ? 999999 : d;
    }

    //! src = sumber request untuk diagnostik ("b" background, "g" glance, "a" app); ikut terkirim di
    //! header X-T3G-Diag (Diag.headerValue) pada GET yang sama, tanpa request tambahan.
    //! startMs = System.getTimer() saat request dimulai; dikirim balik sebagai `context` ketiga di
    //! callback (opsi :context makeWebRequest, SDK docs Toybox/Communications), supaya pemanggil bisa
    //! mengenali callback milik request lama dan persist() tahu kapan request ini dimulai.
    //! Kalau makeWebRequest melempar exception (InvalidOptionsException/SymbolNotAllowedException
    //! menurut docs), callback tetap dipanggil dengan ERR_REQUEST supaya pemanggil selalu selesai.
    function request(src as String, startMs as Number,
            callback as Method(responseCode as Number, data as Dictionary or String or Null, context as Object) as Void) as Void {
        // "at" cuma dibaca glance (pembatas GLANCE_MIN_SEC), jadi background nggak perlu menulisnya.
        if (!src.equals("b")) {
            try {
                Application.Storage.setValue("at", Time.now().value());
            } catch (e) {
            }
        }
        var url = Config.SNAPSHOT_URL;
        if (url.length() == 0) {
            callback.invoke(ERR_NO_URL, null, startMs);
            return;
        }
        // Read token lewat header Authorization (didukung endpoint/README.md), bukan query ?t=,
        // supaya token nggak ikut tercatat di log URL.
        var headers = {"Accept" => "application/json"} as Dictionary<String, String>;
        var token = Config.READ_TOKEN;
        if (token.length() > 0) {
            headers.put("Authorization", "Bearer " + token);
        }
        if (shouldSendDiag()) {
            headers.put("X-T3G-Diag", Diag.headerValue(src));
        }
        try {
            Communications.makeWebRequest(url, null, {
                :method => Communications.HTTP_REQUEST_METHOD_GET,
                :headers => headers,
                :responseType => Communications.HTTP_RESPONSE_CONTENT_TYPE_JSON,
                :context => startMs
            }, callback);
        } catch (e) {
            callback.invoke(ERR_REQUEST, null, startMs);
        }
    }

    //! Waktu mulai request dari context callback (fallback: sekarang).
    function ctxStart(context as Object?) as Number {
        return (context instanceof Number) ? context as Number : System.getTimer();
    }

    //! Fallback aman: kalau sebelumnya ditolak karena header (-200 INVALID_HTTP_HEADER_FIELDS) atau
    //! ukuran request (-102 BLE_REQUEST_TOO_LARGE), lewati header X-T3G-Diag selama 24 jam (atau
    //! sampai Reset stats) supaya jam nggak pernah gagal baca snapshot gara-gara telemetri.
    function shouldSendDiag() as Boolean {
        try {
            var err = Application.Storage.getValue("err");
            if (err instanceof Number && ((err as Number) == -200 || (err as Number) == -102)) {
                return false;
            }
            var d = Diag.read();
            var le = d.get("le");
            if (le instanceof Number && ((le as Number) == -200 || (le as Number) == -102)) {
                var letTs = Diag.num(d, "let");
                var age = Time.now().value() - letTs;
                if (letTs > 0 && age >= 0 && age < 86400) {
                    return false;
                }
            }
        } catch (e) {
        }
        return true;
    }

    //! Kode hasil untuk diagnostik: HTTP 200 tapi bukan snapshot (nggak ada "v") = ERR_BAD_PAYLOAD.
    function resultCode(responseCode as Number, data as Dictionary or String or Null) as Number {
        return (responseCode == 200 && !(data instanceof Dictionary && data.hasKey("v"))) ? ERR_BAD_PAYLOAD : responseCode;
    }

    //! Urutan dua snapshot: 1 = baru lebih baru, 0 = sama (t dan rx sama), -1 = lebih tua.
    //! `t` = waktu cek T3, `rx` = waktu server menerima snapshot itu; `age` diabaikan jam.
    function compare(snapNew as Dictionary, old as Object?) as Number {
        if (!(old instanceof Dictionary)) {
            return 1;
        }
        var c = cmpKey(snapNew, old as Dictionary, "t");
        return c != 0 ? c : cmpKey(snapNew, old as Dictionary, "rx");
    }

    //! Bandingkan satu key Number; kalau salah satu nggak ada, dianggap baru (kecuali dua-duanya nggak ada).
    function cmpKey(a as Dictionary, b as Dictionary, k as String) as Number {
        var x = a.get(k);
        var y = b.get(k);
        if (x instanceof Number && y instanceof Number) {
            return (x as Number) > (y as Number) ? 1 : ((x as Number) < (y as Number) ? -1 : 0);
        }
        return (x == null && y == null) ? 0 : 1;
    }

    //! Simpan snapshot kalau sukses. Kalau gagal, snapshot lama DIBIARKAN dan cuma kode error yang dicatat.
    //! Mengembalikan true kalau snapshot diterima (lebih baru, atau sama persis dengan yang tersimpan),
    //! false kalau gagal atau lebih tua, supaya background nggak memproses notifikasi dari data lama.
    //! Background, glance, dan app bisa request bersamaan, jadi:
    //! - snapshot yang lebih tua (t lebih kecil, atau t sama tapi rx lebih kecil) nggak menimpa yang
    //!   lebih baru; snapshot yang sama persis nggak ditulis ulang (hemat tulis flash);
    //! - error dari request yang DIMULAI sebelum sukses terakhir diabaikan (hasil request lambat yang
    //!   telat pulang nggak boleh menutupi data yang baru saja berhasil diambil), tapi error dari request
    //!   yang dimulai setelahnya (mis. START yang gagal) tetap dicatat.
    function persist(responseCode as Number, data as Dictionary or String or Null, startMs as Number) as Boolean {
        try {
            var now = Time.now().value();
            if (responseCode == 200 && data instanceof Dictionary && data.hasKey("v")) {
                Cfg.received(data);
                var order = compare(data, Application.Storage.getValue("snap"));
                if (order > 0) {
                    Application.Storage.setValue("snap", data as Dictionary<Application.Storage.KeyType, Application.Storage.ValueType>);
                }
                Application.Storage.setValue("ok", now);
                if (Application.Storage.getValue("err") != null) {
                    Application.Storage.deleteValue("err");
                }
                return order >= 0;
            }
            var elapsed = System.getTimer() - startMs;
            var started = now - (elapsed > 0 ? elapsed / 1000 : 0);
            var ok = Application.Storage.getValue("ok");
            if (ok instanceof Number && (ok as Number) > started && (ok as Number) <= now) {
                return false;
            }
            var code = responseCode == 200 ? ERR_BAD_PAYLOAD : responseCode;
            var prev = Application.Storage.getValue("err");
            if (!(prev instanceof Number) || prev != code) {
                Application.Storage.setValue("err", code);
            }
        } catch (e) {
            // Storage penuh/gagal: biarkan data lama.
        }
        return false;
    }
}
