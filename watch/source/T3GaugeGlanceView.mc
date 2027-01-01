import Toybox.Application;
import Toybox.Graphics;
import Toybox.Lang;
import Toybox.System;
import Toybox.WatchUi;

//! Glance: strip sempit (area konten fr165 261x124 px; sisi kanan baris atas terpotong lingkaran layar, yang
//! kelihatan ~190 px). Per provider satu baris: logo, "5h 58% ↻12:23" (window penentu, persen SISA, jam reset), dan dua
//! bar sisa di bawahnya (atas 5 jam, bawah mingguan). Data lama: ikon jam amber menggantikan label, angka & bar redup,
//! jam reset tetap terang.
//! Keputusan desain (2 ronde review): docs/desain.md.
//! Saat tampil, glance minta data baru sendiri (paling sering tiap Fetch.GLANCE_MIN_SEC); fr165
//! menjaga glance tetap hidup ("liveUpdates": true di simulator.json SDK), jadi hasilnya langsung
//! tergambar. Di luar itu glance cukup membaca Storage hasil background/app.
(:glance)
class T3GaugeGlanceView extends WatchUi.GlanceView {
    private var _loading as Boolean = false;
    // Counter "glance tampil" ditahan di memori lalu ditambahkan ke Storage "gs" (key kecil, cuma ditulis
    // glance): saat glance request (onReceive), saat disembunyikan (maks sekali per 60 dtk), dan saat
    // proses glance berhenti (T3GaugeApp.onStop). Jadi scroll lewat / wrist-wake berulang nggak
    // menulis flash tiap kali.
    private var _shows as Number = 0;
    private var _gsAt as Number = 0;
    private var _loadStart as Number = 0;
    // Teks error pakai vector font 22 px (kalau ada) supaya "Server error" muat di sisi kanan yang melengkung.
    private var _smallFont as Graphics.FontType = Graphics.FONT_XTINY;
    // Persen pakai Roboto Condensed Bold 30 px: setinggi FONT_XTINY tapi lebih sempit dan tegas, jadi
    // "30%" + waktu reset muat di sisi kanan yang terpotong lingkaran layar.
    private var _pctFont as Graphics.FontType = Graphics.FONT_XTINY;
    // Tag 4 karakter saat dua slot satu keluarga (mis. MAIN / ULTR), 16 px Bold muat di slot 32 px.
    private var _tagFont as Graphics.FontType = Graphics.FONT_XTINY;
    const TEXT_X = 36;  // kiri teks & bar, di kanan logo 28 px
    const BAR_W = 146;
    // Lazy-loaded per family (0 Claude, 1 Gemini, 2 Codex, 3 Other) supaya ikon yang nggak dipakai 0 RAM.
    private var _logos as Array<WatchUi.BitmapResource?>;

    function initialize() {
        GlanceView.initialize();
        _logos = [null, null, null, null] as Array<WatchUi.BitmapResource?>;
        if (Graphics has :getVectorFont) {
            var vf = Graphics.getVectorFont({:face => ["RobotoCondensedRegular", "RobotoRegular"], :size => 22});
            var pf = Graphics.getVectorFont({:face => ["RobotoCondensedBold", "RobotoRegular"], :size => 30});
            var tf = Graphics.getVectorFont({:face => ["RobotoCondensedBold", "RobotoRegular"], :size => 16});
            if (vf != null && pf != null) {
                _smallFont = vf;
                _pctFont = pf;
            }
            if (tf != null) {
                _tagFont = tf;
            }
        }
    }

    private function logoFor(fam as Number) as WatchUi.BitmapResource {
        var idx = (fam >= 0 && fam <= 3) ? fam : 3;
        var cur = _logos[idx];
        if (cur == null) {
            var res = idx == 0 ? Rez.Drawables.LogoClaude
                    : (idx == 1 ? Rez.Drawables.LogoGemini
                    : (idx == 2 ? Rez.Drawables.LogoCodex : Rez.Drawables.LogoOther));
            cur = WatchUi.loadResource(res) as WatchUi.BitmapResource;
            _logos[idx] = cur;
        }
        return cur as WatchUi.BitmapResource;
    }

