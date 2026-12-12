// Shorts Atölyesi bulut ayarları — Emanet, Sefer ve Bir İki Satır ile aynı Supabase projesi.
// Anahtar herkese açık olacak şekilde tasarlanmıştır; verileri satır güvenliği (RLS) ve ekip listesi korur.
export const CONFIG = {
  supabaseUrl: 'https://clwgjupnigenndbbkcnk.supabase.co',
  supabaseKey: 'sb_publishable_ankAPHs2d9ja8bJNIL8sIA_L8O4jVNq',
  appName: 'Shorts Atölyesi',
  version: '1.0.0',
};

// Kesit durumları (sıra panodaki sütun sırasıdır)
export const STATUSES = [
  { id: 'oneri', label: 'Önerildi', hint: 'Gemini ya da ekipten gelen fikir' },
  { id: 'onay', label: 'Onaylandı', hint: 'Kesilmeye hazır' },
  { id: 'kesildi', label: 'Kesildi', hint: 'Video üretildi, yayın bekliyor' },
  { id: 'yayin', label: 'Yayınlandı', hint: 'YouTube’da' },
];
export const STATUS_LABEL = Object.fromEntries([...STATUSES.map(s => [s.id, s.label]), ['iptal', 'İptal']]);
