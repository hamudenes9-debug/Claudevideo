# Mini Sohbet YZ

Mobil uyumlu siyah-beyaz sohbet arayüzü. Yönetim panelinden e-posta üyelerini ekle; sohbete `Yayınla: duyuru metni` yazıp onaylayınca Gmail API backend'i üyelere e-posta gönderir ve Drive'a arşivler. APK hostsuz da açılır, ancak otomatik e-posta gönderimi ve Drive entegrasyonu için backend gerekir.

## Özellikler

- Türkçe, mobil öncelikli sohbet arayüzü; sohbet geçmişi tarayıcıda saklanır.
- Mesaj başına **15.000 kelime** sınırı.
- Yönetim panelinde kişi adı, e-posta ve klasör/grup ile üyeleri ekleme; klasörlere göre listeleme ve kaldırma.
- Sohbette `Yayınla: Yeni içerik yayında! https://example.com` yaz; onaydan sonra backend her üyeye ayrı e-posta gönderir.
- Hostsuz modda üyeler cihazda saklanır ve aynı komut, alıcıları BCC'ye koyan manuel e-posta taslağı açar.
- Qwen2.5-3B-Instruct Q4_K_M yerel modelini telefona isteğe bağlı indirip sohbeti çevrimdışı çalıştırma. İlk indirme yaklaşık 1,93 GB; model APK’ya eklenmez. Model gelen kutusuna erişmez ve tek başına e-posta göndermez.
- Gmail API ile kişiye özel selamlama; üyelere ayrı ayrı ileti gönderilir, alıcı adresleri birbirine gösterilmez. Kullanıcı OAuth ile Google hesabını bağlar; gönderim yalnızca `Yayınla:` komutu ve açık onayla yapılır, ardından Drive arşivi oluşturulur.
- Google Drive'dan Docs, Sheets, Slides ve düz metin belgelerini sohbete bağlam olarak alıp modelden içerik hakkında yanıt/taslak isteme.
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

Ardından `http://localhost:8080` adresini aç, üstteki üye simgesine dokun ve `ADMIN_TOKEN` değerini gir. Yönetici anahtarı tarayıcıda yalnızca sekme belleğinde tutulur.

### Kişiler ve klasörler

Kişi eklerken ad, e-posta ve isteğe bağlı klasör adını gir. Duyuru varsayılan olarak tüm üyeye gider. Sohbette `Yayınla: Yeni içerik yayında! https://example.com` yaz; uygulama alıcı sayısını ve metin önizlemesini gösterip onay ister. Onaylarsan e-posta backend üzerinden gönderilir.

## Hostsuz kullanım

Üstteki üye simgesinden yönetim panelini açıp **Hostsuz, bu cihazda kullan** seç. Eklediğin kişiler yalnızca o cihazdaki uygulama/tarayıcı depolamasında kalır; cihazlar arasında eşitlenmez ve uygulama verileri temizlenirse kaybolabilir. Sohbete `Yayınla: duyuru metni` yazınca alıcıları BCC'de olan bir taslak açılır; e-posta uygulamasında kontrol edip Gönder'e basman gerekir. Google OAuth secret'ı veya tokenı APK'ya/HTML'e ekleme.

Onaydan sonra e-postayı uygulamanın otomatik göndermesi için aşağıdaki backend gerekir.

## Android APK

Uygulama Capacitor WebView kabuğuyla Android APK olarak paketlenir. Hostsuz mod APK içinde çalışır ve e-posta taslağı açar. Onaydan sonra otomatik gönderim için yönetim panelinden HTTPS backend adresini girmen gerekir.

- Otomatik APK: GitHub Actions → **Build Android APK** workflow'u. Başarılı çalışmada `mini-sohbet-yz-debug-apk` artifact'ini indir.
- Yerel derleme için Node.js 22+, Java 21 ve Android SDK API 36 gerekir:

```sh
npm ci
npx cap add android       # ilk kurulumda bir kez
npm run android:debug
```

Çıktı: `android/app/build/outputs/apk/debug/app-debug.apk`. Bu debug imzalı, cihaza kurulabilir test APK'sıdır; Play Store dağıtımı için ayrıca kendi release imza anahtarın gerekir.

## GitHub Pages ile statik arayüz

`main` dalındaki Pages workflow'u yalnızca `index.html` dosyasını GitHub Pages'e dağıtır. Site adresi: `https://hamudenes9-debug.github.io/Claudevideo/`. Pages HTML/CSS/JavaScript barındırır; Python backend çalıştırmadığı için üyelere otomatik e-posta gönderimi tek başına Pages üzerinde çalışmaz.

E-posta özelliklerini açmak için aşağıdaki Python backend'ini ayrıca bir web host'a dağıt. Sonra yönetim panelindeki API adresi alanına backend HTTPS adresini yaz. Backend ortam değişkeninde GitHub Pages ve Capacitor origin'lerini `CORS_ORIGINS` listesine ekle. Yönetici tokenı yalnızca panelde girilir; OAuth client secret ve Google refresh token backend'de kalır.

## Python backend'ini internette yayınlama

Bir Python web servisi oluştur, `requirements.txt` kurulsun ve şu komutla başlasın:

```sh
gunicorn --workers 1 --threads 8 --bind 0.0.0.0:$PORT server:app
```

Host panelinin **secret environment variables** bölümüne şunları ekle:

