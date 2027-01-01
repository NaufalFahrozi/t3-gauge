import Toybox.Lang;
import Toybox.Test;
import Toybox.Time;

//! Kapan notifikasi mingguan dikirim (Alerts.weekStep), tanpa menampilkan notifikasi sungguhan.
(:test)
function test_alerts_weekStep(logger as Logger) as Boolean {
    var now = 1000000;
    var r = now + 200000;
    var ok = Alerts.weekStep(null, 99, r, 100, now) == Alerts.WEEK_NONE      // belum habis
        && Alerts.weekStep(null, 100, r, 100, now) == Alerts.WEEK_ALERT      // habis: sekali
        && Alerts.weekStep(r, 100, r + 60, 100, now) == Alerts.WEEK_NONE     // sudah diberi tahu
        && Alerts.weekStep(null, 82, r, 80, now) == Alerts.WEEK_ALERT        // akun mingguan saja, threshold 80
        && Alerts.weekStep(r, 100, r + 600000, 100, now) == Alerts.WEEK_ALERT; // window mingguan berikutnya
    ok = ok && Alerts.weekStep(r, 0, now + 600000, 100, now) == Alerts.WEEK_BACK     // kuota kembali
        && Alerts.weekStep(now - 5, -1, 0, 100, now) == Alerts.WEEK_BACK     // waktunya lewat, data belum baru
        && Alerts.weekStep(r, -1, 0, 100, now) == Alerts.WEEK_NONE           // data hilang sebentar: bukan reset
        && Alerts.weekStep(r, 60, r + 600000, 100, now) == Alerts.WEEK_FORGET
        && Alerts.weekStep(r, 99, r, 100, now) == Alerts.WEEK_NONE           // 100 -> 99 di window yang sama
        && Alerts.weekStep(r, 100, 0, 100, now) == Alerts.WEEK_NONE          // waktu reset hilang sebentar
        && Alerts.weekStep(now - 5, 100, 0, 100, now) == Alerts.WEEK_ALERT;  // window lama sudah lewat
    return ok && Alerts.weekStep(-1, 100, r, 100, now) == Alerts.WEEK_MARK
        && Alerts.weekStep(-1, 100, 0, 100, now) == Alerts.WEEK_NONE
        && Alerts.weekStep(-1, -1, now - 5, 100, now) == Alerts.WEEK_BACK
        && Alerts.weekStep(-1, -1, 0, 100, now) == Alerts.WEEK_NONE
        && Alerts.weekStep(null, 0, r, 100, now) == Alerts.WEEK_NONE;
}

//! Window penentu di glance: yang habis menang atas yang hampir habis; kalau setara, reset paling lama.
(:test)
function test_store_fullest(logger as Logger) as Boolean {
    var now = Time.now().value();
    var s = now + 3600;
    var w = now + 3 * 86400;
    Test.assertEqual(100, Store.pct(Store.fullest({ "s" => [100, s], "w" => [95, w] })));
    Test.assertEqual(100, Store.pct(Store.fullest({ "s" => [92, s], "w" => [100, w] })));
    Test.assertEqual(w, Store.resetAt(Store.fullest({ "s" => [100, s], "w" => [100, w] })));
    Test.assertEqual(95, Store.pct(Store.fullest({ "s" => [96, s], "w" => [95, w] })));
    Test.assertEqual(72, Store.pct(Store.fullest({ "s" => [40, s], "w" => [72, w] })));
    return true;
}
