import { GoogleGenerativeAI } from '@google/generative-ai';
import puppeteer from 'puppeteer';
import { generateHtmlReport } from '../../src/utils/templateEngine';

function formatTanggalIndo(dateString) {
  if (!dateString) return { tgl: '16 Agustus 2026', bulan: 'AGUSTUS', tahun: '2026' };
  const d = new Date(dateString);
  if (isNaN(d.getTime())) return { tgl: dateString, bulan: 'AGUSTUS', tahun: '2026' };
  const bulanArr = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];
  const tgl = `${d.getDate()} ${bulanArr[d.getMonth()]} ${d.getFullYear()}`;
  const bulan = bulanArr[d.getMonth()].toUpperCase();
  const tahun = `${d.getFullYear()}`;
  return { tgl, bulan, tahun };
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method Not Allowed' });

  const { payload } = req.body;
  const geminiKey = process.env.GEMINI_API_KEY;
  const openAIKey = process.env.OPENAI_API_KEY;

  if (!geminiKey && !openAIKey) {
    return res.status(500).json({ status: 'error', message: 'API Key (Gemini/OpenAI) belum dikonfigurasi di .env.local' });
  }

  try {
    let aiData = null;

    // 1. Opsi Utama: Pemanggilan AI Gemini 2.5 Flash
    if (geminiKey) {
      const genAI = new GoogleGenerativeAI(geminiKey);
      const model = genAI.getGenerativeModel({
        model: 'gemini-2.5-flash',
        generationConfig: { responseMimeType: 'application/json', temperature: 0.2 }
      });

      const prompt = `Anda adalah sistem AI pembuat laporan resmi Kementerian Sosial (Kemensos) RI.
Kembalikan JSON murni dengan skema presisi berikut tanpa markdown:
{
  "Gambaran_umum": "Latar belakang naratif formal kegiatan...",
  "Maksud_Kegiatan": "Maksud diselenggarakannya kegiatan...",
  "Tujuan_Kegiatan": "Tujuan spesifik yang dicapai...",
  "Ruang_Lingkup": "Cakupan wilayah, sasaran KPM, dan batasan kegiatan...",
  "Dasar_Hukum": ["Surat Tugas No...", "UU No. 11 Tahun 2009 tentang Kesejahteraan Sosial", "Permensos RI Terkait Program Keluarga Harapan"],
  "pelaksanaan": "Deskripsi paragraf utuh jalannya pelaksanaan kegiatan di lapangan...",
  "Hasil_Kegiatan": ["Poin 1 capaian/keluaran...", "Poin 2 analisis data KPM/edukasi..."],
  "Kesmpulan": "Kesimpulan utuh pelaksanaan kegiatan...",
  "Saran": "Poin saran teknis perbaikan ke depan...",
  "Penutup": "Kalimat penutup laporan resmi kedinasan..."
}

Data Input Lapangan:
${JSON.stringify(payload)}`;

      const result = await model.generateContent(prompt);
      aiData = JSON.parse(result.response.text().replace(/```json|```/g, '').trim());
    }

    // 2. Format Tanggal Indonesia
    const dateInfo = formatTanggalIndo(payload.tanggalLaporan || payload.tanggal);
    const enrichedPayload = {
      ...payload,
      tanggalFormatted: dateInfo.tgl,
      bulanIndo: dateInfo.bulan,
      tahun: dateInfo.tahun
    };

    // 3. Render HTML dengan Template Resmi Kemensos
    const htmlContent = generateHtmlReport(enrichedPayload, aiData);

    // 4. Konversi ke PDF Presisi Menggunakan Puppeteer
    const browser = await puppeteer.launch({
      args: ['--no-sandbox', '--disable-setuid-sandbox']
    });
    const page = await browser.newPage();
    await page.setContent(htmlContent, { waitUntil: 'networkidle0' });

    const pdfBuffer = await page.pdf({
      format: 'A4',
      printBackground: true,
      margin: { top: '0px', right: '0px', bottom: '0px', left: '0px' }
    });

    await browser.close();

    // 5. Response Berkas Binary PDF
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename=Laporan_${(payload.namaPetugas || 'Kemensos').replace(/\s+/g, '_')}.pdf`);
    return res.status(200).send(pdfBuffer);

  } catch (error) {
    return res.status(500).json({ status: 'error', message: error.message });
  }
}
