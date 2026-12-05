# Hướng dẫn Triển khai Nhanh trên PaaS (Render / Railway)

Tài liệu này hướng dẫn triển khai nhanh **CyberHub Manager v2** dạng **All-in-One Container** (`Dockerfile.web`) lên các nền tảng đám mây PaaS như **Render** hoặc **Railway** — rất phù hợp cho bản **Demo công khai**, **UAT/Staging**, hoặc vận hành quy mô nhỏ với MySQL/Redis được quản lý sẵn (Managed DB).

> **Lưu ý kiến trúc:** Với hệ thống Production thực tế tại chuỗi phòng máy (yêu cầu Caddy TLS 1.3, cô lập mạng `backend_internal`, Operations Worker tách tiến trình, Backup AES-256 hằng ngày và 3-VLAN nội bộ), hãy sử dụng quy trình đầy đủ tại [`PRODUCTION_DEPLOYMENT_V2.md`](PRODUCTION_DEPLOYMENT_V2.md) và [`INFRASTRUCTURE_OSI_HARDENING.md`](INFRASTRUCTURE_OSI_HARDENING.md).

---

## 1. Cách hoạt động của All-in-One Container (`Dockerfile.web`)

`Dockerfile.web` sử dụng multi-stage build gọn nhẹ:

1. **Stage `web-builder` (`node:22-alpine`):** Cài dependencies workspace (`packages/api-contract` + `apps/web`) và biên dịch React 19 SPA (`npm run build:web`).
2. **Stage `runtime` (`python:3.13-slim`, user non-root `cyberhub`):** Cài gói `.[api,forecast]`, nhúng bản build SPA vào `/app/spa-dist` (`CYBERHUB_SPA_DIST`), chạy **Uvicorn ASGI** (`cyberhub_manager.presentation.api.asgi:app`) lắng nghe trên `${PORT:-8000}` và kiểm tra sức khỏe qua `/healthz/live`.

Cả [`render.yaml`](../../render.yaml) và [`railway.json`](../../railway.json) đều đã cấu hình sẵn để build trực tiếp từ `Dockerfile.web`.

---

## 2. Triển khai Chế độ Demo Công khai (Nhanh nhất — Không cần DB ngoài)

### 2.1. Trên Render (Blueprint tự động)

1. Đẩy repository lên GitHub (nhánh `feat/v2-platform` hoặc `main`).
2. Tại Render Dashboard chọn **New + → Blueprint**, trỏ tới repo chứa [`render.yaml`](../../render.yaml).
3. Render tự đọc cấu hình sẵn:
   - `CYBERHUB_API_MODE=demo`
   - `CYBERHUB_RBAC_POLICY=separated`
   - `CYBERHUB_COOKIE_SECURE=true`
   - `CYBERHUB_JWT_SECRET` (tự sinh ngẫu nhiên)
   - `healthCheckPath: /healthz/live`
4. *(Khuyến nghị)* Bổ sung thêm biến `CYBERHUB_PII_ENCRYPTION_KEY` (chuỗi ngẫu nhiên >= 32 ký tự, khác `CYBERHUB_JWT_SECRET`) và `CYBERHUB_API_DOCS_ENABLED=false` nếu không muốn mở Swagger công khai.

### 2.2. Trên Railway

1. Tạo Project mới → **Deploy from GitHub repo** (Railway tự nhận diện [`railway.json`](../../railway.json) và `Dockerfile.web`).
2. Thêm các biến môi trường trong tab **Variables**:

```dotenv
CYBERHUB_API_MODE=demo
CYBERHUB_RBAC_POLICY=separated
CYBERHUB_COOKIE_SECURE=true
CYBERHUB_HSTS_ENABLED=true
CYBERHUB_JWT_SECRET=<random-32-plus-chars>
CYBERHUB_PII_ENCRYPTION_KEY=<distinct-random-32-plus-chars>
```

---

