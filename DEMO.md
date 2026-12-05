# Tribün Live · Sunum akışı (~3 dk)

Projektörde `#/demo`, sunucu bilgisayarında `#/admin` açık. Telefonlar QR ile katılır.

## Hazırlık (sunumdan 5 dk önce)

1. Render adresini aç (ücretsiz plan uyuyorsa uyanır).
2. `#/admin` → **Hazırla**: yeni tur, botlar açık, hız 1x, boşlukları atla açık.
3. Video kullanacaksan projektör bilgisayarında `#/big` → **V** → dosyayı seç, devre başlangıçlarını gir.
4. Büyük ekranda **Sesi aç**.

## 0:00 · Açılış (`#/demo`)

Telefon dönerek gelir. "Maçı izle. AI anı yakalar. Saniyede tahmin et." QR ekrana gelince:
"Telefonunuzu çıkarın, cüzdan yok, testnet MON'u biz yüklüyoruz." Sağ ok ile `#/big`.

## 0:40 · Maç başlar

Panelde **Başlat**. "2022 Dünya Kupası finali, canlıymış gibi akıyor. Analist her pası izliyor."
Analist ilk "10 dakikada gol olur mu?" tahminini açar: fiyatı göster, "%24 diyor, siz ne diyorsunuz?"

## 1:00 · İlk fırsat

**Fırsata atla.** Atak ceza sahasına girer, bant videonun üstüne düşer:
"Di María ceza sahası önünde. Şutla bitecek mi? 8 saniyeniz var." Salondan bahisler canlı
işlemler şeridinde akar; geri sayım biter, tahmin zincirde kilitlenir, an gelir, sonuç ekrana
çarpar. "Kilit, top ayağa gelmeden zincirde. Golü yayında görüp sonradan oynamak mümkün değil."

## 1:50 · Penaltı

Bir kez daha **Fırsata atla** (23' Messi penaltısı). "Messi gole çevirecek mi? AI %78 diyor."
Sonuçla birlikte sıralama değişir: "Bilenlerin kazancı cüzdanlarına kendiliğinden düştü,
işlem 0,7 saniye."

## 2:30 · Kapanış

"Bugün replay ve önceden işlenmiş veri; yarın aynı motor canlı veri akışında çalışır. Monad'ın
400 ms bloğu olmadan birkaç saniyelik tahmin pazarı kurulamaz." Sıralamayı göster, bitir.

## Bir şey ters giderse

- Tahmin açılmıyor: panelde oracle'ın durumu için Render loglarına bak; **Yeni tur** her şeyi sıfırlar
  (açık tahminler iptal, herkese iade).
- Video kaydı kaydı: büyük ekranda **V** ile devre saniyelerini düzelt. Video hiç yoksa saha yeterli.
- Telefonlar gecikiyor: herkese açık RPC yoğun; işlemler sunucu vekilinden sıradaki RPC'ye geçer.
