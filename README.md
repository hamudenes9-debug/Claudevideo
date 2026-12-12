# Mini Sohbet YZ

Mobil uyumlu siyah-beyaz sohbet arayüzü; cihazda saklanan kişi/klasör ve site listeleriyle veya backend destekli e-posta ve otomatik sayfa takibiyle kullanılabilir. Sohbet ekranını tek başına `index.html` olarak ya da APK'yı ayrı bir host olmadan açabilirsin; hostsuz modun sınırları aşağıdadır.

## Özellikler

- Türkçe, mobil öncelikli sohbet arayüzü; sohbet geçmişi tarayıcıda saklanır.
- Mesaj başına **15.000 kelime** sınırı.
- Yönetim panelinde kişi adı, e-posta ve klasör/grup ile kişiler ekleme; klasörlere göre listeleme ve kaldırma.
- Hostsuz modda kişiler, klasörler ve site listesi yalnızca bu cihazın tarayıcı depolamasında tutulur.
- Gmail SMTP ile kişiye özel selamlama içeren tekil e-postalar (alıcı adresleri birbirine gösterilmez); hostsuz modda ise alıcılar BCC alanında olan, kullanıcının gözden geçirip elle gönderdiği taslak açılır.
- Site takibini belirli bir klasöre veya tüm kişilere bağlama; sayfa değişikliğinde otomatik e-posta.
- Panelden klasör seçerek duyuru gönderme; sohbette `hotstudio.itch.io güncellemesini bildir klasör: Arkadaşlar` komutuyla onaylı duyuru.
- Her e-postada abonelikten çıkış bağlantısı.

## Yerelde çalıştırma

Python 3.10+ gerekir.

```sh
python -m venv .venv
. .venv/bin/activate        # Windows: .venv\\Scripts\\activate
pip install -r requirements.txt
cp .env.example .env        # Windows'ta dosyayı elle kopyala
```

