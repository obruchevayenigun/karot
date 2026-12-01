# Karot Takip — Обручева 30 (алмазное бурение)

- **iPhone / bilgisayar:** https://obruchevayenigun.github.io/karot/ (Safari → Paylaş → Ana Ekrana Ekle)
- **Android APK:** https://github.com/obruchevayenigun/karot/releases/latest

Karot firmaları (Aliteq, Albur…) sahada açtıkları her deliği telefondan girer; Енигюн şefi/mühendisi onaylar veya reddeder. Onaylı kayıtlar tarihine göre КС dönemine düşer; firma bazında Excel (Toplam Özet + КС sayfaları + реестр) ve imzalı PDF akt alınır.

**Roller**
- **Admin:** her şey; kullanıcı ve firma ekler, firmaların birim fiyat listesini girer, akt başlığını ayarlar.
- **Şef / mühendis:** kayıt girer (doğrudan onaylı), taşeron kayıtlarını onaylar/reddeder (toplu onay da var), КС dönemi açar, Excel ve PDF alır.
- **Taşeron:** yalnız kendi firmasının kayıtlarını ve fiyatlarını görür; yeni karot girer, reddedileni düzeltip tekrar gönderir.

**Kayıt:** tarih, корпус, секция, этаж, тип (перекрытие / стена), Ø, толщина, кол-во, место/оси, fotoğraf. м.п. = толщина × кол-во. Çap, sözleşmedeki aralığa göre kaleme (поз. 1–26) otomatik eşlenir.

**İnternetsiz çalışma:** sinyal olmayan yerde girilen kayıtlar telefonda tutulur, internet gelince gönderilir. Kayıt numarası (К-001…) internet gelince verilir.

---

## Kurulum (bir kere)

### 1. Firebase projesi
1. https://console.firebase.google.com → **Proje ekle** → ad: `karot-obrucheva` → Google Analytics kapalı → Oluştur.
2. **Build → Authentication → Get started → Email/Password → Enable**.
3. Authentication → **Settings → Authorized domains → Add domain:** `obruchevayenigun.github.io`
4. **Build → Firestore Database → Create database** → konum **eur3 (Europe)** → Production mode.
5. Firestore → **Rules** → bu klasördeki `firestore.rules` içeriğini yapıştır → **Publish**.
6. ⚙️ **Project settings → General → Your apps → </> (Web)** → takma ad `karot` → Register. Çıkan `firebaseConfig` değerlerini `src/firebase-config.js` dosyasına yaz.

### 2. GitHub
1. `obruchevayenigun` organizasyonunda yeni **public** depo: `karot`.
2. Bu klasörün tamamını depoya yükle (main dalı).
3. Depo **Settings → Pages → Source: GitHub Actions**.
4. Her `main` gönderiminde APK derlenir (Releases) ve web sürümü yayınlanır.

### 3. İlk giriş
1. Uygulamayı aç → **Kayıt ol** → hesap oluştur → "Beni admin yap".
2. Admin paneli → **Firmalar ve fiyatlar:** ООО «Енигюн» ekle ve "Bizim firma" yap; Aliteq ve Albur'u ekle.
3. Her karot firmasında **Fiyatlar** → Aliteq için "Aliteq fiyatlarını doldur", Albur için kendi listesini gir; sözleşme no/tarihini yaz.
4. **Akt başlığı:** генподрядчик, объект, заказчик.
5. Taşeron çalışanları kendileri kayıt olur, firmasını seçer; admin onaylar.
6. **Hakediş (КС)** ekranında firma seç → **+ Yeni КС dönemi** (ör. Aliteq için КС-8, 31.10.2026'dan itibaren).

Firebase ücretsiz plan (Spark) yeterli: fotoğraflar sıkıştırılıp veritabanında saklanır.