    function onShow() as Void {
        _shows++;
        // Glance tetap hidup di fr165 (liveUpdates), jadi _loading yang nggak pernah dibalas callback
        // dilepas lagi setelah 40 dtk.
        // Pembatas: percobaan glance/app terakhir ("at") ATAU sukses terakhir dari proses mana pun
        // ("ok", termasuk background yang nggak menulis "at").
        var stuck = _loading && System.getTimer() - _loadStart >= 40000;
        if ((!_loading || stuck) && Fetch.secondsSince("at") >= Fetch.GLANCE_MIN_SEC
                && Fetch.secondsSince("ok") >= Fetch.GLANCE_MIN_SEC) {
            _loading = true;
            _loadStart = System.getTimer();
            try {
                Fetch.request("g", _loadStart, method(:onReceive));
            } catch (e) {
                _loading = false;
            }
        }
    }

    //! context = waktu mulai request itu; callback request lama nggak melepas _loading request baru.
    function onReceive(responseCode as Number, data as Dictionary or String or Null, context as Object) as Void {
        var start = Fetch.ctxStart(context);
        if (start == _loadStart) {
            _loading = false;
        }
        Fetch.persist(responseCode, data, start);
        flushShows();
        Diag.recordFetch("g", Fetch.resultCode(responseCode, data), System.getTimer() - start, false);
        WatchUi.requestUpdate();
    }

    function onHide() as Void {
        if (_gsAt == 0 || System.getTimer() - _gsAt >= 60000) {
            flushShows();
        }
    }

    //! Tambahkan counter glance tampil yang tertahan ke Storage "gs".
    function flushShows() as Void {
        if (_shows <= 0) {
            return;
        }
        try {
            var n = Application.Storage.getValue("gs");
            Application.Storage.setValue("gs", ((n instanceof Number) ? n as Number : 0) + _shows);
            _shows = 0;
            _gsAt = System.getTimer();
        } catch (e) {
        }
    }

    function onUpdate(dc as Graphics.Dc) as Void {
        dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_BLACK);
        dc.clear();
        if (dc has :setAntiAlias) {
            dc.setAntiAlias(true);
        }

        var snap = Store.snapshot();
        var h = dc.getHeight();
        var y1 = (h * 25) / 100;
        var y2 = (h * 74) / 100;

