import Toybox.Application;
import Toybox.Lang;
import Toybox.WatchUi;

//! (:background) karena manifest meminta izin Background (shared/Quota.mc beranotasi (:background)
//! untuk app): tanpa itu compiler memperingatkan kelas entry yang nggak tersedia di konteks background.
//! Watch face ini nggak mendaftarkan temporal event, jadi kode background-nya nggak pernah jalan.
(:background)
class T3FaceApp extends Application.AppBase {
    var _view as WatchUi.WatchFace?;

    function initialize() {
        AppBase.initialize();
    }

    (:typecheck(disableBackgroundCheck))
    function onStop(state as Dictionary?) as Void {
        if (_view != null) {
            (_view as T3FaceView).stop();
        }
    }

    (:typecheck(disableBackgroundCheck))
    function getInitialView() as [WatchUi.Views] or [WatchUi.Views, WatchUi.InputDelegates] {
        var view = new T3FaceView();
        _view = view;
        return [view, new T3FaceDelegate(view)];
    }
}
