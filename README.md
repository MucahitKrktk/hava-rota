# RotaHava

RotaHava, Türkiye’deki bir otomobil yolculuğunda güzergâhtan tahminen geçileceği saatte beklenen havayı gösterir. Durulmadan geçilen iller de sonuçta yer alır. Ne zaman yola çıkılacağına kullanıcı karar verir; uygulama yol boyunca beklenen hava olaylarını ve ne zaman denk geleceklerini bildirir. Telefonda ana ekrana eklenebilen bir web uygulamasıdır.

## Çalıştırma

Java 21 veya üzeri, Maven ve internet bağlantısı gerekir. `hava_rota` dizininden çalıştır.

```sh
mvn -f backend/pom.xml test
mvn -f backend/pom.xml spring-boot:run
```

İnternet olmadan denemek için çevrimdışı Ankara → İstanbul örneğini açan `demo` profilini kullan:

```sh
mvn -f backend/pom.xml spring-boot:run -Dspring-boot.run.profiles=demo
```

Tarayıcıda [RotaHava](http://127.0.0.1:8080/index.html) adresini aç. Başlangıç ve varış için Türkiye’de bir il veya ilçe adı gir. Aynı adlı ilçeleri `Merkez, İl` biçimiyle ayırabilirsin. **Konumumdan başla** cihaz konumunu başlangıç yapar; sunucu `Konumum (39.9208, 32.8541)` gibi Türkiye içindeki bir koordinatı da kabul eder. Çıkış tarihi ve saati Türkiye saatine göredir. **Durak ekle** ile yol üzerinde bir yer eklenir: mola süresi yazılırsa sonraki saatler o kadar kayar, boş bırakılırsa yalnızca oradan geçilir. Güzergâh duraklarla yeniden hesaplanır.

Sonuç ekranı en üstte tek cümlelik bir özet verir: en ciddi hava olayı ya da yolun temiz olduğu. Altında diğer olaylar, geçilen dağ geçitleri (Bolu Dağı, Ilgaz, Kop, Salmankaş, Kızıldağ, Güzeldere, Sertavul, Gülek Boğazı) ve geçiş saatleri, karanlıkta sürülen süre ve çıkışa 3 günden fazla varsa tahminin değişebileceği notu yer alır. Islak yol ile 1 °C ve altı sıcaklık birlikteyse **Buzlanma riski** gösterilir. Kış koşullarında KGM yol durumu bağlantısı ve Alo 159 eklenir. Karanlık süresi yaklaşık gün doğumu ve batımı hesabıyla bulunur ve yol şeridinde taralı gösterilir.

**En iyi saat**, aynı rotayı seçilen saatin 6 saat öncesinden 12 saat sonrasına kadar iki saatte bir karşılaştırır ve hava olaylarının ciddiyetine ve süresine göre en hafif havayı işaretler. Karanlık bu karşılaştırmaya girmez; çıkış saatine kullanıcı karar verir. **Dönüş**, yerleri ve durakları ters çevirip çıkışı varıştan yaklaşık bir saat sonrasına koyar. **Rota seçenekleri** yalnızca durak yokken ve OSRM ikinci bir yol bulduğunda görünür. Hesaplanan rotalar **Son aramalar** listesine kendiliğinden eklenir ve tarayıcıda saklanır. Paylaşım bağlantısı, açıldığı RotaHava adresinde formu rota bilgileriyle doldurur.

**Hatırlat**, Java sunucusuna çıkıştan önce tahmini yeniden kontrol etme görevi verir. Sunucu çalıştığı sürece kontrol tarayıcı kapalıyken de yapılır. Bildirim izni verildiyse sonuç Web Push ile cihaza bildirim olarak gönderilir; izin yoksa sonuç uygulama açılınca hatırlatmalar listesinde görünür. Web Push ve ana ekrana ekleme yalnızca HTTPS üzerinden ya da `localhost`'ta çalışır; iPhone'da önce uygulamanın ana ekrana eklenmesi gerekir. Sunucu yalnızca Google, Mozilla, Apple ve Microsoft bildirim servislerine gönderim yapar.

Sunucu ilk açılışta bildirim imza anahtarını (VAPID) `./data/vapid.json` dosyasına yazar; dosya silinirse kayıtlı cihazların yeniden izin vermesi gerekir. Yol `rotahava.vapid-file`, bildirimlerdeki iletişim adresi `rotahava.push-contact` (`mailto:` ile) ayarıyla değiştirilir; yayına almadan önce kendi adresini yaz. Hatırlatma kayıtlarının varsayılan yolu `./data/reminders.json` olup `rotahava.reminders-file` ile değiştirilebilir.

`POST /api/v1/trip-plans` örnek istek gövdesi aşağıdaki gibidir. Canlı hava tahmini için çıkış tarihini bugüne veya yakın bir güne ayarla.

```json
{
  "origin": "İzmir",
  "destination": "Bursa",
  "departureAt": "2026-11-10T09:00:00+03:00",
  "stops": [{"location": "Manisa", "minutes": 45}]
}
```

`stops` isteğe bağlıdır. En fazla 10 durak gönderilebilir; her durak 0–1440 dakika olabilir ve 0 yalnızca oradan geçmek demektir. İstek sırası durak sırasıdır. Yanıt zamanları UTC’dir.

## Veri kaynakları ve hesaplama

- Yer adları [Open-Meteo Geocoding](https://open-meteo.com/en/docs/geocoding-api) ile çözülür. İl merkezi adı farklıysa Hatay için Antakya, Kocaeli için İzmit, Sakarya için Adapazarı kullanılır.
- Karayolu güzergâhı ve sürüş süreleri [FOSSGIS OSRM](https://routing.openstreetmap.de/about.html) ve [OpenStreetMap](https://www.openstreetmap.org/copyright) verisinden gelir. OSRM süresi yaklaşık olup canlı trafik içermez. Mola süreleri sonraki geçiş saatlerine eklenir.
- Yol çizgisi 81 ilin sınırlarıyla kesiştirilir. İki ucu aynı ilde olan en fazla 5 kilometrelik veri boşlukları o ile dahil edilir. İl giriş ve çıkışlarında, yaklaşık her 15 kilometrede ve duraklarda [Open-Meteo](https://open-meteo.com/en/docs) saatlik tahmini sorgulanır. İl sınırı verisi [geoBoundaries TUR ADM1](https://www.geoboundaries.org/api/current/gbOpen/TUR/ADM1/) verisinin `9469f09` sürümünden alınmıştır. Kaynağı OpenStreetMap, belirtilen lisansı [CC BY-SA 2.0](https://creativecommons.org/licenses/by-sa/2.0/)’dır.
- Tahmin, UTC’ye göre bugün ve sonraki altı gün için sorgulanır. Tahminin bulunmadığı saatlerde API `UNAVAILABLE` döndürür. Ulaşılamayan dış servisler `502`, bulunamayan veya belirsiz yer ve bulunamayan rota `422`, geçersiz istekler `400` döndürür. Rota istekleri bekleme sınırını aşarsa API yeniden deneme süresiyle birlikte `503` döndürür.
- Varsayılan sağlayıcılar yerel, düşük hacimli ve ticari olmayan kullanım içindir. FOSSGIS’e saniyede en fazla bir rota isteği gönderilir. Sunucu adresleri `rotahava.routing-url`, `rotahava.geocoding-url` ve `rotahava.forecast-url` ayarlarıyla değiştirilebilir.

`geometry` haritada çizilen sıralı yol koordinatlarını içerir. `route` geçiş ve mola saatleriyle hava örneklerini, `geometryIndex` ise örneğin haritadaki yerini taşır. `provinces` ardışık il geçişlerini ve kartta gösterilecek tahmini içerir. Aynı ile tekrar girilirse yeni bir geçiş olarak görünür.

`infrastructure/live` gerçek veri sağlayıcılarını, `infrastructure/push` Web Push gönderimini, `application` saat ve tahmin eşleştirmesini ve hatırlatmaları, `api` REST sözleşmesini içerir. Arayüz `backend/src/main/resources/static` altında, derleme adımı olmayan düz JavaScript modülleridir. Çevrimdışı Ankara → İstanbul örneği yalnızca `demo` Spring profiliyle açılır.