        if (snap == null) {
            // Belum ada data: logo + bar kosong (bentuk sama dengan normal), plus kata singkat kalau error.
            var l0 = logoFor(0);
            emptyRow(dc, y1, l0);
            emptyRow(dc, y2, logoFor(1));
            var err = Store.lastError();
            if (err != null) {
                dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_TRANSPARENT);
                dc.drawText(TEXT_X, h / 2 - 2, _smallFont, Store.errorText(err),
                    Graphics.TEXT_JUSTIFY_LEFT | Graphics.TEXT_JUSTIFY_VCENTER);
            }
            return;
        }

        var pair = Slots.resolvePair(snap);
        var p0 = pair[0];
        var p1 = pair[1];
        var same = Slots.sameFamily(p0, p1);
        drawRow(dc, y1, snap, p0, p0 != null ? Slots.familyIdx(p0) : 0, same);
        drawRow(dc, y2, snap, p1, p1 != null ? Slots.familyIdx(p1) : 1, same);
    }

    private function emptyRow(dc as Graphics.Dc, y as Number, logo as WatchUi.BitmapResource) as Void {
        dc.drawBitmap(0, y - logo.getHeight() / 2, logo);
        bars(dc, TEXT_X, y, null, null, false, false);
    }

    private function drawRow(dc as Graphics.Dc, y as Number, snap as Dictionary, prov as Dictionary?, fam as Number, useTag as Boolean) as Void {
        var stale = Store.isProviderStale(snap, prov);
        var vc = Graphics.TEXT_JUSTIFY_LEFT | Graphics.TEXT_JUSTIFY_VCENTER;
        var x = TEXT_X;
        if (useTag && prov != null) {
            // Dua slot satu keluarga (mis. MAIN + ULTR): ganti logo kembar dengan tag 4 huruf.
            dc.setColor(stale ? Store.COLOR_LABEL : Store.COLOR_TEXT2, Graphics.COLOR_TRANSPARENT);
            dc.drawText(0, y, _tagFont, Slots.tag4(prov), vc);
            x = 40;
        } else {
            var logo = logoFor(fam);
            dc.drawBitmap(0, y - logo.getHeight() / 2, logo);
        }

        var s = Store.window(prov, "s");
        var w = Store.window(prov, "w");
        var week = Store.weekRules(prov);
        bars(dc, x, y, s, w, stale, week);

        // Angka utama: sisa 5 jam; berganti ke mingguan kalau itu yang menentukan atau lebih genting. Labelnya selalu
        // ditulis supaya "22%" nggak perlu ditebak milik window yang mana.
        var full = Store.fullest(prov);
        var head = week ? w : (Store.pct(full) >= 70 ? full : s);
        var ph = Store.pct(head);
        var ty = y - 8;
        if (stale) {
            Store.drawClockIcon(dc, x + 8, ty, Store.COLOR_WARN);
        } else {
            dc.setColor(Store.COLOR_TEXT2, Graphics.COLOR_TRANSPARENT);
            dc.drawText(x, ty, _smallFont, (head != null && head == w) ? "7d" : "5h", vc);
        }
        x += 25;
        var dim = stale || Store.isEst(head);
        var pt = Store.pctText(head);
        dc.setColor(ph >= 70 ? Store.levelColor(ph, dim) : (dim ? Store.COLOR_TEXT2 : Graphics.COLOR_WHITE), Graphics.COLOR_TRANSPARENT);
        dc.drawText(x, ty, _pctFont, pt, vc);
        // Jam reset (bukan hitung mundur), sama dengan watch face; tetap benar walau datanya lama.
        var rt = Store.resetClock(head);
        if (rt.length() > 0) {
            x += dc.getTextWidthInPixels(pt, _pctFont) + 7;
            resetIcon(dc, x + 6, ty, Store.COLOR_TEXT2);
            dc.setColor(Store.COLOR_TEXT2, Graphics.COLOR_TRANSPARENT);
            dc.drawText(x + 15, ty, _smallFont, rt, vc);
        }
    }

    //! Dua bar sisa di bawah angka: atas 5 jam, bawah mingguan (satu bar untuk akun yang cuma punya mingguan).
    private function bars(dc as Graphics.Dc, x as Number, y as Number, s as Array?, w as Array?, stale as Boolean, week as Boolean) as Void {
        if (week && Store.pct(s) < 0) {
            bar(dc, x, y + 15, BAR_W, 6, Store.pct(w), stale || Store.isEst(w), false);
            return;
        }
        bar(dc, x, y + 12, BAR_W, 6, Store.pct(s), stale || Store.isEst(s), week);
        bar(dc, x, y + 20, BAR_W, 4, Store.pct(w), stale || Store.isEst(w), false);
    }

    //! Bar tipis seperti baterai: jalur gelap (merah redup kalau habis) + isi sepanjang SISA kuota.
    //! p = persen terpakai (warna tetap dari tingkat pemakaian).
    private function bar(dc as Graphics.Dc, x as Number, cy as Number, w as Number, hgt as Number, p as Number, stale as Boolean,
            blocked as Boolean) as Void {
        dc.setColor(Store.trackColor(p, stale), Graphics.COLOR_TRANSPARENT);
        dc.fillRoundedRectangle(x, cy - hgt / 2, w, hgt, hgt / 2);
        var l = Store.leftOf(p);
        if (l > 0) {
            var fill = (w * l) / 100;
            dc.setColor(Store.fillColor(p, stale, blocked), Graphics.COLOR_TRANSPARENT);
            dc.fillRoundedRectangle(x, cy - hgt / 2, fill < hgt ? hgt : fill, hgt, hgt / 2);
        }
    }

    //! Ikon "reset" kecil: busur hampir penuh + ujung panah (digambar, bukan glyph font).
    private function resetIcon(dc as Graphics.Dc, cx as Number, cy as Number, color as Number) as Void {
        dc.setColor(color, Graphics.COLOR_TRANSPARENT);
        dc.setPenWidth(2);
        dc.drawArc(cx, cy, 6, Graphics.ARC_CLOCKWISE, 60, 120);
        dc.setPenWidth(1);
        dc.fillPolygon([[cx + 1, cy - 9], [cx + 6, cy - 6], [cx + 1, cy - 2]]);
    }
}
