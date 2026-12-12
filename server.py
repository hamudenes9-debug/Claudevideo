"""Authenticated Gemini mail assistant and member-announcement backend.

Run with: gunicorn --workers 1 --threads 8 --bind 0.0.0.0:$PORT server:app
Keep Gemini, SMTP credentials, and ADMIN_TOKEN in server environment variables only.
"""
from __future__ import annotations

import hashlib
import hmac
import html
import ipaddress
import json
import os
import re
import secrets
import smtplib
import socket
import sqlite3
import time
import urllib.error
import urllib.parse
import urllib.request
from contextlib import contextmanager
from datetime import datetime, timezone
from email.message import EmailMessage
from html.parser import HTMLParser
from pathlib import Path

from flask import Flask, jsonify, request, send_from_directory

ROOT = Path(__file__).resolve().parent
DATA_DIR = Path(os.environ.get("DATA_DIR", str(ROOT / "data")))
DATA_DIR.mkdir(parents=True, exist_ok=True)
DB_PATH = DATA_DIR / "mini-sohbet.sqlite3"
POLL_SECONDS = max(300, int(os.environ.get("POLL_INTERVAL_SECONDS", "900")))
MAX_PAGE_BYTES = 2_000_000
MAX_MEMBERS = 5000
MAX_WATCHES = 100

app = Flask(__name__, static_folder=None)
app.config["MAX_CONTENT_LENGTH"] = 64 * 1024


@contextmanager
def db_connect():
    conn = sqlite3.connect(DB_PATH, timeout=15)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA busy_timeout = 15000")
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def init_db() -> None:
    with db_connect() as db:
        db.execute("PRAGMA journal_mode = WAL")
        db.executescript("""
            CREATE TABLE IF NOT EXISTS members (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL DEFAULT '',
                email TEXT NOT NULL COLLATE NOCASE UNIQUE,
                group_name TEXT NOT NULL DEFAULT 'Genel',
                unsubscribe_token TEXT NOT NULL UNIQUE,
                created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS watches (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                url TEXT NOT NULL UNIQUE,
                group_name TEXT NOT NULL DEFAULT '',
                fingerprint TEXT,
                checked_at TEXT,
                last_error TEXT,
                created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS mail_log (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                kind TEXT NOT NULL,
                url TEXT NOT NULL,
                sent_count INTEGER NOT NULL,
                created_at TEXT NOT NULL
            );
        """)
        member_columns = {row["name"] for row in db.execute("PRAGMA table_info(members)").fetchall()}
        if "name" not in member_columns:
            db.execute("ALTER TABLE members ADD COLUMN name TEXT NOT NULL DEFAULT ''")
        if "group_name" not in member_columns:
            db.execute("ALTER TABLE members ADD COLUMN group_name TEXT NOT NULL DEFAULT 'Genel'")
        db.execute("UPDATE members SET name=substr(email,1,instr(email,'@')-1) WHERE name='' OR name IS NULL")
        watch_columns = {row["name"] for row in db.execute("PRAGMA table_info(watches)").fetchall()}
        if "group_name" not in watch_columns:
            db.execute("ALTER TABLE watches ADD COLUMN group_name TEXT NOT NULL DEFAULT ''")


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def admin_ready() -> bool:
    return bool(os.environ.get("ADMIN_TOKEN", "").strip())


def smtp_ready() -> bool:
    return all(os.environ.get(key, "").strip() for key in ("GMAIL_USER", "GMAIL_APP_PASSWORD", "APP_PUBLIC_URL"))


def gemini_ready() -> bool:
    return bool(os.environ.get("GEMINI_API_KEY", "").strip())


def require_admin():
    expected = os.environ.get("ADMIN_TOKEN", "").strip()
    supplied = request.headers.get("Authorization", "")
    supplied = supplied[7:].strip() if supplied.lower().startswith("bearer ") else ""
    if not expected:
        return jsonify(error="Sunucuda ADMIN_TOKEN yapılandırılmamış."), 503
    if not supplied or not hmac.compare_digest(supplied, expected):
        return jsonify(error="Yönetici anahtarı geçersiz."), 401
    return None


