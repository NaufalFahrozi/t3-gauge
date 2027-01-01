import Toybox.Application;
import Toybox.Lang;
import Toybox.Time;
import Toybox.WatchUi;

//! Setelan di jam sendiri. App sideload nggak punya halaman setelan di Garmin Connect
//! (docs/riset-connectiq.md 5.1), jadi setelan disimpan di Application.Storage lewat menu di app.
//! Dibaca juga oleh background (notifikasi), makanya modul ini ikut ke background; glance nggak
//! memakainya, jadi nggak ikut dimuat di sana.
(:background)
module Prefs {
    const LEVELS = [80, 90, 95];

    //! Notifikasi nyala? Default dari build (Config.NOTIFY, NOTIFY=0 di watch/.env mematikan).
    function alertsOn() as Boolean {
        var v = Application.Storage.getValue("nOn");
        return (v instanceof Boolean) ? v as Boolean : Config.NOTIFY;
    }

    //! Threshold persen TERPAKAI sesi 5 jam untuk notifikasi peringatan (default 90). Disimpan sebagai
    //! persen terpakai (kompatibel dengan setelan versi lama); menu menampilkannya sebagai sisa.
    function alertAt() as Number {
        var v = Application.Storage.getValue("nAt");
        return (v instanceof Number && (v as Number) >= 50 && (v as Number) <= 100) ? v as Number : 90;
    }
}

//! Menu setelan: tahan UP di app (perilaku "menu" Forerunner, BehaviorDelegate.onMenu).
//! Menu2 / ToggleMenuItem: API 3.0.0 (SDK docs Toybox/WatchUi/Menu2.html).
module SettingsMenu {
    function open() as Void {
        UiStats.bump(UiStats.SETTINGS);
        var m = new WatchUi.Menu2({:title => "Settings"});
        var snap = Store.snapshot();
        var all = Slots.list(snap);
        if (all.size() >= 2) {
            var pair = Slots.resolvePair(snap);
            m.addItem(new WatchUi.MenuItem("Left slot", Slots.nameOf(pair[0]), :slot0, null));
            m.addItem(new WatchUi.MenuItem("Right slot", Slots.nameOf(pair[1]), :slot1, null));
        }
        m.addItem(new WatchUi.ToggleMenuItem("Alerts", "Limits & resets", :alerts, Prefs.alertsOn(), null));
        m.addItem(new WatchUi.MenuItem("Alert at", atText(Prefs.alertAt()), :at, null));
        m.addItem(new WatchUi.MenuItem("Diagnostics", DiagMenu.summary(Diag.read()), :diag, null));
        WatchUi.pushView(m, new SettingsDelegate(m), WatchUi.SLIDE_UP);
    }

    //! Perbarui sublabel Left/Right slot setelah pilihan berubah (termasuk saat auto-swap).
    function refreshSlots(menu as WatchUi.Menu2) as Void {
        var pair = Slots.resolvePair(Store.snapshot());
        var i0 = menu.findItemById(:slot0);
        if (i0 >= 0) {
            var it0 = menu.getItem(i0);
            if (it0 != null) {
                it0.setSubLabel(Slots.nameOf(pair[0]));
            }
        }
        var i1 = menu.findItemById(:slot1);
        if (i1 >= 0) {
            var it1 = menu.getItem(i1);
            if (it1 != null) {
                it1.setSubLabel(Slots.nameOf(pair[1]));
            }
        }
    }

    //! "5h at 10% left" (threshold terpakai 90 -> sisa 10).
    function atText(n as Number) as String {
        return "5h at " + (100 - n).format("%d") + "% left";
    }
}

class SettingsDelegate extends WatchUi.Menu2InputDelegate {
    private var _menu as WatchUi.Menu2;

    function initialize(menu as WatchUi.Menu2) {
        Menu2InputDelegate.initialize();
        _menu = menu;
    }

