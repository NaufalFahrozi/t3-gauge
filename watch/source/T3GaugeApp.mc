import Toybox.Application;
import Toybox.Background;
import Toybox.Lang;
import Toybox.Notifications;
import Toybox.System;
import Toybox.Time;
import Toybox.WatchUi;

//! Entry point. Dipakai di tiga konteks: app penuh, glance, dan background service.
(:background :glance)
class T3GaugeApp extends Application.AppBase {
    // true di proses glance/app. Di proses background tetap false: WatchUi nggak boleh disentuh di
    // sana ("Permission for module 'Toybox.WatchUi' required"), padahal onStorageChanged juga
    // terpanggil di background kalau glance/app menulis Storage saat background jalan.
    private var _hasUi as Boolean = false;
    // T3GaugeView.reload (cache snapshot app penuh); null di glance & background.
    private var _reload as Method() as Void or Null = null;
    // Simpan counter telemetri UI yang masih di memori saat proses UI berhenti (app: UiStats lewat
    // T3GaugeView.flushStats, glance: T3GaugeGlanceView.flushShows); null di background.
    private var _flush as Method() as Void or Null = null;

    private var _slot as Number = -1;  // slot yang detailnya langsung dibuka, -1 = halaman ringkasan

    function initialize() {
        AppBase.initialize();
    }

    //! Dibuka dari complication (tahan kolom kuota di watch face): id complication-nya = slot kiri/kanan
    //! (Publish.ID_CLAUDE/ID_GEMINI). SDK docs Toybox/Application/AppBase onStart, :launchedFromComplication.
    function onStart(state as Dictionary?) as Void {
        var c = state != null ? state.get(:launchedFromComplication) : null;
        if (c instanceof Number && ((c as Number) == 0 || (c as Number) == 1)) {
            _slot = c as Number;
        }
    }

    function onStop(state as Dictionary?) as Void {
        if (_flush != null) {
            (_flush as Method() as Void).invoke();
        }
    }

    //! Background service: ambil snapshot tiap 5 menit. Cuma dipanggil di konteks background.
    (:typecheck(disableGlanceCheck))
    function getServiceDelegate() as [System.ServiceDelegate] {
        return [new T3GaugeServiceDelegate()];
    }

    //! Background menulis Storage langsung lalu exit(null); di sini cukup gambar ulang.
    //! Bisa jalan di konteks glance, jadi glance check tetap aktif.
    (:typecheck(disableBackgroundCheck))
    function onBackgroundData(data as Application.PersistableType) as Void {
        redraw();
    }

    //! Dipanggil saat proses lain (background, glance, app) menulis Storage.
    (:typecheck(disableBackgroundCheck))
    function onStorageChanged() as Void {
        redraw();
    }

    (:typecheck(disableBackgroundCheck))
    private function redraw() as Void {
        if (_reload != null) {
            (_reload as Method() as Void).invoke();
        }
        if (_hasUi) {
            WatchUi.requestUpdate();
        }
    }

    (:typecheck(disableBackgroundCheck))
    function getGlanceView() as [WatchUi.GlanceView] or [WatchUi.GlanceView, WatchUi.GlanceViewDelegate] or Null {
        _hasUi = true;
        Store.ensureTemporalEvent();
        var gv = new T3GaugeGlanceView();
        _flush = gv.method(:flushShows);
        return [gv];
    }

    (:typecheck([disableBackgroundCheck, disableGlanceCheck]))
    function getInitialView() as [WatchUi.Views] or [WatchUi.Views, WatchUi.InputDelegates] {
        _hasUi = true;
        Store.ensureTemporalEvent();
        var view = new T3GaugeView();
        if (_slot >= 0) {
            view.openSlot(_slot);
        }
        _reload = view.method(:reload);
        _flush = view.method(:flushStats);
        if (Toybox has :Notifications) {
            try {
                Notifications.registerForNotificationMessages(view.method(:onNotifMessage));
            } catch (e) {
            }
        }
        return [view, new T3GaugeDelegate(view)];
    }
}
