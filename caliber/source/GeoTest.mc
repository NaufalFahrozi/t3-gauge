import Toybox.Lang;
import Toybox.Test;

(:test)
function test_hand_deg(logger as Logger) as Boolean {
    return Geo.hourDeg(10, 9) == 304.5 && Geo.minDeg(27) == 162.0 && Geo.hourDeg(22, 9) == 304.5;
}

(:test)
function test_hand_hits_number(logger as Logger) as Boolean {
    // 10:09: jarum jam ke kiri atas menimpa angka kiri di atas poros, tapi nggak menimpa tempat di bawah poros.
    var up = Geo.handHits(Geo.hourDeg(10, 9), 95, 122, 120, 155, 30);
    var down = Geo.handHits(Geo.hourDeg(10, 9), 95, 135, 226, 261, 30);
    // Menit :30 lurus ke bawah melintasi baterai.
    var batt = Geo.handHits(Geo.minDeg(30), 168, 195, 276, 288, 40);
    logger.debug("up=" + up + " down=" + down + " batt=" + batt);
    return up && !down && batt;
}
