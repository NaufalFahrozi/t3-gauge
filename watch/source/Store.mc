import Toybox.Application;
import Toybox.Background;
import Toybox.Graphics;
import Toybox.Lang;
import Toybox.Time;
import Toybox.Time.Gregorian;

//! Baca snapshot dan helper format yang dipakai glance DAN app penuh. Helper khusus app penuh ada di
//! Fmt (tanpa :glance) supaya memori glance tetap kecil.
//! Format snapshot (dari pusher): { v, t, c:{k, s:[pct,reset], w:[pct,reset], r}, g:{k, s, w, o:[pct,pct]} }
//! Semua waktu detik Unix UTC; reset 0 = nggak diketahui; pct = persen TERPAKAI (-1 = nggak ada). Yang
//! ditampilkan jam adalah sisanya (leftOf/pctText/leftText di bawah).
(:glance)
module Store {
    const STALE_SEC = 1800;     // > 30 menit dianggap basi
    const INTERVAL_SEC = 300;   // minimum temporal event Connect IQ

    //! Daftar temporal event sekali saja: mendaftar ulang tiap buka app akan me-reset hitungan mundurnya.
    function ensureTemporalEvent() as Void {
        if (!(Toybox has :Background)) {
            return;
        }
        if (Background.getTemporalEventRegisteredTime() == null) {
            try {
                Background.registerForTemporalEvent(new Time.Duration(INTERVAL_SEC));
            } catch (e instanceof Background.InvalidBackgroundTimeException) {
                // Terlalu dekat dengan event terakhir; dicoba lagi saat app/glance berikutnya dibuka.
            }
        }
    }

    function snapshot() as Dictionary? {
        var s = Application.Storage.getValue("snap");
        return (s instanceof Dictionary) ? s : null;
    }

    function lastError() as Number? {
        var e = Application.Storage.getValue("err");
        return (e instanceof Number) ? e : null;
    }

    //! Umur data (detik). `t` dari pusher = waktu cek T3 terbaru di antara provider (bukan waktu kirim),
    //! jadi kalau T3 mati dan pusher terus mengirim cache lama, umurnya tetap bertambah.
    function ageSec(snap as Dictionary) as Number {
        return since(snap.get("t"));
    }

    //! Detik sejak waktu t; 999999 kalau nggak diketahui (<= 0), 0 kalau t sedikit di depan jam
    //! (jam tangan agak terlambat dari laptop), supaya umur nggak pernah negatif.
    function since(t as Object?) as Number {
        if (!(t instanceof Number) || (t as Number) <= 0) {
            return 999999;  // waktu cek nggak diketahui: anggap lama
        }
        var d = Time.now().value() - (t as Number);
        return d < 0 ? 0 : d;
    }

    //! Umur data satu provider (detik) dari `k` (waktu T3 terakhir mengecek provider itu); `k` yang
    //! nggak ada atau 0 = nggak diketahui, fallback ke umur snapshot.
    function providerAgeSec(snap as Dictionary, prov as Dictionary?) as Number {
        var k = (prov != null) ? prov.get("k") : null;
        return (k instanceof Number && (k as Number) > 0) ? since(k) : ageSec(snap);
    }

    //! Basi per provider; aturannya sama persis dengan providerAgeSec supaya warna redup dan umur
    //! di footer selalu sepakat.
    function isProviderStale(snap as Dictionary?, prov as Dictionary?) as Boolean {
        return snap == null || providerAgeSec(snap, prov) > STALE_SEC;
    }

    //! Jenis error untuk ikon (tanpa teks): 0 = koneksi (HP/Garmin Connect/timeout),
    //! 1 = akses/setup (token salah, bukan https, URL kosong), 2 = server/data (404, 5xx, payload aneh).
    //! Kode: https://developer.garmin.com/connect-iq/api-docs/Toybox/Communications.html
    //! Kode yang bukan soal koneksi: -102 & -200..-202 (request ditolak sebelum dikirim), -400..-403
    //! (respons nggak bisa dibaca), -1000 (storage penuh), -1002, kode lokal -9002/-9003.
    function errorKind(code as Number) as Number {
        if (code == 401 || code == 403 || code == -1001 || code == -9001) {
            return 1;
        }
        if (code > 0 || badRequest(code) || (code <= -400 && code >= -403) || code == -1000 || code == -1002 || code == -9002) {
            return 2;
        }
        return 0;
    }

    function badRequest(code as Number) as Boolean {
        return (code <= -200 && code >= -202) || code == -102 || code == -9003;
    }