## 3. Triển khai PaaS kết nối Managed MySQL 8.4 + Redis 7

Khi kết nối cơ sở dữ liệu thật trên Render / Railway (hoặc AWS RDS / PlanetScale / Aiven / Railway MySQL + Redis):

### Bước 1: Thiết lập biến môi trường bắt buộc

```dotenv
CYBERHUB_API_MODE=mysql
CYBERHUB_RBAC_POLICY=separated
CYBERHUB_COOKIE_SECURE=true
CYBERHUB_HSTS_ENABLED=true
CYBERHUB_API_DOCS_ENABLED=false

# Hai khóa 256-bit bắt buộc khác nhau hoàn toàn
CYBERHUB_JWT_SECRET=<random-256-bit-secret>
CYBERHUB_PII_ENCRYPTION_KEY=<distinct-random-256-bit-secret>

# Kết nối Managed MySQL 8.4 (bật TLS) & Managed Redis 7
MYSQL_HOST=<managed-mysql-host>
MYSQL_PORT=3306
MYSQL_DATABASE=cyberhub_manager
MYSQL_USER=cyberhub_app
MYSQL_PASSWORD=<strong-db-password>
MYSQL_REQUIRE_TLS=true
REDIS_URL=redis://:<redis-password>@<managed-redis-host>:6379/0

# Zero-Trust & Cảnh báo SOC (khuyến nghị mạnh)
CYBERHUB_REQUIRE_PRIVILEGED_2FA=true
CYBERHUB_ALERT_TELEGRAM_BOT_TOKEN=<bot-token>
CYBERHUB_ALERT_TELEGRAM_CHAT_ID=<chat-id>
```

### Bước 2: Chạy Migration (`sql/001`–`040`) & Khởi tạo Admin

Chạy một lần qua Shell / One-off Job của nền tảng:

```bash
python -m scripts.init_db
python -m scripts.seed_db
python -m scripts.bootstrap_admin
```

### Bước 3: Chạy Operations Worker (Khuyến nghị tạo Background Worker service riêng)

```bash
python -m scripts.run_operations_worker --interval 30
```

*(Tùy chọn)* Nếu bật tính năng gửi email kích hoạt khách hàng qua SMTP, tạo thêm worker chạy `python -m scripts.run_customer_email_worker`.

---

## 4. Kiểm tra cục bộ Container `Dockerfile.web` trước khi đẩy lên Cloud

```bash
docker build -f Dockerfile.web -t cyberhub-web-v2:local .

docker run --rm -p 8000:8000 \
  -e CYBERHUB_API_MODE=demo \
  -e CYBERHUB_RBAC_POLICY=separated \
  -e CYBERHUB_JWT_SECRET="local-test-jwt-secret-at-least-32-chars" \
  -e CYBERHUB_PII_ENCRYPTION_KEY="local-test-pii-key-distinct-from-jwt-32c" \
  -e CYBERHUB_COOKIE_SECURE=false \
  cyberhub-web-v2:local
```

Truy cập kiểm tra:
- Ứng dụng React 19 SPA: `http://127.0.0.1:8000`
- Healthcheck sống: `http://127.0.0.1:8000/healthz/live`
- Healthcheck sẵn sàng: `http://127.0.0.1:8000/healthz/ready`

---

## 5. Lưu ý Bảo mật trên PaaS

- `Dockerfile.web` đặt `--forwarded-allow-ips='*'` để tương thích với proxy động của Render/Railway. Khi triển khai tự host bằng Docker Compose (`Dockerfile.api`), hệ thống tự động giới hạn chặt dải IP proxy qua `UVICORN_FORWARDED_ALLOW_IPS`.
- Luôn cấu hình domain tùy chỉnh phía sau **Cloudflare WAF** với bộ quy tắc tại [`infra/waf/cloudflare_waf_rules.md`](../../infra/waf/cloudflare_waf_rules.md) để chống quét lỗ hổng và DDoS tầng 7.