def normalized_url(raw: str) -> str:
    raw = (raw or "").strip()
    if len(raw) > 2048:
        raise ValueError("URL en fazla 2048 karakter olabilir.")
    if not raw:
        raise ValueError("Bir web adresi gir.")
    if "://" not in raw:
        raw = "https://" + raw
    parsed = urllib.parse.urlsplit(raw)
    if parsed.scheme.lower() not in ("http", "https"):
        raise ValueError("Yalnızca http:// veya https:// adresleri desteklenir.")
    if not parsed.hostname or parsed.username or parsed.password:
        raise ValueError("Geçerli, kullanıcı bilgisi içermeyen bir web adresi gir.")
    if parsed.port not in (None, 80, 443):
        raise ValueError("Güvenlik için yalnızca standart web portları kabul edilir.")
    host = parsed.hostname.rstrip(".").lower()
    if host in ("localhost",) or host.endswith((".localhost", ".local", ".internal", ".lan")):
        raise ValueError("Yerel ağ adresleri izlenemez.")
    # Remove fragments; they are never sent to the server and should not make duplicate watches.
    return urllib.parse.urlunsplit((parsed.scheme.lower(), parsed.netloc.lower(), parsed.path or "/", parsed.query, ""))


def assert_public_destination(url: str) -> None:
    host = urllib.parse.urlsplit(url).hostname
    if not host:
        raise ValueError("URL sunucusu bulunamadı.")
    try:
        addresses = [ipaddress.ip_address(host)]
    except ValueError:
        try:
            answers = socket.getaddrinfo(host, None, type=socket.SOCK_STREAM)
            addresses = list({ipaddress.ip_address(row[4][0].split("%", 1)[0]) for row in answers})
        except (OSError, ValueError):
            raise ValueError("Web adresinin sunucusu çözümlenemedi.") from None
    if not addresses or any(not address.is_global for address in addresses):
        raise ValueError("Güvenlik için özel/yerel ağ adresleri izlenemez.")


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class VisibleText(HTMLParser):
    SKIP_TAGS = {"script", "style", "noscript", "svg"}

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.skip_depth = 0
        self.parts: list[str] = []

    def handle_starttag(self, tag, attrs):
        if tag.lower() in self.SKIP_TAGS:
            self.skip_depth += 1
        elif tag.lower() in {"br", "p", "div", "li", "h1", "h2", "h3", "section", "article"}:
            self.parts.append(" ")

    def handle_endtag(self, tag):
        if tag.lower() in self.SKIP_TAGS and self.skip_depth:
            self.skip_depth -= 1
        elif tag.lower() in {"br", "p", "div", "li", "h1", "h2", "h3", "section", "article"}:
            self.parts.append(" ")

    def handle_data(self, data):
        if not self.skip_depth:
            self.parts.append(data)


def fetch_fingerprint(raw_url: str) -> str:
    current = normalized_url(raw_url)
    opener = urllib.request.build_opener(NoRedirect())
    for _ in range(4):
        assert_public_destination(current)
        req = urllib.request.Request(current, headers={
            "User-Agent": "MiniSohbetYZ-UpdateMonitor/1.0 (+contact the site owner)",
            "Accept": "text/html,application/xhtml+xml;q=0.9,*/*;q=0.2",
        })
        try:
            with opener.open(req, timeout=15) as response:
                content_type = response.headers.get("Content-Type", "").lower()
                if content_type and "html" not in content_type and "text/plain" not in content_type:
                    raise ValueError("Takip edilen sayfa HTML/metin içeriği sunmuyor.")
                body = response.read(MAX_PAGE_BYTES + 1)
                if len(body) > MAX_PAGE_BYTES:
                    raise ValueError("Sayfa 2 MB sınırını aşıyor.")
                charset = response.headers.get_content_charset() or "utf-8"
                break
        except urllib.error.HTTPError as exc:
            if exc.code in (301, 302, 303, 307, 308) and exc.headers.get("Location"):
                target = urllib.parse.urljoin(current, exc.headers["Location"])
                current = normalized_url(target)
                continue
            raise ValueError(f"Web sayfası HTTP {exc.code} yanıtı verdi.") from None
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            raise ValueError(f"Web sayfasına ulaşılamadı: {str(exc)[:180]}") from None
    else:
        raise ValueError("Web sayfası çok fazla yönlendirme yaptı.")
    text = body.decode(charset, errors="replace")
    parser = VisibleText()
    try:
        parser.feed(text)
        visible = " ".join(" ".join(parser.parts).split())
    except Exception:
        visible = " ".join(text.split())
    if not visible:
        raise ValueError("Sayfada karşılaştırılabilir metin bulunamadı.")
    return hashlib.sha256(visible.encode("utf-8", errors="replace")).hexdigest()


