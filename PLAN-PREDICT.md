# Tribün Live · anlık futbol tahmin piyasası (tasarım)

Maç canlıymış gibi oynar; bir "AI analist" tehlikeli anları yakalayıp birkaç saniyelik Evet/Hayır
tahminleri açar. İnsanlar telefondan oynar, sonuç maçtaki gerçek olayla belirlenir.

## İlkeler
- **Oynanabilir:** tahminler yalnızca bir şey olacağı anlarda değil, her tehlikeli anda açılır.
  Sonuçlar karışıktır (final verisinde 59 tahminden 20'si Evet). Açılış olasılığı maçın kendi
  oranlarından veya StatsBomb xG'den gelir (Brier 0,189; yazı-tura 0,25).
- **Adil:** her tahmin karar anından en az 1,5 sn önce kilitlenir. Kontrat hem oracle'ın kilit
  işlemini hem de açılışta yazılan kilit zamanını uygular; geç gelen bahis reddedilir.
- **Dürüst:** "AI" tespitleri ve açıklamalar veriden önceden üretilir, replay'de canlıymış gibi açılır.
  Arayüzde "replay demo" etiketi bulunur. Testnet MON, gerçek para değildir.
- **Telif:** maç videosu repoya veya yayına konmaz. Oynatıcı takılabilir: hak sahibinin gömülebilir
  yüklemesi ya da sunumda yerel dosya (`VIDEO_URL`); yoksa veriden çizilen canlı saha.

## Tahmin türleri (tools/build_markets.py)
| Tür | Soru | Açılış → kilit | Sonuç |
| --- | --- | --- | --- |
| attack | "X atağı şutla bitecek mi?" | top tehlike bölgesine girince → en fazla 8 sn | aynı atakta şut |
| corner | "Kornerden 10 sn içinde şut?" | top dışarı çıkınca → korner atılmadan | 10 sn içinde şut |
| freekick | "Serbest vuruştan 10 sn içinde şut?" | faul → vuruş | 10 sn içinde şut |
| penalty / shootout | "X penaltıyı gole çevirecek mi?" | penaltı kararı / önceki vuruş → vuruştan önce | gol |
| window | "Önümüzdeki 10 dakikada gol?" | her 10 dakikada, 45 sn | pencerede gol |

## Kontrat (contracts/TribunPredict.sol)
Parimutuel Evet/Hayır havuzları, %2 ücret, kasa tohumu (öncül olasılığa göre), `open / lock /
resolve / voidMarket` (oracle), `bet / claim / payout` (oyuncu). Kazanan taraf boşsa iptal ve iade.

## Aşamalar
1. ✅ Fırsat motoru: `shared/markets/wc2022-final.json`
2. ✅ Kontrat + testler (16 test), testnet'te doğrulanmış
3. ✅ Sunucu: replay saati 1x, zamanlayıcı (open/lock/resolve), boşluk atlama, botlar, musluk, WebSocket
4. ✅ Arayüz: tek dokunuşla Evet/Hayır, geri sayım, olası kazanç, otomatik ödeme, sonuçlar,
   sıralama; büyük ekranda video/saha + tahmin bandı + AI günlüğü; yönetim paneli
5. ✅ Testnet dağıtımı ve uçtan uca duman testi; sunum akışı DEMO.md
