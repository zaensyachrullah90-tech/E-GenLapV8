/**
 * File: src/utils/pdfEngine.js
 * Core Generator - Direct Download html2pdf
 * THEME: 3D Midnight Blue Glassmorphism & Database Token Deductor Callback
 * UPGRADE: Smart Brutal Slicer (Anti-Date Halusinasi), Dynamic Dasar Hukum,
 *          Role-Aware Leader vs Pendamping Sosial, & Date Repair Engine
 */

import html2pdf from 'html2pdf.js';
import { callGeminiAI } from '../services/aiService';
import { db } from '../config/firebase';
import { ref, get } from 'firebase/database';

const show3DNotification = (type, title, message) => {
  const existing = document.getElementById('notif-3d-monster');
  if (existing) existing.remove();

  const isSuccess = type === 'success';
  const bgGradient = isSuccess
    ? 'linear-gradient(145deg, #0f172a, #020617)'
    : 'linear-gradient(145deg, #450a0a, #2e0202)';
  const glowShadow = isSuccess ? 'rgba(56, 189, 248, 0.4)' : 'rgba(239, 68, 68, 0.4)';
  const borderEdge = isSuccess ? '1px solid rgba(56, 189, 248, 0.3)' : '1px solid rgba(239, 68, 68, 0.3)';
  const icon = isSuccess ? '🚀' : '⚠️';

  const notif = document.createElement('div');
  notif.id = 'notif-3d-monster';
  notif.style.cssText = `
    position: fixed; top: 50%; left: 50%; transform: translate(-50%, -50%) scale(0.7);
    background: ${bgGradient}; padding: 30px 25px; border-radius: 20px; z-index: 999999;
    text-align: center; color: white; opacity: 0;
    transition: all 0.4s cubic-bezier(0.175, 0.885, 0.32, 1.275);
    box-shadow: 0 25px 50px rgba(0,0,0,0.9), inset 0 2px 2px rgba(255,255,255,0.1), 0 0 35px ${glowShadow};
    border: ${borderEdge}; backdrop-filter: blur(16px); -webkit-backdrop-filter: blur(16px);
    width: 85%; max-width: 340px; font-family: 'Inter', sans-serif;
  `;

  notif.innerHTML = `
    <div style="font-size: 55px; margin-bottom: 12px; filter: drop-shadow(0 0 15px ${glowShadow});">${icon}</div>
    <h2 style="margin: 0 0 10px 0; font-size: 21px; font-weight: 900; letter-spacing: 1px; color: #f8fafc;">${title}</h2>
    <p style="margin: 0; font-size: 13.5px; color: #94a3b8; line-height: 1.6; font-weight: 500;">${message}</p>
    <button onclick="this.parentElement.remove()"
      style="margin-top: 25px; background: rgba(56, 189, 248, 0.15); border: 1px solid rgba(56, 189, 248, 0.4); color: #38bdf8; padding: 10px 35px; border-radius: 12px; cursor: pointer; font-weight: bold; transition: all 0.2s; box-shadow: 0 4px 10px rgba(0,0,0,0.5);">
      TUTUP
    </button>
  `;
  document.body.appendChild(notif);

  setTimeout(() => {
    notif.style.transform = 'translate(-50%, -50%) scale(1)';
    notif.style.opacity = '1';
  }, 10);

  if (isSuccess) {
    setTimeout(() => {
      if (document.body.contains(notif)) {
        notif.style.opacity = '0';
        notif.style.transform = 'translate(-50%, -50%) scale(0.8)';
        setTimeout(() => notif.remove(), 400);
      }
    }, 10000);
  }
};

function resolveLeaderContext(payload = {}) {
  const jabatanRaw = String(
    payload.petugas?.jabatanASN || payload.jabatan || payload.role || ''
  ).toLowerCase();

  const kegiatanText = String(
    payload.kegiatanRHK?.subLaporanHarian ||
      payload.kegiatan ||
      payload.laporanHarian ||
      payload.rhk ||
      ''
  ).toLowerCase();

  const isKetuaTimWilayah =
    /(ketua\s*tim|katim|korkab|korprov|koordinator).*(kab|kota|prov|kabkot|wilayah)?/i.test(jabatanRaw) ||
    (/\b(kabupaten|kota|provinsi)\b/i.test(jabatanRaw) && /ketua|tim|koordinator/i.test(jabatanRaw));

  const isTugasKepemimpinan =
    /(supervisi|monev|monitoring|evaluasi\s*(kinerja|tim|sdm)|koordinasi|pembinaan|arahan|fasilitasi\s*tim|pengendalian|ketua\s*tim|pimpinan)/i.test(
      kegiatanText
    );

  const isLeaderMode = Boolean(isKetuaTimWilayah && isTugasKepemimpinan);

  return {
    isKetuaTimWilayah,
    isTugasKepemimpinan,
    isLeaderMode,
    modeLabel: isLeaderMode ? 'PEMIMPIN / KETUA TIM' : 'PENDAMPING SOSIAL / PELAKSANA'
  };
}