def unsubscribe_url(token: str) -> str:
    base = os.environ.get("APP_PUBLIC_URL", "").strip().rstrip("/")
    return f"{base}/unsubscribe/{token}" if base else ""


def send_to_members(subject: str, body: str, group_name: str | None = None) -> int:
    if not smtp_ready():
        raise RuntimeError("Gmail SMTP yapılandırılmamış. Sunucuya GMAIL_USER, GMAIL_APP_PASSWORD ve APP_PUBLIC_URL ekle.")
    user = os.environ["GMAIL_USER"].strip()
    password = os.environ["GMAIL_APP_PASSWORD"].replace(" ", "").strip()
    with db_connect() as db:
        if group_name:
            members = db.execute("SELECT id,name,email,unsubscribe_token FROM members WHERE group_name=? ORDER BY id", (group_name,)).fetchall()
        else:
            members = db.execute("SELECT id,name,email,unsubscribe_token FROM members ORDER BY id").fetchall()
    if not members:
        raise RuntimeError(f"'{group_name}' klasöründe üye yok." if group_name else "Henüz e-posta üyesi eklenmemiş.")
    sent = 0
    failed = 0
    # Individual messages keep member addresses private from one another.
    with smtplib.SMTP_SSL("smtp.gmail.com", 465, timeout=25) as smtp:
        smtp.login(user, password)
        for member in members:
            msg = EmailMessage()
            msg["Subject"] = subject
            msg["From"] = user
            msg["To"] = member["email"]
            unsubscribe_link = unsubscribe_url(member["unsubscribe_token"])
            msg["List-Unsubscribe"] = f"<{unsubscribe_link}>"
            msg["List-Unsubscribe-Post"] = "List-Unsubscribe=One-Click"
            personalized = f"Merhaba {member['name'] or 'arkadaş'},\n\n{body}"
            msg.set_content(personalized + "\n\nE-posta bildirimlerini durdurmak için bu bağlantıyı aç:\n" + unsubscribe_link)
            try:
                refused = smtp.send_message(msg)
                if refused:
                    failed += 1
                else:
                    sent += 1
            except (smtplib.SMTPException, OSError):
                failed += 1
    if failed:
        app.logger.warning("SMTP rejected %d recipient message(s).", failed)
    if sent == 0:
        raise RuntimeError("Hiçbir e-posta gönderilemedi. Gmail SMTP ayarını kontrol et.")
    return sent


def announce(url: str, message: str, kind: str = "manual", group_name: str | None = None) -> int:
    parsed = urllib.parse.urlsplit(url)
    title = f"Web sitesi güncellemesi: {parsed.hostname}"
    body = f"{message.strip()}\n\nİncelenecek adres: {url}" if message.strip() else f"Takip edilen web sayfasında değişiklik algılandı.\n\nAdres: {url}"
    if group_name:
        body += f"\n\nBildirim klasörü: {group_name}"
    sent = send_to_members(title, body, group_name)
    with db_connect() as db:
        db.execute("INSERT INTO mail_log(kind,url,sent_count,created_at) VALUES(?,?,?,?)", (kind, url, sent, now_iso()))
    return sent


def poll_watches_once() -> None:
    with db_connect() as db:
        watches = db.execute("SELECT id,url,group_name,fingerprint FROM watches ORDER BY id").fetchall()
    for watch in watches:
        try:
            fingerprint = fetch_fingerprint(watch["url"])
            fingerprint_to_store = fingerprint
            if watch["fingerprint"] is not None and not hmac.compare_digest(watch["fingerprint"], fingerprint):
                try:
                    announce(watch["url"], "Otomatik takip sırasında sayfanın metin içeriğinde değişiklik algılandı.", "watch", watch["group_name"] or None)
                    error = None
                except Exception as exc:
                    # Keep the old fingerprint so the next poll retries a failed notification.
                    fingerprint_to_store = watch["fingerprint"]
                    error = str(exc)[:300]
            else:
                error = None
            with db_connect() as db:
                db.execute("UPDATE watches SET fingerprint=?,checked_at=?,last_error=? WHERE id=?",
                           (fingerprint_to_store, now_iso(), error, watch["id"]))
        except Exception as exc:
            with db_connect() as db:
                db.execute("UPDATE watches SET checked_at=?,last_error=? WHERE id=?", (now_iso(), str(exc)[:300], watch["id"]))


def monitor_loop() -> None:
    while True:
        try:
            poll_watches_once()
        except Exception:
            app.logger.exception("Website watch polling failed")
        time.sleep(POLL_SECONDS)


