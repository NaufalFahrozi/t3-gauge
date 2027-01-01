import Toybox.Lang;
import Toybox.Test;

(:test)
function test_hand_deg(logger as Logger) as Boolean {
    return Geo.hourDeg(10, 9) == 304.5 && Geo.minDeg(27) == 162.0 && Geo.hourDeg(22, 9) == 304.5;
}
