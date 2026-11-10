# RotaHava arayüz yeniden tasarımı (Apple HIG)

Tarih: 2026-11-10

## Amaç

RotaHava, Türkiye içinde bir araba yolculuğunda güzergâhın geçtiği illerde, tahmini geçiş
saatindeki havayı gösterir. Mevcut arayüz bir "tanıtım sayfası + kartlar" kalıbındaydı
(hero başlık, eyebrow etiketi, dekoratif Türkiye figürü, her şey kart içinde). Yeni arayüz
bunu bir **uygulama** gibi kurar: harita tuval, yan panel (sidebar) kontrol alanıdır.
Referans: Apple Haritalar (macOS/iPadOS) ve Hava Durumu uygulaması.

## Hedefler

- Apple Human Interface Guidelines ilkeleri: netlik, içeriğe saygı (deference), derinlik.
- Sistem yazı tipi (SF Pro / system-ui), HIG tip ölçeği, sistem renkleri, karanlık mod.
- 44 pt dokunma hedefleri, gruplanmış liste (inset grouped) deseni, gezinme çubuğu ile
  "itme" (push) gezinmesi: liste → il detayı → geri.
- Mevcut işlevlerin tamamı korunur (rota hesaplama, ara nokta/mola, rota seçenekleri,
  saat karşılaştırma, kaydetme, paylaşma, hatırlatma, harita oynatma, kart gizleme).

## Kaçınılanlar (yapay zekâ tasarım kalıpları)

- Gradyan hero, mor/menekşe vurgu, "✨" ve emoji, büyük harfli eyebrow etiketleri.
- Her öğeyi kart yapmak, gölgeli 16 px kutular, üç sütunlu özellik ızgarası.
- Dekoratif illüstrasyon, cam efekti (glassmorphism) istismarı, pill etiket yığını.
- Pazarlama dili. Metin kısa ve işlevseldir.

## Yapı

```
┌──────────────┬────────────────────────────────┐
│ Yan panel    │ Harita (tam yükseklik)         │
│ 380 px       │  sağ üstte kontrol kümesi      │
│              │  alt ortada oynatma kapsülü    │
│  sayfa:      │  sol altta hava açıklaması     │
│  plan /      │                                │
│  sonuç /     │                                │
│  detay       │                                │
└──────────────┴────────────────────────────────┘
```

Telefonda: harita üstte (sabit yükseklik, "Büyüt" ile genişler), panel altta bir
"sheet" gibi (üstte tutamaç, yuvarlak üst köşeler).

### Plan sayfası

- Büyük başlık "RotaHava", alt satır tek cümle.
- Hatırlatmalar grubu (varsa).
- Grup 1: Nereden / Nereye, iki satır tek kutuda, solda konum simgeleri ve noktalı
  bağlayıcı, sağda yer değiştirme düğmesi.
- Grup 2: Çıkış tarihi ve saati, Ayarlar tarzı satırlar (etiket solda, denetim sağda).
- Grup 3: Ara noktalar. Her satır: kırmızı eksi düğmesi, yer alanı, tür menüsü
  (Geçiş/Mola), dakika; satır sonunda yukarı/aşağı. Altında "Geçiş noktası ekle" ve
  "Mola ekle" satırları (yeşil artı simgesi).
- Dolgulu mavi birincil düğme "Rotayı hesapla". Altında "Örnek: Ankara → İstanbul" bağlantısı.
- Kayıtlı rotalar grubu.

### Sonuç sayfası

- Gezinme çubuğu: sol "‹ Düzenle".
- Başlık: "Ankara → İstanbul", alt satır "Çıkış 09:00 · 4 il"; mola satırı.
- Üç istatistik: Tahmini varış (vurgulu), Süre, Mesafe.
- Eylem şeridi (Rehber uygulamasındaki gibi 4 kutu): Karşılaştır, Kaydet, Paylaş, Hatırlat.
  Panelleri aynı yerde açılır.
- "Yolda hava": öne çıkan olaylar listesi (simge, başlık, il · saat, sağda chevron).
- Satırlar: "Rota seçenekleri" (açılır), "Mola ekle".
- "Güzergâhtaki iller": dikey zaman çizgisi; her satır sıra noktası, il adı, giriş saati,
  mesafe/süre, sağda sıcaklık ve hava simgesi. Seçili satır vurgulu. Satır menüsü (⋯) ile gizle.
- Kaynaklar alt yazısı.

### Detay sayfası

- Gezinme çubuğu: "‹ Güzergâh".
- İl adı büyük başlık, "Hava tahmini · 11:20".
- Hava Durumu uygulaması gibi büyük, ince ağırlıklı sıcaklık; durum ve simge.
- Ek sinyaller (sis, rüzgâr, 0 °C altı) kapsül olarak.
- Ölçümler: etiket solda, değer sağda, gruplanmış liste.
- Düğmeler: "Haritada göster" (tonlu), "Rotayı düzenle".
- Geçiş ayrıntıları açılır listesi.

## Görsel sistem

- Yazı: `-apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", system-ui`.
  Ölçek: Large Title 34/700, Title1 28/700, Title2 22/700, Headline 17/600, Body 17,
  Subheadline 15, Footnote 13, Caption 12/11. Sayılarda `tabular-nums`.
- Renk (açık / koyu): label #000 / #fff; secondaryLabel rgba(60,60,67,.6) /
  rgba(235,235,245,.6); separator rgba(60,60,67,.29) / rgba(84,84,88,.6);
  grouped bg #F2F2F7 / #000; hücre #fff / #1C1C1E; tint systemBlue #007AFF / #0A84FF;
  hata systemRed; ekleme systemGreen.
- Köşe: hücre grubu 10 px, düğme 12 px, kapsül 999 px.
- Harita: açık bej kara (#F3F0EA), açık mavi su (#CFE3F3); koyu modda #2A2A2C / #141A22.
  Rota: koyu gri çizgi beyaz kenarlı; seçili kesim mavi; hava kesimleri sistem renkleri.
- Simgeler: SF Symbols havasında 24 px, 1.6 px çizgi, yuvarlak uçlar; `icons.svg` içinde.

## Uygulama notları (kurucu için)

- `app.js`'deki `rh-` id sözleşmesi korunur; HTML ve CSS sıfırdan yazılır, JS yalnızca yapıya
  bağlı yerlerde (harita yerleşimi, detay sayfası gezinmesi, liste satırı yapısı, ara nokta
  düzenleyici, karşılaştırma kartları) güncellenir.
- Harita artık her sayfada görünür; plan yokken Türkiye'ye sığdırılır.
- Source Sans 3 yazı tipi dosyaları kaldırılır.