init_db()
# Announcement delivery is now user-triggered from chat; do not run background site polling.


@app.after_request
def harden_response(response):
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Cache-Control"] = "no-store" if request.path.startswith("/api/") else "no-cache"
    origin = request.headers.get("Origin", "")
    allowed_origins = {item.strip().rstrip("/") for item in os.environ.get("CORS_ORIGINS", "").split(",") if item.strip()}
    if origin and origin.rstrip("/") in allowed_origins:
        response.headers["Access-Control-Allow-Origin"] = origin
        response.headers["Access-Control-Allow-Methods"] = "GET, POST, DELETE, OPTIONS"
        response.headers["Access-Control-Allow-Headers"] = "Authorization, Content-Type"
        response.headers["Access-Control-Max-Age"] = "600"
        response.headers.add("Vary", "Origin")
    return response


@app.get("/")
def index():
    return send_from_directory(ROOT, "index.html")


@app.get("/api/status")
def status():
    error = require_admin()
    if error:
        return error
    with db_connect() as db:
        members = db.execute("SELECT COUNT(*) FROM members").fetchone()[0]
        watches = db.execute("SELECT COUNT(*) FROM watches").fetchone()[0]
        latest = db.execute("SELECT kind,url,sent_count,created_at FROM mail_log ORDER BY id DESC LIMIT 1").fetchone()
    return jsonify(admin_configured=admin_ready(), smtp_configured=smtp_ready(), gemini_configured=gemini_ready(), poll_seconds=POLL_SECONDS,
                   member_count=members, watch_count=watches, latest=dict(latest) if latest else None)


@app.get("/api/members")
def list_members():
    error = require_admin()
    if error:
        return error
    with db_connect() as db:
        rows = db.execute("SELECT id,name,email,group_name,created_at FROM members ORDER BY group_name COLLATE NOCASE,name COLLATE NOCASE").fetchall()
    return jsonify(members=[dict(row) for row in rows])


@app.post("/api/members")
def add_member():
    error = require_admin()
    if error:
        return error
    data = request.get_json(silent=True) or {}
    name = str(data.get("name", "")).strip()
    email = str(data.get("email", "")).strip().lower()
    group_name = str(data.get("group_name", "Genel")).strip() or "Genel"
    if not name or len(name) > 100:
        return jsonify(error="Kişinin adını gir (en fazla 100 karakter)."), 400
    if len(email) > 254 or not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", email):
        return jsonify(error="Geçerli bir e-posta adresi gir."), 400
    if len(group_name) > 80:
        return jsonify(error="Klasör adı en fazla 80 karakter olabilir."), 400
    try:
        with db_connect() as db:
            if db.execute("SELECT COUNT(*) FROM members").fetchone()[0] >= MAX_MEMBERS:
                return jsonify(error=f"En fazla {MAX_MEMBERS} e-posta üyesi eklenebilir."), 400
            db.execute("INSERT INTO members(name,email,group_name,unsubscribe_token,created_at) VALUES(?,?,?,?,?)",
                       (name, email, group_name, secrets.token_urlsafe(32), now_iso()))
    except sqlite3.IntegrityError:
        return jsonify(error="Bu e-posta zaten üye listesinde."), 409
    return jsonify(ok=True), 201


@app.delete("/api/members/<int:member_id>")
def delete_member(member_id: int):
    error = require_admin()
    if error:
        return error
    with db_connect() as db:
        result = db.execute("DELETE FROM members WHERE id=?", (member_id,))
    if result.rowcount == 0:
        return jsonify(error="Üye bulunamadı."), 404
    return jsonify(ok=True)


@app.get("/api/watches")
def list_watches():
    error = require_admin()
    if error:
        return error
    with db_connect() as db:
        rows = db.execute("SELECT id,url,group_name,checked_at,last_error,created_at FROM watches ORDER BY id DESC").fetchall()
    return jsonify(watches=[dict(row) for row in rows])


