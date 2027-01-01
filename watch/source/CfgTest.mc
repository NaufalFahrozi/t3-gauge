import Toybox.Application;
import Toybox.Lang;
import Toybox.Test;

function clearCfg() as Void {
    var keys = ["cT", "cS", "cP", "cA", "av", "nOn", "nAt", "s0", "s1"];
    for (var i = 0; i < keys.size(); i++) {
        Application.Storage.deleteValue(keys[i]);
    }
}

//! Storage kosong: minta cadangan, terapkan, lalu kirim balik sekali saja.
(:test)
function test_cfg_restore(logger as Logger) as Boolean {
    clearCfg();
    var ask = Cfg.parts(false, false);
    var data = {"v" => 1, "cfg" => {"ct" => 1700000000, "al" => 0, "at" => 95, "s0" => "b", "s1" => ""}} as Dictionary;
    Cfg.received(data);
    var send = Cfg.parts(true, false);
    Cfg.received({"v" => 1} as Dictionary);
    var quiet = Cfg.parts(true, false);
    var again = Cfg.parts(true, true);
    logger.debug(ask + " | " + send + " | " + again);
    var ok = ask.equals(";uv=none;ct=0") && !data.hasKey("cfg") && !Prefs.alertsOn() && Prefs.alertAt() == 95
        && send.equals(";ct=1700000000;sl=b,") && quiet.equals("") && again.equals(send);
    clearCfg();
    return ok;
}

//! Setelan yang sudah ada (versi lama) nggak pernah ditimpa cadangan; server tanpa cadangan cuma ditanya sekali.
(:test)
function test_cfg_keeps_local(logger as Logger) as Boolean {
    clearCfg();
    Application.Storage.setValue("nAt", 90);
    var old = Cfg.parts(true, false);
    Cfg.received({"v" => 1, "cfg" => {"ct" => 1700000000, "at" => 95}} as Dictionary);
    var kept = Prefs.alertAt() == 90 && old.find(";uv=old;ct=") == 0 && old.find(";ct=0") == null;
    clearCfg();
    Cfg.received({"v" => 1, "cfg" => {"ct" => 0}} as Dictionary);
    var none = Cfg.parts(true, true).equals("") && Prefs.alertAt() == 80;
    clearCfg();
    return kept && none;
}

//! Pasang ulang, satu setelan diubah sebelum cadangan datang: yang diubah menang, sisanya dipulihkan, dan nilai
//! default nggak dikirim menimpa cadangan. Request pertama yang gagal tetap tercatat sebagai pasang baru.
(:test)
function test_cfg_touch_before_restore(logger as Logger) as Boolean {
    clearCfg();
    var first = Cfg.parts(false, false);
    Application.Storage.setValue("nOn", false);
    Cfg.touch();
    var ask = Cfg.parts(true, true);
    Cfg.received({"v" => 1, "cfg" => {"ct" => 1700000000, "al" => 1, "at" => 95, "s0" => "b", "s1" => ""}} as Dictionary);
    var send = Cfg.parts(true, false);
    logger.debug(first + " | " + ask + " | " + send);
    var ok = first.equals(";uv=none;ct=0") && ask.equals(first) && !Prefs.alertsOn() && Prefs.alertAt() == 95
        && send.find(";sl=b,") != null && send.find(";ct=1700000000") == null;
    clearCfg();
    return ok;
}

//! Setelan berubah saat request masih di jalan: respons untuk header lama nggak menandainya terkirim.
(:test)
function test_cfg_change_in_flight(logger as Logger) as Boolean {
    clearCfg();
    Application.Storage.setValue("cA", 1);
    Application.Storage.setValue("cT", 1700000000);
    Cfg.parts(true, false);
    Application.Storage.setValue("cT", 1700000100);
    Cfg.received({"v" => 1} as Dictionary);
    var next = Cfg.parts(true, false);
    Cfg.received({"v" => 1} as Dictionary);
    var ok = next.find(";ct=1700000100") != null && Cfg.parts(true, false).equals("");
    clearCfg();
    return ok;
}
