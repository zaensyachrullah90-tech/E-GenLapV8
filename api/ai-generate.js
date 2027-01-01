export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  }

  const { prompt, systemInstruction, model = 'gemini-2.5-flash' } = req.body || {};
  if (!prompt || typeof prompt !== 'string') {
    return res.status(400).json({ ok: false, error: 'Prompt wajib diisi.' });
  }

  const rawGeminiKeys =
    process.env.GEMINI_API_KEYS || process.env.GEMINI_API_KEY || '';
  const geminiKeys = rawGeminiKeys
    .split(',')
    .map((k) => k.trim())
    .filter(Boolean);

  const openaiKey = (process.env.OPENAI_API_KEY || '').trim();

  const errors = [];

  // 1. Coba Gemini API (mendukung 1 atau banyak key dipisah koma)
  if (geminiKeys.length > 0) {
    for (const apiKey of geminiKeys) {
      try {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
          model
        )}:generateContent?key=${encodeURIComponent(apiKey)}`;

        const response = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...(systemInstruction
              ? { system_instruction: { parts: [{ text: systemInstruction }] } }
              : {}),
            contents: [{ role: 'user', parts: [{ text: prompt }] }]
          })
        });

        const data = await response.json();
        if (!response.ok) {
          throw new Error(data?.error?.message || `Gemini HTTP ${response.status}`);
        }

        const text =
          data?.candidates?.[0]?.content?.parts
            ?.map((p) => p?.text || '')
            .join('')
            .trim() || '';

        if (!text) {
          throw new Error('Respons Gemini kosong.');
        }

        return res.status(200).json({ ok: true, provider: 'gemini', text });
      } catch (err) {
        errors.push(`Gemini: ${err.message}`);
      }
    }
  } else {
    errors.push('Gemini: API Key Gemini kosong/tidak terdeteksi di server.');
  }

  // 2. Fallback ke OpenAI API
  if (openaiKey) {
    try {
      const response = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${openaiKey}`
        },
        body: JSON.stringify({
          model: 'gpt-4o-mini',
          messages: [
            ...(systemInstruction
              ? [{ role: 'system', content: systemInstruction }]
              : []),
            { role: 'user', content: prompt }
          ]
        })
      });

      const data = await response.json();
      if (!response.ok) {
        throw new Error(data?.error?.message || `OpenAI HTTP ${response.status}`);
      }

      const text = data?.choices?.[0]?.message?.content?.trim() || '';
      if (!text) {
        throw new Error('Respons OpenAI kosong.');
      }

      return res.status(200).json({ ok: true, provider: 'openai', text });
    } catch (err) {
      errors.push(`OpenAI: ${err.message}`);
    }
  } else {
    errors.push('OpenAI: API Key OpenAI kosong.');
  }

  return res.status(500).json({
    ok: false,
    error: `Seluruh Engine AI Gagal. ${errors.join(' | ')}`
  });
}
