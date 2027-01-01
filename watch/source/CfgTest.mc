import Toybox.Application;
import Toybox.Lang;
import Toybox.Test;

function clearCfg() as Void {
    var keys = ["cT", "cS", "av", "nOn", "nAt", "s0", "s1"];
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
