import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { GoogleGenerativeAI } from '@google/generative-ai';
import puppeteer from 'puppeteer';
import { generateHtmlReport } from './src/utils/templateEngine.js';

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

function cleanTopicForAI(rawTopic) {
  if (!rawTopic) return 'Pelaksanaan Tugas Harian';
  let cleaned = rawTopic;
  if (cleaned.includes(' - ')) {
    const parts = cleaned.split(' - ');
    cleaned = parts[parts.length - 1];
  }
  cleaned = cleaned.replace(/\s*\(\s*KATIM[^\)]*\)/gi, '');
  cleaned = cleaned.replace(/\s*\(\s*OPERATOR[^\)]*\)/gi, '');
  cleaned = cleaned.replace(/^KATIM\s+(KABKOT|PROV|KAB\/KOTA)\s*-?\s*/gi, '');
  return cleaned.trim();
}

async function getAIData(payload, env) {
  const rawGeminiKeys = env.GEMINI_API_KEYS || env.GEMINI_API_KEY || process.env.GEMINI_API_KEYS || process.env.GEMINI_API_KEY || '';
  const geminiKeys = rawGeminiKeys.split(',').map(k => k.trim()).filter(Boolean);
  const openAIKey = (env.OPENAI_API_KEY || process.env.OPENAI_API_KEY || '').trim();

  const rawSelectedTopic = payload.selectedLaporanHarian || payload.laporanHarian || payload.kegiatan || '';
  const selectedTopic = cleanTopicForAI(rawSelectedTopic);
  
  const upperTopic = selectedTopic.toUpperCase();
  const isPendidikan = /PENDIDIKAN|FASDIK|SEKOLAH/i.test(upperTopic);
  const isKesehatan = /KESEHATAN|FASKES|PUSKESMAS|POSYANDU/i.test(upperTopic);
  const isKesra = /KESEJAHTERAAN SOSIAL|DISABILITAS|LANSIA/i.test(upperTopic);
  const isGraduasi = /GRADUASI/i.test(upperTopic);
  const isP2K2 = /P2K2|PENINGKATAN KAPASITAS/i.test(upperTopic);
  
  const hasSuratTugas = Boolean(payload.dasarSurat && payload.dasarSurat.trim() !== '');

  const prompt = `Anda adalah ASN Pendamping / Petugas Lapangan Kementerian Sosial RI di Kabupaten ${payload.kabupaten || 'Tapin'}.
Susun draf laporan resmi kedinasan yang TERAKURAT & FOKUS 100% HANYA pada tema: "${selectedTopic}".

ATURAN STRICT FOKUS RHK & ISIAN FORM (KUNCI MATI):
1. DILARANG KERAS MENCANTUMKAN KALIMAT NEGATIF / DISCLAIMER: DILARANG membuat kalimat penolakan seperti "Tidak ada data P2K2", "Tidak ada KPM Graduasi", "Tidak ada pengaduan kasus", atau menyebut modul/kegiatan lain yang TIDAK DIPILIH. Tulis HANYA hal-hal yang berkaitan langsung dengan "${selectedTopic}" dan data input (${JSON.stringify(payload.dynamicData)}).
2. KESIMPULAN MUTLAK TERISI PADAT & SUBSTANTIF: Field "Kesmpulan" DILARANG KOSONG atau hanya diisi 1 kalimat singkat formalitas. Susun kesimpulan utuh 2-3 kalimat yang merangkum keberhasilan pelaksanaan tugas, kesesuaian dengan aturan Kemensos RI, dan dampak positif bagi sasaran kegiatan.
3. KERAPIAN TANDA BACA (ANTI-TANDA BACA GANDA): DILARANG menghasilkan kombinasi tanda baca ganda atau cacat pengetikan seperti ".,", "..", atau ",.". Gunakan tanda baca baku Bahasa Indonesia.
4. ISOLASI DOMAIN UTAMA:
${isPendidikan ? '   - Seluruh naskah WAJIB FOKUS KHUSUS pada Verifikasi Komitmen PENDIDIKAN (kehadiran siswa PKH di sekolah/Fasdik).' : ''}
${isKesehatan ? '   - Seluruh naskah WAJIB FOKUS KHUSUS pada Verifikasi Komitmen KESEHATAN (pemeriksaan ibu hamil/balita di Faskes/Posyandu).' : ''}
${isKesra ? '   - Seluruh naskah WAJIB FOKUS KHUSUS pada Kesejahteraan Sosial (pemenuhan hak penyandang disabilitas berat dan lansia).' : ''}
${isGraduasi ? '   - Seluruh naskah WAJIB FOKUS KHUSUS pada Graduasi KPM Mandiri/Sejahtera sesuai rincian data NIK & nama KPM tergraduasi.' : ''}
${isP2K2 ? '   - Seluruh naskah WAJIB FOKUS KHUSUS pada Pertemuan P2K2 dan modul pelatihan yang disampaikan.' : ''}
${(!isPendidikan && !isKesehatan && !isKesra && !isGraduasi && !isP2K2) ? '   - Seluruh naskah WAJIB FOKUS KHUSUS pada pelaksanaan tugas sesuai perihal kegiatan tanpa pembiasan topik.' : ''}
5. BAHASA NATURAL LAPANGAN (ANTI-AI): Tulis dengan gaya bahasa ASN petugas lapangan yang realistis, teknis, lugas, dan faktual. DILARANG gunakan kata klise AI ("secara holistik", "sinergitas", "komprehensif", "masif", "efektif dan efisien").
6. DASAR HUKUM SAH:
   ${hasSuratTugas ? '- Poin 1: Surat Tugas ' + payload.dasarSurat + ' perihal ' + (payload.perihalSurat || 'Pelaksanaan Tugas Lapangan') + '.' : '- DILARANG SEBUT SURAT TUGAS! Poin 1 langsung UU No. 11 Tahun 2009.'}
   - UU No. 11 Tahun 2009 tentang Kesejahteraan Sosial.
   - UU No. 13 Tahun 2011 tentang Penanganan Fakir Miskin.
   - Permensos RI / Perpres RI yang spesifik relevan dengan domain ${selectedTopic}.
7. BUKTI DUKUNG SKP ASN PPPK: Pada Bab E (Penutup), Sebutkan laporan ini dibuat sebagai pertanggungjawaban kedinasan dan BUKTI DUKUNG CAPAIAN SKP (SASARAN KINERJA PEGAWAI) ASN PPPK KEMENTERIAN SOSIAL RI.
8. PANJANG TEKS STRICT BETWEEN 550 HINGGA 650 KATA.

Kembalikan JSON murni tanpa markdown:
{
  "Gambaran_umum": "Paragraf gambaran umum faktual spesifik...",
  "Maksud_Kegiatan": "Maksud kegiatan spesifik...",
  "Tujuan_Kegiatan": "Tujuan kegiatan spesifik...",
  "Ruang_Lingkup": "Ruang lingkup wilayah & sasaran...",
  "Dasar_Hukum": [${hasSuratTugas ? '"Surat Tugas ' + payload.dasarSurat + '", ' : ''}"UU No. 11 Tahun 2009 tentang Kesejahteraan Sosial", "UU No. 13 Tahun 2011 tentang Penanganan Fakir Miskin", "Permensos RI Terkait Domain"],
  "pelaksanaan": "Paragraf utuh penjelasan kronologis fakta lapangan...",
  "Hasil_Kegiatan": ["Capaian fakta spesifik 1...", "Capaian fakta spesifik 2..."],
  "Kesmpulan": "Kesimpulan utuh padat dan substantif merangkum capaian kegiatan...",
  "Saran": "Saran teknis perbaikan modern...",
  "Penutup": "Kalimat penutup resmi Bukti Dukung Capaian SKP ASN PPPK Kemensos RI..."
}
`;

  for (let i = 0; i < geminiKeys.length; i++) {
    try {
      const genAI = new GoogleGenerativeAI(geminiKeys[i]);
      const model = genAI.getGenerativeModel({
        model: 'gemini-2.5-flash',
        generationConfig: { responseMimeType: 'application/json', temperature: 0.15 }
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
          temperature: 0.15,
          messages: [
            { role: 'system', content: 'Anda adalah penyusun laporan resmi Kemensos RI.' },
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

  throw new Error('Seluruh jalur AI sedang sibuk. Silakan coba beberapa saat lagi.');
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');

  return {
    plugins: [
      react(),
      {
        name: 'vite-api-pdf-handler',
        configureServer(server) {
          server.middlewares.use('/api/generate-pdf', async (req, res) => {
            if (req.method !== 'POST') {
              res.statusCode = 405;
              res.end('Method Not Allowed');
              return;
            }

            let body = '';
            req.on('data', chunk => { body += chunk; });
            req.on('end', async () => {
              let browser = null;
              try {
                const { payload } = JSON.parse(body || '{}');
                const aiData = await getAIData(payload, env);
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

                const rawLaporan = payload.selectedLaporanHarian || payload.laporanHarian || payload.kegiatan || 'Laporan_Harian';
                const cleanLaporan = cleanTopicForAI(rawLaporan).replace(/[^\w\s-]/gi, '').trim().replace(/\s+/g, '_');
                const rawTanggal = payload.tanggalLaporan || payload.tanggal || '17_Agustus_2026';
                const cleanTanggal = rawTanggal.replace(/[^\w\s-]/gi, '').trim().replace(/\s+/g, '_');

                res.setHeader('Content-Type', 'application/pdf');
                res.setHeader('Content-Disposition', `attachment; filename=${cleanLaporan}_${cleanTanggal}.pdf`);
                res.end(pdfBuffer);
              } catch (error) {
                res.statusCode = 500;
                res.setHeader('Content-Type', 'application/json');
                res.end(JSON.stringify({ status: 'error', message: error.message }));
              } finally {
                if (browser) await browser.close();
              }
            });
          });
        }
      }
    ]
  };
});