@app.post("/api/watches")
def add_watch():
    error = require_admin()
    if error:
        return error
    data = request.get_json(silent=True) or {}
    try:
        url = normalized_url(str(data.get("url", "")))
        assert_public_destination(url)
    except ValueError as exc:
        return jsonify(error=str(exc)), 400
    group_name = str(data.get("group_name", "")).strip()
    if len(group_name) > 80:
        return jsonify(error="Klasör adı en fazla 80 karakter olabilir."), 400
    if group_name:
        with db_connect() as db:
            if not db.execute("SELECT 1 FROM members WHERE group_name=? LIMIT 1", (group_name,)).fetchone():
                return jsonify(error="Bu klasörde kişi yok. Önce klasöre kişi ekle."), 400
    try:
        with db_connect() as db:
            if db.execute("SELECT COUNT(*) FROM watches").fetchone()[0] >= MAX_WATCHES:
                return jsonify(error=f"En fazla {MAX_WATCHES} adres takip edilebilir."), 400
            db.execute("INSERT INTO watches(url,group_name,created_at) VALUES(?,?,?)", (url, group_name, now_iso()))
    except sqlite3.IntegrityError:
        return jsonify(error="Bu adres zaten takip ediliyor."), 409
    return jsonify(ok=True, url=url, message="Adres eklendi. İlk kontrol temel içerik durumunu kaydeder; bu sırada e-posta gönderilmez."), 201


@app.delete("/api/watches/<int:watch_id>")
def delete_watch(watch_id: int):
    error = require_admin()
    if error:
        return error
    with db_connect() as db:
        result = db.execute("DELETE FROM watches WHERE id=?", (watch_id,))
    if result.rowcount == 0:
        return jsonify(error="Takip adresi bulunamadı."), 404
    return jsonify(ok=True)


@app.post("/api/announce")
def send_announcement():
    error = require_admin()
    if error:
        return error
    data = request.get_json(silent=True) or {}
    try:
        url = normalized_url(str(data.get("url", "")))
        message = str(data.get("message", ""))[:2000]
        group_name = str(data.get("group_name", "")).strip()
        if len(group_name) > 80:
            return jsonify(error="Klasör adı en fazla 80 karakter olabilir."), 400
        sent = announce(url, message, group_name=group_name or None)
        return jsonify(ok=True, sent=sent)
    except (ValueError, RuntimeError, smtplib.SMTPException, OSError) as exc:
        return jsonify(error=str(exc)[:350]), 400


@app.post("/api/mail-help")
def mail_help():
    error = require_admin()
    if error:
        return error
    data = request.get_json(silent=True) or {}
    question = str(data.get("question", "")).strip()
    if not question:
        return jsonify(error="Mail sorununu yaz."), 400
    if len(question) > 4000:
        return jsonify(error="Soru en fazla 4000 karakter olabilir."), 400
    api_key = str(data.get("api_key", "")).strip() or os.environ.get("GEMINI_API_KEY", "").strip()
    if len(api_key) > 500:
        return jsonify(error="Gemini API anahtarı geçersiz."), 400
    if not api_key:
        return jsonify(error="Gemini API anahtarı sunucuda veya bu oturumda tanımlanmalı."), 503
    model = os.environ.get("GEMINI_MODEL", "gemini-2.5-flash").strip()
    if not re.fullmatch(r"[A-Za-z0-9._-]{1,100}", model):
        return jsonify(error="GEMINI_MODEL ayarı geçersiz."), 503
    system_instruction = (
        "Türkçe ve doğru yanıt veren e-posta uzmanı yardımcısısın. Gmail kullanımı, e-posta yazımı ve düzenleme, "
        "SMTP/IMAP/POP3, spam, güvenlik, ekler ve teslim sorunlarında yardımcı ol. Gerektiğinde adım adım ve "
        "anlaşılır açıkla. Mail yazma/düzenleme isteğinde konu ve gövde içeren kopyalanabilir taslak üret; "
        "bilinmeyen alıcı, tarih veya bağlantı uydurma, yer tutucu kullan. Bu sisteme bağlı bir posta kutusuna "
        "erişimin yoktur: gelen kutusunu okuduğunu, taslak kaydettiğini veya e-posta gönderdiğini asla iddia etme. "
        "Üyelere duyuruyu yalnızca kullanıcı sohbetten açıkça 'Yayınla:' veya 'Üyelere mail gönder:' komutunu "
        "verip onaylarsa sistem gönderir. Şifre, Gmail uygulama şifresi, API anahtarı veya yönetici tokenı isteme "
        "ve asla paylaşma. Kısa, net ve dostça ol."
    )
    contents = []
    history = data.get("history", [])
    if isinstance(history, list):
        remaining = 6000
        for item in history[-8:]:
            if not isinstance(item, dict) or item.get("role") not in ("user", "model"):
                continue
            text = str(item.get("text", "")).strip()[:1200]
            text = text[:remaining]
            if text:
                contents.append({"role": item["role"], "parts": [{"text": text}]})
                remaining -= len(text)
            if remaining <= 0:
                break
    contents.append({"role": "user", "parts": [{"text": question}]})
    payload = {
        "systemInstruction": {"parts": [{"text": system_instruction}]},
        "contents": contents,
        "generationConfig": {"temperature": 0.35, "maxOutputTokens": 800},
    }
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{urllib.parse.quote(model, safe='._-')}:generateContent"
    req = urllib.request.Request(
        url,
        data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
        headers={"Content-Type": "application/json", "x-goog-api-key": api_key},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=30) as response:
            result = json.loads(response.read(1_000_000).decode("utf-8"))
        candidates = result.get("candidates") or []
        parts = candidates[0].get("content", {}).get("parts", []) if candidates else []
        answer = "\n".join(part.get("text", "") for part in parts if isinstance(part, dict)).strip()
        if not answer:
            return jsonify(error="Gemini bu soruya metin yanıtı vermedi. Yeniden deneyebilirsin."), 502
        return jsonify(ok=True, answer=answer)
    except urllib.error.HTTPError as exc:
        if exc.code == 429:
            message = "Gemini kullanım sınırına ulaşıldı. Biraz bekleyip yeniden dene."
        elif exc.code in (400, 403, 404):
            message = "Gemini ayarı veya API anahtarı geçersiz. Backend secret ayarlarını kontrol et."
        else:
            message = f"Gemini servisi geçici olarak yanıt vermedi (HTTP {exc.code})."
        return jsonify(error=message), 502
    except (urllib.error.URLError, TimeoutError, OSError, ValueError, json.JSONDecodeError):
        return jsonify(error="Gemini servisine bağlanılamadı. Birazdan yeniden dene."), 502