    function onSelect(item as WatchUi.MenuItem) as Void {
        var id = item.getId();
        try {
            if (id == :slot0 || id == :slot1) {
                SlotPickerMenu.open(id == :slot0 ? 0 : 1, _menu);
            } else if (id == :alerts && item instanceof WatchUi.ToggleMenuItem) {
                var on = (item as WatchUi.ToggleMenuItem).isEnabled();
                Application.Storage.setValue("nOn", on);
                if (!on) {
                    // Hapus jejak alert lama supaya saat Alerts dinyalakan lagi nanti nggak langsung
                    // memicu notifikasi "5h reset" basi dari sesi lama.
                    Application.Storage.deleteValue("al");
                }
            } else if (id == :diag) {
                DiagMenu.open(item);
            } else if (id == :at) {
                // Putar 80 -> 90 -> 95 -> 80 terpakai (tampil: 20 -> 10 -> 5 -> 20% left).
                var cur = Prefs.alertAt();
                var levels = Prefs.LEVELS;
                var next = levels[0] as Number;
                for (var i = 0; i < levels.size(); i++) {
                    if ((levels[i] as Number) > cur) {
                        next = levels[i] as Number;
                        break;
                    }
                }
                Application.Storage.setValue("nAt", next);
                item.setSubLabel(SettingsMenu.atText(next));
                WatchUi.requestUpdate();
            }
        } catch (e) {
            // Storage gagal: biarkan setelan sebelumnya.
        }
    }
}

//! Submenu pilih provider untuk Left slot (0) atau Right slot (1). Pilihan langsung menyinkronkan
//! glance, halaman 1 app, dan complication watch face (Caliber + Halo).
module SlotPickerMenu {
    function open(slotIdx as Number, parentMenu as WatchUi.Menu2) as Void {
        var snap = Store.snapshot();
        var all = Slots.list(snap);
        var pair = Slots.resolvePair(snap);
        var curId = Slots.idOf(pair[slotIdx]);
        var m = new WatchUi.Menu2({:title => slotIdx == 0 ? "Left slot" : "Right slot"});
        for (var i = 0; i < all.size(); i++) {
            var p = all[i];
            var pid = Slots.idOf(p);
            var fam = Slots.familyLabel(Slots.familyOf(p));
            var pct = Store.pctText(Store.mainWindow(p));
            var sub = fam + " · " + pct + (pid.equals(curId) ? " *" : "");
            m.addItem(new WatchUi.MenuItem(Slots.nameOf(p), sub, pid, null));
        }
        WatchUi.pushView(m, new SlotPickerDelegate(slotIdx, parentMenu), WatchUi.SLIDE_LEFT);
    }
}

class SlotPickerDelegate extends WatchUi.Menu2InputDelegate {
    private var _slotIdx as Number;
    private var _parentMenu as WatchUi.Menu2;

    function initialize(slotIdx as Number, parentMenu as WatchUi.Menu2) {
        Menu2InputDelegate.initialize();
        _slotIdx = slotIdx;
        _parentMenu = parentMenu;
    }

    function onSelect(item as WatchUi.MenuItem) as Void {
        var pid = item.getId();
        if (pid instanceof String) {
            Slots.setSlot(Store.snapshot(), _slotIdx, pid as String);
            Publish.update();
            SettingsMenu.refreshSlots(_parentMenu);
        }
        WatchUi.popView(WatchUi.SLIDE_RIGHT);
        WatchUi.requestUpdate();
    }
}

//! Menu Diagnostics (Settings > Diagnostics): ringkasan isi Storage "dg" dari modul Diag.
//! Sengaja di luar (:background :glance) supaya nggak menambah memori background/glance.
module DiagMenu {
    //! Sublabel item "Diagnostics" di Settings: "14 ok · 2 err" atau "No data yet".
    function summary(d as Dictionary) as String {
        var ok = Diag.num(d, "ok");
        var er = Diag.num(d, "er");
        return (ok + er == 0) ? "No data yet" : ok + " ok · " + er + " err";
    }

    function open(parent as WatchUi.MenuItem) as Void {
        UiStats.bump(UiStats.DIAG);
        var m = new WatchUi.Menu2({:title => "Diagnostics"});
        var ids = [:req, :lat, :err, :ram, :nf, :last, :usage, :events, :reset];
        var names = ["Requests", "Latency", "Last error", "Peak RAM", "Alerts sent", "Last alert", "Usage", "Recent events", "Reset stats"];
        var subs = subLabels(Diag.read());
        for (var i = 0; i < ids.size(); i++) {
            m.addItem(new WatchUi.MenuItem(names[i] as String, subs[i] as String, ids[i] as Symbol, null));
        }
        WatchUi.pushView(m, new DiagDelegate(m, parent), WatchUi.SLIDE_LEFT);
    }

