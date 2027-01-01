/**
 * File: src/services/aiService.js
 * Engine Pembuat Prompt & Eksekutor Multi-API (Serverless Proxy + Gemini Multi-Key & OpenAI GPT Fallback)
 * Blueprint Master E-GenLap 2026 — FIXED & DITINGKATKAN
 */

const cleanKey = (key) => {
  if (!key) return '';
  return String(key).replace(/['"\s\n\r]/g, '');
};

const getGeminiApiKeys = () => {
  let rawKeys = '';
  try {
    if (typeof import.meta !== 'undefined' && import.meta.env) {
      rawKeys =
        import.meta.env.VITE_GEMINI_API_KEYS ||
        import.meta.env.VITE_GEMINI_API_KEY ||
        import.meta.env.GEMINI_API_KEYS ||
        import.meta.env.GEMINI_API_KEY ||
        '';
    }
  } catch (e) {}

  if (!rawKeys && typeof process !== 'undefined' && process.env) {
    try {
      rawKeys =
        process.env.VITE_GEMINI_API_KEYS ||
        process.env.VITE_GEMINI_API_KEY ||
        process.env.GEMINI_API_KEYS ||
        process.env.GEMINI_API_KEY ||
        '';
    } catch (e) {}
  }

  if (!rawKeys && typeof window !== 'undefined') {
    rawKeys =
      window.VITE_GEMINI_API_KEYS ||
      window.GEMINI_API_KEYS ||
      localStorage.getItem('egenlap_gemini_api_key') ||
      '';
  }

  return rawKeys ? rawKeys.split(',').map((k) => cleanKey(k)).filter(Boolean) : [];
};

const getOpenAIApiKeys = () => {
  let rawKeys = '';
  try {
    if (typeof import.meta !== 'undefined' && import.meta.env) {
      rawKeys =
        import.meta.env.VITE_OPENAI_API_KEYS ||
        import.meta.env.VITE_OPENAI_API_KEY ||
        import.meta.env.OPENAI_API_KEYS ||
        import.meta.env.OPENAI_API_KEY ||
        '';
    }
  } catch (e) {}

  if (!rawKeys && typeof process !== 'undefined' && process.env) {
    try {
      rawKeys =
        process.env.VITE_OPENAI_API_KEYS ||
        process.env.VITE_OPENAI_API_KEY ||
        process.env.OPENAI_API_KEYS ||
        process.env.OPENAI_API_KEY ||
        '';
    } catch (e) {}
  }

  if (!rawKeys && typeof window !== 'undefined') {
    rawKeys =
      window.VITE_OPENAI_API_KEYS ||
      window.OPENAI_API_KEYS ||
      localStorage.getItem('egenlap_openai_api_key') ||
      '';
  }

  return rawKeys ? rawKeys.split(',').map((k) => cleanKey(k)).filter(Boolean) : [];
};

export function buildAuthenticPrompt(payload) {
  const safePayload = payload || {};

  const rhkParent = safePayload.kegiatanRHK?.parentRhk || safePayload.kegiatan || 'Pelaksanaan Tugas Pendampingan PKH';
  const subLaporan = safePayload.kegiatanRHK?.subLaporanHarian || safePayload.selectedLaporanHarian || rhkParent;

  const tglPelaksanaan = safePayload.pelaksanaan?.tanggal || safePayload.tanggalLaporan || '17 Agustus 2026';
  const hariPelaksanaan = safePayload.pelaksanaan?.hari || 'Senin';
  const kecamatan = safePayload.pelaksanaan?.lokasi?.kecamatan || safePayload.kecamatan || 'Tapin Utara';
  const desa = safePayload.pelaksanaan?.lokasi?.desaKelurahan || safePayload.desa || safePayload.lokasi || 'Rangda Malingkung';
  const detailLokasi = safePayload.pelaksanaan?.lokasi?.detail || safePayload.lokasi || 'Kantor Desa / Kelompok KPM';

  const namaPetugas = safePayload.petugas?.nama || safePayload.namaPetugas || 'M. Zaen Syachrullah, S.Pd. I, M. Pd';
  const jabatanPetugas = safePayload.petugas?.jabatanPKH || safePayload.jabatan || 'Penata Layanan Operasional';
  const kabupaten = safePayload.petugas?.kabupaten || safePayload.kabupaten || 'Kabupaten Tapin';

  let suratTugasStr = 'Berdasarkan penugasan rutin SDM PKH Kemensos RI';
  if (Array.isArray(safePayload.suratTugasList) && safePayload.suratTugasList.length > 0) {
    const listSurat = safePayload.suratTugasList
      .filter((s) => s && s.dasar && String(s.dasar).trim() !== '')
      .map(
        (s) =>
          'Surat Tugas No. ' +
          (s.dasar || '-') +
          ' Perihal ' +
          (s.perihal || '-') +
          ' Tgl ' +
          (s.tanggalSurat || '-')
      );
    if (listSurat.length > 0) {
      suratTugasStr = listSurat.join('; ');
    }
  } else if (safePayload.dasarSurat) {
    suratTugasStr = 'Surat Tugas No. ' + safePayload.dasarSurat + ' Perihal ' + (safePayload.perihalSurat || '-');
  }

  let rincianDinamisStr = '';
  let konteksKegiatanSpesifik = '';
  const subData = safePayload.subDataSpesifik || safePayload.dynamicData || {};
  const tagSearch = String(rhkParent + ' ' + subLaporan + ' ' + (safePayload.kegiatan || '')).toUpperCase();

  if (tagSearch.includes('SUPERVISI') || tagSearch.includes('BIMTEK')) {
    konteksKegiatanSpesifik =
      'FOKUS UTAMA KEGIATAN ADALAH SUPERVISI DAN BIMBINGAN TEKNIS TERHADAP SDM PKH / ASN PPPK. Petugas Koordinator/Katim melakukan evaluasi kinerja pendampingan, pengawasan tertib administrasi, monitoring penyaluran bansos wilayah binaan, serta pembinaan langsung terhadap Pendamping PKH / ASN PPPK dibawahnya. BUKAN edukasi kelompok KPM.';
    if (Array.isArray(subData.supervisi) && subData.supervisi.length > 0) {
      rincianDinamisStr +=
        '\n[DATA SUPERVISI SDM/ASN PPPK]: ' +
        subData.supervisi
          .map(
            (s) =>
              'Pendamping/ASN: ' +
              (s.namaPendamping || s.supervisiNama || s.pendamping || '-') +
              ', Wilayah Binaan: ' +
              (s.wilayahBinaan || s.wilayah || '-') +
              ', Topik Supervisi: ' +
              (s.topikSupervisi || 'Evaluasi Kinerja') +
              ', Temuan/Kendala: ' +
              (s.temuanLapangan || s.kendala || '-') +
              ', Rekomendasi/Solusi: ' +
              (s.rekomendasi || s.solusi || '-')
          )
          .join(' | ');
    } else if (Array.isArray(subData.Data_Supervisi) && subData.Data_Supervisi.length > 0) {
      rincianDinamisStr +=
        '\n[DATA SUPERVISI SDM/ASN PPPK]: ' +
        subData.Data_Supervisi.map(
          (s) =>
            'Pendamping/ASN: ' +
            (s.pendamping || s.namaPendamping || '-') +
            ', Wilayah Binaan: ' +
            (s.wilayah || '-') +
            ', Kendala: ' +
            (s.kendala || '-') +
            ', Solusi: ' +
            (s.solusi || '-')
        ).join(' | ');
    } else if (subData.supervisiNama) {
      rincianDinamisStr += '\n[DATA SUPERVISI SDM/ASN PPPK]: Nama Yang Disupervisi: ' + subData.supervisiNama;
    }
  } else if (tagSearch.includes('GRADUASI')) {
    konteksKegiatanSpesifik =
      'FOKUS KEGIATAN ADALAH VERIFIKASI DAN PROSES GRADUASI KPM PKH (MANDIRI SEJAHTERA / PPSE / ALAM).';
    if (Array.isArray(subData.graduasi) && subData.graduasi.length > 0) {
      rincianDinamisStr +=
        '\n[DATA KPM GRADUASI]: ' +
        subData.graduasi
          .map(
            (g) =>
              'KPM: ' +
              (g.nama || g.Nama || '-') +
              ' (NIK: ' +
              (g.nik || g.NIK || '-') +
              '), Desa: ' +
              (g.desa || g.Desa || '-') +
              ', Kec: ' +
              (g.kec || g.Kec || '-') +
              ', Jenis Graduasi: ' +
              (g.jenisGraduasi || 'Mandiri Sejahtera') +
              ', Bidang Usaha/Ket: ' +
              (g.bidangUsaha || g.ket || g.Ket || '-')
          )
          .join(' | ');
    } else if (Array.isArray(subData.Data_Graduasi) && subData.Data_Graduasi.length > 0) {
      rincianDinamisStr +=
        '\n[DATA KPM GRADUASI]: ' +
        subData.Data_Graduasi.map(
          (g) =>
            'KPM: ' +
            (g.Nama || g.nama || '-') +
            ' (NIK: ' +
            (g.NIK || g.nik || '-') +
            '), Desa: ' +
            (g.Desa || g.desa || '-') +
            ', Kec: ' +
            (g.Kec || g.kec || '-') +
            ', Jenis: ' +
            (g.jenisGraduasi || 'Mandiri Sejahtera') +
            ', Keterangan: ' +
            (g.Ket || g.ket || '-')
        ).join(' | ');
    }
  } else if (tagSearch.includes('P2K2')) {
    konteksKegiatanSpesifik =
      'FOKUS KEGIATAN ADALAH PERTEMUAN PENINGKATAN KEMAMPUAN KELUARGA (P2K2/FDS) KEPADA KELOMPOK KPM PKH.';
    if (Array.isArray(subData.p2k2) && subData.p2k2.length > 0) {
      rincianDinamisStr +=
        '\n[DATA KELOMPOK P2K2]: ' +
        subData.p2k2
          .map(
            (p) =>
              'Kelompok: ' +
              (p.kelompok || p.Kelompok || '-') +
              ', Modul: ' +
              (p.modul || 'Modul P2K2/FDS') +
              ', Hadir: ' +
              (p.hadir || p.Hadir || 0) +
              ' KPM' +
              ', Absen: ' +
              (p.absen || p.Absen || 0) +
              ' KPM'
          )
          .join(' | ');
    } else if (Array.isArray(subData.Data_P2K2) && subData.Data_P2K2.length > 0) {
      rincianDinamisStr +=
        '\n[DATA KELOMPOK P2K2]: ' +
        subData.Data_P2K2.map(
          (p) =>
            'Kelompok: ' +
            (p.Kelompok || p.kelompok || '-') +
            ', Modul: ' +
            (p.modul || 'Modul P2K2/FDS') +
            ', Hadir: ' +
            (p.Hadir || p.hadir || 0) +
            ' KPM' +
            ', Absen: ' +
            (p.Absen || p.absen || 0) +
            ' KPM'
        ).join(' | ');
    }
  } else if (tagSearch.includes('VERIFIKASI') || tagSearch.includes('VERKOM')) {
    konteksKegiatanSpesifik =
      'FOKUS KEGIATAN ADALAH VERIFIKASI KOMITMEN KPM PKH DI FASILITAS PENDIDIKAN (FASDIK) ATAU KESEHATAN (FASKES).';
    if (Array.isArray(subData.verkom) && subData.verkom.length > 0) {
      rincianDinamisStr +=
        '\n[DATA VERIFIKASI KOMITMEN]: ' +
        subData.verkom
          .map(
            (v) =>
              'Instansi: ' +
              (v.namaFaskesFasdik || v.verkomLokasi || '-') +
              ' (' +
              (v.jenisInstansi || 'Fasdik/Faskes') +
              ')' +
              ', Jml KPM Diverifikasi: ' +
              (v.jumlahKpm || '-') +
              ', Status Komitmen: ' +
              (v.statusKomitmen || 'Terverifikasi')
          )
          .join(' | ');
    } else if (subData.verkomLokasi) {
      rincianDinamisStr += '\n[DATA VERIFIKASI KOMITMEN]: Lokasi Instansi: ' + subData.verkomLokasi;
    }
  } else if (tagSearch.includes('BANSOS') || tagSearch.includes('SALUR')) {
    konteksKegiatanSpesifik =
      'FOKUS KEGIATAN ADALAH MONITORING PENYALURAN BANTUAN SOSIAL PKH / SEMBAKO DI LAPANGAN.';
    if (subData.bansos) {
      rincianDinamisStr +=
        '\n[DATA BANSOS]: Jenis: ' +
        (subData.bansos.jenisBansos || 'PKH') +
        ', Gelombang: ' +
        (subData.bansos.gelombang || 'Tahap Ini') +
        ', KPM Terlayani: ' +
        (subData.bansos.jumlahKpmTerlayani || '-') +
        ', Kendala: ' +
        (subData.bansos.kendalaLapangan || '-') +
        ', Solusi: ' +
        (subData.bansos.solusiPermasalahan || '-');
    }
  } else if (tagSearch.includes('VISIT') || tagSearch.includes('KUNJUNGAN')) {
    konteksKegiatanSpesifik =
      'FOKUS KEGIATAN ADALAH KUNJUNGAN RUMAH (HOME VISIT) KPM PKH BERMASALAH / RESIKO SOSIAL.';
    if (Array.isArray(subData.homeVisit) && subData.homeVisit.length > 0) {
      rincianDinamisStr +=
        '\n[DATA HOME VISIT KPM]: ' +
        subData.homeVisit
          .map(
            (h) =>
              'KPM: ' +
              (h.namaKpm || '-') +
              ' (NIK: ' +
              (h.nikKpm || '-') +
              ')' +
              ', Alamat Desa: ' +
              (h.alamatDesa || '-') +
              ', Masalah Utama: ' +
              (h.masalahUtama || '-') +
              ', Tindak Lanjut: ' +
              (h.tindakLanjut || '-')
          )
          .join(' | ');
    }
  } else if (tagSearch.includes('STUNTING') || tagSearch.includes('GIZI')) {
    konteksKegiatanSpesifik =
      'FOKUS KEGIATAN ADALAH PENCEGAHAN DAN PENANGANAN STUNTING KPM PKH (BALITA & IBU HAMIL).';
    if (Array.isArray(subData.stunting) && subData.stunting.length > 0) {
      rincianDinamisStr +=
        '\n[DATA STUNTING]: ' +
        subData.stunting
          .map(
            (s) =>
              'Anak/Bumil: ' +
              (s.namaBalitaBumil || '-') +
              ', Ibu KPM: ' +
              (s.namaIbuKpm || '-') +
              ', Usia: ' +
              (s.usiaBulan || '-') +
              ' Bulan' +
              ', Status Gizi: ' +
              (s.statusGizi || '-') +
              ', Intervensi: ' +
              (s.intervensiBantuan || '-')
          )
          .join(' | ');
    }
  }

  const prosesUser = safePayload.dynamicData?.hasilKegiatan || safePayload.hasilKegiatan || safePayload.hasilKegiatanUmum || '';
  const analisisUser = safePayload.dynamicData?.catatanUmum || safePayload.catatanUmum || '';

  const jsonFormatStructure = {
    Gambaran_umum:
      'Uraikan latar belakang pelaksanaan ' +
      subLaporan +
      ' di Desa ' +
      desa +
      ' Kecamatan ' +
      kecamatan +
      ' secara kontekstual, faktual, dan mendalam (110-130 kata) untuk mendukung pencapaian RHK ' +
      rhkParent +
      '.',
    Maksud_Kegiatan:
      'Maksud dari pelaksanaan kegiatan ini adalah untuk memastikan kelancaran dan efektivitas pelaksanaan pendampingan program bantuan sosial keluarga harapan.',
    Tujuan_Kegiatan:
      'Tujuan dari pelaksanaan kegiatan ini adalah: 1. Memastikan kesesuaian prosedur pendampingan PKH; 2. Mengevaluasi pelaksanaan tugas di lapangan; 3. Menjamin pemenuhan hak dan kewajiban sasaran program; 4. Menyusun bahan pertanggungjawaban kedinasan.',
    Ruang_Lingkup:
      'Ruang lingkup kegiatan meliputi pelaksanaan observasi, pendampingan, dan verifikasi lapangan di wilayah Desa ' +
      desa +
      ', Kecamatan ' +
      kecamatan +
      ', ' +
      kabupaten +
      '.',
    Dasar_Hukum: [
      suratTugasStr,
      'Undang-Undang Nomor 13 Tahun 2011 tentang Penanganan Fakir Miskin',
      'Peraturan Menteri Sosial RI Nomor 1 Tahun 2018 tentang Program Keluarga Harapan',
      'Peraturan Presiden RI Nomor 63 Tahun 2017 tentang Penyaluran Bantuan Sosial Secara Non Tunai'
    ],
    pelaksanaan:
      'Tuliskan deskripsi kronologis pelaksanaan kegiatan pada hari ' +
      hariPelaksanaan +
      ', ' +
      tglPelaksanaan +
      ' berlokasi di ' +
      detailLokasi +
      ', Desa ' +
      desa +
      ', Kec. ' +
      kecamatan +
      '. Uraikan jalannya kegiatan secara mendetail (160-200 kata) sesuai konteks kegiatan (' +
      subLaporan +
      ') dan sertakan rincian data dinamis di atas secara presisi.',
    Hasil_Kegiatan: [
      'Poin hasil 1 yang mengintegrasikan data konkret dari form input dinamis.',
      'Poin hasil 2 yang menjelaskan tingkat keterlibatan dan respons sasaran kegiatan secara kuantitatif/kualitatif.',
      'Poin hasil 3 yang menjelaskan tercapainya output utama pelaksanaan tugas.'
    ],
    Kesmpulan:
      'Kesimpulan teknis pelaksanaan kegiatan (60-80 kata) yang berjalan dengan tertib, lancar, dan sesuai petunjuk teknis Kementerian Sosial RI.',
    Saran: 'Saran konkret (50-60 kata) untuk perbaikan pendampingan serta langkah tindak lanjut yang berkelanjutan.',
    Penutup:
      'Demikian laporan resmi kedinasan ini disusun sebagai bentuk pertanggungjawaban atas pelaksanaan tugas pendampingan PKH di ' +
      kabupaten +
      '. Laporan ini sekaligus menjadi BUKTI DUKUNG CAPAIAN SKP (SASARAN KINERJA PEGAWAI) ASN PPPK KEMENTERIAN SOSIAL RI untuk periode yang bersangkutan.'
  };

  return (
    'Buatlah draf Laporan Pelaksanaan Tugas Pendampingan PKH yang SANGAT REALISTIS, PROFESIONAL, FAKTUAL DAN PATUH ATURAN KEMENSOS RI.\n' +
    'TOTAL KATA KESELURUHAN DARI SELURUH ISIAN NARASI HARUS BERJUMLAH 550 HINGGA 650 KATA.\n\n' +
    'HIRARKI DATA LAPANGAN MUTLAK:\n' +
    '1. RHK Utama: ' +
    rhkParent +
    '\n' +
    '2. Sub-Laporan Harian Priority: ' +
    subLaporan +
    '\n' +
    '3. Petugas Pelaksana: ' +
    namaPetugas +
    ' (' +
    jabatanPetugas +
    ')\n' +
    '4. Tanggal & Waktu: ' +
    hariPelaksanaan +
    ', ' +
    tglPelaksanaan +
    '\n' +
    '5. Lokasi Kegiatan: Desa ' +
    desa +
    ', Kecamatan ' +
    kecamatan +
    ', ' +
    kabupaten +
    ' (' +
    detailLokasi +
    ')\n' +
    '6. Dasar Pengugasan: ' +
    suratTugasStr +
    '\n\n' +
    'ATURAN KONTEKS SPESIFIK KEGIATAN:\n' +
    konteksKegiatanSpesifik +
    '\n\n' +
    'ISIAN FORM INPUT DINAMIS TERINTEGRASI:\n' +
    (rincianDinamisStr || 'Tidak ada data rincian tabel khusus.') +
    '\n\n' +
    'CATATAN TEKS / URAIAN DARI PETUGAS:\n' +
    '- Uraian Kronologis Kegiatan: ' +
    (prosesUser || 'Pelaksanaan tugas lapangan pendampingan PKH sesuai SOP Kemensos RI.') +
    '\n' +
    '- Catatan Analisis / Kendala Lapangan: ' +
    (analisisUser || 'Kegiatan berjalan tertib dan lancar tanpa kendala berarti.') +
    '\n\n' +
    'PETUNJUK KETAT STUKTUR OUTPUT JSON:\n' +
    'Kembalikan JSON murni tanpa markdown ```json dengan key berikut secara presisi:\n' +
    JSON.stringify(jsonFormatStructure, null, 2)
  );
}

function normalizeReportKeys(parsedObj) {
  if (!parsedObj || typeof parsedObj !== 'object') return parsedObj;

  const getArrayField = (val1, val2) => {
    if (Array.isArray(val1) && val1.length > 0) return val1;
    if (Array.isArray(val2) && val2.length > 0) return val2;
    if (typeof val1 === 'string' && val1.trim() !== '') return [val1];
    if (typeof val2 === 'string' && val2.trim() !== '') return [val2];
    return [];
  };

  return {
    Gambaran_umum: parsedObj.Gambaran_umum || parsedObj.gambaran_umum || '',
    Maksud_Kegiatan: parsedObj.Maksud_Kegiatan || parsedObj.maksud_kegiatan || '',
    Tujuan_Kegiatan: parsedObj.Tujuan_Kegiatan || parsedObj.tujuan_kegiatan || '',
    Ruang_Lingkup: parsedObj.Ruang_Lingkup || parsedObj.ruang_lingkup || '',
    Dasar_Hukum: getArrayField(parsedObj.Dasar_Hukum, parsedObj.Dasar),
    pelaksanaan: parsedObj.pelaksanaan || parsedObj.Pelaksanaan || '',
    Hasil_Kegiatan: getArrayField(parsedObj.Hasil_Kegiatan, parsedObj.Hasil1),
    Kesmpulan: parsedObj.Kesmpulan || parsedObj.Kesimpulan || '',
    Saran: parsedObj.Saran || '',
    Penutup: parsedObj.Penutup || ''
  };
}

function parseJsonLoose(rawText) {
  if (!rawText) return null;
  if (typeof rawText === 'object') return rawText;
  const cleaned = String(rawText)
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/, '')
    .trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const match = cleaned.match(/\{[\s\S]*\}/);
    if (!match) return null;
    try {
      return JSON.parse(match[0]);
    } catch {
      return null;
    }
  }
}

