import Toybox.Graphics;
import Toybox.Lang;
import Toybox.Time;

//! Helper format & gambar yang cuma dipakai app penuh (halaman 1-3, footer, menu). Sengaja tanpa
//! :glance (beda dengan Store) supaya nggak ikut dimuat di glance yang memorinya 64 KB.
module Fmt {
    //! Ikon error ~20 px, digambar dengan primitif (tanpa bitmap): HP dicoret, gembok, segitiga "!".
    function drawErrorIcon(dc as Graphics.Dc, x as Number, y as Number, code as Number, color as Number) as Void {
        var kind = Store.errorKind(code);
        dc.setColor(color, Graphics.COLOR_TRANSPARENT);
        dc.setPenWidth(2);
        if (kind == 0) {
            dc.drawRoundedRectangle(x - 6, y - 10, 12, 20, 3);
            dc.drawLine(x - 10, y + 9, x + 10, y - 9);
        } else if (kind == 1) {
            dc.drawArc(x, y - 3, 5, Graphics.ARC_COUNTER_CLOCKWISE, 0, 180);
            dc.drawLine(x - 5, y - 3, x - 5, y);
            dc.drawLine(x + 5, y - 3, x + 5, y);
            dc.fillRoundedRectangle(x - 8, y, 16, 11, 2);
        } else {
            dc.fillPolygon([[x, y - 10], [x + 11, y + 9], [x - 11, y + 9]]);
            dc.setColor(Graphics.COLOR_BLACK, Graphics.COLOR_TRANSPARENT);
            dc.fillRectangle(x - 1, y - 3, 3, 7);
            dc.fillRectangle(x - 1, y + 5, 3, 2);
        }
        dc.setPenWidth(1);
    }

    //! Umur data, mis. "now", "12m ago", "2h ago".
    function agoText(sec as Number) as String {
        return sec < 60 ? "now" : durationText(sec) + " ago";
    }

    //! Sisa waktu sampai reset, ringkas: "45m", "4h38m", "3d".
    function resetText(w as Array?) as String {
        if (w == null || !(w[1] instanceof Number) || (w[1] as Number) <= 0) {
            return "";
        }
        var left = (w[1] as Number) - Time.now().value();
        return left <= 0 ? "" : durationText(left);
    }

    //! Kapan limit mingguan reset, untuk baris reset halaman 1: "14h" kalau < 1 hari, selebihnya waktu lokal
    //! "Sun 19:13" / "Dec 31" (hitungan "2d" terlalu kasar untuk tahu kapan bisa pakai lagi).
    function weekResetText(w as Array?) as String {
        var at = Store.resetAt(w);
        return at - now() >= 86400 ? whenText(at) : resetText(w);
    }

    //! "<1m", "45m", "2h14m", "14h" (menit dibuang mulai 10 jam supaya muat di layar bulat), "3d".
    function durationText(sec as Number) as String {
        if (sec < 60) {
            return "<1m";
        }
        if (sec < 3600) {
            return (sec / 60).format("%d") + "m";
        }
        if (sec < 86400) {
            var h = sec / 3600;
            var m = (sec % 3600) / 60;
            return h.format("%d") + "h" + (m > 0 && h < 10 ? m.format("%d") + "m" : "");
        }
        return (sec / 86400).format("%d") + "d";
    }

    function now() as Number {
        return Time.now().value();
    }

    //! Jam reset absolut, waktu lokal (delegasi ke Alerts agar zero duplikasi bytecode).
    function whenText(t as Number) as String {
        return Alerts.whenText(t);
    }

    //! Tanggal pendek "Dec 20" (delegasi ke Alerts agar zero duplikasi bytecode).
    function dateText(t as Number) as String {
        return Alerts.dateText(t);
    }

    //! Kenapa data lama, dari dua jam berbeda di snapshot:
    //! - `rx` (waktu server menerima snapshot) sudah > 15 menit padahal pusher mengirim heartbeat tiap
    //!   10 menit -> laptop mati/tidur atau pusher nggak jalan ("Laptop off");
    //! - `rx` masih baru tapi pusher menandai T3 tertutup (`q`), atau `t` (cek terbaru) lama -> pusher jalan,
    //!   T3-nya yang nggak mengecek ("T3 closed"). `q` perlu karena Claude tetap segar lewat CLI-nya sendiri.
    //! Cuma dipakai kalau jam sendiri baru berhasil mengambil data (< 10 menit), supaya data lama di jam
    //! karena HP putus nggak salah dituduhkan ke laptop. "" = nggak bisa dipastikan.
    function staleReason(snap as Dictionary) as String {
        var rx = snap.get("rx");
        if (!(rx instanceof Number) || (rx as Number) <= 0 || Fetch.secondsSince("ok") > 600) {
            return "";
        }
        if (now() - (rx as Number) > 900) {
            return "Laptop off";
        }
        // `t` = cek terbaru di antara provider; kalau cuma satu provider yang lama (mis. probe
        // Antigravity dibatasi T3), T3-nya tetap jalan.
        var q = snap.get("q");
        return (q instanceof Number && q == 1) || Store.ageSec(snap) > Store.STALE_SEC ? "T3 closed" : "";
    }
}