    //! Sublabel tiap item, urutannya sama dengan open().
    function subLabels(d as Dictionary) as Array<String> {
        var ok = Diag.num(d, "ok");
        var er = Diag.num(d, "er");
        var total = ok + er;
        var req = ok + " ok · " + er + " err";
        if (total > 0) {
            req += " · " + (ok * 100 / total) + "%";
        }
        var lat = total > 0 ? msText(Diag.num(d, "ms")) + " · max " + msText(Diag.num(d, "mx")) : "--";
        var err = "None";
        if (d.get("le") instanceof Number) {
            var code = Diag.num(d, "le");
            err = Store.errorText(code) + " (" + code + ") · " + ago(Diag.num(d, "let"));
        }
        var ram = "B:" + kb(Diag.num(d, "mb")) + " G:" + kb(Diag.num(d, "mg")) + " A:" + kb(Diag.num(d, "ma"));
        var n = validEvents(d).size();
        var nf = Diag.num(d, "nf").toString();
        var bs = Diag.num(d, "bs");
        if (bs > 0) {
            nf += " · " + bs + " BLE skips";
        }
        return [req, lat, err, ram, nf, lastAlert(d), usage(), n == 0 ? "None" : n + " latest", "v" + Diag.APP_VERSION];
    }

    //! "Claude 7% left · 2h ago" (peringatan), "Gemini reset · 5m ago", "Claude 7d low · 1d ago", atau
    //! "None". Diag menyimpan persen terpakai (kontrak telemetri tetap); di sini ditampilkan sebagai sisa.
    function lastAlert(d as Dictionary) as String {
        var nk = d.get("nk");
        if (!(nk instanceof String) || (nk as String).length() < 2) {
            return "None";
        }
        var k = nk as String;
        var ch = k.toCharArray();
        var name = ch[0] == 'c' ? "Claude" : (ch[0] == 'g' ? "Gemini" : (ch[0] == 'x' ? "Codex" : "Other"));
        var pct = k.substring(2, k.length());
        var used = (pct != null) ? (pct as String).toNumber() : null;
        var what = ch[1] == 'a' ? ((used != null && (used as Number) >= 0) ? Alerts.leftText(used as Number) + " left" : "alert")
                                : (ch[1] == 'w' ? "7d low" : (ch[1] == 'l' ? "7d limit" : (ch[1] == 'b' ? "7d reset" : "reset")));
        return name + " " + what + " · " + ago(Diag.num(d, "nt"));
    }

    //! "Pg 12/3/4 · Start 5": halaman 1/2/3 dilihat + START ditekan (counter UiStats).
    function usage() as String {
        var c = UiStats.counts();
        return "Pg " + c[0] + "/" + c[1] + "/" + c[2] + " · Start " + c[3];
    }

    //! "612ms" atau "1.2s" (supaya muat di layar bulat).
    function msText(ms as Number) as String {
        return ms < 1000 ? ms + "ms" : (ms / 1000) + "." + ((ms % 1000) / 100) + "s";
    }

    //! "12K" (byte -> KB dibulatkan), atau "--" kalau belum pernah tercatat.
    function kb(b as Number) as String {
        return b <= 0 ? "--" : ((b + 512) / 1024) + "K";
    }

    //! "2m ago" / "just now".
    function ago(t as Number) as String {
        if (t <= 0) {
            return "?";
        }
        var d = Time.now().value() - t;
        return d < 60 ? "just now" : Alerts.shortDuration(d) + " ago";
    }

    //! Daftar event terakhir, terbaru di atas (ring buffer Diag menyimpan terbaru di belakang).
    function openEvents() as Void {
        var m = new WatchUi.Menu2({:title => "Recent events"});
        var list = validEvents(Diag.read());
        for (var i = list.size() - 1; i >= 0; i--) {
            var e = list[i] as Array;
            m.addItem(new WatchUi.MenuItem(eventText(e), ago(e[0] as Number), i, null));
        }
        if (list.size() == 0) {
            m.addItem(new WatchUi.MenuItem("No events yet", null, -1, null));
        }
        WatchUi.pushView(m, new EventsDelegate(), WatchUi.SLIDE_LEFT);
    }