function getSafeDateObj(dateStr) {
  if (!dateStr) return new Date();
  const parts = String(dateStr).split('-');
  if (parts.length === 3) {
    return new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, parseInt(parts[2], 10));
  }
  return new Date(dateStr);
}

function formatTanggalIndoLengkap(dateStr) {
  try {
    const d = getSafeDateObj(dateStr);
    if (isNaN(d.getTime())) return dateStr;
    const hariIndo = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
    const bulanIndo = [
      'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
      'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
    ];
    return `${hariIndo[d.getDay()]}, ${d.getDate()} ${bulanIndo[d.getMonth()]} ${d.getFullYear()}`;
  } catch {
    return dateStr || '';
  }
}

function formatTanggalIndo(dateStr) {
  try {
    const d = getSafeDateObj(dateStr);
    if (isNaN(d.getTime())) return dateStr;
    const bulanIndo = [
      'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
      'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
    ];
    return `${d.getDate()} ${bulanIndo[d.getMonth()]} ${d.getFullYear()}`;
  } catch {
    return dateStr || '';
  }
}

function repairDatesInText(text, validDateStr) {
  if (!text) return '';
  const d = getSafeDateObj(validDateStr);
  const validHari = isNaN(d.getTime())
    ? ''
    : ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'][d.getDay()];

  let out = String(text);
  out = out.replace(/\b(20\d{2})-(\d{2})-(\d{2})\b/g, (_, y, m, day) =>
    formatTanggalIndo(`${y}-${m}-${day}`)
  );

  if (validHari) {
    const hariRegex = /\bhari\s+(Senin|Selasa|Rabu|Kamis|Jumat|Sabtu|Minggu)\b/gi;
    out = out.replace(hariRegex, (match, hariDiTeks) => {
      if (hariDiTeks.toLowerCase() !== validHari.toLowerCase()) {
        return `hari ${validHari}`;
      }
      return match;
    });
  }

  return out;
}

function cleanPunctuation(str) {
  if (!str) return '';
  return String(str)
    .replace(/\.\,/g, '.')
    .replace(/\,\./g, '.')
    .replace(/\.\./g, '.')
    .replace(/\,\,/g, ',')
    .replace(/\s+/g, ' ')
    .replace(/\*\*/g, '')
    .trim();
}

function escapeAttr(val) {
  return String(val ?? '').replace(/"/g, '&quot;');
}

function buildGroundedAIPayload(payload = {}) {
  const tglReal =
    payload.pelaksanaan?.tanggal ||
    payload.tanggalLaporan ||
    new Date().toISOString().split('T')[0];

  const leaderCtx = resolveLeaderContext(payload);
  const rhkInfo = payload.kegiatanRHK?.rhk || payload.rhk || '';
  const subKegiatan =
    payload.kegiatanRHK?.subLaporanHarian || payload.kegiatan || '';
  const lokasi = cleanPunctuation(payload.lokasi || '');

  const faktaForm = {
    tanggal: tglReal,
    tanggalLengkap: formatTanggalIndoLengkap(tglReal),
    lokasi,
    rhk: rhkInfo,
    laporanHarian: subKegiatan,
    catatanLapangan: payload.catatan || payload.uraian || payload.keterangan || '',
    sasaran: payload.sasaran || payload.target || '',
    suratTugas: Array.isArray(payload.suratTugasList) ? payload.suratTugasList : [],
    jumlahFoto: (payload.koleksiFoto || []).length,
    jumlahLampiran: (payload.lampiranPendukung || []).length
  };

  const instruksiGaya = leaderCtx.isLeaderMode
    ? 'Gunakan sudut pandang Ketua Tim / Pemimpin (arahan, supervisi, pengendalian mutu, koordinasi lintas pelaksana) secara wajar dan proporsional.'
    : 'Gunakan sudut pandang Pendamping Sosial / pelaksana lapangan (pendampingan, fasilitasi, pencatatan, pelaporan) secara setara dan natural.';

  return {
    ...payload,
    _grounding: {
      faktaForm,
      peran: leaderCtx,
      aturanNarasi: [
        'Patokan utama adalah data form; dilarang menambah angka, capaian, peserta, atau klaim yang tidak ada di form.',
        'Bahasa Indonesia alami, lugas, tidak berlebihan/hiperbola, dan selaras dengan kebijakan/informasi resmi Kemensos RI serta RHK & laporan harian yang dipilih.',
        `Gunakan hari dan tanggal yang valid sesuai kalender: ${formatTanggalIndoLengkap(tglReal)}.`,
        instruksiGaya
      ]
    }
  };
}

function parseAiResponseToObject(rawText, fallbackPayload = {}) {
  const subLaporan =
    fallbackPayload.kegiatanRHK?.subLaporanHarian || fallbackPayload.kegiatan || 'Pelaksanaan Tugas';
  const lokasi = fallbackPayload.lokasi || 'Wilayah Tugas';
  const hasilUmum = fallbackPayload.dynamicData?.hasilKegiatan || '';

  const fallbackObj = {
    Gambaran_umum: `Kegiatan ${subLaporan} dilaksanakan di ${lokasi} sebagai bagian dari tugas kedinasan.`,
    Maksud_Kegiatan: `Memberikan informasi resmi terkait pelaksanaan ${subLaporan} di ${lokasi}.`,
    Tujuan_Kegiatan: `Mendokumentasikan proses dan hasil ${subLaporan} secara tertib dan akuntabel.`,
    Ruang_Lingkup: `Pelaksanaan ${subLaporan} di ${lokasi} beserta dokumen pendukung terkait.`,
    Dasar_Hukum: [
      'Surat Tugas / Penugasan Kedinasan terkait',
      'UU No. 11 Tahun 2009 tentang Kesejahteraan Sosial',
      'UU No. 13 Tahun 2011 tentang Penanganan Fakir Miskin',
      'Peraturan Menteri Sosial RI yang relevan dengan Program Keluarga Harapan'
    ],
    pelaksanaan: hasilUmum || `Pelaksanaan ${subLaporan} berjalan sesuai rencana di ${lokasi}.`,
    Hasil_Kegiatan: hasilUmum
      ? [hasilUmum]
      : [`Pelaksanaan ${subLaporan} di ${lokasi} telah tercatat pada laporan.`],
    Kesmpulan: `Kegiatan ${subLaporan} di ${lokasi} telah dilaksanakan sesuai ketentuan.`,
    Saran: 'Melanjutkan pemantauan dan pengarsipan dokumen secara berkala.',
    Penutup: 'Demikian laporan ini disampaikan untuk dipergunakan sebagaimana mestinya.'
  };

  if (!rawText) return fallbackObj;
  if (typeof rawText === 'object') {
    return { ...fallbackObj, ...rawText };
  }

  const cleaned = String(rawText)
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();

  try {
    const parsed = JSON.parse(cleaned);
    if (parsed && typeof parsed === 'object') {
      return { ...fallbackObj, ...parsed };
    }
  } catch {
    const jsonMatch = cleaned.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      try {
        const parsed = JSON.parse(jsonMatch[0]);
        if (parsed && typeof parsed === 'object') {
          return { ...fallbackObj, ...parsed };
        }
      } catch {
        // Fallback ke narasi teks biasa
      }
    }
  }

  return {
    ...fallbackObj,
    pelaksanaan: cleaned,
    Hasil_Kegiatan: [cleaned]
  };
}