async function callServerlessAIGenerate(promptText, payload) {
  if (typeof fetch !== 'function') {
    throw new Error('Fetch tidak tersedia');
  }

  const res = await fetch('/api/ai-generate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      prompt: promptText,
      systemInstruction:
        'Anda adalah Tenaga Ahli Editor Birokrasi Kementerian Sosial RI. Kembalikan JSON murni tanpa markdown.',
      model: 'gemini-2.5-flash',
      payload: typeof payload === 'object' ? payload : undefined
    })
  });

  const rawText = await res.text();
  const data = rawText ? parseJsonLoose(rawText) : null;

  if (!res.ok) {
    const detail = data?.error || data?.message || rawText || `HTTP ${res.status}`;
    throw new Error(`/api/ai-generate (${res.status}): ${detail}`);
  }

  const candidateText =
    data?.text ??
    data?.content ??
    data?.result ??
    data?.data ??
    (data && typeof data === 'object' && !('ok' in data) ? data : null);

  if (!candidateText) {
    throw new Error('/api/ai-generate mengembalikan respons kosong');
  }

  const parsed = typeof candidateText === 'string' ? parseJsonLoose(candidateText) : candidateText;
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('/api/ai-generate mengembalikan format non-JSON');
  }

  return normalizeReportKeys(parsed);
}

