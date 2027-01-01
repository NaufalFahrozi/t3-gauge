import Toybox.Lang;

//! Kuota yang ditampilkan watch face (Cermin dan Hairline) dari hasil Quota.decode, murni (tanpa
//! Time/Storage) supaya bisa dites.
module Dial {
    //! Panjang blok per provider di hasil quota(): [sisa 5h, perkiraan, sisa 7d, basi].
    const N = 4;

    //! d = Quota.decode(payload) atau null -> [Claude: sisa 5h (-1 = nggak ada), perkiraan 1/0,
    //! sisa 7d, basi 1/0, Gemini: (sama), umur label bawah (detik, 0 = nggak ada yang basi)].
    //! Basi dinilai per provider dari waktu cek provider itu (xk payload v2), sama dengan glance/app
    //! (Store.isProviderStale): Claude yang segar nggak boleh membuat angka Gemini lama tampil terkini.
    //! Umur label = provider basi yang PALING TUA, sama dengan footer halaman 1 app (T3GaugeView.staleAge),
    //! supaya label nggak pernah mengecilkan umur angka yang redup. Subdial tanpa data 5h ("--") sudah
    //! redup sendiri, jadi nggak ikut dinilai basi.
    function quota(d as Array<Number>?, now as Number) as Array<Number> {
        var q = [-1, 0, -1, 0, -1, 0, -1, 0, 0] as Array<Number>;
        if (d == null) {
            return q;
        }
        for (var i = 0; i < 2; i++) {
            var b = 1 + i * Quota.PROV;
            var l5 = Quota.left5(d[b + 1], d[b + 2], now);
            var o = i * N;
            q[o] = l5[0];
            q[o + 1] = l5[1];
            q[o + 2] = Quota.left5(d[b + 3], d[b + 4], now)[0];
            var a = Quota.age(d[b], now);
            if (l5[0] >= 0 && a > Quota.STALE_SEC) {
                q[o + 3] = 1;
                if (a > q[8]) {
                    q[8] = a;
                }
            }
        }
        return q;
    }

    //! Level warna dari persen SISA (sama dengan glance/app): 0 = ok (> 30), 1 = warn (11..30), 2 = crit (<= 10).
    function level(v as Number) as Number {
        return v <= 10 ? 2 : (v <= 30 ? 1 : 0);
    }
}
