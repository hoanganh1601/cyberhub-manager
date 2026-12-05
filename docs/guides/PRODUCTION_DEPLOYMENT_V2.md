# Hướng dẫn Triển khai Production — CyberHub Manager v2

Tài liệu này mô tả quy trình triển khai **CyberHub Manager v2** lên môi trường Production bằng Docker Compose với đầy đủ kiến trúc bảo mật chuẩn doanh nghiệp: **HTTPS/TLS 1.3 + HSTS (Caddy)**, **cô lập mạng nội bộ cho MySQL 8.4 (TLS) & Redis 7 (Auth)**, **mã hóa PII AES-256**, **Zero-Trust 2FA + IP Allowlist**, **cảnh báo SOC Telegram/Webhook < 3 giây** và **sao lưu mã hóa AES-256 hằng ngày**.

> Để siết thêm các tầng mạng LAN/VLAN, khóa máy trạm khách Windows, tường lửa Ubuntu và Cloudflare WAF, kết hợp tài liệu này với [`INFRASTRUCTURE_OSI_HARDENING.md`](INFRASTRUCTURE_OSI_HARDENING.md) và [`SECURITY.md`](../../SECURITY.md).

---

## 1. Kiến trúc Triển khai Production (`docker-compose.prod-tls.yml`)

| Container / Service | Vai trò | Mạng & Phơi bày cổng |
| :--- | :--- | :--- |
| **`caddy`** | Reverse Proxy biên, tự cấp chứng chỉ Let's Encrypt TLS 1.2/1.3, HSTS & Security Headers | Public `80`, `443` (`edge_public`) |
| **`web`** (`Dockerfile.frontend`) | Nginx phục vụ React 19 SPA đã build & định tuyến `/api/*`, `/healthz/*` vào FastAPI | Nội bộ (`edge_public` — không mở port trực tiếp ra host) |
| **`api`** (`Dockerfile.api`, non-root) | FastAPI v2 ASGI + OpenAPI + Dual Auth + Zero-Trust + DLP + Realtime SSE | `edge_public` + `backend_internal` |
| **`worker`** (`Dockerfile.api`, non-root) | Operations Worker (`scripts.run_operations_worker`): POS hold timeout, giải phóng ghế/tồn kho, cảnh báo | `backend_internal` only |
| **`email-worker`** *(tùy chọn `--profile email`)* | Xử lý hàng đợi gửi email kích hoạt khách hàng qua SMTP TLS (`scripts.run_customer_email_worker`) | `backend_internal` + egress SMTP |
| **`mysql`** (`mysql:8.4`) | CSDL 3NF bắt buộc kết nối TLS (`--require_secure_transport=ON`) | `backend_internal` (`internal: true`, không mở port host) |
| **`redis`** (`redis:7-alpine`) | SSE Pub/Sub đa worker & Rate Limiter bắt buộc mật khẩu (`--requirepass`) | `backend_internal` only |
| **`backup`** (`Dockerfile.api`) | Tự động dump + nén + mã hóa AES-256-CTR + HMAC-SHA256 mỗi 24h (`scripts.backup_mysql_encrypted`) | `backend_internal` only, lưu vào volume/mount riêng |

---

## 2. Chuẩn bị Biến Môi trường An toàn (`.env.production`)

Tuyệt đối không dùng mật khẩu mặc định hoặc tái sử dụng cùng một khóa cho JWT và PII. Hệ thống cung cấp sẵn công cụ sinh và kiểm định khóa 256-bit chuẩn mật mã:

```bash
# 1. Sinh file .env.production với toàn bộ khóa 256-bit ngẫu nhiên
python -m scripts.generate_prod_env --domain app.cyberhub.vn --out .env.production

# 2. Thiết lập quyền đọc chỉ dành cho chủ sở hữu (Linux)
chmod 600 .env.production

# 3. Kiểm định toàn bộ ràng buộc bảo mật trước khi deploy
python -m scripts.generate_prod_env --check .env.production
```

### Nhóm biến môi trường trọng yếu cần rà soát