    //! Kata singkat pendamping ikon error.
    function errorText(code as Number) as String {
        if (code == -300 || code == -3) {
            return "Timeout";
        }
        if (code == -1001) {
            return "No HTTPS";
        }
        if (code == 401 || code == 403) {
            return "Auth failed";
        }
        if (code == 404) {
            return "No data";           // endpoint belum pernah menerima snapshot dari pusher
        }
        if (code == -9001) {
            return "No URL";
        }
        if (code >= 500) {
            return "Server error";
        }
        if (code == -400 || code == -401 || code == -1002 || code == -9002) {
            return "Bad data";
        }
        if (badRequest(code)) {
            return "Bad request";
        }
        if (code == -402) {
            return "Too large";
        }
        if (code == -403) {
            return "Low memory";
        }
        if (code == -1000) {
            return "Storage full";
        }
        return errorKind(code) == 0 ? "Offline" : "Error " + code.format("%d");
    }

    //! Ikon jam kecil (~14 px) penanda umur data, supaya "45m" nggak terbaca sebagai waktu reset.
    function drawClockIcon(dc as Graphics.Dc, x as Number, y as Number, color as Number) as Void {
        dc.setColor(color, Graphics.COLOR_TRANSPARENT);
        dc.setPenWidth(2);
        dc.drawCircle(x, y, 6);
        dc.drawLine(x, y, x, y - 4);
        dc.drawLine(x, y, x + 3, y);
        dc.setPenWidth(1);
    }

    function provider(snap as Dictionary?, key as String) as Dictionary? {
        if (snap == null) {
            return null;
        }
        var p = snap.get(key);
        return (p instanceof Dictionary) ? p : null;
    }

    //! [pct, reset] dari window "s" (sesi 5 jam) atau "w" (mingguan).
    function window(prov as Dictionary?, key as String) as Array? {
        if (prov == null) {
            return null;
        }
        var w = prov.get(key);
        return (w instanceof Array && w.size() >= 2) ? w : null;
    }

    //! true kalau limit mingguan yang menentukan (habis, atau cuma itu yang ada): lihat Usable.weekRules.
    function weekRules(prov as Dictionary?) as Boolean {
        return Usable.weekRules(window(prov, "s"), window(prov, "w"), Time.now().value());
    }

    //! Window utama provider: yang angkanya ditampilkan paling besar.
    function mainWindow(prov as Dictionary?) as Array? {
        return window(prov, weekRules(prov) ? "w" : "s");
    }

    //! Warna (fr165: AMOLED 16-bit tanpa palet tetap, jadi hex bebas). Lihat docs/desain.md.
    //! Tingkat pemakaian: aman (< 70% terpakai = sisa > 30%) hijau, menengah (70-89% = sisa 11-30%)
    //! amber, hampir habis (>= 90% = sisa <= 10%) merah.
    const COLOR_OK = 0x33DD77;
    const COLOR_WARN = 0xFFAA00;
    const COLOR_CRIT = 0xFF4040;
    // Versi redup (~60%) untuk data lama; dipilih manual karena bagi-dua RGB terlalu gelap di AMOLED.
    const COLOR_OK_DIM = 0x1F8547;
    const COLOR_WARN_DIM = 0x9F6A00;
    const COLOR_CRIT_DIM = 0xA02222;
    const COLOR_TEXT2 = 0xAAAAAA;  // teks kedua, umur data
    const COLOR_LABEL = 0x888888;  // label redup
    const COLOR_DIVIDER = 0x555555; // garis pemisah tipis antar angka
    const COLOR_TRACK = 0x383838;  // jalur gauge/bar kosong (masih kelihatan di luar ruangan)
    const COLOR_BLOCKED = 0x707070; // sisa 5 jam yang nggak bisa dipakai karena mingguannya habis
    // Jalur kuota habis: setara gelapnya jalur kosong abu-abu. Merah yang lebih terang terbaca sebagai cincin penuh.
    const COLOR_EMPTY = 0x5E1A1C;
    const COLOR_EMPTY_DIM = 0x431818; // versi data lama

    //! Jalur gauge/bar: abu-abu, atau merah redup kalau kuota sudah habis (sisa 0%), supaya "kosong
    //! karena habis" kelihatan beda dengan "kosong karena belum ada data".
    function trackColor(p as Number, stale as Boolean) as Number {
        return p >= 100 ? (stale ? COLOR_EMPTY_DIM : COLOR_EMPTY) : COLOR_TRACK;
    }

    //! Warna sesuai tingkat pemakaian; data lama = warna yang sama tapi diredupkan
    //! (tingkatnya tetap kebaca, tapi jelas bukan angka terbaru). -1 = abu-abu.
    function levelColor(p as Number, stale as Boolean) as Number {
        if (p < 0) {
            return COLOR_LABEL;
        }
        if (p >= 90) {
            return stale ? COLOR_CRIT_DIM : COLOR_CRIT;
        }
        if (p >= 70) {
            return stale ? COLOR_WARN_DIM : COLOR_WARN;
        }
        return stale ? COLOR_OK_DIM : COLOR_OK;
    }

