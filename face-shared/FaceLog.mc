import Toybox.Lang;
import Toybox.System;
import Toybox.Time;

//! Telemetri watch face, sama untuk Caliber dan Halo. Semua dihitung di memori; satu baris ringkas ditulis ke log
//! (System.println, cuma tersimpan kalau GARMIN/APPS/LOGS/<nama>.TXT ada) paling sering sekali per dua jam, saat layar
//! tidur. Nggak ada radio dan nggak ada tulisan per frame. Dibaca `node watch/face-report.mjs`, yang menggabungkannya
//! dengan sampel baterai dari server: watch face nggak bisa berbagi Storage dengan app.
//!
//! Baris (persen baterai dan rata-rata gambar dikali 10; baris S cuma sampai kolom charging):
//!   F1,<c|h>,S,<unix>,<versi>,<baterai>,<charging>
//!   F1,<c|h>,<H|E>,<unix>,<versi>,<baterai>,<charging>,<detik>,<bangun>,<detik bangun>,<gambar always-on>,
//!     <ms always-on>,<frame>,<ms rata-rata>,<ms frame pertama>,<ms frame pertama terberat>,<ms terberat>,<puncak KB>,
//!     <bangun dengan data basi>,<umur data terbesar, menit>,<callback>,<error>,<bangun yang punya frame > 200 ms>
//! S = mulai tampil, H = tiap dua jam, E = berhenti dengan wajar. S tanpa E sebelumnya = berhenti nggak wajar.
class FaceLog {
    const VERSION = "1.1.0";
    const EVERY_SEC = 7200;  // log jam cuma muat ±10 KB: dua jam per baris = lebih dari seminggu
    const SLOW_MS = 200;

    //! Penghitung di _n, urutannya sama dengan kolom log mulai <detik>.
    enum { SEC, WAKES, AWAKE, AODS, AOD_MS, FRAMES, DRAW_MS, FIRST_MS, FIRST_MAX, MAX_MS, MEM, STALE, AGE, CALLS, ERRS, SLOW, SIZE }

    var _id as String;
    var _data as FaceData;
    var _n as Array<Number>;
    var _since as Number = 0;      // detik Unix awal catatan ini, 0 = belum mulai
    var _wakeAt as Number? = null; // System.getTimer() saat layar bangun, null = sedang tidur
    var _first as Boolean = false; // frame berikutnya adalah frame pertama setelah bangun
    var _slow as Boolean = false;  // sudah ada frame > SLOW_MS sejak bangun

    function initialize(id as String, data as FaceData) {
        _id = id;
        _data = data;
        _n = zeros();
    }

    function zeros() as Array<Number> {
        var a = new [SIZE] as Array<Number>;
        for (var i = 0; i < SIZE; i++) {
            a[i] = 0;
        }
        return a;
    }

    function top(i as Number, v as Number) as Void {
        if (v > _n[i]) {
            _n[i] = v;
        }
    }

    //! Watch face tampil. Cuma yang pertama yang menulis baris S (onShow juga terpanggil saat balik dari glance).
    function show() as Void {
        if (_since == 0) {
            _since = Time.now().value();
            System.println(head("S"));
        }
    }

    function wake() as Void {
        if (_wakeAt == null) {
            _wakeAt = System.getTimer();
            _first = true;
            _slow = false;
            _n[WAKES]++;
        }
    }

    //! Layar tidur atau watch face ditutup sebentar (glance/app).
    function sleep() as Void {
        if (_wakeAt != null) {
            _n[AWAKE] += System.getTimer() - (_wakeAt as Number);
            _wakeAt = null;
        }
        top(MEM, System.getSystemStats().usedMemory);
        if (_since > 0 && Time.now().value() - _since >= EVERY_SEC) {
            flush("H");
        }
    }

    //! Satu gambar saat bangun selesai dalam ms; age = umur data basi yang terlihat (detik, 0 = segar).
    function frame(ms as Number, age as Number) as Void {
        _n[FRAMES]++;
        _n[DRAW_MS] += ms;
        if (ms > _n[MAX_MS]) {
            _n[MAX_MS] = ms;
        }
        if (ms > SLOW_MS && !_slow) {
            _slow = true;
            _n[SLOW]++;
        }
        if (_first) {
            _first = false;
            _n[FIRST_MS] += ms;
            top(FIRST_MAX, ms);
            if (age > 0) {
                _n[STALE]++;
                top(AGE, age);
            }
        }
    }

    function aod(ms as Number) as Void {
        _n[AODS]++;
        _n[AOD_MS] += ms;
    }

    function stop() as Void {
        if (_since > 0) {
            sleep();
            flush("E");
            _since = 0;
        }
    }

    function head(kind as String) as String {
        var st = System.getSystemStats();
        return "F1," + _id + "," + kind + "," + Time.now().value() + "," + VERSION + "," + (st.battery * 10).toNumber() + "," + (st.charging ? 1 : 0);
    }

    function flush(kind as String) as Void {
        var now = Time.now().value();
        var n = _n;
        n[SEC] = now - _since;
        n[AWAKE] /= 1000;
        n[AOD_MS] = avg(n[AOD_MS], n[AODS]);
        n[DRAW_MS] = avg(n[DRAW_MS] * 10, n[FRAMES]);
        n[FIRST_MS] = avg(n[FIRST_MS], n[WAKES]);
        n[MEM] /= 1024;
        n[AGE] /= 60;
        n[CALLS] = _data.calls;
        n[ERRS] = _data.errs;
        var s = head(kind);
        for (var i = 0; i < SIZE; i++) {
            s += "," + n[i];
        }
        System.println(s);
        _since = now;
        _n = zeros();
        _data.calls = 0;
        _data.errs = 0;
    }

    function avg(sum as Number, n as Number) as Number {
        return n > 0 ? sum / n : 0;
    }
}
