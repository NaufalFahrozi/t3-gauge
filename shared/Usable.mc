import Toybox.Lang;

//! Limit mana yang sedang menentukan apakah provider bisa dipakai. Biasanya sesi 5 jam, tapi kuota 5 jam
//! nggak berarti kalau mingguannya habis, dan sebagian akun cuma punya limit mingguan (T3 nggak mengirim
//! window sesinya sama sekali). Satu aturan ini dipakai app, glance, notifikasi, dan payload watch face,
//! supaya angka besar di semua layar = kuota yang benar-benar bisa dipakai.
//! Window = [persen TERPAKAI, waktu reset] seperti di snapshot. Murni (tanpa Time/Storage).
(:background :glance :appOnly)
module Usable {
    //! Persen terpakai; 0 kalau waktu reset-nya sudah lewat, -1 kalau window-nya nggak ada.
    function used(win as Object?, now as Number) as Number {
        if (!(win instanceof Array) || (win as Array).size() < 2) {
            return -1;
        }
        var u = (win as Array)[0];
        if (!(u instanceof Number) || (u as Number) < 0) {
            return -1;
        }
        var r = (win as Array)[1];
        return (r instanceof Number && (r as Number) > 0 && (r as Number) <= now) ? 0 : u as Number;
    }

    //! true kalau limit mingguan yang menentukan: mingguan habis, atau cuma itu yang ada.
    function weekRules(s as Object?, w as Object?, now as Number) as Boolean {
        var uw = used(w, now);
        return uw >= 0 && (uw >= 100 || used(s, now) < 0);
    }
}
