# Hướng dẫn Triển khai Production — CyberHub Manager v2

Tài liệu này mô tả cách vận hành **CyberHub Manager v2** (FastAPI REST + Realtime SSE + React 19 SPA + Operations Worker + MySQL 8.4 + Redis 7) ở môi trường Production.

## 1. Kiến trúc container Production (`docker-compose.yml`)

| Service | Image / Dockerfile | Cổng | Vai trò |
| :--- | :--- | :--- | :--- |
| `mysql` | `mysql:8.4` | `3306` | Cơ sở dữ liệu chính (`utf8mb4`, UTC) |
| `redis` | `redis:7-alpine` | `6379` | Pub/Sub SSE đa tiến trình & Rate Limiter |
| `migrate` | `Dockerfile.api` | — | Chạy `python -m scripts.init_db` tự động áp migration SQL |
| `api` | `Dockerfile.api` | `8000` | FastAPI v2 ASGI (`uvicorn`, `/healthz/live` & `/healthz/ready`) |
| `worker` | `Dockerfile.api` | — | Vòng lặp nền `scripts.run_operations_worker` (hết hạn giữ kho POS, đối soát outbox, dự báo ML) |
| `email-worker` | `Dockerfile.api` | — | *(Tùy chọn, profile `email`)* Gửi hàng đợi email kích hoạt & đặt lại mật khẩu qua SMTP |
| `web` | `Dockerfile.frontend` | `8080` | Nginx 1.27 phục vụ React 19 SPA + reverse proxy API & SSE không đệm (`proxy_buffering off`) |

## 2. Khởi chạy Production Stack với Docker Compose

1. Tạo tệp `.env` từ `.env.example` và điền các bí mật tối thiểu 32 ký tự:
   - `MYSQL_ROOT_PASSWORD`, `MYSQL_PASSWORD`
   - `CYBERHUB_JWT_SECRET`
   - `CYBERHUB_RBAC_POLICY=separated`
   - `CYBERHUB_COOKIE_SECURE=true` (khi chạy sau HTTPS/TLS)
   - `GEMINI_API_KEY` *(tùy chọn, cho Trợ lý AI Gemini)*
   - `CYBERHUB_EMAIL_TOKEN_SECRET`, `CYBERHUB_SMTP_*` *(nếu bật gửi Email kích hoạt / Quên mật khẩu)*
   - `CYBERHUB_AD_SSV_SECRET`, `CYBERHUB_PARTNER_*_SECRET` *(nếu tích hợp SSV Webhook HMAC)*

2. Khởi chạy toàn bộ stack:

```bash
docker compose --profile prod up -d --build
```

3. Nếu bật thêm worker gửi email SMTP:

```bash
docker compose --profile prod --profile email up -d --build
```

4. Khởi tạo tài khoản `ADMIN` đầu tiên & cắt chuyển RBAC tách biệt (chạy một lần sau khi migration xong):

```bash
docker compose exec api python -m scripts.bootstrap_admin
```

5. Kiểm tra sức khỏe hệ thống:
   - Web SPA + Proxy: `http://localhost:8080`
   - Liveness probe: `GET http://localhost:8080/healthz/live`
   - Readiness probe (kiểm tra MySQL + Redis): `GET http://localhost:8080/healthz/ready`
   - OpenAPI 3.1 Swagger: `http://localhost:8000/api/v1/docs`

## 3. Triển khai 1-Container trên Railway / Render

`Dockerfile.web` đóng gói 2 tầng (Node 22 build React 19 → Python 3.13 FastAPI gắn `CYBERHUB_SPA_DIST=/app/spa-dist`), tương thích trực tiếp với `railway.json` và `render.yaml`:
- Chế độ Demo cloud: đặt `CYBERHUB_API_MODE=demo`, `CYBERHUB_JWT_SECRET` (≥ 32 ký tự).
- Chế độ MySQL thật: đặt `CYBERHUB_API_MODE=mysql` kèm `MYSQL_*` và `REDIS_URL`.

## 4. Webhook SSV & Bảo mật đối tác (HMAC-SHA256)

- Game đối tác hoàn tất (SSV): `POST /api/v1/webhooks/commercial/game-callback` (header `X-CyberHub-Signature`)
- Sự kiện đối tác đối soát doanh thu: `POST /api/v1/webhooks/commercial/event-callback` (header `X-CyberHub-Signature`)
- Mạng quảng cáo nhận thưởng: `GET /api/v1/webhooks/ads/callback?token=...&txn=...&sig=...`
- Mọi game đối tác nhúng trên Cổng khách đều chạy trong `<iframe sandbox="allow-scripts allow-pointer-lock" referrerPolicy="no-referrer">` và **không bao giờ** cộng thưởng từ phía trình duyệt.