async function resolveAIDataForReport(groundedPayload) {
  const subLaporan =
    groundedPayload.kegiatanRHK?.subLaporanHarian || groundedPayload.kegiatan || 'Pelaksanaan Tugas';
  const lokasi = groundedPayload.lokasi || 'Wilayah Tugas';
  const frontendInstructions = groundedPayload.dynamicData?.catatanUmum || '';

  const prompt = `Anda adalah Tenaga Ahli Editor Birokrasi Kementerian Sosial RI.
TOTAL PANJANG TEKS HARUS BERKISAR ANTARA 550 SAMPAI 650 KATA.

${frontendInstructions}

ATURAN STRUKTUR DASAR HUKUM:
1. Poin 1: Dasar Surat Tugas (Ambil dari input jika ada).
2. Poin 2: UU No. 11 Tahun 2009 tentang Kesejahteraan Sosial.
3. Poin 3: UU No. 13 Tahun 2011 tentang Penanganan Fakir Miskin.
4. Poin 4: Peraturan Menteri Sosial (Permensos) yang sangat relevan dengan Laporan Harian "${subLaporan}".

ATURAN STRUKTUR JSON:
Seluruh isi JSON WAJIB membahas Laporan Harian: "${subLaporan}" di Lokasi: "${lokasi}". Jangan melenceng.
Kembalikan JSON murni tanpa markdown:
{
  "Gambaran_umum": "...",
  "Maksud_Kegiatan": "...",
  "Tujuan_Kegiatan": "...",
  "Ruang_Lingkup": "...",
  "Dasar_Hukum": ["Poin 1", "Poin 2", "Poin 3", "Poin 4"],
  "pelaksanaan": "...",
  "Hasil_Kegiatan": ["Poin 1...", "Poin 2..."],
  "Kesmpulan": "...",
  "Saran": "...",
  "Penutup": "..."
}

Data Input Laporan dari Sistem: ${JSON.stringify(groundedPayload._grounding || groundedPayload)}`;

  let serverError = null;

  try {
    const res = await fetch('/api/ai-generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        prompt,
        systemInstruction:
          'Anda adalah editor birokrasi Kementerian Sosial RI. Kembalikan JSON valid tanpa markdown.',
        model: 'gemini-2.5-flash'
      })
    });

    const data = await res.json().catch(() => null);
    if (res.ok && data?.ok && data?.text) {
      return parseAiResponseToObject(data.text, groundedPayload);
    }
    serverError = new Error(data?.error || `Endpoint /api/ai-generate gagal (${res.status})`);
  } catch (err) {
    serverError = err;
  }

  // Fallback ke aiService jika endpoint serverless belum aktif/terjangkau
  try {
    const fallbackRes = await callGeminiAI(groundedPayload);
    return parseAiResponseToObject(fallbackRes, groundedPayload);
  } catch (clientErr) {
    throw new Error(
      serverError?.message ||
        clientErr?.message ||
        'Gagal memperoleh respons AI dari server maupun klien.'
    );
  }
}

