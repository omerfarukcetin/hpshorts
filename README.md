# Shorts Atölyesi (hpshorts)

Huzur Pınarı ekibinin uzun sohbetlerden YouTube Shorts planladığı ve dikey videoyu **tarayıcıda** ürettiği ortak çalışma alanı.

- **Bölümler:** Uzun sohbet + YouTube Studio'dan indirilen altyazı (SRT / VTT / SBV).
- **Gemini ile öneri:** Transkriptten başlık, kanca yazısı ve aralıklarıyla 5-12 Shorts önerisi; aralıklar cümle sınırlarına otomatik oturtulur.
- **Kesit düzenleme:** Transkriptte başlangıç ve bitiş satırına tıklayarak aralık seçme; birden fazla aralık birleştirilebilir.
- **Ortak pano:** Önerildi → Onaylandı → Kesildi → Yayınlandı; görev atama, yayın tarihi.
- **Video üretimi:** ffmpeg.wasm ile 9:16 dikey video, ilk 3 saniyede kanca yazısı, gömülü altyazı (cümle ya da 3-4 kelimelik parçalar). Video dosyası hiçbir yere yüklenmez.
- **Altyazı ve kanca ayarları:** 6 stil, konum, boyut; kanca süresi ya da tamamen kapatma; canlı telefon önizlemesi.
- **Kapak:** Videodan kare + başlık (*yıldızlı* kelime renkli) + logo + kanal adı, 1080x1920 PNG. Yazı ve logo YouTube'un 4:5 kırpma alanında kalır.
- **Yayın bilgisi:** Başlık ve "Sohbetin tamamı" linkli açıklama tek tıkla kopyalanır.

## Kurulum (bir kez)

1. **Supabase:** Emanet / Sefer / Bir İki Satır ile aynı proje. SQL Editor → `supabase/shorts.sql` dosyasının tamamını yapıştır → Run.
2. **Hemen ardından** siteye kendi hesabınla gir: ekip listesi boşken ilk giren hesap yönetici olur.
3. **GitHub Pages:** Repo → Settings → Pages → Branch: `main`, klasör: `/ (root)`.
4. **Supabase → Authentication → URL Configuration:** Redirect URLs'e `https://omerfarukcetin.github.io/hpshorts/` ekle (şifre yenileme ve onay e-postaları için).
5. Sitede **Ayarlar → Kapak** bölümünden logoyu yükle; **Ayarlar → Gemini** bölümüne API anahtarını gir, **Ayarlar → Ekip** bölümünden üyeleri ekle.

## Yapı

```
index.html            tek sayfa
css/style.css         Sefer / Bir İki Satır renkleri ve yazı tipi
js/app.js             ekranlar ve yönlendirme
js/db.js              Supabase (oturum, ekip, bölüm, kesit, ayar)
js/gemini.js          Shorts önerisi
js/subs.js            altyazı okuma, ASS (kanca + altyazı) üretimi
js/video.js           ffmpeg.wasm ile dikey video
js/vendor/            supabase-js, @ffmpeg/ffmpeg 0.12, @ffmpeg/core 0.12.10 (tek iş parçacıklı)
fonts/video-*.ttf     videoya gömülen yazı tipi (Montserrat, OFL)
supabase/shorts.sql   tablolar ve satır güvenliği
```

## Notlar

- Erişim: Yalnızca `shorts_team` tablosundaki e-postalar verileri görebilir (RLS). Aynı Supabase projesinde hesabı olan ama ekipte olmayan biri hiçbir şey göremez.
- Gemini anahtarı ekipte ortaktır; ekip üyeleri okuyabilir, yalnızca yönetici değiştirebilir.
- Hız: Tarayıcıda video üretimi masaüstü ffmpeg'den yavaştır. "Hızlı (720p)" modu önerilir.

## Lisanslar

- ffmpeg.wasm (`@ffmpeg/ffmpeg`, MIT) ve `@ffmpeg/core` (FFmpeg + x264, GPL) — kaynak: https://github.com/ffmpegwasm/ffmpeg.wasm
- supabase-js (MIT)
- Montserrat ve Plus Jakarta Sans yazı tipleri (SIL Open Font License 1.1)
