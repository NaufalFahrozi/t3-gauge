import Toybox.Application;
import Toybox.Background;
import Toybox.Lang;
import Toybox.System;

//! Jalan di background (memori 64 KB). Ambil snapshot lalu tulis LANGSUNG ke Storage.
//! Bukan lewat Background.exit(data): antrean onBackgroundData cuma menyimpan payload terakhir,
//! jadi error berikutnya bisa menimpa snapshot segar yang belum sempat dibaca. Storage dari
//! background didukung sejak API 3.2.0 dan memicu AppBase.onStorageChanged().
//! Sumber: SDK docs Core_Topics/Persisting_Data & Connect_IQ_FAQ/How_Do_I_Create_a_Connect_IQ_Background_Service
//! (https://developer.garmin.com/connect-iq/core-topics/persisting-data/).
//! Setiap jalur (sukses, gagal, exception) berakhir di Background.exit(null) tepat sekali.
(:background)
class T3GaugeServiceDelegate extends System.ServiceDelegate {
    private var _done as Boolean = false;

    function initialize() {
        ServiceDelegate.initialize();
    }

    function onTemporalEvent() as Void {
        try {
            // HP nggak tersambung (dan nggak ada jalur lain, DeviceSettings.connectionAvailable API 3.0):
            // lewati makeWebRequest (pasti gagal -104) supaya radio nggak dipakai sia-sia. Error -104 dicatat
            // sekali per putus; counter skip ("bs" di Diag) tiap skip, sama seringnya dengan recordFetch saat
            // HP tersambung. Tiap tick cuma SATU tulisan "dg" (skip pertama: recordFetch dengan skip=true).
            var ds = System.getDeviceSettings();
            if (!ds.phoneConnected && !((ds has :connectionAvailable) && ds.connectionAvailable)) {
                var err = Application.Storage.getValue("err");
                if (!(err instanceof Number) || (err as Number) != Fetch.ERR_NO_LINK) {
                    var t = System.getTimer();
                    Fetch.persist(Fetch.ERR_NO_LINK, null, t);
                    Diag.recordFetch("b", Fetch.ERR_NO_LINK, 0, true);
                } else {
                    Diag.recordSkip();
                }
                finish();
                return;
            }
            Fetch.request("b", System.getTimer(), method(:onReceive));
        } catch (e) {
            finish();
        }
    }

    function onReceive(responseCode as Number, data as Dictionary or String or Null, context as Object) as Void {
        try {
            var start = Fetch.ctxStart(context);
            var fresh = Fetch.persist(responseCode, data, start);
            Diag.recordFetch("b", Fetch.resultCode(responseCode, data), System.getTimer() - start, false);
            if (fresh && data instanceof Dictionary) {
                Alerts.check(data);
            }
        } catch (e) {
        }
        finish();
    }

    private function finish() as Void {
        if (!_done) {
            _done = true;
            // Publish complication di semua jalur (sukses, gagal, HP putus) supaya perkiraan reset ikut maju.
            Publish.update();
            Background.exit(null);
        }
    }
}