`.env` dosyasındaki örnek değerleri kendi yerel geliştirme ayarlarınla değiştir. Ardından kabuğa aktar (veya host'ta doğrudan secret environment variables olarak tanımla):

```sh
set -a
. ./.env
set +a
python server.py
```

Ardından `http://localhost:8080` adresini aç, üstteki e-posta simgesine dokun ve `ADMIN_TOKEN` değerini gir. Yönetici anahtarı tarayıcıda yalnızca sekme belleğinde tutulur.

### Kişiler ve klasörler

Kişi eklerken ad, e-posta ve klasör adını gir. Örneğin `Ayşe Yılmaz`, `ayse@example.com`, `Arkadaşlar`. İlk kişi eklendiğinde klasör oluşur; aynı klasör adını seçerek kişileri gruplandırabilirsin. Takip/duyuru ekranında belirli klasörü veya tüm klasörleri seçebilirsin. Sohbet komutları da desteklenir: `hotstudio.itch.io takibe al klasör: Arkadaşlar` ve `hotstudio.itch.io güncellemesini bildir klasör: Arkadaşlar`.

## Hostsuz kullanım

Üstteki e-posta simgesinden yönetim panelini açıp **Hostsuz, bu cihazda kullan** seç. Kişileri klasörlere ekleyebilir ve elle bakacağın siteleri yerel listeye kaydedebilirsin. Bu veriler sadece o cihazdaki uygulama/tarayıcı depolamasında kalır; cihazlar arasında eşitlenmez ve uygulama verileri temizlenirse kaybolabilir. Hostsuz mod siteleri arka planda kontrol etmez ve otomatik e-posta göndermez. Bir güncellemeyi elle fark ettiğinde panelden veya sohbette `hotstudio.itch.io güncellemesini bildir` komutuyla e-posta taslağı aç; alıcılar BCC'ye eklenir, e-posta uygulamasında içeriği kontrol edip Gönder'e basman gerekir. Gmail SMTP uygulama şifresini APK'ya veya HTML'e ekleme.

Otomatik site takibi ve sunucudan e-posta gönderimi için aşağıdaki backend kurulumu gerekir.

## Android APK

Uygulama Capacitor WebView kabuğuyla Android APK olarak paketlenir. Hostsuz mod APK içinde çalışır. Otomatik site takibi ve backend üzerinden e-posta için yönetim panelinden HTTPS backend adresini girmen gerekir.

- Otomatik APK: GitHub Actions → **Build Android APK** workflow'u. Başarılı çalışmada `mini-sohbet-yz-debug-apk` artifact'ini indir.
- Yerel derleme için Node.js 22+, Java 21 ve Android SDK API 36 gerekir:

```sh
npm ci
npx cap add android       # ilk kurulumda bir kez
npm run android:debug
```

Çıktı: `android/app/build/outputs/apk/debug/app-debug.apk`. Bu debug imzalı, cihaza kurulabilir test APK'sıdır; Play Store dağıtımı için ayrıca kendi release imza anahtarın gerekir.

## GitHub Pages ile statik arayüz

`main` dalındaki Pages workflow'u yalnızca `index.html` dosyasını GitHub Pages'e dağıtır. Site adresi: `https://hamudenes9-debug.github.io/Claudevideo/`. Pages HTML/CSS/JavaScript barındırır; Python backend çalıştırmadığı için Gmail gönderimi ve otomatik takip tek başına Pages üzerinde çalışmaz.

E-posta özelliklerini açmak için aşağıdaki Python backend'ini ayrıca bir web host'a dağıt. Sonra yönetim panelindeki API adresi alanına backend HTTPS adresini yaz (web sürümünde meta etiketiyle de sabitlenebilir). Backend ortam değişkeninde `CORS_ORIGINS=https://hamudenes9-debug.github.io,https://localhost` kullan. API tokenı yine yönetim panelinde girilir; SMTP şifresi yalnızca backend secret'larında kalır.

## Python backend'ini internette yayınlama

Bir Python web servisi oluştur, `requirements.txt` kurulsun ve şu komutla başlasın:

```sh
gunicorn --workers 1 --threads 8 --bind 0.0.0.0:$PORT server:app
```

Host panelinin **secret environment variables** bölümüne şunları ekle:

- `ADMIN_TOKEN`: uzun ve rastgele bir yönetici anahtarı.
- `GMAIL_USER`: Gmail gönderen adresi.
- `GMAIL_APP_PASSWORD`: Google hesabında 2 adımlı doğrulamayı açtıktan sonra oluşturulan **uygulama şifresi**; normal Gmail şifreni kullanma.
- `APP_PUBLIC_URL`: uygulamanın HTTPS adresi (ör. `https://uygulamam.example.com`); abonelikten çıkış bağlantıları için gereklidir.
- `DATA_DIR`: kalıcı disk/volume yolu (ör. `/var/data`).
- `CORS_ORIGINS`: izin verilen web origin'leri, virgülle ayrılmış; ör. `https://hamudenes9-debug.github.io,https://localhost`.
- İsteğe bağlı `POLL_INTERVAL_SECONDS`: kontrol sıklığı; en az 300 saniye, varsayılan 900 saniye.

**Uygulama şifresini veya `ADMIN_TOKEN` değerini HTML/JavaScript'e, Git'e ya da sohbete koyma.** Gmail SMTP bağlantısı backend'den TLS üzerinden yapılır. Host'ta kalıcı disk bağla ve tek uygulama örneği/tek Gunicorn worker çalıştır; SQLite veritabanı ve zamanlanmış takip bu diskte saklanır.

Takip paneline veya sohbete örneğin `hotstudio.itch.io takibe al` yaz. İlk kontrol sayfanın mevcut durumunu kaydeder; ilk kontrolde e-posta gönderilmez. Sonraki kontrol aralıklarında görünür sayfa metni değişirse listeye bildirim gönderilir. Elle duyuru için `hotstudio.itch.io güncellemesini bildir` komutu onay sorar ve hemen gönderir.

Sadece bildirim almayı kabul etmiş kişileri listeye ekle. Otomatik izleme, erişilebilir HTML/metin sayfasının görünen metnini karşılaştırır; dinamik içerikler değişiklik gibi algılanabilir. Yerel/özel IP adresleri izleme için reddedilir.

## Güvenlik ve sınırlar

- SMTP uygulama şifresi sadece sunucu ortam değişkenindedir; arayüzden alınmaz veya API yanıtında gösterilmez.
- Üye/takip/duyuru API'leri `Authorization: Bearer <ADMIN_TOKEN>` ile korunur.
- Takip adreslerinde yerel ağ hedefleri ve standart dışı portlar engellenir.
- SMTP ayarları olmadan e-posta gönderilmez. Gerçek gönderimi doğrulamak için kendi Gmail hesabında uygulama şifresi ayarlayıp yayımlanmış sunucudan test et.
- Mini sohbet yanıtları kural tabanlıdır; gerçek bir büyük dil modeli değildir.
