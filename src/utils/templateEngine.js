/**
 * File: src/utils/templateEngine.js
 * Engine Template HTML - Standard Laporan Resmi Kemensos RI
 * LOGIC: Brutal AI Slicer (Anti Halusinasi) & Smart Timezone Fix
 */

const KEMENSOS_LOGO_FALLBACK_SVG =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120" viewBox="0 0 120 120">' +
      '<circle cx="60" cy="46" r="10" fill="#0f766e"/>' +
      '<path d="M22 86c16-14 38-18 76-14-18 18-48 24-76 14z" fill="#eab308"/>' +
      '<path d="M32 64c12-22 30-34 52-40-10 16-14 32-12 46-14-4-28-4-40-6z" fill="#15803d"/>' +
      '<text x="60" y="106" text-anchor="middle" font-family="Arial, sans-serif" font-size="9" font-weight="700" fill="#000000">KEMENSOS RI</text>' +
      '</svg>'
  );

function getKemensosLogo(payload) {
  const candidates = [
    payload?.logoAdmin,
    payload?.logoBase64,
    payload?.logoKemensosBase64,
    payload?.logoUrl,
    '/assets/logo-kemensos.png',
    '/logo-kemensos.png',
    '/logo.jpg'
  ];

  for (const src of candidates) {
    if (typeof src === 'string' && src.trim()) {
      return src.trim();
    }
  }
  return KEMENSOS_LOGO_FALLBACK_SVG;
}

function escapeAttr(val) {
  return String(val ?? '').replace(/"/g, '&quot;');
}

function cleanPunctuation(str) {
  if (!str) return '';
  return String(str)
    .replace(/\.\,/g, '.').replace(/\,\./g, '.')
    .replace(/\.\./g, '.').replace(/\,\,/g, ',')
    .replace(/\s+/g, ' ').trim();
}

// FIX: SMART FILTER ANTI-HALUSINASI ANGKA & KATA LEBAY AI
function sanitizeAIContent(str) {
  if (!str) return '';
  let cleaned = str;
  // Membuang estimasi angka karangan AI yang tidak ada buktinya
  cleaned = cleaned.replace(/\b(lebih dari|kurang lebih|sekitar|mencapai)\s+\d+\b/gi, 'sejumlah');
  cleaned = cleaned.replace(/\b(puluhan|ratusan|ribuan|jutaan)\b/gi, 'sejumlah');
  cleaned = cleaned.replace(/\b(sebanyak|sebesar)\s+\d+\b/gi, 'sesuai target sasaran');
  // Menetralkan gaya bahasa AI yang terlalu hiperbola untuk birokrasi
  cleaned = cleaned.replace(/\b(sangat antusias|luar biasa|sangat masif|berbondong-bondong|dengan penuh semangat)\b/gi, 'secara optimal');
  return cleaned;
}

// FIX: PENGAMAN ZONA WAKTU (Cegah Hari/Bulan Meleset karena UTC)
function getSafeDateObj(dateStr) {
  if (!dateStr) return new Date();
  const parts = String(dateStr).split('-');
  if (parts.length === 3) {
    return new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, parseInt(parts[2], 10));
  }
  return new Date(dateStr);
}

// FIX: FORMAT TANGGAL LENGKAP HARIAN (Contoh: Kamis, 20 Agustus 2026)
function formatTanggalIndoLengkap(dateStr) {
  try {
    const d = getSafeDateObj(dateStr);
    if (isNaN(d.getTime())) return dateStr;
    const hariIndo = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
    const bulanIndo = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
    return `${hariIndo[d.getDay()]}, ${d.getDate()} ${bulanIndo[d.getMonth()]} ${d.getFullYear()}`;
  } catch (e) {
    return dateStr || '';
  }
}

function formatTanggalIndo(dateStr) {
  try {
    const d = getSafeDateObj(dateStr);
    if (isNaN(d.getTime())) return dateStr;
    const bulanIndo = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
    return `${d.getDate()} ${bulanIndo[d.getMonth()]} ${d.getFullYear()}`;
  } catch (e) {
    return dateStr || '';
  }
}

function toTitleCase(str) {
  if (!str) return '';
  return str.toLowerCase().replace(/\b\w/g, s => s.toUpperCase());
}

