import Toybox.Lang;
import Toybox.Test;

(:test)
function test_ecg_beat_rule(logger as Logger) as Boolean {
    return Ecg.beats(40) == 1 && Ecg.beats(74) == 1 && Ecg.beats(75) == 2 && Ecg.beats(124) == 2
        && Ecg.beats(125) == 3 && Ecg.beats(190) == 3;
}