async function resolveLogoToDataUrl(payload = {}) {
  const candidates = [
    payload?.logoKemensosBase64,
    payload?.logoBase64,
    payload?.logoAdmin,
    payload?.logoUrl,
    '/logo-kemensos.png',
    '/LOGO_KEMENSOS.png',
    '/assets/logo-kemensos.png',
    '/logo.jpg'
  ].filter((v) => typeof v === 'string' && v.trim());

  for (const src of candidates) {
    const trimmed = src.trim();
    if (trimmed.startsWith('data:image/')) {
      return trimmed;
    }
    try {
      const url = `${trimmed}${trimmed.includes('?') ? '&' : '?'}v=2027`;
      const res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) continue;
      const contentType = res.headers.get('content-type') || '';
      if (contentType.includes('text/html')) continue;
      const blob = await res.blob();
      if (!blob || blob.size === 0) continue;
      const dataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = reject;
        reader.readAsDataURL(blob);
      });
      if (typeof dataUrl === 'string' && dataUrl.startsWith('data:image/')) {
        return dataUrl;
      }
    } catch {
      // Lanjut ke kandidat berikutnya
    }
  }

  return '';
}

function preloadImageSafe(src) {
  return new Promise((res) => {
    if (!src) return res();
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const done = () => res();
    img.onload = () => {
      if (typeof img.decode === 'function') {
        img.decode().then(done).catch(done);
      } else {
        done();
      }
    };
    img.onerror = done;
    img.src = src;
    setTimeout(done, 2500);
  });
}

