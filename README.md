# RotaHava

RotaHava, Türkiye’deki bir otomobil yolculuğunda güzergâhtan tahminen geçileceği saatte beklenen havayı gösterir. Mola isteğe bağlıdır. Durulmadan geçilen iller de sonuçta yer alır.

## Çalıştırma

Java 21 veya üzeri, Maven ve internet bağlantısı gerekir. `hava_rota` dizininden çalıştır.

```sh
mvn -f backend/pom.xml test
mvn -f backend/pom.xml spring-boot:run
```

Tarayıcıda [RotaHava](http://127.0.0.1:8080/index.html) adresini aç. Başlangıç ve varış için Türkiye’de bir il veya ilçe adı gir. Aynı adlı ilçeleri `Merkez, İl` biçimiyle ayırabilirsin. Çıkış tarihi ve saati Türkiye saatine göredir. Mola seçiminde il adı o ilin merkezindeki bir durak olarak kullanılır ve güzergâh yeniden hesaplanır.

İl ve ilçe önerileri yazarken görünür. Arayüz Apple Human Interface Guidelines'a göre kurulmuştur: harita tuval, yan panel plan → sonuç → il detayı sayfaları arasında gezinir; telefonda panel haritanın altında bir sayfa olarak açılır. Sonuçta **Yolda hava** listesinden ilgili ilin detayına ve haritadaki kesime gidebilir, **Karşılaştır** ile aynı rotayı ve molaları iki farklı çıkış saati için görebilirsin. Kayıtlı rotalar tarayıcıda saklanır. Paylaşım bağlantısı, açıldığı RotaHava adresinde formu rota bilgileriyle doldurur.

**Hatırlat**, Java sunucusuna çıkıştan önce tahmini yeniden kontrol etme görevi verir. Sunucu çalıştığı sürece kontrol tarayıcı kapalıyken de yapılır. Sonucu uygulamaya döndüğünde hatırlatmalar listesinde görürsün. Cihaz bildirimi için desteklenen tarayıcıda uygulamanın açık olması ve bildirim izni gerekir. Sunucu kayıtlarının varsayılan yolu `./data/reminders.json` olup `rotahava.reminders-file` ile değiştirilebilir.

`POST /api/v1/trip-plans` örnek istek gövdesi aşağıdaki gibidir. Canlı hava tahmini için çıkış tarihini bugüne veya yakın bir güne ayarla.

```json
{
  "origin": "İzmir",
  "destination": "Bursa",
  "departureAt": "2026-11-10T09:00:00+03:00",
  "stops": [{"location": "Manisa", "minutes": 45}]
}
```

`stops` isteğe bağlıdır. En fazla 10 mola gönderilebilir ve her mola 1–1440 dakika olabilir. İstek sırası mola sırasıdır. Yanıt zamanları UTC’dir.

## Veri kaynakları ve hesaplama

- Yer adları [Open-Meteo Geocoding](https://open-meteo.com/en/docs/geocoding-api) ile çözülür. İl merkezi adı farklıysa Hatay için Antakya, Kocaeli için İzmit, Sakarya için Adapazarı kullanılır.
- Karayolu güzergâhı ve sürüş süreleri [FOSSGIS OSRM](https://routing.openstreetmap.de/about.html) ve [OpenStreetMap](https://www.openstreetmap.org/copyright) verisinden gelir. OSRM süresi yaklaşık olup canlı trafik içermez. Mola süreleri sonraki geçiş saatlerine eklenir.
- Yol çizgisi 81 ilin sınırlarıyla kesiştirilir. İki ucu aynı ilde olan en fazla 5 kilometrelik veri boşlukları o ile dahil edilir. İl giriş ve çıkışlarında, yaklaşık her 15 kilometrede ve duraklarda [Open-Meteo](https://open-meteo.com/en/docs) saatlik tahmini sorgulanır. İl sınırı verisi [geoBoundaries TUR ADM1](https://www.geoboundaries.org/api/current/gbOpen/TUR/ADM1/) verisinin `9469f09` sürümünden alınmıştır. Kaynağı OpenStreetMap, belirtilen lisansı [CC BY-SA 2.0](https://creativecommons.org/licenses/by-sa/2.0/)’dır.
- Tahmin, UTC’ye göre bugün ve sonraki altı gün için sorgulanır. Tahminin bulunmadığı saatlerde API `UNAVAILABLE` döndürür. Ulaşılamayan dış servisler `502`, bulunamayan veya belirsiz yer ve bulunamayan rota `422`, geçersiz istekler `400` döndürür. Rota istekleri bekleme sınırını aşarsa API yeniden deneme süresiyle birlikte `503` döndürür.
- Varsayılan sağlayıcılar yerel, düşük hacimli ve ticari olmayan kullanım içindir. FOSSGIS’e saniyede en fazla bir rota isteği gönderilir. Sunucu adresleri `rotahava.routing-url`, `rotahava.geocoding-url` ve `rotahava.forecast-url` ayarlarıyla değiştirilebilir.

`geometry` haritada çizilen sıralı yol koordinatlarını içerir. `route` geçiş ve mola saatleriyle hava örneklerini, `geometryIndex` ise örneğin haritadaki yerini taşır. `provinces` ardışık il geçişlerini ve kartta gösterilecek tahmini içerir. Aynı ile tekrar girilirse yeni bir geçiş olarak görünür.

`infrastructure/live` gerçek veri sağlayıcılarını, `application` saat ve tahmin eşleştirmesini, `api` REST sözleşmesini içerir. Çevrimdışı Ankara → İstanbul örneği yalnızca `demo` Spring profiliyle açılır.
