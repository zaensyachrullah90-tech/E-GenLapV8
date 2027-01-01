import { GoogleGenerativeAI } from '@google/generative-ai';

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method Not Allowed' });

  const { payload } = req.body;
  const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);

  try {
    const model = genAI.getGenerativeModel({ 
      model: 'gemini-1.5-flash',
      generationConfig: {
        responseMimeType: 'application/json',
        temperature: 0.2
      }
    });

    // =========================================================================
    // SMART LOGIC: EKSTRAKSI DATA FORM UNTUK MENGUNCI HALUSINASI AI
    // =========================================================================
    const rhk = payload.kegiatanRHK?.parentRhk || 'Tugas Rutin PKH';
    const subLaporan = payload.kegiatanRHK?.subLaporanHarian || payload.kegiatan || 'Pelaksanaan Tugas';
    const lokasi = payload.lokasi || 'Wilayah Dampingan';
    const hasilUmum = payload.dynamicData?.hasilKegiatan || 'Tidak ada catatan khusus, buatkan narasi proses birokrasi lapangan yang natural.';
    
    // TAMBAHAN: Menangkap instruksi ekstra ketat yang dikirim dari Frontend (EgenlapView.js)
    const catatanTambahan = payload.dynamicData?.catatanUmum || '';
    
    // Hitung jumlah data tabel yang valid dikirim dari frontend
    const jmlGraduasi = payload.dynamicData?.Data_Graduasi?.length || 0;
    const jmlP2K2 = payload.dynamicData?.Data_P2K2?.length || 0;
    const jmlSupervisi = payload.dynamicData?.Data_Supervisi?.length || 0;

    const prompt = `Anda adalah sistem AI pembuat laporan resmi Kementerian Sosial (Kemensos) RI (khusus SDM PKH).
Susun draf laporan kegiatan berdasarkan data lapangan secara mendalam, presisi, dan SANGAT NATURAL.

[INSTRUKSI TAMBAHAN DARI EDITOR SISTEM]:
${catatanTambahan}

ATURAN MUTLAK (ANTI-HALUSINASI & SANGAT ADAPTIF):
1. KUNCI PADA LAPORAN HARIAN: Seluruh narasi WAJIB berpusat dan menyesuaikan dengan Pilihan Laporan Harian yaitu: "${subLaporan}". Jangan bahas kegiatan lain di luar tema ini.
2. JANGAN KELUAR DARI FORM INPUT: Kembangkan narasi birokrasi yang mengalir natural, TETAPI DILARANG KERAS mengarang angka fiktif (seperti jumlah KPM, jumlah grup WA) JIKA TIDAK ADA di dalam input form. 
3. FAKTA LAPANGAN: Lokasi pengawasan/pendampingan MURNI HANYA di "${lokasi}". Rincian Hasil dari petugas: "${hasilUmum}". Jadikan ini roh utama cerita, kembangkan dari sisi proses birokrasi, bukan mengarang kuantitas.
4. KONDISI JABATAN: Meskipun petugas adalah Ketua Tim (Katim) atau Koordinator, MEREKA TETAP MEMILIKI KPM DAMPINGAN di lapangan. Gunakan sudut pandang pelaksana tugas lapangan secara berwibawa sesuai dengan Laporan Harian "${subLaporan}".
5. DATA DINAMIS: Jika ada data Graduasi (${jmlGraduasi} KPM), P2K2 (${jmlP2K2} kelompok), atau Supervisi (${jmlSupervisi} dampingan), pastikan hal ini dinarasikan.
6. SINGKRONISASI BAB LAPORAN (TAMBAHAN PENTING): Bagian "Gambaran_umum", "Maksud_Kegiatan", dan "Tujuan_Kegiatan" TIDAK BOLEH BERISI TEKS KAKU/UMUM. Semuanya WAJIB diracik ulang agar menjiwai spesifik ke kegiatan "${subLaporan}" di "${lokasi}" sesuai standar update Kemensos terbaru.

ATURAN STRUKTUR JSON (WAJIB SESUAI TEMPLATE):
1. Gunakan gaya bahasa formal kedinasan pemerintahan.
2. Jangan gunakan format markdown (tanpa simbol *, #, atau \`).
3. Output HARUS berupa JSON Murni dengan key persis sebagai berikut:

{
  "Gambaran_umum": "Wajib spesifik! Latar belakang rasional mengapa kegiatan ${subLaporan} ini sangat penting dilakukan di ${lokasi} berdasarkan kondisi lapangan riil...",
  "Maksud_Kegiatan": "Maksud spesifik dilaksanakannya ${subLaporan} sesuai instruksi/update kebijakan Kemensos...",
  "Tujuan_Kegiatan": "Tujuan konkrit dan terukur yang ingin dicapai dari pelaksanaan ${subLaporan}...",
  "Ruang_Lingkup": "Cakupan wilayah observasi di ${lokasi}, sasaran kegiatan/KPM, dan batasan pelaksanaannya...",
  "Dasar_Hukum": [
    "Dasar Surat Tugas / Nomor Surat (jika ada pada input)",
    "UU No. 13 Tahun 2011 tentang Penanganan Fakir Miskin",
    "Permensos RI terkait Program Keluarga Harapan / Bantuan Sosial"
  ],
  "pelaksanaan": "Paragraf utuh penjelasan rincian jalannya kegiatan di lapangan. WAJIB kembangkan dari catatan petugas: '${hasilUmum}'. Jelaskan proses birokrasi, edukasi, atau observasinya secara natural dan detail tanpa bahasa robotik.",
  "Hasil_Kegiatan": [
    "Poin 1 pencapaian/output lapangan berdasarkan form input (Graduasi/P2K2/Supervisi jika ada)...",
    "Poin 2 analisis keadaan lapangan di ${lokasi}..."
  ],
  "Kesmpulan": "Kesimpulan utuh, tegas, dan solutif dari seluruh pelaksanaan kegiatan ${subLaporan}...",
  "Saran": "Saran teknis perbaikan ke depan atau tindak lanjut untuk wilayah ${lokasi}...",
  "Penutup": "Kalimat penutup laporan resmi..."
}

ATURAN KHUSUS LOGIKA JSON:
- Key "Dasar_Hukum": Harus berupa Array of Strings. Jika ada surat tugas di input, letakkan di Poin 1.
- Key "Hasil_Kegiatan": Harus berupa Array of Strings berisi poin-poin hasil analisa nyata, BUKAN KARANGAN.
- Key "pelaksanaan": Harus berbentuk paragraf utuh yang mengalir natural.

Data Input Kegiatan (JSON Mentah dari Aplikasi):
${JSON.stringify(payload)}`;

    const result = await model.generateContent(prompt);
    const rawText = result.response.text();
    const cleanJson = rawText.replace(/```json|```/g, '').trim();
    const jsonOutput = JSON.parse(cleanJson);

    return res.status(200).json({ status: 'success', data: jsonOutput });
  } catch (error) {
    return res.status(500).json({ status: 'error', message: error.message });
  }
}