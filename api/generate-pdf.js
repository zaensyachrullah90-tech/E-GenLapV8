import { GoogleGenerativeAI } from '@google/generative-ai';
import puppeteer from 'puppeteer';
import { generateHtmlReport } from '../utils/templateEngine.js';

function formatTanggalIndo(dateString) {
  if (!dateString) return { tgl: '17 Agustus 2026', bulan: 'AGUSTUS', tahun: '2026' };
  const d = new Date(dateString);
  if (isNaN(d.getTime())) return { tgl: dateString, bulan: 'AGUSTUS', tahun: '2026' };
  const bulanArr = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];
  return {
    tgl: `${d.getDate()} ${bulanArr[d.getMonth()]} ${d.getFullYear()}`,
    bulan: bulanArr[d.getMonth()].toUpperCase(),
    tahun: `${d.getFullYear()}`
  };
}

async function getAIData(payload) {
  const rawGeminiKeys = process.env.GEMINI_API_KEYS || process.env.GEMINI_API_KEY || '';
  const geminiKeys = rawGeminiKeys.split(',').map(k => k.trim()).filter(Boolean);
  const openAIKey = (process.env.OPENAI_API_KEY || '').trim();

  // MENGAMBIL INSTRUKSI KETAT DARI FRONTEND
  const frontendInstructions = payload.dynamicData?.catatanUmum || '';
  const subLaporan = payload.kegiatanRHK?.subLaporanHarian || payload.kegiatan || 'Pelaksanaan Tugas';
  const lokasi = payload.lokasi || 'Wilayah Tugas';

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

Data Input Laporan dari Sistem: ${JSON.stringify(payload)}`;

  for (let i = 0; i < geminiKeys.length; i++) {
    try {
      const genAI = new GoogleGenerativeAI(geminiKeys[i]);
      const model = genAI.getGenerativeModel({
        model: 'gemini-2.5-flash',
        generationConfig: { responseMimeType: 'application/json', temperature: 0.2 }
      });
      const result = await model.generateContent(prompt);
      return JSON.parse(result.response.text().replace(/```json|```/g, '').trim());
    } catch (err) {
      console.warn(`Gemini Key #${i + 1} Error: ${err.message}`);
    }
  }

  if (openAIKey) {
    try {
      const response = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${openAIKey}` },
        body: JSON.stringify({
          model: 'gpt-4o-mini',
          response_format: { type: 'json_object' },
          temperature: 0.2,
          messages: [
            { role: 'system', content: 'Anda adalah sistem AI pembuat laporan resmi Kemensos RI.' },
            { role: 'user', content: prompt }
          ]
        })
      });
      const data = await response.json();
      return JSON.parse(data.choices[0].message.content.trim());
    } catch (err) {
      console.error('OpenAI Fallback Error:', err.message);
    }
  }

  throw new Error('Sistem AI sedang sibuk. Silakan coba lagi.');
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method Not Allowed' });

  let browser = null;
  try {
    const { payload } = req.body;
    const aiData = await getAIData(payload);
    const dateInfo = formatTanggalIndo(payload.tanggalLaporan || payload.tanggal);
    
    const enrichedPayload = {
      ...payload,
      tanggalFormatted: dateInfo.tgl,
      bulanIndo: dateInfo.bulan,
      tahun: dateInfo.tahun
    };

    const htmlContent = generateHtmlReport(enrichedPayload, aiData);

    browser = await puppeteer.launch({
      headless: 'new',
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-gpu']
    });
    const page = await browser.newPage();
    await page.setContent(htmlContent, { waitUntil: 'domcontentloaded' });

    const pdfBuffer = await page.pdf({
      width: '215mm',
      height: '330mm',
      printBackground: true,
      margin: { top: '0px', right: '0px', bottom: '0px', left: '0px' }
    });

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename=Laporan_${(payload.namaPetugas || 'Kemensos').replace(/\s+/g, '_')}.pdf`);
    return res.status(200).send(pdfBuffer);
  } catch (error) {
    return res.status(500).json({ status: 'error', message: error.message });
  } finally {
    if (browser) await browser.close();
  }
}