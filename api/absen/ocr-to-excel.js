import { GoogleGenerativeAI } from '@google/generative-ai';

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method Not Allowed' });

  const { imageBase64 } = req.body;
  if (!imageBase64) return res.status(400).json({ status: 'error', message: 'Gambar tidak ditemukan' });

  try {
    const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
    const model = genAI.getGenerativeModel({ model: 'gemini-2.5-flash' });

    const imagePart = {
      inlineData: {
        data: imageBase64,
        mimeType: 'image/jpeg'
      }
    };

    const prompt = `Ekstrak seluruh baris data dari tabel gambar daftar hadir ini secara presisi.
    Kembalikan HANYA format JSON Array of Objects murni tanpa markdown dengan kunci:
    [
      {
        "No": 1,
        "Nama": "Nama Peserta",
        "NIK": "6310...",
        "Kelompok": "Nama Kelompok/Desa",
        "Kehadiran": "Hadir/Absen",
        "Keterangan": "Catatan"
      }
    ]`;

    const result = await model.generateContent([prompt, imagePart]);
    const rawText = result.response.text().replace(/```json|```/g, '').trim();
    const parsedArray = JSON.parse(rawText);

    return res.status(200).json({ status: 'success', data: parsedArray });
  } catch (error) {
    return res.status(500).json({ status: 'error', message: 'OCR Engine Failed: ' + error.message });
  }
}