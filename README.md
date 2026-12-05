# Tribün Live

**Maç canlı akar, yapay zekâ analist tehlikeli anı yakalar, tribün birkaç saniye içinde Evet/Hayır tahmin eder.**

Tribün Live, Monad üzerinde futbol için anlık bir tahmin piyasası. Atak ceza sahasına girdiğinde,
korner ya da penaltı çıktığında analist bir soru açar: *"Bu atak şutla bitecek mi?"* Fiyat
kalabalığın görüşüdür (Evet 30¢ = %30). Tahmin, an gelmeden zincirde kilitlenir; doğru bilenler
havuzu paylaşır ve kazanç cüzdana kendiliğinden düşer.

| | |
| --- | --- |
| Ağ | Monad Testnet (chainId 10143) |
| Kontrat | `TribunPredict` — [`0x5ab9fbdcb1cae9b66b3b72d03b2d9c158f8f5f91`](https://testnet.monadexplorer.com/address/0x5ab9fbdcb1cae9b66b3b72d03b2d9c158f8f5f91) |
| Doğrulama | [Sourcify full match](https://testnet.monadexplorer.com/contracts/full_match/10143/0x5ab9fbdcb1cae9b66b3b72d03b2d9c158f8f5f91/) |
| Oracle | `0xe02AF9A50F29C36C2CE4f7e637B06CAfF80E82f3` |

## Nasıl çalışır

1. **Fırsat motoru** (`tools/build_markets.py`) StatsBomb olay verisinden maçın tehlikeli anlarını
   çıkarır: ceza sahasına giren ataklar, kornerler, serbest vuruşlar, penaltılar, seri penaltı
   vuruşları ve 10 dakikalık gol pencereleri. 2022 finali için 59 tahmin üretir; 20'si Evet ile
   biter. Açılış olasılığı maçın kendi oranlarından ve xG'den gelir (Brier 0,189; yazı-tura 0,25).
2. **Sunucu** maçı canlıymış gibi 1x oynatır. Tahminin zamanı gelince oracle zincirde açar, karar
   anından en az 1,5 sn önce kilitler, an geçince gerçekte ne olduysa onunla sonuçlandırır.
   Boş anları atlar; sunumda "Fırsata atla" ile bir sonraki ana gidilir.
3. **Kontrat** (`TribunPredict.sol`) parimutuel Evet/Hayır havuzları tutar. Kasa her tahmine
   0,05 MON'u açılış olasılığına göre iki tarafa koyar (fiyat ilk saniyeden anlamlıdır). Kazananlar
   havuzun %98'ini payları oranında alır. Kimse kazanan tarafta değilse tahmin iptal, herkese iade.
   Geç bahis iki yerden reddedilir: oracle'ın kilit işlemi ve açılışta yazılan kilit zamanı.

**Dürüstlük notu:** analistin tespitleri ve açıklamaları veriden önceden üretilir ve replay'de
canlıymış gibi açılır; arayüzde "replay demo" etiketi vardır. Gelecekteki olaylar ve sonuçlar
tarayıcıya gönderilmez, yalnızca tahmin sonuçlandığında görünür.

## Neden Monad

- Tahmin penceresi birkaç saniye. 400 ms blok ve `eth_sendRawTransactionSync` ile bahis
  makbuzu gönderimle aynı çağrıda döner (testnet'te ~0,5–0,8 sn).
- Bir anda yüzlerce telefon aynı tahmine basar; yüksek kapasite bu ani yükü taşır.
- Oracle'ın aç/kilitle/sonuçlandır döngüsü her tahmin için 3 işlem; ucuz ve hızlı olmalı.

## Ekranlar

- `#/` telefon: canlı saha, tek dokunuşla Evet/Hayır, olası kazanç, sonuçlar, sıralama
- `#/big` büyük ekran: maç videosu ya da canlı saha, üstünde açık tahmin bandı, AI günlüğü,
  sıralama, canlı işlemler, katılım QR'ı
- `#/admin` yönetim: hazırla, başlat, fırsata atla, hız, botlar
- `#/demo` açılış: dönen telefon, sesli giriş

## Maç videosu

Yayın görüntüsü telif kapsamında; repoda ya da sitede video yoktur. İki seçenek:

- Büyük ekranda **V** tuşu → hakkına sahip olduğun bir kaydı seç. Dosya yüklenmez, o bilgisayarın
  tarayıcısında oynar. Devrelerin videodaki başlangıcını gir (`1:5.12,2:57.40,...`); video maç
  saatini kendiliğinden izler, atlamalarda konumunu düzeltir.
- Ya da sunucuda `VIDEO_URL` (dosya adresi veya hak sahibinin YouTube video kimliği) ve
  `VIDEO_SYNC` ayarla.

Video yoksa StatsBomb konum verisinden çizilen canlı saha gösterilir.

## Yapı

```
contracts/  TribunPredict.sol (+ önceki sürüm TribunMarket.sol), testler, deploy betikleri
server/     replay saati, tahmin zamanlayıcı + oracle, botlar, musluk, WebSocket, RPC vekili
web/        telefon, büyük ekran, yönetim, açılış
shared/     markets/ (tahminler), matches/, tracks/ (saha konumları), ABI, deployment adresleri
tools/      build_markets.py (fırsat motoru), import_statsbomb.py
```

## Yerelde çalıştırma

```bash
cd contracts && npm i && npm test               # 16 test
npm run node                                     # 400 ms bloklu yerel zincir
npm run deploy:predict:localhost                 # (ayrı terminal) kontrat + 20 MON kasa
cd ../server && npm i && npm run dev             # oracle + botlar + API (:8787)
cd ../web && npm i && npm run dev                # arayüz (:5173)
cd ../server && npm run smoke                    # uçtan uca: musluk → bahis → sonuç → ödeme
```

Tahminleri yeniden üretmek: `python3 tools/build_markets.py 3869685 wc2022-final`.

## Monad Testnet

```bash
cd server && npm run setup:testnet               # .env içine testnet anahtarları (git'e girmez)
# deployer'ı https://testnet.monad.xyz musluğundan doldur; oracle'a 10 MON'dan fazla gönder
cd ../contracts && HOUSE_FUND=5 npm run deploy:predict:monadTestnet
npx hardhat verify --network monadTestnet <adres> <oracle-adresi>
cd ../server && npm run dev:testnet && npm run smoke:testnet
```

**10 MON kuralı:** Monad, 10 MON'un altındaki bir hesabın 3 blok içindeki ikinci harcamasını geri
alır. Telefonlar ve botlar işlemlerini 1,4 sn arayla gönderir. Oracle 10 MON'un üstünde tutulur,
böylece tahminleri art arda açıp kapatabilir.

**Ücretli RPC yok:** sunucu okumaları ücretsiz Monad RPC'lerine dağıtır, 429'da sıradakine geçer.
Telefonlar zinciri sorgulamaz; havuzlar ve sıralama sunucunun yaydığı loglardan, kontratın
formülüyle tarayıcıda hesaplanır.

## Yayına alma

**Sunucu, Render:** `render.yaml` blueprint. `DEPLOYER_KEY`, `ORACLE_KEY`, `BOT_MNEMONIC`
değerlerini yerel `.env`'den gir; `ADMIN_TOKEN` otomatik üretilir.
**Arayüz, Vercel:** Root Directory `web`, `VITE_SERVER_URL=https://<servis>.onrender.com`.

Sunum akışı: [DEMO.md](DEMO.md). Tasarım ve kararlar: [PLAN-PREDICT.md](PLAN-PREDICT.md).

## Notlar

- Veri: [StatsBomb Open Data](https://github.com/statsbomb/open-data). Oyuncular ve kulüplerle bağı yoktur.
- Oracle bugün tek imza; sonraki adım birden çok veri sağlayıcı, itiraz süresi ve gerçek
  zamanlı veri akışında çalışan bir model.
- Testnet uygulaması; gerçek para yok.
