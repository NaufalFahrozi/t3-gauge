import Toybox.Lang;

//! Teks kecil watch face (Cermin dan Hairline). Nama hari/bulan dari array sendiri (bukan locale perangkat)
//! supaya selalu Inggris kapital dan cuma butuh glyph yang ada di subset font.
module FaceText {
    const DAYS = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];
    const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];

    //! dow 1 = Minggu (Gregorian.Info.day_of_week dengan FORMAT_SHORT).
    function dow(d as Number) as String {
        return (d >= 1 && d <= 7) ? DAYS[d - 1] : "";
    }

    //! m 1 = Januari (Gregorian.Info.month dengan FORMAT_SHORT).
    function mon(m as Number) as String {
        return (m >= 1 && m <= 12) ? MONTHS[m - 1] : "";
    }

    //! Umur data ringkas: "45M", "3H", "2D" (Hairline, di baris tanggal).
    function ageShort(sec as Number) as String {
        if (sec < 3600) {
            return (sec / 60).format("%d") + "M";
        }
        if (sec < 86400) {
            return (sec / 3600).format("%d") + "H";
        }
        return (sec / 86400).format("%d") + "D";
    }

    //! Umur data untuk label basi Cermin: "45M AGO", "3H AGO", "2D AGO".
    function age(sec as Number) as String {
        return ageShort(sec) + " AGO";
    }

    //! [jam reset "HH:MM", hari "TUE" kalau bukan hari ini] dari satu slot; ["", ""] kalau nggak diketahui.
    //! clockSec = detik dalam hari dari jam yang tampil, today = hari ini (1 = Minggu).
    function reset(s as Slot, now as Number, clockSec as Number, today as Number) as Array<String> {
        if (s.reset <= 0) {
            return ["", ""];
        }
        var min = Dial.localMin(s.reset, now, clockSec);
        var days = min / 1440;
        return [Dial.hhmm(min), days > 0 ? dow((today - 1 + days) % 7 + 1) : ""];
    }

    //! Angka vital: "--" kalau nggak ada (null / negatif).
    function vital(v as Number?) as String {
        return (v == null || v < 0) ? "--" : v.format("%d");
    }

    //! Warna baterai yang menimpa warna normal: oranye <= 10%, amber <= 20%, -1 = pakai warna normal.
    //! Sengaja bukan merah: merah di watch face cuma berarti kuota kritis.
    function battColor(p as Number) as Number {
        return p <= 10 ? 0xE07B39 : (p <= 20 ? 0xE5A23D : -1);
    }
}