    //! Warna isi cincin/bar. blocked = abu netral: hijau (redup sekalipun) terbaca "aman" atau "data lama",
    //! padahal sisa itu nggak bisa dipakai.
    function fillColor(p as Number, stale as Boolean, blocked as Boolean) as Number {
        return blocked ? COLOR_BLOCKED : levelColor(p, stale);
    }

    //! Window yang menentukan "kapan bisa pakai lagi" (semua persen di sini = terpakai): kalau ada yang
    //! >= 90%, yang reset-nya paling lama di antara itu (mis. sesi 96% + mingguan 95% terpakai -> tunggu
    //! mingguan); kalau tidak, window yang paling banyak terpakai (sisa paling sedikit).
    function fullest(prov as Dictionary?) as Array? {
        var s = window(prov, "s");
        var w = window(prov, "w");
        // Cuma satu yang benar-benar habis: itu yang menghentikan sekarang (sesi 100% + mingguan 95% terpakai ->
        // sesi, supaya glance nggak menulis "5%" padahal belum bisa dipakai).
        if ((pct(s) >= 100) != (pct(w) >= 100)) {
            return pct(s) >= 100 ? s : w;
        }
        if (pct(s) >= 90 && pct(w) >= 90) {
            return resetAt(w) > resetAt(s) ? w : s;
        }
        return pct(w) > pct(s) ? w : s;
    }

    function resetAt(w as Array?) as Number {
        return (w != null && w[1] instanceof Number) ? w[1] as Number : 0;
    }

    //! Sisa waktu reset versi ringkas untuk glance: "45m", "4h", "3d".
    function resetShort(w as Array?) as String {
        var left = resetAt(w) - Time.now().value();
        if (resetAt(w) <= 0 || left <= 0) {
            return "";
        }
        return shortDuration(left);
    }

    //! Kapan reset untuk glance: "12:23" kalau kurang dari 24 jam lagi, selebihnya nama hari.
    function resetClock(w as Array?) as String {
        var at = resetAt(w);
        var left = at - Time.now().value();
        if (at <= 0 || left <= 0) {
            return "";
        }
        var i = Gregorian.info(new Time.Moment(at), Time.FORMAT_MEDIUM);
        return left < 86400 ? i.hour.format("%02d") + ":" + i.min.format("%02d") : i.day_of_week as String;
    }

    //! Satu satuan saja, untuk slot sempit glance: "<1m", "45m", "4h", "3d".
    function shortDuration(sec as Number) as String {
        if (sec < 60) {
            return "<1m";
        }
        if (sec < 3600) {
            return (sec / 60).format("%d") + "m";
        }
        return sec < 86400 ? (sec / 3600).format("%d") + "h" : (sec / 86400).format("%d") + "d";
    }

    //! true kalau waktu reset window sudah lewat (angka lama nggak berlaku lagi).
    function isReset(w as Array?) as Boolean {
        if (w == null) {
            return false;
        }
        var r = w[1];
        if (!(r instanceof Number)) {
            return false;
        }
        var reset = r as Number;
        return reset > 0 && reset <= Time.now().value();
    }

    //! Persen terpakai; -1 kalau nggak ada. Window yang waktu reset-nya sudah lewat sejak data diambil
    //! dianggap terpakai 0 (penuh lagi) sebagai PERKIRAAN (lihat isEst): kuota pasti terisi ulang saat
    //! reset, walau pemakaian setelah itu belum kebaca (laptop mati). Ditampilkan redup dengan "~".
    function pct(w as Array?) as Number {
        if (w == null || !(w[0] instanceof Number) || (w[0] as Number) < 0) {
            return -1;
        }
        return isReset(w) ? 0 : w[0] as Number;
    }

    //! true kalau angka window ini perkiraan (reset sudah lewat, data baru belum datang).
    function isEst(w as Array?) as Boolean {
        return pct(w) >= 0 && isReset(w);
    }

    //! Sejak v0.4.0 angka dan gauge di jam menunjukkan SISA kuota, hitung mundur seperti baterai
    //! (100% = belum terpakai, 0% = habis). Ambang & warna tetap dihitung dari persen terpakai (pct).
    //! Sisa dari persen terpakai: dibatasi 0..100, -1 tetap -1 (nggak diketahui).
    function leftOf(p as Number) as Number {
        return p < 0 ? -1 : (p >= 100 ? 0 : 100 - p);
    }

    //! "58%" (sisa), "~100%" kalau perkiraan setelah reset, atau "--" kalau nggak diketahui.
    function pctText(w as Array?) as String {
        return isEst(w) ? "~100%" : leftText(pct(w));
    }

    //! Teks persen sisa dari persen terpakai mentah (mis. kuota Claude/GPT di Antigravity).
    function leftText(p as Number) as String {
        var l = leftOf(p);
        return l < 0 ? "--" : l.format("%d") + "%";
    }

}
