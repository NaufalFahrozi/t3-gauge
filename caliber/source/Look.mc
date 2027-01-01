//! Varian tampilan Caliber yang sedang dinilai (docs/desain.md, Putaran 13). Tiap varian satu ide; 0 = tampilan v1.0.1.
//! docs/tools menimpa nilainya lewat env LOOK. Setelah Nopal memilih, varian lain dan berkas ini dihapus.
module Look {
    const PULSE = false;   // gelombang jantung digambar titik terang seirama BPM saat layar bangun
    const PHASE = 64;      // persen lintasan gelombang di gambar contoh
    const STEEL = false;   // jarum dan indeks baja faset, cahaya dari kiri atas (dial_steel.png)
}
