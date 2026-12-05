# Tribün

**Maçı izlerken futbolcu hissesi al, her golde temettün saniyeler içinde cüzdanına düşsün.**

Tribün, Monad üzerinde canlı maç içi bir futbolcu hissesi piyasası. Her oyuncunun hissesi bir
bonding curve ile fiyatlanır, her al/sat %3 ücretle ödül havuzunu doldurur, maç olayları (gol,
asist, kurtarış) havuzun bir kısmını o oyuncunun hisse sahiplerine anında dağıtır.

> Oyuncu hissesi kategorisi [Football.fun](https://football.fun)'dan (Base) geliyor. Bizim
> katkımız maç *içinde* fiyatlama, olay başına temettü ve gecikme arbitrajına karşı snapshot.

| | |
| --- | --- |
| Ağ | Monad Testnet (chainId 10143) |
| Kontrat | `TribunMarket` — [`0x847981de5e32d7b6562b2f96403cc779c47880a9`](https://testnet.monadexplorer.com/address/0x847981de5e32d7b6562b2f96403cc779c47880a9) |
| Doğrulama | [Sourcify full match](https://testnet.monadexplorer.com/contracts/full_match/10143/0x847981de5e32d7b6562b2f96403cc779c47880a9/) |
| Oracle | `0xe02AF9A50F29C36C2CE4f7e637B06CAfF80E82f3` |

## Neden Monad

- Değer golden sonraki birkaç saniyede oluşur; herkes aynı anda alır. 400 ms blok ve yüksek
  kapasite bu ani yükü taşır.
- `eth_sendRawTransactionSync` ile makbuz gönderimle aynı çağrıda döner: "alındı" ekranı
  bekleme olmadan gelir (`web/src/chain.ts`, `server/src/tx.ts`).
- Gaz limit üzerinden ücretlendirildiği için kontrat döngüleri kısa tutuldu.

## Mekanik

- **Fiyat:** `p(s) = 0,01 + 0,0005 · s` MON. Al/sat aynı eğriden; rezerv her zaman tüm hisseleri
  geri almaya yeter (fuzz testi var).
- **Havuz:** her işlemden %3. Demo için sponsor tohumu (`fundPool`).
- **Temettü:** gol %5, asist %3, kurtarış %1, gol yemeden biten maç %3 (havuzun). Kartlar ve
  kendi kalesine gol 0; piyasa satışla cezalandırır.
- **Adalet:** temettü, olayı yazan bloğun **25 blok (~10 sn) öncesindeki** bakiyelere dağıtılır
  (OpenZeppelin `Checkpoints`). Golü canlı yayında görüp sonradan alan o golden pay alamaz.

## Yapı

```
contracts/  TribunMarket.sol, testler (Hardhat), deploy script
server/     maç tekrar motoru + oracle, simülasyon botları, testnet MON musluğu, WebSocket
web/        telefon ekranı (#/), büyük ekran (#/big), demo kontrol (#/admin)
shared/     matches/ (oynatılacak maçlar), tracks/ (saha konumları), ABI, deployment adresleri
tools/      import_statsbomb.py: StatsBomb açık verisinden maç üretir
```

## Gerçek maç: 2022 Dünya Kupası Finali

Sunucu varsayılan olarak Arjantin 3-3 Fransa finalini oynatır (`MATCH=wc2022-final`;
kurgusal maç için `MATCH=demo`). Goller, asistler, kartlar ve kurtarışlar gerçek dakikalarında
zincire yazılır (Messi 23', Di María 36', Mbappé 80' ve 81', Messi 108', Mbappé 118'); maç
uzatmalar dahil 141 dakika sürer ve penaltı sonucu tabelada gösterilir. Sahadaki top ve oyuncu
konumları, maçın her olayının kayıtlı konumundan çizilir; oyuncu değişiklikleri gerçek
dakikasında olur. Video kullanılmaz.

Sunucu açılışta bu maçın oyuncularını kontrata kaydeder ve gerekirse yeni bir maç açar.
Başka bir maç eklemek için:

```bash
python3 tools/import_statsbomb.py <match_id> <ad> <competition_id> <season_id>
```

Veri: [StatsBomb Open Data](https://github.com/statsbomb/open-data). Ekranlarda kaynak
olarak StatsBomb belirtilir. Testnet demosudur; oyuncular ve kulüplerle bir bağı yoktur.

## Yerelde çalıştırma

```bash
cd contracts && npm i && npm test          # 9 test
npm run node                                # 400 ms'de bir blok üreten yerel zincir
npm run deploy:localhost                    # (ayrı terminal)
cd ../server && npm i && npm run dev        # oracle + botlar + API (:8787)
cd ../web && npm i && npm run dev           # arayüz (:5173)
cd ../server && npm run smoke               # uçtan uca test: al → gol → temettü → talep
```

Tarayıcıda `http://localhost:5173/#/admin` → **Maçı başlat**. Telefon için aynı Wi-Fi'dan
`http://<bilgisayar-ip>:5173`.

## Monad Testnet

```bash
cd server && npm run setup:testnet          # .env içine yeni testnet anahtarları (git'e girmez)
# deployer adresini https://testnet.monad.xyz musluğundan doldurun, oracle'a ~1 MON gönderin
cd ../contracts && npm run deploy:monadTestnet
npx hardhat verify --network monadTestnet <adres> <oracle-adresi>   # Sourcify, anahtar gerekmez
cd ../server && npm run dev:testnet
npm run smoke:testnet                       # testnet üzerinde uçtan uca test
```

Telefonlar zinciri kendileri sorgulamaz: sunucu logları tek noktadan okuyup WebSocket ile
yayar, okumaları tek multicall ile yanıtlar (herkese açık RPC 429 döndürüyor). Tarayıcı RPC'ye
yalnızca işlem göndermek için gider; yoğun demoda `PUBLIC_RPC_URL` ile sağlayıcı anahtarlı
bir RPC verin.

## Yayına alma (Render + Vercel)

**Sunucu, Render (ücretsiz):** Dashboard → New → Blueprint → bu repo (`render.yaml`).
`DEPLOYER_KEY`, `ORACLE_KEY`, `BOT_MNEMONIC` değerlerini yerel `.env`'den girin; `ADMIN_TOKEN`
otomatik üretilir (demo kontrol şifresi, Render'ın Environment sekmesinde görünür).
Ücretsiz plan 15 dk istek gelmezse uyur: demodan birkaç dakika önce adresi açın.

**Arayüz, Vercel:** New Project → bu repo → Root Directory `web` →
Environment Variable `VITE_SERVER_URL=https://<render-servis-adı>.onrender.com` → Deploy.

**Ücretli RPC yok:** sunucu okumaları 4 ücretsiz Monad Testnet RPC'sine dağıtır ve 429'da
sıradakine geçer; telefonların işlemleri de sunucunun `/api/rpc` vekilinden aynı yolla gider.

**10 MON kuralı:** telefon cüzdanları 10 MON'un altında. Monad bu durumda aynı hesabın 3 blok
(~1,2 sn) içindeki ikinci harcamasını geri alır; arayüz ve botlar işlemlerini bu yüzden en az
1,4 sn arayla gönderir.

## Demo akışı (3 dk)

1. Telefon ekranında golcüden 5 hisse al; onay süresi ms olarak görünür.
2. `#/admin` → **Sonraki golden 20 sn önceye atla**.
3. GOL: tam ekran bildirim, temettü payın, büyük ekranda işlem/sn sıçraması.
4. Golden sonra alan botlar o golden 0 alır: adalet kuralı.

## Notlar

- Maç, takımlar ve oyuncular **kurgusaldır**; gerçek kişi, kulüp ya da maç değildir.
- Oracle bugün tek imza; sonraki adım birden çok veri sağlayıcı ve itiraz süresi.
- Testnet uygulaması; gerçek para yok.
