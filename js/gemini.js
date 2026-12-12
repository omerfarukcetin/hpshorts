// Gemini ile transkriptten Shorts önerisi. Anahtar ekip ayarlarındadır (yalnız ekip üyeleri okur).
import { transcriptText, snapRange } from './subs.js';
import { parseTime } from './utils.js';

const API = 'https://generativelanguage.googleapis.com/v1beta';

const SCHEMA = {
  type: 'OBJECT',
  properties: {
    oneriler: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          baslik: { type: 'STRING' },
          kanca: { type: 'STRING' },
          araliklar: { type: 'ARRAY', items: { type: 'OBJECT', properties: { bas: { type: 'STRING' }, bit: { type: 'STRING' } }, required: ['bas', 'bit'] } },
          etiketler: { type: 'STRING' },
          gerekce: { type: 'STRING' },
          guc: { type: 'INTEGER' },
        },
        required: ['baslik', 'kanca', 'araliklar', 'etiketler', 'gerekce', 'guc'],
        propertyOrdering: ['baslik', 'kanca', 'araliklar', 'etiketler', 'gerekce', 'guc'],
      },
    },
  },
  required: ['oneriler'],
};

function prompt(title, transcript, count) {
  return `Sen "Huzur Pınarı" YouTube kanalının Shorts editörüsün. Kanal Ehl-i sünnet çizgisinde dinî sohbetler yayınlıyor.
Aşağıda "${title}" adlı uzun sohbetin zaman damgalı transkripti var. Bu sohbetten YouTube Shorts olacak ${count} kesit öner.

Kurallar:
- Her kesit kendi başına anlaşılmalı; dinleyen, sohbetin geri kalanını bilmeden mesajı almalı.
- Toplam süre 30-60 saniye olsun (en fazla 75). Kesit cümlenin başında başlasın, cümlenin sonunda bitsin.
- Gerekirse bir kesit 2 aralığı birleştirebilir (araya giren tekrar, kitap/sayfa referansı ya da konu dışı kısım atlanır).
- En çarpıcı iddia, soru, benzetme (misal), kıssa ya da pratik tavsiye içeren yerleri seç.
- Duyurular, tarihler ("haftaya", "şu gün"), kişisel takvim ve sohbetin başındaki/sonundaki selam kısımlarını alma.
- Kesitler birbirleriyle örtüşmesin.
- baslik: en fazla 7 kelime; soru ya da merak uyandıran bir çelişki olsun. Clickbait yalanı olmasın, kesitte gerçekten cevabı olsun.
- kanca: videonun ilk 3 saniyesinde ekranda büyük yazılacak metin; 2-6 kelime, en fazla 2 satır (satırı \\n ile böl).
- etiketler: konuya özel 2 hashtag (örnek: "#kabir #feyz").
- gerekce: bu kesitin neden iyi bir Shorts olacağını tek cümleyle yaz.
- guc: 1-10 arası, Shorts olarak ne kadar güçlü olduğu.
- bas/bit: transkriptteki zaman biçiminde ("m:ss" veya "s:mm:ss").
- Dil: Türkçe. Dinî ifadeleri transkriptteki gibi koru. "Yaratmak" fiilini ve türevlerini yalnızca Allahü teâlâ için kullan; başka her şey için "oluşturmak", "meydana getirmek", "sebep olmak" gibi ifadeler kullan.
- En güçlü öneri en başta olacak şekilde sırala.

TRANSKRİPT:
${transcript}`;
}

export async function suggestClips({ key, model, title, cues, count = 8, signal }) {
  if (!key) throw new Error('Gemini API anahtarı girilmemiş. Yönetici Ayarlar sayfasından girebilir.');
  if (!cues.length) throw new Error('Bu bölümün altyazısı yok. Önce altyazı dosyasını yükle.');
  const body = {
    contents: [{ role: 'user', parts: [{ text: prompt(title, transcriptText(cues), count) }] }],
    generationConfig: { responseMimeType: 'application/json', responseSchema: SCHEMA, temperature: 0.6 },
  };
  let res;
  try {
    res = await fetch(`${API}/models/${encodeURIComponent(model || 'gemini-3.5-flash-lite')}:generateContent`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify(body), signal,
    });
  } catch (e) {
    if (signal?.aborted) throw new Error('İptal edildi.');
    throw new Error('Gemini’ye ulaşılamadı. İnternet bağlantını kontrol et.');
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const msg = data?.error?.message || '';
    if (res.status === 400 && /api.?key/i.test(msg)) throw new Error('Gemini API anahtarı geçersiz.');
    if (res.status === 404) throw new Error('Model bulunamadı. Ayarlardan model adını kontrol et.');
    if (res.status === 429) throw new Error('Gemini kotası doldu. Biraz bekleyip tekrar dene.');
    throw new Error(`Gemini hatası (${res.status}): ${msg.slice(0, 160)}`);
  }
  const text = (data?.candidates?.[0]?.content?.parts || []).filter(p => !p.thought && p.text).map(p => p.text).join('');
  let parsed;
  try { parsed = JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/g, '')); }
  catch { throw new Error('Gemini’nin yanıtı okunamadı. Tekrar dene.'); }

  const maxT = cues.at(-1)?.end || Infinity;
  const out = [];
  for (const o of parsed?.oneriler || []) {
    const ranges = (o.araliklar || []).map(r => [parseTime(r.bas), parseTime(r.bit)])
      .filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b) && b > a && a < maxT)
      .map(r => snapRange(r, cues));
    if (!ranges.length) continue;
    out.push({
      title: String(o.baslik || '').trim().slice(0, 100),
      hook: String(o.kanca || '').replace(/\\n/g, '\n').trim().slice(0, 80),
      ranges,
      hashtags: String(o.etiketler || '').trim().slice(0, 80),
      reason: `${o.guc ? `Güç ${o.guc}/10 · ` : ''}${String(o.gerekce || '').trim()}`.slice(0, 300),
    });
  }
  if (!out.length) throw new Error('Gemini kullanılabilir bir öneri döndürmedi. Tekrar dene.');
  return out;
}
