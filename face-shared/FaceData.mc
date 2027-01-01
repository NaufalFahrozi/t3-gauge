import Toybox.Complications;
import Toybox.Lang;
import Toybox.System;

//! Sumber data kedua watch face: kuota dari complication privat app T3 Gauge ("T3 Gauge data", payload
//! shared/Quota.mc), HR + baterai dari complication bawaan Garmin. Build --sample menyuntik data contoh
//! (modul Sample per proyek, source-default/ atau source-sample/).
//!
//! Complication bukan syarat menggambar: tanpa itu watch face tetap jalan dengan "--". Tiap langkah punya
//! try sendiri supaya HR yang gagal nggak ikut mematikan baterai atau kuota; yang gagal dicoba lagi saat
//! tampil berikutnya. Butuh izin ComplicationSubscriber (cuma boleh untuk watch face, jadi kode ini
//! nggak ditaruh di shared/ yang ikut dikompilasi app).
class FaceData {
    const LABEL = "T3 Gauge data";

    var _qId as Complications.Id?;
    var _payload as String?;
    var _hr as Number?;
    var _batt as Number?;
    var _cb as Boolean = false;
    var _hrSub as Boolean = false;
    var _battSub as Boolean = false;
    var calls as Number = 0;   // callback complication sejak catatan terakhir (FaceLog)
    var errs as Number = 0;    // kegagalan complication sejak catatan terakhir (FaceLog)

    // Hasil decode payload terakhir (parse()).
    var _from as String?;
    var _parsed as Boolean = false;
    var _d as Array<Number>?;
    var _fam as Array<Number> = [0, 1] as Array<Number>;
    var _tag as Array<String> = ["", ""] as Array<String>;

    function initialize() {
    }

    //! Dipanggil dari WatchFace.onShow.
    function show() as Void {
        if (!(Toybox has :Complications)) {
            return;
        }
        if (!_cb) {
            try {
                Complications.registerComplicationChangeCallback(method(:onComplication));
                _cb = true;
            } catch (e) {
            }
        }
        if (!_hrSub) {
            _hrSub = subscribe(Complications.COMPLICATION_TYPE_HEART_RATE);
        }
        if (!_battSub) {
            _battSub = subscribe(Complications.COMPLICATION_TYPE_BATTERY);
        }
        findQuota();
    }

    function subscribe(type as Complications.Type) as Boolean {
        try {
            var id = new Complications.Id(type);
            Complications.subscribeToUpdates(id);
            take(Complications.getComplication(id));
            return true;
        } catch (e) {
            return false;
        }
    }

    //! Cari complication privat app T3 Gauge lalu subscribe. Diulang saat tampil/bangun selama
    //! belum ketemu (app bisa dipasang setelah watch face).
    function findQuota() as Void {
        if (_qId != null || !(Toybox has :Complications)) {
            return;
        }
        try {
            var it = Complications.getComplications();
            var c = it.next();
            while (c != null) {
                var lbl = c.longLabel;
                var id = c.complicationId;
                if (id != null && c.getType() == Complications.COMPLICATION_TYPE_INVALID && lbl instanceof String && LABEL.equals(lbl)) {
                    // _qId baru diisi setelah langganan berhasil, supaya yang gagal dicari ulang nanti.
                    Complications.subscribeToUpdates(id);
                    _qId = id;
                    take(c);
                    return;
                }
                c = it.next();
            }
        } catch (e) {
        }
    }

    //! Nggak memanggil WatchUi.requestUpdate: watch face sudah digambar ulang tiap detik saat bangun dan
    //! tiap menit saat tidur, jadi nilai baru ikut terbawa di gambar berikutnya.
    function onComplication(id as Complications.Id) as Void {
        calls++;
        try {
            take(Complications.getComplication(id));
        } catch (e) {
            errs++;
            // Publisher di-uninstall (ComplicationNotFoundException): cuma complication app yang bisa hilang.
            if (id.equals(_qId)) {
                _qId = null;
                _payload = null;
            }
        }
    }

    function take(c as Complications.Complication) as Void {
        var t = c.getType();
        var v = c.value;
        if (t == Complications.COMPLICATION_TYPE_HEART_RATE) {
            _hr = num(v);
        } else if (t == Complications.COMPLICATION_TYPE_BATTERY) {
            _batt = num(v);
        } else if (t == Complications.COMPLICATION_TYPE_INVALID) {
            var lbl = c.longLabel;
            if (lbl instanceof String && LABEL.equals(lbl)) {
                _payload = (v instanceof String) ? v as String : null;
            }
        }
    }

    function num(v as Object?) as Number? {
        if (v instanceof Number) {
            return v as Number;
        }
        if (v instanceof Float || v instanceof Double || v instanceof Long) {
            return (v as Float or Double or Long).toNumber();
        }
        return null;
    }

    //! Tahan lama di watch face: buka app publisher complication kuota (WatchFaceDelegate.onPress).
    function openApp() as Boolean {
        findQuota();
        if (_qId == null) {
            return false;
        }
        try {
            Complications.exitTo(_qId as Complications.Id);
            return true;
        } catch (e) {
            errs++;
            return false;  // AppNotInstalledException dll.
        }
    }

    //! Payload aktif (complication privat atau data contoh --sample).
    function rawPayload() as String? {
        var payload = _payload;
        if (Sample.FORCE || ((payload == null || payload.length() == 0) && Sample.PAYLOAD.length() > 0)) {
            payload = Sample.PAYLOAD;
        }
        return payload;
    }

    //! Payload cuma di-decode ulang kalau isinya berubah.
    function parse() as Void {
        var p = rawPayload();
        if (!_parsed || !(p == null ? _from == null : p.equals(_from))) {
            _d = Quota.decode(p);
            _fam = Quota.families(p);
            _tag = Quota.tags(p);
            _from = p;
            _parsed = true;
        }
    }

    //! Kuota per provider (Dial.quota): [sisa 5h, perkiraan, sisa 7d, basi] x slot 0, slot 1 + umur
    //! provider basi paling tua. now = detik Unix.
    function quota(now as Number) as Array<Number> {
        parse();
        return Dial.quota(_d, now);
    }

    //! Kode keluarga [f0, f1] (0 Claude, 1 Gemini, 2 Codex, 3 lain) untuk dua slot watch face.
    function families() as Array<Number> {
        parse();
        return _fam;
    }

    //! Tag 1..4 karakter [l0, l1] (mis. MAIN/ULTR) untuk dua slot saat satu keluarga.
    function tags() as Array<String> {
        parse();
        return _tag;
    }

    //! [HR (null kalau nggak ada / <= 0), baterai 0..100]. Baterai jatuh ke System kalau complication kosong.
    function vitals() as [Number?, Number] {
        var hr = _hr;
        var batt = _batt;
        if (Sample.FORCE) {
            hr = Sample.HR >= 0 ? Sample.HR : null;
            batt = Sample.BATT >= 0 ? Sample.BATT : null;
        } else {
            if (hr == null && Sample.HR >= 0) {
                hr = Sample.HR;
            }
            if (batt == null && Sample.BATT >= 0) {
                batt = Sample.BATT;
            }
        }
        if (hr != null && hr <= 0) {
            hr = null;
        }
        if (batt == null) {
            batt = System.getSystemStats().battery.toNumber();
        }
        batt = batt < 0 ? 0 : (batt > 100 ? 100 : batt);
        return [hr, batt];
    }
}
