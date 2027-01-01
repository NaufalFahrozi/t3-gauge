import Toybox.Lang;

//! Keadaan satu slot kuota yang siap digambar watch face (kiri = 0, kanan = 1).
class Slot {
    var fam as Number = 0;          // keluarga provider (Quota.FAM_*), untuk logo
    var tag as String = "";         // tag 1..4 huruf, dipakai saat dua slot satu keluarga
    var left as Number = -1;        // sisa 0..100 dari limit yang sedang menentukan, -1 = nggak ada data
    var est as Boolean = false;     // perkiraan: waktu reset sudah lewat tapi belum ada cek baru
    var stale as Boolean = false;   // cek terakhir > 30 menit lalu
    var age as Number = 0;          // umur data (detik)
    var week as Number = -1;        // sisa mingguan, -1 = nggak ada
    var weekly as Boolean = false;  // yang ditampilkan di left adalah limit mingguan
    var reset as Number = 0;        // detik Unix reset berikutnya dari limit di left, 0 = nggak diketahui / sudah lewat

    function initialize() {
    }

    //! Kuota habis dan jam pulihnya diketahui: jam itulah angka yang paling dicari.
    function spent() as Boolean {
        return left == 0 && reset > 0;
    }
}

//! Payload kuota -> Slot, murni (tanpa Time/Storage) supaya bisa dites.
module Dial {
    //! d = Quota.decode(payload) atau null. Basi dinilai per provider dari waktu cek provider itu, sama dengan
    //! glance/app (Store.isProviderStale): Claude yang segar nggak boleh membuat angka Gemini lama tampil terkini.
    function slots(d as Array<Number>?, fam as Array<Number>, tag as Array<String>, now as Number) as Array<Slot> {
        var out = [new Slot(), new Slot()] as Array<Slot>;
        for (var i = 0; i < 2; i++) {
            var s = out[i];
            s.fam = fam[i];
            s.tag = tag[i];
            if (d == null) {
                continue;
            }
            var b = 1 + i * Quota.PROV;
            var l5 = Quota.left5(d[b + 1], d[b + 2], now);
            s.left = l5[0];
            s.est = l5[1] == 1;
            s.week = Quota.left5(d[b + 3], d[b + 4], now)[0];
            // encodeSlots menyalin limit mingguan ke bidang 5 jam kalau mingguan yang menentukan.
            // 0% tanpa waktu reset = akun yang belum dipakai, bukan limit mingguan.
            s.weekly = (d[b + 1] > 0 || d[b + 2] > 0) && d[b + 1] == d[b + 3] && d[b + 2] == d[b + 4];
            s.age = Quota.age(d[b], now);
            s.stale = s.left >= 0 && s.age > Quota.STALE_SEC;
            s.reset = (s.left >= 0 && d[b + 2] > now) ? d[b + 2] : 0;
        }
        return out;
    }

    //! Umur provider basi yang PALING TUA (detik), 0 kalau semua segar: label umur nggak pernah mengecilkan umur
    //! angka yang redup.
    function oldest(s as Array<Slot>) as Number {
        var a = s[0].stale ? s[0].age : 0;
        return (s[1].stale && s[1].age > a) ? s[1].age : a;
    }

    //! Level warna dari persen SISA (sama dengan glance/app): 0 = ok (> 30), 1 = warn (11..30), 2 = crit (<= 10).
    function level(v as Number) as Number {
        return v <= 10 ? 2 : (v <= 30 ? 1 : 0);
    }

    //! Detik dalam hari setempat (bisa >= 86400 untuk besok dan seterusnya) dari waktu Unix t, dihitung dari jam
    //! yang sedang tampil. Dibulatkan ke menit terdekat: server kadang mengirim 12:22:59 untuk 12:23.
    function localMin(t as Number, now as Number, clockSec as Number) as Number {
        return (clockSec + t - now + 30) / 60;
    }

    //! Menit lokal (localMin) -> "HH:MM" 24 jam.
    function hhmm(min as Number) as String {
        var m = min % 1440;
        return (m / 60).format("%02d") + ":" + (m % 60).format("%02d");
    }
}