@app.post("/api/broadcast")
def send_broadcast():
    error = require_admin()
    if error:
        return error
    data = request.get_json(silent=True) or {}
    message = str(data.get("message", "")).strip()
    if not message:
        return jsonify(error="Duyuru metni boş olamaz."), 400
    if len(message) > 2000:
        return jsonify(error="Duyuru metni en fazla 2000 karakter olabilir."), 400
    # Keep the email subject single-line and derived from the user's announcement.
    subject_line = " ".join(message.split()).replace("\r", " ").replace("\n", " ")
    subject = f"Duyuru: {subject_line[:70]}" or "Duyuru"
    try:
        sent = send_to_members(subject, message)
        with db_connect() as db:
            db.execute("INSERT INTO mail_log(kind,url,sent_count,created_at) VALUES(?,?,?,?)",
                       ("broadcast", "", sent, now_iso()))
        return jsonify(ok=True, sent=sent)
    except (ValueError, RuntimeError, smtplib.SMTPException, OSError) as exc:
        return jsonify(error=str(exc)[:350]), 400


@app.route("/unsubscribe/<token>", methods=["GET", "POST"])
def unsubscribe(token: str):
    if request.method == "GET":
        body = (
            "<!doctype html><html lang='tr'><meta charset='utf-8'><meta name='viewport' content='width=device-width'>"
            "<title>Abonelik</title><body style='font:16px system-ui;background:#090909;color:#f7f7f7;padding:40px;text-align:center'>"
            "<h1>E-posta bildirimlerini durdur</h1><p>Bu e-posta listesinden çıkmak için aşağıdaki düğmeye dokun.</p>"
            f"<form method='post'><button style='padding:12px 18px;border:0;border-radius:10px;font:inherit' type='submit'>Abonelikten çık</button></form>"
            "</body></html>"
        )
        return body
    with db_connect() as db:
        result = db.execute("DELETE FROM members WHERE unsubscribe_token=?", (token,))
    message = "E-posta bildirimleri durduruldu." if result.rowcount else "Bu bağlantı geçersiz veya daha önce kullanılmış."
    return ("<!doctype html><html lang='tr'><meta charset='utf-8'><meta name='viewport' content='width=device-width'><title>Abonelik</title><body style='font:16px system-ui;background:#090909;color:#f7f7f7;padding:40px;text-align:center'><h1>" + html.escape(message) + "</h1></body></html>")


@app.errorhandler(413)
def too_large(_error):
    return jsonify(error="İstek boyutu sınırı aşıldı."), 413


if __name__ == "__main__":
    port = int(os.environ.get("PORT", "8080"))
    app.run(host="0.0.0.0", port=port, threaded=True)