const MODEL_PREFERENCE_ORDER = [
  'gemini-2.5-flash',
  'gemini-3.5-flash',
  'gemini-3.6-flash',
  'gemini-3.7-flash',
  'gemini-2.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-3.5-flash-lite',
  'gemini-2.5-pro',
  'gemini-3.1-pro'
];

const FALLBACK_GEMINI_MODELS = ['gemini-2.5-flash', 'gemini-2.5-pro'];

const EXCLUDE_MODEL_KEYWORDS = [
  'embedding',
  'image',
  'tts',
  'live',
  'vision',
  'veo',
  'imagen',
  'audio',
  'aqa'
];

let __cachedGeminiModelList = null;
let __cachedGeminiModelListAt = 0;
const MODEL_LIST_CACHE_MS = 10 * 60 * 1000;

async function resolveGeminiModelList(apiKeys) {
  if (__cachedGeminiModelList && Date.now() - __cachedGeminiModelListAt < MODEL_LIST_CACHE_MS) {
    return __cachedGeminiModelList;
  }

  for (const apiKey of apiKeys) {
    if (!apiKey) continue;
    try {
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${apiKey}`);
      const data = await res.json().catch(() => null);
      if (!res.ok || !data || !Array.isArray(data.models)) continue;

      const usableModels = data.models
        .filter(
          (m) =>
            Array.isArray(m.supportedGenerationMethods) &&
            m.supportedGenerationMethods.includes('generateContent')
        )
        .map((m) => String(m.name || '').replace(/^models\//, ''))
        .filter(
          (name) => name.startsWith('gemini-') && !EXCLUDE_MODEL_KEYWORDS.some((kw) => name.includes(kw))
        );

      const uniqueModels = [...new Set(usableModels)];

      if (uniqueModels.length > 0) {
        const sorted = uniqueModels.sort((a, b) => {
          const ia = MODEL_PREFERENCE_ORDER.indexOf(a);
          const ib = MODEL_PREFERENCE_ORDER.indexOf(b);
          const ra = ia === -1 ? 999 : ia;
          const rb = ib === -1 ? 999 : ib;
          if (ra !== rb) return ra - rb;
          return a.localeCompare(b);
        });

        __cachedGeminiModelList = sorted;
        __cachedGeminiModelListAt = Date.now();
        return sorted;
      }
    } catch (e) {
      continue;
    }
  }

  return FALLBACK_GEMINI_MODELS;
}

let __geminiKeyRotator = 0;
function getRotatedKeyOrder(keys) {
  if (!Array.isArray(keys) || keys.length === 0) return [];
  const start = __geminiKeyRotator % keys.length;
  __geminiKeyRotator = (__geminiKeyRotator + 1) % keys.length;
  return keys.slice(start).concat(keys.slice(0, start));
}

export async function callGeminiAI(payload) {
  const promptText = typeof payload === 'string' ? payload : buildAuthenticPrompt(payload);

  // 0. JALUR UTAMA SERVERLESS (/api/ai-generate) — memakai env Vercel Production
  let serverlessError = '';
  try {
    return await callServerlessAIGenerate(promptText, payload);
  } catch (proxyErr) {
    serverlessError = proxyErr?.message || String(proxyErr);
  }

  const geminiKeysOriginal = getGeminiApiKeys();
  const openAiKeys = getOpenAIApiKeys();

  const geminiErrorLogs = [];
  const openAiErrorLogs = [];

  // 1. FALLBACK LOKAL/CLIENT GEMINI API KEYS
  if (geminiKeysOriginal.length > 0) {
    const geminiKeys = getRotatedKeyOrder(geminiKeysOriginal);
    const targetGeminiModels = await resolveGeminiModelList(geminiKeys);

    for (const modelName of targetGeminiModels) {
      for (let currentIndex = 0; currentIndex < geminiKeys.length; currentIndex++) {
        const apiKey = geminiKeys[currentIndex];
        if (!apiKey) continue;

        try {
          const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${apiKey}`;

          const response = await fetch(endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              contents: [{ parts: [{ text: promptText }] }],
              generationConfig: {
                temperature: 0.2,
                topK: 40,
                topP: 0.95,
                maxOutputTokens: 4096,
                responseMimeType: 'application/json'
              }
            })
          });

          const rawText = await response.text();
          let jsonResponse = null;

          try {
            jsonResponse = rawText ? JSON.parse(rawText) : null;
          } catch (e) {
            geminiErrorLogs.push(`Key ${currentIndex + 1} (${modelName}): Non-JSON response`);
            continue;
          }

          if (!response.ok) {
            let errorMsg = response.statusText;
            if (jsonResponse?.error?.message) errorMsg = jsonResponse.error.message;
            geminiErrorLogs.push(`Key ${currentIndex + 1} (${modelName}): HTTP ${response.status} - ${errorMsg}`);
            if (response.status === 404) {
              __cachedGeminiModelList = null;
              __cachedGeminiModelListAt = 0;
            }
            continue;
          }

          const candidate = jsonResponse?.candidates?.[0];
          const finishReason = candidate?.finishReason;

          if (finishReason === 'MAX_TOKENS') {
            geminiErrorLogs.push(`Key ${currentIndex + 1} (${modelName}): Terpotong (MAX_TOKENS), coba key/model lain`);
            continue;
          }
          if (finishReason && finishReason !== 'STOP') {
            geminiErrorLogs.push(`Key ${currentIndex + 1} (${modelName}): finishReason=${finishReason}`);
            continue;
          }

          const rawContent = candidate?.content?.parts?.[0]?.text;
          if (!rawContent) {
            geminiErrorLogs.push(`Key ${currentIndex + 1} (${modelName}): Response kosong/tidak sesuai format`);
            continue;
          }

          const parsed = parseJsonLoose(rawContent);
          if (!parsed) {
            geminiErrorLogs.push(`Key ${currentIndex + 1} (${modelName}): JSON Parse Error`);
            continue;
          }
          return normalizeReportKeys(parsed);
        } catch (e) {
          geminiErrorLogs.push(`Key ${currentIndex + 1} (${modelName}): ${e.message}`);
          continue;
        }
      }
    }
  } else {
    geminiErrorLogs.push('API Key Gemini kosong/tidak terdeteksi.');
  }

  // 2. FALLBACK LOKAL/CLIENT CHATGPT
  if (openAiKeys.length > 0) {
    for (let i = 0; i < openAiKeys.length; i++) {
      const openAiKey = openAiKeys[i];
      if (!openAiKey) continue;

      try {
        const response = await fetch('https://api.openai.com/v1/chat/completions', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${openAiKey}`
          },
          body: JSON.stringify({
            model: 'gpt-4o-mini',
            messages: [{ role: 'user', content: promptText }],
            temperature: 0.2,
            response_format: { type: 'json_object' }
          })
        });

        const rawText = await response.text();
        let jsonResponse = null;

        try {
          jsonResponse = rawText ? JSON.parse(rawText) : null;
        } catch (e) {
          openAiErrorLogs.push(`Key ${i + 1}: Parse Error`);
          continue;
        }

        if (!response.ok) {
          let errorMsg = response.statusText;
          if (jsonResponse?.error?.message) errorMsg = jsonResponse.error.message;
          openAiErrorLogs.push(`Key ${i + 1}: ${errorMsg}`);
          continue;
        }

        if (jsonResponse && jsonResponse.choices && jsonResponse.choices.length > 0) {
          const content = jsonResponse.choices[0].message.content;
          return normalizeReportKeys(JSON.parse(content));
        }
      } catch (err) {
        openAiErrorLogs.push(`Key ${i + 1}: ${err.message}`);
      }
    }
  } else {
    openAiErrorLogs.push('API Key OpenAI kosong.');
  }

  throw new Error(
    `Seluruh Engine AI Gagal.\nProxy: ${serverlessError}\nDetail Gemini: ${geminiErrorLogs.join(' | ')}\nDetail ChatGPT: ${openAiErrorLogs.join(' | ')}`
  );
}