| Nhóm | Biến môi trường | Khuyến nghị Production |
| :--- | :--- | :--- |
| **Tên miền & TLS** | `CYBERHUB_DOMAIN`, `CYBERHUB_COOKIE_SECURE`, `CYBERHUB_HSTS_ENABLED`, `CYBERHUB_API_DOCS_ENABLED` | `COOKIE_SECURE=true`, `HSTS_ENABLED=true`, **`API_DOCS_ENABLED=false`** (ẩn Swagger công khai) |
| **Khóa mật mã độc lập** | `CYBERHUB_JWT_SECRET`, `CYBERHUB_PII_ENCRYPTION_KEY`, `BACKUP_ENCRYPTION_KEY` | 3 chuỗi 256-bit hoàn toàn khác nhau; sao lưu ngoại tuyến tách khỏi thư mục backup DB |
| **MySQL TLS & Redis Auth** | `MYSQL_REQUIRE_TLS=true`, `REDIS_PASSWORD`, `REDIS_URL=redis://:<pass>@redis:6379/0` | Bắt buộc bật toàn bộ; phân quyền tối thiểu bằng [`infra/mysql/init_roles.sql`](../../infra/mysql/init_roles.sql) |
| **Proxy tin cậy** | `CYBERHUB_TRUSTED_PROXIES`, `UVICORN_FORWARDED_ALLOW_IPS` | Giới hạn chặt về dải CIDR nội bộ Docker/Reverse Proxy (ví dụ `172.16.0.0/12,10.0.0.0/8,127.0.0.1`) |
| **Zero-Trust Backoffice** | `CYBERHUB_REQUIRE_PRIVILEGED_2FA=true`, `CYBERHUB_BACKOFFICE_ALLOWED_IPS` | Bắt buộc 2FA TOTP cho `ADMIN`/`DIRECTOR`/`MANAGER`; khóa IP Backoffice về VLAN thu ngân + WireGuard VPN |
| **Anti-Scraping DLP** | `CYBERHUB_PHONE_REVEAL_LIMIT=10`, `CYBERHUB_PHONE_REVEAL_DAILY_LIMIT=30`, `CYBERHUB_DLP_AUTO_REVOKE_ON_SCRAPING=true` | Tự động đá phiên ngay khi có dấu hiệu hút danh sách SĐT khách hàng |
| **Webhooks & VietQR** | `CYBERHUB_VIETQR_WEBHOOK_SECRET`, `CYBERHUB_AD_SSV_SECRET`, `CYBERHUB_WEBHOOK_RATE_LIMIT=60` | Fail-closed HMAC/API Key; tự chặn & cảnh báo khi có burst chữ ký sai |
| **Cảnh báo SOC (< 3s)** | `CYBERHUB_ALERT_TELEGRAM_BOT_TOKEN`, `CYBERHUB_ALERT_TELEGRAM_CHAT_ID`, `CYBERHUB_ALERT_WEBHOOK_URL`, `CYBERHUB_ALERT_WEBHOOK_SECRET` | Kết nối Telegram Bot Giám đốc hoặc Slack/SIEM để nhận cảnh báo sự cố tức thời |
| **AI Assistant (Zero-PII)** | `GEMINI_API_KEY`, `CYBERHUB_AI_CHAT_LIMIT=20`, `CYBERHUB_AI_CHAT_WINDOW_SECONDS=600` | Bảo vệ quota Gemini API; tuyệt đối không truyền PII khách hàng |

---

## 3. Khởi chạy Production Stack (TLS 1.3 + Cô lập mạng)

```bash
# Chạy đầy đủ stack Production TLS (tự động migrate 40 file sql/001..040 trước khi mở API)
docker compose --env-file .env.production \
  -f docker-compose.yml -f docker-compose.prod-tls.yml \
  --profile prod up -d --build

# (Tùy chọn) Bật thêm Email Outbox Worker nếu đã cấu hình SMTP
docker compose --env-file .env.production \
  -f docker-compose.yml -f docker-compose.prod-tls.yml \
  --profile prod --profile email up -d --build
```

> **Chế độ nội bộ không Caddy (khi đã có Nginx/ALB/Cloudflare Tunnel sẵn ở ngoài):** Chạy `docker compose --env-file .env.production --profile prod up -d --build` (mặc định mở SPA ở `WEB_PORT=8080`, API ở `API_PORT=8000` và MySQL/Redis chỉ lắng nghe trên `127.0.0.1`).

---

## 4. Khởi tạo Tài khoản & Nâng cấp Dữ liệu từ Phiên bản Cũ

### 4.1. Khởi tạo lần đầu trên DB trống

```bash
# Nạp danh mục/chi nhánh chuẩn và tạo tài khoản ADMIN đầu tiên
docker compose --env-file .env.production -f docker-compose.yml -f docker-compose.prod-tls.yml \
  exec api python -m scripts.seed_db

docker compose --env-file .env.production -f docker-compose.yml -f docker-compose.prod-tls.yml \
  exec api python -m scripts.bootstrap_admin
```