export const generateAndDownloadPDF = async (
  payload,
  aiData,
  customFileName = null,
  onProgress = null
) => {
  try {
    if (typeof window === 'undefined') return;

    onProgress?.({ progress: 72, stepLabel: 'Menelusuri nomor RHK & menyiapkan aset logo...' });

    let noRhk = payload.kegiatanRHK?.noRhk || payload.noRhk || '';
    const namaKegiatanAsli = String(payload.kegiatanRHK?.subLaporanHarian || payload.kegiatan || '').trim();
    const jabatanPegawai = String(payload.petugas?.jabatanASN || payload.jabatan || '').trim();

    if (!noRhk || noRhk === 'X') {
      try {
        const snapshot = await get(ref(db, 'master_rhk'));
        if (snapshot.exists()) {
          const dataDB = snapshot.val();
          for (const key in dataDB) {
            const item = dataDB[key];
            const dbKegiatan = String(item.laporanHarian || item.rhk || '').trim();
            const dbJabatan = String(item.jabatan || item.role || '').trim();

            if (dbKegiatan.toLowerCase() === namaKegiatanAsli.toLowerCase()) {
              if (
                dbJabatan.toLowerCase() === 'semua jabatan' ||
                jabatanPegawai.toLowerCase().includes(dbJabatan.toLowerCase())
              ) {
                noRhk = item.noRhk;
                break;
              }
              noRhk = item.noRhk;
            }
          }
        }
      } catch (err) {
        console.warn('Gagal melacak No RHK dari Firebase:', err);
      }
    }

    if (!noRhk || noRhk === 'X') noRhk = '1';
    const teksRHK = `RHK ${noRhk}`;

    const namaKegiatanBersih = namaKegiatanAsli
      .replace(/[\\/:*?"<>|]/g, '')
      .replace(/-/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    const tglAsli = payload.pelaksanaan?.tanggal || payload.tanggalLaporan || new Date().toISOString().split('T')[0];
    let tglFormat = tglAsli;
    const parts = tglAsli.split('-');
    if (parts.length === 3) {
      tglFormat = `${parts[2]}-${parts[1]}-${parts[0]}`;
    }

    const fileName = customFileName || `${teksRHK} - ${namaKegiatanBersih} - ${tglFormat}.pdf`;

    const resolvedLogo = await resolveLogoToDataUrl(payload);
    const renderPayload = {
      ...payload,
      logoAdmin: resolvedLogo,
      logoBase64: resolvedLogo,
      logoKemensosBase64: resolvedLogo
    };

    const imagesToPreload = [
      resolvedLogo,
      payload.petugas?.ttdBase64 || payload.ttdBase64,
      ...(payload.koleksiFoto || []),
      ...(payload.lampiranPendukung || [])
    ].filter(Boolean);

    await Promise.all(imagesToPreload.map((src) => preloadImageSafe(src)));

    onProgress?.({ progress: 84, stepLabel: 'Merender halaman PDF & logo Kemensos...' });

    const htmlString = generateHtmlReport(renderPayload, aiData);

    const host = document.createElement('div');
    host.style.cssText =
      'position:fixed;left:-10000px;top:0;width:720px;background:#ffffff;z-index:-1;';
    host.innerHTML = htmlString;
    document.body.appendChild(host);

    const imgs = Array.from(host.querySelectorAll('img'));
    await Promise.all(
      imgs.map((img) =>
        img.complete
          ? typeof img.decode === 'function'
            ? img.decode().catch(() => {})
            : Promise.resolve()
          : new Promise((r) => {
              img.onload = r;
              img.onerror = r;
              setTimeout(r, 2000);
            })
      )
    );

    const opt = {
      margin: [20, 20, 20, 25],
      filename: fileName,
      image: { type: 'jpeg', quality: 1.0 },
      html2canvas: { scale: 2, useCORS: true, allowTaint: true, backgroundColor: '#ffffff' },
      jsPDF: { unit: 'mm', format: [215, 330], orientation: 'portrait' },
      pagebreak: { mode: ['css', 'legacy'] }
    };

    try {
      await html2pdf().set(opt).from(host.firstElementChild || host).save();
    } finally {
      host.remove();
    }

    onProgress?.({ progress: 94, stepLabel: 'Dokumen PDF siap, menyimpan riwayat...' });
  } catch (error) {
    console.error('Gagal PDF:', error);
    throw error;
  }
};

export const executeFullGeneratePDF = async (
  payload,
  updateTokenDatabaseFunction = null,
  onProgress = null
) => {
  try {
    let userToken = parseInt(payload?.currentUser?.data?.token || payload?.token || 0, 10);
    if (payload?.currentUserRole === 'admin') userToken = 999;

    if (payload?.currentUserRole !== 'admin' && userToken <= 0) {
      show3DNotification(
        'error',
        'TOKEN HABIS!',
        'Token AI Anda Tidak Cukup atau Habis. Silakan top-up token terlebih dahulu.'
      );
      return { status: 'error', message: 'Token tidak cukup' };
    }

    onProgress?.({ progress: 42, stepLabel: 'Menyusun narasi & analisis AI Kemensos...' });

    const groundedPayload = buildGroundedAIPayload(payload);
    const aiData = await resolveAIDataForReport(groundedPayload);

    await generateAndDownloadPDF(groundedPayload, aiData, null, onProgress);

    if (typeof updateTokenDatabaseFunction === 'function') {
      onProgress?.({ progress: 97, stepLabel: 'Menyimpan riwayat ke database...' });
      await updateTokenDatabaseFunction();
    }

    onProgress?.({ progress: 100, stepLabel: 'Laporan PDF selesai diunduh' });
    return { status: 'success', aiData };
  } catch (err) {
    console.error('Gagal:', err);
    show3DNotification('error', 'GAGAL SISTEM!', 'Terjadi kesalahan: ' + err.message);
    throw err;
  }
};

function getKemensosLogo(payload) {
  const candidates = [
    payload?.logoKemensosBase64,
    payload?.logoBase64,
    payload?.logoAdmin,
    payload?.logoUrl,
    '/logo-kemensos.png',
    '/LOGO_KEMENSOS.png',
    '/assets/logo-kemensos.png',
    '/logo.jpg'
  ];
  for (const src of candidates) {
    if (typeof src === 'string' && src.trim()) return src.trim();
  }
  return '';
}

function sanitizeAIContent(str) {
  if (!str) return '';
  let cleaned = str;
  cleaned = cleaned.replace(/\b(lebih dari|kurang lebih|sekitar|mencapai)\s+\d+\b/gi, 'sejumlah');
  cleaned = cleaned.replace(/\b(puluhan|ratusan|ribuan|jutaan)\b/gi, 'sejumlah');
  cleaned = cleaned.replace(/\b(sebanyak|sebesar)\s+\d+\b/gi, 'sesuai target sasaran');
  cleaned = cleaned.replace(
    /\b(sangat antusias|luar biasa|sangat masif|berbondong-bondong|dengan penuh semangat)\b/gi,
    'secara optimal'
  );
  return cleaned;
}

function toTitleCase(str) {
  if (!str) return '';
  return str.toLowerCase().replace(/\b\w/g, (s) => s.toUpperCase());
}

export function generateHtmlReport(payload = {}, aiData = {}) {
  const logoSrc = getKemensosLogo(payload);

  const subKegiatanAsli =
    payload.kegiatanRHK?.subLaporanHarian || payload.kegiatan || 'PELAKSANAAN TUGAS HARIAN SDM PKH';
  const judulUpper = String(subKegiatanAsli).toUpperCase();
  const judulBiasa = toTitleCase(subKegiatanAsli);

  const tglReal = payload.pelaksanaan?.tanggal || payload.tanggalLaporan || new Date().toISOString().split('T')[0];
  const tglLengkap = formatTanggalIndoLengkap(tglReal);
  const tglFormatted = formatTanggalIndo(tglReal);
  const dateObj = getSafeDateObj(tglReal);

  const bulanArr = [
    'JANUARI', 'FEBRUARI', 'MARET', 'APRIL', 'MEI', 'JUNI',
    'JULI', 'AGUSTUS', 'SEPTEMBER', 'OKTOBER', 'NOVEMBER', 'DESEMBER'
  ];
  const bulanUpper = isNaN(dateObj.getTime()) ? 'AGUSTUS' : bulanArr[dateObj.getMonth()];
  const tahunUpper = isNaN(dateObj.getTime()) ? '2026' : String(dateObj.getFullYear());

  const namaPetugas = payload.petugas?.nama || payload.namaPetugas || 'Petugas PKH';
  const nipPetugas = payload.petugas?.nip || payload.nip || '-';
  const lokasiAsli = cleanPunctuation(payload.lokasi || 'Lokasi Kegiatan');

  const leaderCtx = resolveLeaderContext(payload);
  let rawJabatan = String(payload.petugas?.jabatanASN || payload.jabatan || 'Penata Layanan Operasional');
  if (!leaderCtx.isKetuaTimWilayah) {
    const kurungMatch = rawJabatan.match(/\(([^)]+)\)/);
    if (kurungMatch) {
      rawJabatan = kurungMatch[1];
    } else {
      rawJabatan = rawJabatan
        .replace(/(KATIM|KABKOT|PROV|NON-ASN|NON ASN|KORKAB|KORPROV|PENDAMPING SOSIAL|PKH)/gi, '')
        .trim();
    }
  }
  if (!rawJabatan || rawJabatan.length < 3) rawJabatan = 'Penata Layanan Operasional';
  const jabatanASN = toTitleCase(rawJabatan);
  const kabLoc = payload.petugas?.kabupaten || payload.kabupaten || 'Kabupaten Tapin';

  const ruangLingkupAI = repairDatesInText(
    cleanPunctuation(aiData.Ruang_Lingkup || aiData.ruang_lingkup),
    tglReal
  );
  const ruangLingkupFinal =
    ruangLingkupAI && ruangLingkupAI.length > 20 && !ruangLingkupAI.includes('observasi, pendampingan')
      ? ruangLingkupAI
      : `Ruang lingkup kegiatan ini berfokus pada pelaksanaan penugasan terkait ${judulBiasa} serta observasi dan pendampingan di wilayah ${lokasiAsli}.`;

  let pelaksanaanAI = repairDatesInText(
    cleanPunctuation(sanitizeAIContent(aiData.pelaksanaan || aiData.Pelaksanaan || '')),
    tglReal
  );

  const sentences = pelaksanaanAI.split(/(?<=\.)\s+/);
  for (let i = 0; i < 2; i++) {
    if (
      sentences.length > 0 &&
      sentences[0].match(/(dilaksanakan|berlangsung|bertempat|pada hari|tanggal|202\d|kecamatan|desa)/i)
    ) {
      sentences.shift();
    }
  }
  pelaksanaanAI = sentences.join(' ').trim();

  let pelaksanaanFinal = `Kegiatan dilaksanakan pada hari ${tglLengkap}, bertempat di ${lokasiAsli}. `;
  if (pelaksanaanAI) {
    pelaksanaanAI = pelaksanaanAI.charAt(0).toUpperCase() + pelaksanaanAI.slice(1);
    pelaksanaanFinal += pelaksanaanAI;
  }

  const gambaranUmum = repairDatesInText(
    cleanPunctuation(sanitizeAIContent(aiData.Gambaran_umum || aiData.gambaran_umum)),
    tglReal
  );
  const maksud = repairDatesInText(
    cleanPunctuation(sanitizeAIContent(aiData.Maksud_Kegiatan || aiData.maksud_kegiatan)),
    tglReal
  );
  const tujuan = repairDatesInText(
    cleanPunctuation(sanitizeAIContent(aiData.Tujuan_Kegiatan || aiData.tujuan_kegiatan)),
    tglReal
  );
  const kesimpulan = repairDatesInText(
    cleanPunctuation(sanitizeAIContent(aiData.Kesmpulan || aiData.Kesimpulan || aiData.kesimpulan)),
    tglReal
  );
  const saran = repairDatesInText(
    cleanPunctuation(sanitizeAIContent(aiData.Saran || aiData.saran)),
    tglReal
  );
  const penutup = repairDatesInText(
    cleanPunctuation(sanitizeAIContent(aiData.Penutup || aiData.penutup)),
    tglReal
  );

  let daftarSuratTugas = [];
  if (Array.isArray(payload.suratTugasList) && payload.suratTugasList.length > 0) {
    daftarSuratTugas = payload.suratTugasList.map((s) => {
      let teks = 'Surat Tugas';
      if (s.dasar) teks += ` Nomor: ${s.dasar}`;
      if (s.tanggalSurat) teks += ` Tanggal ${formatTanggalIndo(s.tanggalSurat)}`;
      if (s.perihal) teks += ` Perihal: ${s.perihal}`;
      return teks;
    });
  }

  let dasarAI = [];
  if (Array.isArray(aiData.Dasar_Hukum)) {
    dasarAI = aiData.Dasar_Hukum;
  } else if (aiData.Dasar_Hukum) {
    dasarAI = [aiData.Dasar_Hukum];
  }

  let gabunganDasar = [...daftarSuratTugas, ...dasarAI].filter(Boolean);
  if (gabunganDasar.length === 0) {
    gabunganDasar = [
      `Penugasan rutin SDM PKH Kemensos RI terkait pelaksanaan ${judulBiasa}`,
      'Undang-Undang Nomor 13 Tahun 2011 tentang Penanganan Fakir Miskin',
      'Peraturan Menteri Sosial RI Nomor 1 Tahun 2018 tentang Program Keluarga Harapan',
      'Peraturan Presiden RI Nomor 63 Tahun 2017 tentang Penyaluran Bantuan Sosial Secara Non Tunai'
    ];
  }

  const dasarList = gabunganDasar
    .map(
      (item, index) => `
    <div style="display: flex; text-align: justify; margin-bottom: 4px; line-height: 1.5; color: #000000; page-break-inside: avoid; break-inside: avoid;">
      <span style="width: 25px; flex-shrink: 0; color: #000000;">${index + 1}.</span>
      <span style="color: #000000;">${repairDatesInText(cleanPunctuation(item), tglReal)}</span>
    </div>
  `
    )
    .join('');

  const hasilList = (
    Array.isArray(aiData.Hasil_Kegiatan) && aiData.Hasil_Kegiatan.length > 0
      ? aiData.Hasil_Kegiatan
      : [
          'Tersosialisasinya kegiatan dengan tingkat pemahaman mencapai 100 persen.',
          `Tersedianya instrumen dokumen pendukung yang tertib administrasi di wilayah kerja ${kabLoc}.`
        ]
  )
    .map(
      (item, index) => `
    <div style="display: flex; text-align: justify; margin-bottom: 4px; line-height: 1.5; color: #000000; page-break-inside: avoid; break-inside: avoid;">
      <span style="width: 25px; flex-shrink: 0; color: #000000;">${index + 1}.</span>
      <span style="color: #000000;">${repairDatesInText(cleanPunctuation(sanitizeAIContent(item)), tglReal)}</span>
    </div>
  `
    )
    .join('');

  let fotoHtml = '';
  const fotos = payload.koleksiFoto || [];
  if (fotos.length > 0) {
    fotoHtml = `<div style="page-break-before: always; clear: both; padding-top: 20px; text-align: center; background-color: #ffffff;">
      <h3 style="font-family: 'Times New Roman', serif; font-size: 11pt; font-weight: bold; margin-bottom: 15px; color: #000000;">FOTO DOKUMENTASI KEGIATAN LAPANGAN</h3>
      <div style="display: flex; flex-wrap: wrap; justify-content: center; gap: 12px;">`;
    fotos.forEach((foto) => {
      fotoHtml += `<div style="margin-bottom: 10px; text-align: center; page-break-inside: avoid; break-inside: avoid;">
        <img src="${escapeAttr(foto)}" style="max-width: 440px; max-height: 230px; border: 1px solid #ccc; border-radius: 4px; object-fit: cover; display: inline-block;" />
      </div>`;
    });
    fotoHtml += '</div></div>';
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
    <table style="width: 100%; border-collapse: collapse; margin-bottom: 6px; background-color: #ffffff;">
      <tr>
        <td style="width: 21%; text-align: center; vertical-align: middle; padding-right: 16px;">
          ${
            logoSrc
              ? `<img
            src="${escapeAttr(logoSrc)}"
            crossorigin="anonymous"
            style="width: 118px; height: auto; max-width: 118px; max-height: 94px; object-fit: contain; display: block; margin: 0 auto;"
            alt="Logo Kemensos RI"
          />`
              : '<div style="width: 118px; height: 92px; margin: 0 auto;"></div>'
          }
        </td>
        <td style="width: 79%; text-align: center; vertical-align: middle; padding-left: 6px;">
          <div style="font-family: Arial, Helvetica, sans-serif; font-size: 11pt; font-weight: bold; margin: 0 0 2px 0; color: #000000; text-transform: uppercase;">KEMENTERIAN SOSIAL REPUBLIK INDONESIA</div>
          <div style="font-family: Arial, Helvetica, sans-serif; font-size: 11.2pt; font-weight: bold; margin: 0 0 2px 0; color: #000000; text-transform: uppercase;">DIREKTORAT JENDERAL PERLINDUNGAN DAN JAMINAN SOSIAL</div>
          <div style="font-family: Arial, Helvetica, sans-serif; font-size: 11.2pt; font-weight: bold; margin: 0 0 2px 0; color: #000000; text-transform: uppercase;">DIREKTORAT PERLINDUNGAN SOSIAL NON KEBENCANAAN</div>
          <div style="font-family: Arial, Helvetica, sans-serif; font-size: 8.5pt; margin: 3px 0 0 0; color: #000000;">Jl. Salemba Raya No. 28 Jakarta Pusat Tlp (021)22804288 [http://kemensos.go.id/](http://kemensos.go.id/)</div>
        </td>
      </tr>
    </table>
    <div style="border-top: 3px solid #000000; margin-top: 8px; padding-top: 1px; background-color: #ffffff;"></div>
    <div style="border-top: 1px solid #000000; margin-bottom: 22px; background-color: #ffffff;"></div>

    <div style="text-align: center; font-weight: bold; margin-bottom: 22px; line-height: 1.4; text-transform: uppercase; font-size: 14pt; color: #000000;">
      LAPORAN<br>TENTANG<br>${judulUpper}<br>${bulanUpper} ${tahunUpper}
    </div>

    <div style="font-weight: bold; margin-top: 14px; margin-bottom: 4px; color: #000000;">A. Pendahuluan</div>

    <div style="page-break-inside: avoid; break-inside: avoid;">
      <div style="font-weight: bold; margin-left: 24px; margin-top: 10px; margin-bottom: 2px; color: #000000;">1. Gambaran Umum</div>
      <div style="margin-left: 48px;"><p style="text-align: justify; text-indent: 28px; margin: 0 0 8px 0; line-height: 1.5; color: #000000;">${gambaranUmum}</p></div>
    </div>

    <div style="page-break-inside: avoid; break-inside: avoid;">
      <div style="font-weight: bold; margin-left: 24px; margin-top: 10px; margin-bottom: 2px; color: #000000;">2. Maksud dan Tujuan</div>
      <div style="margin-left: 48px;">
        <p style="text-align: justify; text-indent: 28px; margin: 0 0 8px 0; line-height: 1.5; color: #000000;">${maksud}</p>
        <p style="text-align: justify; text-indent: 28px; margin: 0 0 8px 0; line-height: 1.5; color: #000000;">${tujuan}</p>
      </div>
    </div>

    <div style="page-break-inside: avoid; break-inside: avoid;">
      <div style="font-weight: bold; margin-left: 24px; margin-top: 10px; margin-bottom: 2px; color: #000000;">3. Ruang Lingkup</div>
      <div style="margin-left: 48px;"><p style="text-align: justify; text-indent: 28px; margin: 0 0 8px 0; line-height: 1.5; color: #000000;">${ruangLingkupFinal}</p></div>
    </div>

    <div style="page-break-inside: avoid; break-inside: avoid;">
      <div style="font-weight: bold; margin-left: 24px; margin-top: 10px; margin-bottom: 2px; color: #000000;">4. Dasar</div>
      <div style="margin-left: 48px;">
        <p style="text-align: justify; margin: 0 0 8px 0; line-height: 1.5; color: #000000;">Adapun yang menjadi dasar pada kegiatan ini adalah sebagai berikut:</p>
        <div style="margin-bottom: 10px;">${dasarList}</div>
      </div>
    </div>

    <div style="page-break-inside: avoid; break-inside: avoid;">
      <div style="font-weight: bold; margin-top: 14px; margin-bottom: 4px; color: #000000;">B. Kegiatan yang dilaksanakan</div>
      <div style="margin-left: 48px;"><p style="text-align: justify; text-indent: 28px; margin: 0 0 8px 0; line-height: 1.5; color: #000000;">${pelaksanaanFinal}</p></div>
    </div>

    <div style="page-break-inside: avoid; break-inside: avoid;">
      <div style="font-weight: bold; margin-top: 14px; margin-bottom: 4px; color: #000000;">C. Hasil yang dicapai</div>
      <div style="margin-left: 48px;">
        <p style="text-align: justify; margin: 0 0 8px 0; line-height: 1.5; color: #000000;">Adapun hasil yang dicapai pada kegiatan ini adalah sebagai berikut:</p>
        <div style="margin-bottom: 10px;">${hasilList}</div>
      </div>
    </div>

    <div style="page-break-inside: avoid; break-inside: avoid;">
      <div style="font-weight: bold; margin-top: 14px; margin-bottom: 4px; color: #000000;">D. Kesimpulan dan Saran</div>
      <div style="margin-left: 48px;">
        <p style="text-align: justify; text-indent: 28px; margin: 0 0 8px 0; line-height: 1.5; color: #000000;">${kesimpulan}</p>
        <p style="text-align: justify; margin: 0 0 8px 0; line-height: 1.5; color: #000000;">Adapun yang dapat kami sarankan sebagai berikut:</p>
        <p style="text-align: justify; text-indent: 28px; margin: 0 0 8px 0; line-height: 1.5; color: #000000;">${saran}</p>
      </div>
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
