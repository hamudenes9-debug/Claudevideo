# Mini Sohbet YZ

Mobil uyumlu siyah-beyaz sohbet arayüzü; üye e-posta listesi, elle duyuru ve web sayfası değişiklik takibiyle birlikte çalışır. Sohbet ekranını tek başına `index.html` olarak açabilirsin; e-posta/site takibi için bu repodaki backend'i de çalıştırmak gerekir.

## Özellikler

- Türkçe, mobil öncelikli sohbet arayüzü; sohbet geçmişi tarayıcıda saklanır.
- Mesaj başına **15.000 kelime** sınırı.
- Yönetim panelinden e-posta üyesi ekleme/kaldırma.
- Gmail SMTP ile üyelere tek tek e-posta gönderme (adresler birbirine gösterilmez).
- Sayfaları 15 dakikada bir kontrol etme; metin değişikliği algılanınca otomatik e-posta.
- Panelde elle duyuru veya sohbette `hotstudio.itch.io güncellemesini bildir` komutuyla onaylı toplu duyuru.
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

## GitHub Pages ile statik arayüz

`main` dalındaki Pages workflow'u yalnızca `index.html` dosyasını GitHub Pages'e dağıtır. Site adresi: `https://hamudenes9-debug.github.io/Claudevideo/`. Pages HTML/CSS/JavaScript barındırır; Python backend çalıştırmadığı için Gmail gönderimi ve otomatik takip tek başına Pages üzerinde çalışmaz.

E-posta özelliklerini açmak için aşağıdaki Python backend'ini ayrıca bir web host'a dağıt. Sonra `index.html` içindeki `<meta name="api-base-url" content="">` değerini API sunucusunun HTTPS adresine ayarla. Backend ortam değişkeninde `CORS_ORIGINS=https://hamudenes9-debug.github.io` kullan. API tokenı yine yönetim panelinde girilir; SMTP şifresi yalnızca backend secret'larında kalır.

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