Sau khi đăng nhập tài khoản `ADMIN` lần đầu:
1. Đổi mật khẩu mạnh và kích hoạt **2FA TOTP** ngay lập tức (lưu ngoại tuyến 8 mã khôi phục dùng một lần).
2. Tạo tài khoản `DIRECTOR` (Giám đốc chuỗi), yêu cầu bật 2FA và cấu hình tài khoản ngân hàng VietQR.
3. Siết quyền MySQL bằng [`infra/mysql/init_roles.sql`](../../infra/mysql/init_roles.sql) để thu hồi `DROP`/`FILE`/`SUPER` khỏi `cyberhub_app`.

### 4.2. Nâng cấp từ DB cũ còn lưu SĐT/Email dạng plaintext

Nếu hệ thống đang nâng cấp từ phiên bản trước migration `039`:

```bash
# Chạy dry-run kiểm tra số bản ghi cần mã hóa
docker compose --env-file .env.production -f docker-compose.yml -f docker-compose.prod-tls.yml \
  exec api python -m scripts.encrypt_existing_pii --dry-run

# Thực thi mã hóa AES-256-CTR + HMAC-SHA256 & tạo Blind Index (idempotent, an toàn khi chạy lại)
docker compose --env-file .env.production -f docker-compose.yml -f docker-compose.prod-tls.yml \
  exec api python -m scripts.encrypt_existing_pii --apply
```

### 4.3. Cắt chuyển RBAC từ `legacy` sang `separated` (chỉ áp dụng cho DB cũ trước v2)

```bash
docker compose --env-file .env.production exec api python -m scripts.rbac_cutover --dry-run
docker compose --env-file .env.production exec api python -m scripts.rbac_cutover --apply
```

---

## 5. Kiểm tra Sức khỏe, Giám sát & Sao lưu / Khôi phục

### Endpoints Health Check

- **Liveness:** `GET https://<domain>/healthz/live` → `200 OK`
- **Readiness (kiểm tra sống MySQL + Redis):** `GET https://<domain>/healthz/ready` → `200 OK`
- **Lưu ý Realtime SSE:** Proxy biên bắt buộc tắt buffering cho `/api/v1/events/stream` (`X-Accel-Buffering: no`, `proxy_buffering off`, đã cấu hình sẵn trong `infra/caddy/Caddyfile` và `infra/nginx/cyberhub-tls.conf`).

### Sao lưu & Khôi phục Mã hóa (Encrypted Backup & Restore)

```bash
# Chạy sao lưu thủ công tức thời (mã hóa AES-256 bằng BACKUP_ENCRYPTION_KEY)
docker compose --env-file .env.production -f docker-compose.yml -f docker-compose.prod-tls.yml \
  exec backup python -m scripts.backup_mysql_encrypted --out-dir /var/backups/cyberhub

# Xác thực toàn vẹn bản sao lưu (SHA-256 manifest + HMAC-SHA256 + AES-256 + gzip)
python -m scripts.backup_mysql_encrypted --verify /path/to/cyberhub_YYYYMMDD_HHMMSSZ.sql.gz.enc

# Kiểm thử giải mã & khôi phục định kỳ (tách khỏi máy chủ chính)
python -m scripts.backup_mysql_encrypted --restore /path/to/cyberhub_YYYYMMDD_HHMMSSZ.sql.gz.enc --output /tmp/restore.sql
```

> **Nguyên tắc sống còn:** Tuyệt đối **không lưu `.env.production` chung thư mục hoặc chung bucket với các file backup `.enc`**. Định kỳ hàng tháng kiểm thử khôi phục trên môi trường staging để chắc chắn bản sao lưu và khóa giải mã hoạt động tốt.

---

## 6. Checklist Go-Live Production

- [ ] `python -m scripts.generate_prod_env --check .env.production` báo `PASS` không cảnh báo.
- [ ] HTTPS TLS 1.3 hoạt động, HSTS bật, `/api/v1/docs` trả về `404` trên Production.
- [ ] Đã bật quy tắc **Cloudflare WAF + Geo-blocking Việt Nam** cho Backoffice ([`infra/waf/cloudflare_waf_rules.md`](../../infra/waf/cloudflare_waf_rules.md)).
- [ ] Đã chạy [`infra/server/harden_linux_server.sh`](../../infra/server/harden_linux_server.sh) trên máy chủ (tắt SSH mật khẩu, bật UFW + Fail2ban).
- [ ] Đã nhận thành công tin nhắn cảnh báo thử nghiệm trên Telegram Bot / Webhook SIEM.
- [ ] Tài khoản `ADMIN`, `DIRECTOR`, `MANAGER` đã bật 2FA TOTP và cất giữ mã khôi phục an toàn.
- [ ] Đã test webhook VietQR thực tế với chữ ký HMAC/API Key từ SePay hoặc PayOS.
