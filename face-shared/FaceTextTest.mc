import Toybox.Lang;
import Toybox.Test;

(:test)
function test_dow_text(logger as Logger) as Boolean {
    return FaceText.dow(5).equals("THU") && FaceText.dow(1).equals("SUN") && FaceText.dow(7).equals("SAT") && FaceText.dow(0).equals("");
}

(:test)
function test_age_text(logger as Logger) as Boolean {
    return FaceText.age(2700).equals("45M AGO") && FaceText.age(10800).equals("3H AGO") && FaceText.age(172800).equals("2D AGO");
}

(:test)
function test_vital_text(logger as Logger) as Boolean {
    return FaceText.vital(null).equals("--") && FaceText.vital(-1).equals("--") && FaceText.vital(62).equals("62");
}

(:test)
function test_batt_color(logger as Logger) as Boolean {
    return FaceText.battColor(7) == 0xE07B39 && FaceText.battColor(10) == 0xE07B39 && FaceText.battColor(17) == 0xE5A23D
        && FaceText.battColor(20) == 0xE5A23D && FaceText.battColor(21) == -1 && FaceText.battColor(78) == -1;
}

(:test)
function test_month_text(logger as Logger) as Boolean {
    return FaceText.mon(1).equals("JAN") && FaceText.mon(12).equals("DEC") && FaceText.mon(0).equals("") && FaceText.mon(13).equals("");
}

(:test)
function test_age_short_text(logger as Logger) as Boolean {
    return FaceText.ageShort(1800).equals("30M") && FaceText.ageShort(3599).equals("59M") && FaceText.ageShort(3600).equals("1H")
        && FaceText.ageShort(86399).equals("23H") && FaceText.ageShort(86400).equals("1D");
}

//! Hari cuma ditulis kalau reset-nya bukan hari ini (Jumat 23:30 + 2 jam = Sabtu, + 4 hari = Selasa).
(:test)
function test_reset_text(logger as Logger) as Boolean {
    var s = new Slot();
    var now = 1000000;
    var at = 23 * 3600 + 1800;
    var none = FaceText.reset(s, now, at, 6);
    s.reset = now + 600;
    var today = FaceText.reset(s, now, at, 6);
    s.reset = now + 7200;
    var sat = FaceText.reset(s, now, at, 6);
    s.reset = now + 4 * 86400;
    var tue = FaceText.reset(s, now, at, 6);
    logger.debug("" + none + today + sat + tue);
    return none[0].equals("") && today[0].equals("23:40") && today[1].equals("") && sat[0].equals("01:30") && sat[1].equals("SAT")
        && tue[0].equals("23:30") && tue[1].equals("TUE");
}

(:test)
function test_press_side(logger as Logger) as Boolean {
    return Press.side(117, 185) == 0 && Press.side(273, 220) == 1 && Press.side(195, 195) == Press.APP
        && Press.side(195, 100) == Press.APP && Press.side(150, 90) == Press.APP && Press.side(5, 195) == Press.OUTSIDE;
}
