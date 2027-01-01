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
//!     <bangun dengan data basi>,<umur data terbesar, menit>,<callback>,<error>
//! S = mulai tampil, H = tiap dua jam, E = berhenti dengan wajar. S tanpa E sebelumnya = berhenti nggak wajar.
class FaceLog {
    const VERSION = "1.1.0";
    const EVERY_SEC = 7200;  // log jam cuma muat ±10 KB: dua jam per baris = lebih dari seminggu

    var _id as String;
    var _data as FaceData;
    var _since as Number = 0;      // detik Unix awal catatan ini, 0 = belum mulai
    var _wakeAt as Number? = null; // System.getTimer() saat layar bangun, null = sedang tidur
    var _first as Boolean = false; // frame berikutnya adalah frame pertama setelah bangun

    var _wakes as Number = 0;
    var _wakeMs as Number = 0;
    var _aodN as Number = 0;
    var _aodMs as Number = 0;
    var _frames as Number = 0;
    var _drawMs as Number = 0;
    var _firstMs as Number = 0;
    var _firstMax as Number = 0;
    var _maxMs as Number = 0;
    var _mem as Number = 0;
    var _stale as Number = 0;
    var _age as Number = 0;

    function initialize(id as String, data as FaceData) {
        _id = id;
        _data = data;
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
            _wakes++;
        }
    }

    //! Layar tidur atau watch face ditutup sebentar (glance/app).
    function sleep() as Void {
        if (_wakeAt != null) {
            _wakeMs += System.getTimer() - (_wakeAt as Number);
            _wakeAt = null;
        }
        var mem = System.getSystemStats().usedMemory;
        _mem = mem > _mem ? mem : _mem;
        if (_since > 0 && Time.now().value() - _since >= EVERY_SEC) {
            flush("H");
        }
    }

    //! Satu gambar saat bangun selesai dalam ms.
    function frame(ms as Number) as Void {
        _frames++;
        _drawMs += ms;
        _maxMs = ms > _maxMs ? ms : _maxMs;
        if (_first) {
            _first = false;
            _firstMs += ms;
            _firstMax = ms > _firstMax ? ms : _firstMax;
        }
    }

    function aod(ms as Number) as Void {
        _aodN++;
        _aodMs += ms;
    }

    //! Umur data yang sedang terlihat (detik, 0 = segar), dipanggil sekali per bangun.
    function seen(age as Number) as Void {
        if (age > 0) {
            _stale++;
            _age = age > _age ? age : _age;
        }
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
        var v = [now - _since, _wakes, _wakeMs / 1000, _aodN, avg(_aodMs, _aodN), _frames, avg(_drawMs * 10, _frames), avg(_firstMs, _wakes),
            _firstMax, _maxMs, _mem / 1024, _stale, _age / 60, _data.calls, _data.errs];
        var s = head(kind);
        for (var i = 0; i < v.size(); i++) {
            s += "," + v[i];
        }
        System.println(s);
        _since = now;
        _wakes = 0;
        _wakeMs = 0;
        _aodN = 0;
        _aodMs = 0;
        _frames = 0;
        _drawMs = 0;
        _firstMs = 0;
        _firstMax = 0;
        _maxMs = 0;
        _mem = 0;
        _stale = 0;
        _age = 0;
        _data.calls = 0;
        _data.errs = 0;
    }

    static function avg(sum as Number, n as Number) as Number {
        return n > 0 ? sum / n : 0;
    }
}