    //! Event ring buffer yang formatnya utuh ([ts, src, code, ms]); entri rusak dilewati, jadi jumlah di
    //! sublabel "Recent events" sama dengan isi menunya.
    function validEvents(d as Dictionary) as Array {
        var ev = d.get("ev");
        var out = [];
        if (ev instanceof Array) {
            for (var i = 0; i < (ev as Array).size(); i++) {
                var e = (ev as Array)[i];
                if (e instanceof Array && e.size() >= 4 && e[0] instanceof Number && e[2] instanceof Number && e[3] instanceof Number) {
                    out.add(e);
                }
            }
        }
        return out;
    }

    //! "BG 200 · 612ms", "APP -104 · 1.2s", "C alert · 8% left", "G reset · 60% left", "C reset · 7d low".
    //! Persen event notifikasi = persen terpakai 5h (Diag), ditampilkan sebagai sisa; event reset saat 7d
    //! hampir habis (kode 3) sengaja tanpa angka supaya angka 5h nggak terbaca sebagai sisa 7d.
    //! Event notifikasi dari versi < 0.3.3 belum punya provider (elemen ke-5).
    function eventText(e as Array) as String {
        var src = (e[1] instanceof String) ? e[1] as String : "";
        var code = e[2] as Number;
        var v = e[3] as Number;
        if (src.equals("n")) {
            var p = (e.size() >= 5 && e[4] instanceof String) ? (e[4] as String).toUpper() + " " : "";
            if (code == 3) {
                return p + "reset · 7d low";
            }
            if (code == 4) {
                return p + "7d · " + Alerts.leftText(v) + " left";
            }
            if (code == 5) {
                return p + "7d reset";
            }
            return p + (code == 1 ? "alert" : "reset") + (v >= 0 ? " · " + Alerts.leftText(v) + " left" : "");
        }
        var tag = src.equals("b") ? "BG" : (src.equals("g") ? "GL" : "APP");
        return tag + " " + code + " · " + msText(v);
    }
}

class DiagDelegate extends WatchUi.Menu2InputDelegate {
    private var _menu as WatchUi.Menu2;
    private var _parent as WatchUi.MenuItem;

    function initialize(menu as WatchUi.Menu2, parent as WatchUi.MenuItem) {
        Menu2InputDelegate.initialize();
        _menu = menu;
        _parent = parent;
    }

    function onSelect(item as WatchUi.MenuItem) as Void {
        try {
            var id = item.getId();
            if (id == :events) {
                DiagMenu.openEvents();
            } else if (id == :reset) {
                WatchUi.pushView(new WatchUi.Confirmation("Reset stats?"), new DiagResetDelegate(self), WatchUi.SLIDE_IMMEDIATE);
            }
        } catch (e) {
        }
    }

    //! Isi ulang sublabel menu ini dan item "Diagnostics" di Settings (setelah reset).
    function refresh() as Void {
        var d = Diag.read();
        var subs = DiagMenu.subLabels(d);
        for (var i = 0; i < subs.size(); i++) {
            var it = _menu.getItem(i);
            if (it != null) {
                it.setSubLabel(subs[i]);
            }
        }
        _parent.setSubLabel(DiagMenu.summary(d));
        WatchUi.requestUpdate();
    }
}

class DiagResetDelegate extends WatchUi.ConfirmationDelegate {
    private var _owner as DiagDelegate;

    function initialize(owner as DiagDelegate) {
        ConfirmationDelegate.initialize();
        _owner = owner;
    }

    //! Confirmation menutup dirinya sendiri setelah dijawab; menu Diagnostics di bawahnya
    //! cukup diperbarui di tempat.
    function onResponse(response as WatchUi.Confirm) as Boolean {
        if (response == WatchUi.CONFIRM_YES) {
            try {
                Diag.reset();
                _owner.refresh();
            } catch (e) {
            }
        }
        return true;
    }
}

class EventsDelegate extends WatchUi.Menu2InputDelegate {
    function initialize() {
        Menu2InputDelegate.initialize();
    }

    function onSelect(item as WatchUi.MenuItem) as Void {
    }
}