export function generateHtmlReport(payload = {}, aiData = {}) {
  const logoSrc = getKemensosLogo(payload);
  const logoFallbackAttr = escapeAttr(KEMENSOS_LOGO_FALLBACK_SVG);

  const rawJudul = payload.kegiatanRHK?.subLaporanHarian || payload.kegiatanRHK?.parentRhk || payload.kegiatan || 'PELAKSANAAN TUGAS HARIAN SDM PKH';
  const judulUpper = String(rawJudul).toUpperCase();
  const judulBiasa = toTitleCase(rawJudul);

  const tglReal = payload.pelaksanaan?.tanggal || payload.tanggalLaporan || new Date().toISOString().split('T')[0];
  const tglLengkap = formatTanggalIndoLengkap(tglReal);
  const tglFormatted = formatTanggalIndo(tglReal);
  const dateObj = getSafeDateObj(tglReal);

  const bulanArr = ['JANUARI', 'FEBRUARI', 'MARET', 'APRIL', 'MEI', 'JUNI', 'JULI', 'AGUSTUS', 'SEPTEMBER', 'OKTOBER', 'NOVEMBER', 'DESEMBER'];
  const bulanUpper = isNaN(dateObj.getTime()) ? 'AGUSTUS' : bulanArr[dateObj.getMonth()];
  const tahunUpper = isNaN(dateObj.getTime()) ? '2026' : String(dateObj.getFullYear());

  const namaPetugas = payload.petugas?.nama || payload.namaPetugas || 'Petugas PKH';
  const nipPetugas = payload.petugas?.nip || payload.nip || '-';

  // LOCK LOKASI: Wajib ambil murni 100% dari form input tanpa tebakan AI
  const lokasiAsli = cleanPunctuation(payload.lokasi || 'Lokasi Kegiatan');

  // ALGORITMA PEMBERSIH JABATAN SUPER AGRESIF
  let rawJabatan = String(payload.petugas?.jabatanASN || payload.jabatan || 'Penata Layanan Operasional');
  const kurungMatch = rawJabatan.match(/\(([^)]+)\)/);
  if (kurungMatch) {
    rawJabatan = kurungMatch[1];
  } else {
    rawJabatan = rawJabatan.replace(/(KATIM|KABKOT|PROV|NON-ASN|NON ASN|KORKAB|KORPROV|PENDAMPING SOSIAL|PKH)/ig, '').trim();
  }
  if (!rawJabatan || rawJabatan.length < 3) rawJabatan = 'Penata Layanan Operasional';
  const jabatanASN = toTitleCase(rawJabatan);
  const kabLoc = payload.petugas?.kabupaten || payload.kabupaten || 'Kabupaten Tapin';

  // ==========================================
  // BYPASS ANTI-HALUSINASI 1: RUANG LINGKUP
  // ==========================================
  const ruangLingkupMurni = `Ruang lingkup kegiatan meliputi pelaksanaan penugasan terkait ${judulBiasa} serta observasi, pendampingan, dan tindak lanjut di ${lokasiAsli}.`;

  // ==========================================
  // BYPASS ANTI-HALUSINASI 2: PELAKSANAAN (SMART SLICER & ANCHORING)
  // ==========================================
  let pelaksanaanAI = cleanPunctuation(sanitizeAIContent(aiData.pelaksanaan || aiData.Pelaksanaan || ''));

  // BRUTAL SLICER: Membuang kalimat template AI agar bisa kita buatkan struktur baku yang paten
  pelaksanaanAI = pelaksanaanAI.replace(/^(Kegiatan ini )?(dilaksanakan|berlangsung) pada hari[^.]+\.\s*/i, '');
  pelaksanaanAI = pelaksanaanAI.replace(/^(Kegiatan dilaksanakan)[^.]+\.\s*/i, '');
  pelaksanaanAI = pelaksanaanAI.replace(/^(Petugas pelaksana)[^.]+\.\s*/i, '');
  pelaksanaanAI = pelaksanaanAI.replace(/^(Pada hari)[^.]+\.\s*/i, '');

  // MENGGABUNGKAN FAKTA ABSOLUT DENGAN HASIL EDITAN AI
  let pelaksanaanFinal = `Kegiatan ${judulBiasa} dilaksanakan pada hari ${tglLengkap}, bertempat di ${lokasiAsli}. Petugas pelaksana ${namaPetugas} selaku ${jabatanASN} melaksanakan kegiatan ini berdasarkan instrumen dan pedoman dari Kementerian Sosial RI. `;

  const actionRegex = /^(mengikuti|melaksanakan|menghadiri|melakukan|mengadakan|memimpin|memberikan|menyampaikan|menindaklanjuti|mendampingi|mengedukasi|memfasilitasi|menyelenggarakan|meninjau|memantau|mengevaluasi)/i;
  if (actionRegex.test(pelaksanaanAI)) {
    pelaksanaanAI = pelaksanaanAI.charAt(0).toLowerCase() + pelaksanaanAI.slice(1);
    pelaksanaanFinal += pelaksanaanAI;
  } else {
    pelaksanaanFinal += pelaksanaanAI;
  }

  // Sisa variabel narasi yang juga di-filter
  const gambaranUmum = cleanPunctuation(sanitizeAIContent(aiData.Gambaran_umum || aiData.gambaran_umum));
  const maksud = cleanPunctuation(sanitizeAIContent(aiData.Maksud_Kegiatan || aiData.maksud_kegiatan));
  const tujuan = cleanPunctuation(sanitizeAIContent(aiData.Tujuan_Kegiatan || aiData.tujuan_kegiatan));
  const kesimpulan = cleanPunctuation(sanitizeAIContent(aiData.Kesmpulan || aiData.Kesimpulan || aiData.kesimpulan));
  const saran = cleanPunctuation(sanitizeAIContent(aiData.Saran || aiData.saran));
  const penutup = cleanPunctuation(sanitizeAIContent(aiData.Penutup || aiData.penutup));

  const dasarList = (Array.isArray(aiData.Dasar_Hukum) && aiData.Dasar_Hukum.length > 0 ? aiData.Dasar_Hukum : [
    'Berdasarkan penugasan rutin SDM PKH Kemensos RI',
    'Undang-Undang Nomor 13 Tahun 2011 tentang Penanganan Fakir Miskin',
    'Peraturan Menteri Sosial RI Nomor 1 Tahun 2018 tentang Program Keluarga Harapan'
  ]).map((item, index) => `
    <div style="display: flex; text-align: justify; margin-bottom: 4px; line-height: 1.5; color: #000000;">
      <span style="width: 25px; flex-shrink: 0; color: #000000;">${index + 1}.</span>
      <span style="color: #000000;">${cleanPunctuation(item)}</span>
    </div>
  `).join('');

  const hasilList = (Array.isArray(aiData.Hasil_Kegiatan) && aiData.Hasil_Kegiatan.length > 0 ? aiData.Hasil_Kegiatan : [
    'Pelaksanaan kegiatan berjalan lancar dan sesuai standar operasional yang ditetapkan.'
  ]).map((item, index) => `
    <div style="display: flex; text-align: justify; margin-bottom: 4px; line-height: 1.5; color: #000000;">
      <span style="width: 25px; flex-shrink: 0; color: #000000;">${index + 1}.</span>
      <span style="color: #000000;">${cleanPunctuation(sanitizeAIContent(item))}</span>
    </div>
  `).join('');

  let fotoHtml = '';
  const fotos = payload.koleksiFoto || [];
  if (fotos.length > 0) {
    fotoHtml = `<div style="page-break-before: always; clear: both; padding-top: 20px; text-align: center; background-color: #ffffff;">
      <h3 style="font-family: 'Times New Roman', serif; font-size: 11pt; font-weight: bold; margin-bottom: 15px; color: #000000;">FOTO DOKUMENTASI KEGIATAN LAPANGAN</h3>
      <div style="display: flex; flex-wrap: wrap; justify-content: center; gap: 12px;">`;
    fotos.forEach((foto, i) => {
      fotoHtml += `<div style="margin-bottom: 10px; text-align: center;">
        <img src="${escapeAttr(foto)}" style="max-width: 440px; max-height: 230px; border: 1px solid #ccc; border-radius: 4px; object-fit: cover; display: inline-block;" />
        <p style="font-family: 'Times New Roman', serif; font-size: 9pt; margin-top: 3px; color: #000000;">Dokumentasi Lapangan ${i + 1}</p>
      </div>`;
    });
    fotoHtml += `</div></div>`;
  }

  let lampiranHtml = '';
  const lampirans = payload.lampiranPendukung || [];
  if (lampirans.length > 0) {
    lampirans.forEach((lamp, i) => {
      lampiranHtml += `<div style="page-break-before: always; clear: both; padding-top: 20px; text-align: center; background-color: #ffffff;">
        <h3 style="font-family: 'Times New Roman', serif; font-size: 11pt; font-weight: bold; margin-bottom: 15px; color: #000000;">LAMPIRAN DOKUMEN PENDUKUNG ${lampirans.length > 1 ? i + 1 : ''}</h3>
        <img src="${escapeAttr(lamp)}" style="max-width: 480px; max-height: 720px; border: 1px solid #ddd; object-fit: contain; display: inline-block;" />
      </div>`;
    });
  }

  const ttdSrc = payload.petugas?.ttdBase64 || payload.ttdBase64 || '';

  return `
  <div style="background-color: #ffffff; color: #000000; font-family: 'Bookman Old Style', 'Times New Roman', serif; font-size: 11pt; line-height: 1.5; width: 100%; margin: 0; padding: 0;">
    <table style="width: 100%; border-collapse: collapse; margin-bottom: 5px; background-color: #ffffff;">
      <tr>
        <td style="width: 15%; text-align: center; vertical-align: middle; padding-right: 15px;">
          <img
            src="${escapeAttr(logoSrc)}"
            crossorigin="anonymous"
            onerror="if(this.dataset.fb!=='1'){this.dataset.fb='1';this.src='${logoFallbackAttr}';}"
            style="width: 85px; height: 85px; max-width: 85px; min-width: 85px; object-fit: contain; display: block; margin: 0 auto;"
            alt="Logo"
          />
        </td>
        <td style="width: 85%; text-align: center; vertical-align: middle;">
          <div style="font-family: Arial, Helvetica, sans-serif; font-size: 11pt; font-weight: bold; margin: 0 0 2px 0; color: #000000; text-transform: uppercase;">KEMENTERIAN SOSIAL REPUBLIK INDONESIA</div>
          <div style="font-family: Arial, Helvetica, sans-serif; font-size: 11.5pt; font-weight: bold; margin: 0 0 2px 0; color: #000000; text-transform: uppercase;">DIREKTORAT JENDERAL PERLINDUNGAN DAN JAMINAN SOSIAL</div>
          <div style="font-family: Arial, Helvetica, sans-serif; font-size: 11.5pt; font-weight: bold; margin: 0 0 2px 0; color: #000000; text-transform: uppercase;">DIREKTORAT PERLINDUNGAN SOSIAL NON KEBENCANAAN</div>
          <div style="font-family: Arial, Helvetica, sans-serif; font-size: 8.5pt; margin: 3px 0 0 0; color: #000000;">Jl. Salemba Raya No. 28 Jakarta Pusat Tlp (021)22804288 http://kemensos.go.id/</div>
        </td>
      </tr>
    </table>

    <div style="border-top: 3px solid #000000; margin-top: 8px; padding-top: 1px; background-color: #ffffff;"></div>
    <div style="border-top: 1px solid #000000; margin-bottom: 22px; background-color: #ffffff;"></div>

    <div style="text-align: center; font-weight: bold; margin-bottom: 22px; line-height: 1.4; text-transform: uppercase; font-size: 14pt; color: #000000;">
      LAPORAN<br>TENTANG<br>${judulUpper}<br>${bulanUpper} ${tahunUpper}
    </div>

    <div style="font-weight: bold; margin-top: 14px; margin-bottom: 4px; color: #000000;">A. Pendahuluan</div>
    <div style="font-weight: bold; margin-left: 24px; margin-top: 10px; margin-bottom: 2px; color: #000000;">1. Gambaran Umum</div>
    <div style="margin-left: 48px;"><p style="text-align: justify; text-indent: 28px; margin: 0 0 8px 0; line-height: 1.5; color: #000000;">${gambaranUmum}</p></div>

    <div style="font-weight: bold; margin-left: 24px; margin-top: 10px; margin-bottom: 2px; color: #000000;">2. Maksud dan Tujuan</div>
    <div style="margin-left: 48px;">
      <p style="text-align: justify; text-indent: 28px; margin: 0 0 8px 0; line-height: 1.5; color: #000000;">${maksud}</p>
      <p style="text-align: justify; text-indent: 28px; margin: 0 0 8px 0; line-height: 1.5; color: #000000;">${tujuan}</p>
    </div>

    <div style="font-weight: bold; margin-left: 24px; margin-top: 10px; margin-bottom: 2px; color: #000000;">3. Ruang Lingkup</div>
    <div style="margin-left: 48px;"><p style="text-align: justify; text-indent: 28px; margin: 0 0 8px 0; line-height: 1.5; color: #000000;">${ruangLingkupMurni}</p></div>

    <div style="font-weight: bold; margin-left: 24px; margin-top: 10px; margin-bottom: 2px; color: #000000;">4. Dasar</div>
    <div style="margin-left: 48px;">
      <p style="text-align: justify; margin: 0 0 8px 0; line-height: 1.5; color: #000000;">Adapun yang menjadi dasar pada kegiatan ini adalah sebagai berikut:</p>
      <div style="margin-bottom: 10px;">${dasarList}</div>
    </div>

    <div style="font-weight: bold; margin-top: 14px; margin-bottom: 4px; color: #000000;">B. Kegiatan yang dilaksanakan</div>
    <div style="margin-left: 48px;"><p style="text-align: justify; text-indent: 28px; margin: 0 0 8px 0; line-height: 1.5; color: #000000;">${pelaksanaanFinal}</p></div>

    <div style="font-weight: bold; margin-top: 14px; margin-bottom: 4px; color: #000000;">C. Hasil yang dicapai</div>
    <div style="margin-left: 48px;">
      <p style="text-align: justify; margin: 0 0 8px 0; line-height: 1.5; color: #000000;">Adapun hasil yang dicapai pada kegiatan ini adalah sebagai berikut:</p>
      <div style="margin-bottom: 10px;">${hasilList}</div>
    </div>

    <div style="font-weight: bold; margin-top: 14px; margin-bottom: 4px; color: #000000;">D. Kesimpulan dan Saran</div>
    <div style="margin-left: 48px;">
      <p style="text-align: justify; text-indent: 28px; margin: 0 0 8px 0; line-height: 1.5; color: #000000;">${kesimpulan}</p>
      <p style="text-align: justify; margin: 0 0 8px 0; line-height: 1.5; color: #000000;">Adapun yang dapat kami sarankan sebagai berikut:</p>
      <p style="text-align: justify; text-indent: 28px; margin: 0 0 8px 0; line-height: 1.5; color: #000000;">${saran}</p>
    </div>

    <div style="page-break-inside: avoid; break-inside: avoid; background-color: #ffffff;">
      <div style="font-weight: bold; margin-top: 14px; margin-bottom: 4px; color: #000000;">E. Penutup</div>
      <div style="margin-left: 48px;">
        <p style="text-align: justify; text-indent: 28px; margin: 0 0 8px 0; line-height: 1.5; color: #000000;">${penutup}</p>
      </div>

      <table style="width: 100%; margin-top: 25px; border-collapse: collapse; background-color: #ffffff;">
        <tr>
          <td style="width: 55%;"></td>
          <td style="width: 45%; text-align: left; line-height: 1.4; font-size: 10.5pt; color: #000000; vertical-align: top;">
            Dibuat di ${kabLoc}<br>
            Pada Tanggal ${tglFormatted}<br>
            <b style="font-weight: bold;">${jabatanASN}</b><br>
            ${ttdSrc ? `<img src="${escapeAttr(ttdSrc)}" style="height: 75px; width: auto; max-width: 200px; display: block; margin: 4px 0; object-fit: contain;" />` : '<div style="height: 75px; margin: 4px 0;"></div>'}
            <b style="font-weight: bold; text-decoration: underline;">${namaPetugas}</b><br>
            <span style="display: block; padding-bottom: 25px;">NIP. ${nipPetugas}</span>
          </td>
        </tr>
      </table>
    </div>

    <div style="height: 30px; width: 100%; background-color: #ffffff; clear: both;"></div>

    ${fotoHtml}
    ${lampiranHtml}
  </div>
  `;
}