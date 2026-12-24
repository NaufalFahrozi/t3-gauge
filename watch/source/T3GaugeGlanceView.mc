import Toybox.Application;
import Toybox.Graphics;
import Toybox.Lang;
import Toybox.System;
import Toybox.WatchUi;

//! Glance: strip sempit (area konten fr165 261x124 px; sisi kanan baris atas terpotong lingkaran
//! layar, yang kelihatan ~185 px). Per provider satu baris: logo 28 px + dua bar tipis
//! (atas 8 px = sesi 5 jam, bawah 6 px = mingguan) yang mengosong seperti baterai (isi = sisa kuota),
//! warna = tingkat pemakaian. Slot kanan selalu berisi persen SISA (sejak v0.4.0):
//!   normal                   -> sisa sesi, mis. "58%"
//!   sisa <= 30% (genting)    -> sisa window penentu (berwarna) + ikon reset + kapan reset, mis. "7% ↻1h"
//!   data lama                -> bar & persen diredupkan + ikon jam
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
    // Lebar bar 46 px supaya kasus terlebar di baris atas nggak terpotong lingkaran layar (dulu "100% ↻59m";
    // sejak angka sisa, waktu reset cuma muncul saat sisa <= 30%, jadi paling lebar "30% ↻59m").
    const BAR_W = 46;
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
        var y1 = (h * 30) / 100;
        var y2 = (h * 70) / 100;

        if (snap == null) {
            // Belum ada data: logo + bar kosong (bentuk sama dengan normal), plus kata singkat kalau error.
            var l0 = logoFor(0);
            emptyRow(dc, y1, l0);
            emptyRow(dc, y2, logoFor(1));
            var err = Store.lastError();
            if (err != null) {
                dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_TRANSPARENT);
                dc.drawText(l0.getWidth() + 6 + BAR_W + 8, h / 2, _smallFont, Store.errorText(err),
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
        var barX = logo.getWidth() + 6;
        bar(dc, barX, y - 6, BAR_W, 8, -1, false, false);
        bar(dc, barX, y + 7, BAR_W, 6, -1, false, false);
    }

    private function drawRow(dc as Graphics.Dc, y as Number, snap as Dictionary, prov as Dictionary?, fam as Number, useTag as Boolean) as Void {
        var stale = Store.isProviderStale(snap, prov);
        var vc = Graphics.TEXT_JUSTIFY_LEFT | Graphics.TEXT_JUSTIFY_VCENTER;
        var barX;
        var barW = BAR_W;
        if (useTag && prov != null) {
            // Dua slot satu keluarga (mis. MAIN + ULTR): ganti logo kembar dengan tag 4 huruf.
            dc.setColor(stale ? Store.COLOR_LABEL : Store.COLOR_TEXT2, Graphics.COLOR_TRANSPARENT);
            dc.drawText(0, y, _tagFont, Slots.tag4(prov), vc);
            barX = 38;
            barW = 42;
        } else {
            var logo = logoFor(fam);
            dc.drawBitmap(0, y - logo.getHeight() / 2, logo);
            barX = logo.getWidth() + 6;
        }

        var s = Store.window(prov, "s");
        var w = Store.window(prov, "w");
        var week = Store.weekRules(prov);
        // Perkiraan setelah reset (Store.isEst) digambar redup seperti data lama. Bar 5 jam jadi abu kalau
        // mingguannya habis; akun yang cuma punya limit mingguan = satu bar di tengah.
        if (week && Store.pct(s) < 0) {
            bar(dc, barX, y, barW, 8, Store.pct(w), stale || Store.isEst(w), false);
        } else {
            bar(dc, barX, y - 6, barW, 8, Store.pct(s), stale || Store.isEst(s), week);
            bar(dc, barX, y + 7, barW, 6, Store.pct(w), stale || Store.isEst(w), false);
        }

        // Angka utama SELALU tampil (di jam asli, mengganti persen dengan waktu reset bikin angkanya
        // hilang tepat saat paling penting): sisa window utama (Store.mainWindow), atau sisa window penentu kalau
        // mingguan yang lebih genting. Mulai 70% terpakai (sisa <= 30%), waktu reset ditambahkan.
        var full = Store.fullest(prov);
        var pf = Store.pct(full);
        // Mingguan yang habis selalu jadi angka utama; waktu reset di sebelahnya milik window yang sama.
        var head = week ? w : (pf >= 70 ? full : s);
        var ph = Store.pct(head);
        var x = barX + barW + 6;
        if (stale) {
            // Data lama: ikon jam + persen redup (umur lengkapnya ada di app).
            Store.drawClockIcon(dc, x + 6, y, Store.COLOR_TEXT2);
            x += 16;
        }
        var dim = stale || Store.isEst(head);
        var color = dim ? (ph >= 70 ? Store.levelColor(ph, true) : Store.COLOR_TEXT2)
                        : (ph >= 70 ? Store.levelColor(ph, false) : Graphics.COLOR_WHITE);
        var pt = Store.pctText(head);
        dc.setColor(color, Graphics.COLOR_TRANSPARENT);
        dc.drawText(x, y, _pctFont, pt, vc);
        if (!stale && ph >= 70) {
            var rt = Store.resetShort(head);
            if (rt.length() > 0) {
                var rx = x + dc.getTextWidthInPixels(pt, _pctFont) + 4;
                resetIcon(dc, rx + 6, y, color);
                dc.setColor(color, Graphics.COLOR_TRANSPARENT);
                dc.drawText(rx + 14, y, _smallFont, rt, vc);
            }
        }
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
