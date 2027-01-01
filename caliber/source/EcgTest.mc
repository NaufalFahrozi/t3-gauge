import Toybox.Lang;
import Toybox.Test;

(:test)
function test_ecg_beat_rule(logger as Logger) as Boolean {
    return Ecg.beats(40) == 1 && Ecg.beats(74) == 1 && Ecg.beats(75) == 2 && Ecg.beats(124) == 2
        && Ecg.beats(125) == 3 && Ecg.beats(190) == 3;
}

(:test)
function test_ecg_points(logger as Logger) as Boolean {
    // 1 detak: 13 titik lengkap dengan gelombang P; 2 detak: P dibuang (11 + 10); 3 detak: 11 + 10 + 10.
    var p1 = Ecg.points(159, 72, 114, 10, 1);
    var p2 = Ecg.points(159, 72, 114, 10, 2);
    var p3 = Ecg.points(159, 72, 114, 10, 3);
    logger.debug("n=" + p1.size() / 2 + "," + p2.size() / 2 + "," + p3.size() / 2);
    // Ujung kiri & kanan di garis dasar, puncak R 10 px ke atas di tengah detak tunggal.
    var ok1 = p1[0] == 159.0 && p1[1] == 114.0 && p1[p1.size() - 2] == 231.0 && p1[13] == 104.0 && p1[12] == 195.0;
    return p1.size() == 26 && p2.size() == 42 && p3.size() == 62 && ok1 && p3[p3.size() - 2] == 231.0;
}