- `ADMIN_TOKEN`: uzun ve rastgele bir yönetici anahtarı.
- Google OAuth client ID uygulama backend’inde önceden tanımlıdır (`942071131458-m9iumhbjqpshppr8ulvaf6dsfe3mtqf2.apps.googleusercontent.com`); farklı bir client kullanacaksan `GOOGLE_CLIENT_ID` ile override et. `GOOGLE_CLIENT_SECRET` Google Cloud Console’daki **Web application** OAuth client secret’ıdır ve yalnızca backend secret olarak saklanmalıdır; APK’ya veya `google-services.json` içine ekleme.
- `GOOGLE_REDIRECT_URI`: Tam olarak backend callback adresi, ör. `https://api.example.com/oauth/google/callback`. Google Cloud Console → Credentials → ilgili Web OAuth client → Authorized redirect URIs alanına da bu URI’yi aynen ekle.
- `GOOGLE_TOKEN_ENCRYPTION_KEY`: `cryptography.fernet.Fernet.generate_key()` ile oluşturulmuş kalıcı anahtar. Backend, kullanıcı refresh token’ını SQLite’ta bu anahtarla şifreler. Veritabanı ve anahtarı yedekle; anahtarı değiştirirsen kullanıcı Google hesabını yeniden bağlamalıdır.
- Google Cloud’da Gmail API ve Google Drive API etkin olmalı. OAuth consent screen’de `openid`, `https://www.googleapis.com/auth/userinfo.email`, `https://www.googleapis.com/auth/gmail.send`, `https://www.googleapis.com/auth/drive.readonly` ve `https://www.googleapis.com/auth/drive.file` kapsamlarını tanımla; uygulama Testing durumundaysa hesabını test user olarak ekle. Google OAuth doğrulaması gerekebilir.
- `google-services.json` Android Firebase yapılandırmasıdır; bu backend OAuth akışında doğrudan kullanılmaz. Dosya/secret APK’ya kopyalanmamalıdır.
- Google hesabı bağlanınca Gmail API ile her üyeye ayrı e-posta gönderilir; gönderimden sonra Drive’a bir `.txt` arşivi yazılır. Google Docs, Sheets, Slides ve düz metin belgeleri yönetim panelinden sohbet bağlamına içe alınabilir; PDF/ikili dosyalar desteklenmez.
- `DATA_DIR` kalıcı disk olmalı (SQLite üye/token veritabanı burada tutulur); OAuth şifreleme anahtarı deployment’lar arasında sabit kalmalıdır.
### Telefonda 3B model

Üstteki **3B modelini indir** düğmesine dokun. Uygulama yaklaşık 1,93 GB boyutundaki Qwen2.5-3B-Instruct Q4_K_M GGUF modelini ilk kez indirir ve uygulamanın özel depolamasında tutar; indirme tamamlanınca belleğe yükler. Sonraki sohbetler çevrimdışı ve cihazda çalışır. İndirme Wi-Fi üzerinden önerilir; model dosyası APK’ya dahil edilmez. Uygulama ayarlarından verileri temizlersen model dosyası da silinir.

Modelin 2.048 token bağlam sınırı vardır; çok uzun mesajlarda önceki sohbetin bir bölümü kullanılmayabilir. Galaxy A37 5G’nin Türkiye’de satılan 8 GB RAM varyantı hedeflenmiştir; ilk yüklemede diğer ağır uygulamaları kapatmak yardımcı olabilir. Her cihazda hız/RAM davranışı farklıdır.
- `APP_PUBLIC_URL`: uygulamanın HTTPS adresi (ör. `https://uygulamam.example.com`); abonelikten çıkış bağlantıları için gereklidir.
- `DATA_DIR`: kalıcı disk/volume yolu (ör. `/var/data`).
- `CORS_ORIGINS`: izin verilen web origin'leri, virgülle ayrılmış; ör. `https://hamudenes9-debug.github.io,https://localhost,capacitor://localhost`.

**OAuth client secret, şifreleme anahtarı veya `ADMIN_TOKEN` değerini HTML/JavaScript'e, Git'e ya da sohbete koyma.** Host'ta kalıcı disk bağla ve SQLite kullanırken tek uygulama örneği çalıştır; veritabanı üyeleri ve şifreli Google tokenını saklar.

Sohbete `Yayınla: Yeni içerik yayında! https://example.com` yaz. Uygulama alıcı sayısını ve metin önizlemesini gösterir; açık onaydan sonra backend Gmail API ile her üyeye ayrı ileti gönderir ve Drive'a arşivler. İçe alınan Drive belgesi aktif sayfa oturumunda tutulur; yanıtı internet bağlantısı olmadan telefondaki 3B model üretir. Üyeleri yalnızca bildirim almayı kabul etmiş kişiler arasından ekle.

## Güvenlik ve sınırlar

- Google OAuth refresh tokenı backend veritabanında Fernet ile şifrelenir; client secret ve şifreleme anahtarı yalnızca sunucu ortamındadır.
- Üye ve duyuru API'leri `Authorization: Bearer <ADMIN_TOKEN>` ile korunur.
- Yayınlama yalnızca sohbet komutu ve açık onaydan sonra gerçekleşir; arka plan site e-postaları devre dışıdır.
- Gmail API ile gerçek gönderim için kendi Google hesabını yönetim panelinden OAuth ile bağla; gönderimden önce alıcı sayısı/metin gösterilir ve açık onay alınır.
- 3B model indirildikten sonra genel sohbet ve mail taslakları telefonda yerel olarak üretilir. Model dosyası sohbet metinlerini herhangi bir yapay zekâ sunucusuna göndermez.
