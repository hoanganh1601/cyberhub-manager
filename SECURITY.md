# Chính sách & Kiến trúc Bảo mật — CyberHub Manager v2

Tài liệu này mô tả kiến trúc phòng thủ đa tầng (*Defense-in-Depth*) được triển khai thực tế trong **CyberHub Manager v2**, đặc tả mật mã, cơ chế tuân thủ bảo vệ dữ liệu cá nhân (Nghị định 13/2023/NĐ-CP) và quy trình báo cáo lỗ hổng bảo mật.

---

## 1. Mô hình Phòng thủ 5 Lớp (Defense-in-Depth)

CyberHub Manager v2 áp dụng nguyên tắc **giả định bị xâm nhập từng phần (Assume Breach)** — ngay cả khi một tầng bị vượt qua, dữ liệu nhạy cảm và hệ thống tài chính vẫn được bảo vệ bởi các lớp tiếp theo.

### Lớp 1 — Bảo vệ Dữ liệu Tĩnh (Field-Level Encryption & Blind Index)

- **Phạm vi mã hóa:** Số điện thoại khách hàng (`customers.phone`), email khách hàng (`customers.email`), số CCCD nhân sự (`employees.national_id`) và khóa bí mật 2FA (`totp_secret`).
- **Thuật toán mật mã:**
  - **Mã hóa xác thực (Encrypt-then-MAC):** `AES-256-CTR` kết hợp `HMAC-SHA256` (so sánh hằng thời gian `hmac.compare_digest`, sử dụng khóa dẫn xuất riêng biệt cho encryption và MAC theo chuẩn NIST/FIPS-197, nonces 128-bit ngẫu nhiên từ `secrets.token_bytes`).
  - **Blind Index không thể giải ngược:** `phone_hash` và `email_hash` tính bằng `HMAC-SHA256` trên giá trị chuẩn hóa kết hợp cột `phone_last4` (4 số cuối) cho phép tìm kiếm nhanh tại quầy và kiểm tra trùng lặp mà không cần giải mã hàng loạt.
  - **Tách biệt khóa bắt buộc:** Ở chế độ `mysql`, hệ thống từ chối khởi động (*fail-fast*) nếu thiếu `CYBERHUB_PII_ENCRYPTION_KEY` (>= 32 ký tự) hoặc nếu khóa này trùng với `CYBERHUB_JWT_SECRET`.
- **Mật khẩu & Token:**
  - Mật khẩu lưu bằng `bcrypt` (`bcrypt==5.0.0`).
  - Refresh Token, mã khôi phục 2FA và token kích hoạt email lưu dạng băm `SHA-256` / HMAC — không lưu plaintext trong CSDL.
- **Tham chiếu mã nguồn:** [`pii_crypto.py`](src/cyberhub_manager/infrastructure/pii_crypto.py), [`token_crypto.py`](src/cyberhub_manager/infrastructure/token_crypto.py), [`sql/037`](sql/037_encrypt_employee_national_id_column.sql), [`sql/039`](sql/039_encrypt_customer_pii_and_blind_indexes.sql), [`scripts/encrypt_existing_pii.py`](scripts/encrypt_existing_pii.py).

### Lớp 2 — Chống Hút Dữ liệu & Rò rỉ Nội bộ (Active Anti-Scraping DLP)

- **Che dữ liệu mặc định (Mask-by-Default):** Mọi danh sách và API hồ sơ chỉ trả về SĐT/Email đã che (`091***6789`, `an***@example.com`).
- **Xem SĐT có kiểm toán & Giới hạn cứng:** Endpoint `POST /api/v1/customers/{id}/reveal-phone` yêu cầu lý do nghiệp vụ tối thiểu, ghi nhận `CUSTOMER_PHONE_REVEALED` vào `audit_logs` và áp dụng ngưỡng DLP hai tầng:
  - Tối đa `10` lần / `15` phút (`CYBERHUB_PHONE_REVEAL_LIMIT`).
  - Tối đa `30` lần / ngày (`CYBERHUB_PHONE_REVEAL_DAILY_LIMIT`).
  - Vượt ngưỡng → kích hoạt **thu hồi toàn bộ phiên đăng nhập ngay lập tức** (`CYBERHUB_DLP_AUTO_REVOKE_ON_SCRAPING=true`) và bắn cảnh báo khẩn `BULK_PHONE_REVEAL`.
- **Chặn Prefix Oracle & Giới hạn tìm kiếm/xuất file:** Không cho phép dò số điện thoại từng chữ số qua truy vấn tìm kiếm; giới hạn tần suất `GET /api/v1/customers` (`40 req / 60s`) và xuất CSV hóa đơn (`5 lần / 10 phút`) kèm HTTP header watermark định danh người xuất.

### Lớp 3 — Kiểm soát Truy cập Zero-Trust & Phiên Tức thời (0-Second Revocation)

- **Phân tách quyền hạn (`CYBERHUB_RBAC_POLICY=separated`):** Tách biệt hoàn toàn quản trị hệ thống (`ADMIN`) khỏi quản trị tài chính/nhận tiền (`DIRECTOR` duy nhất cấu hình VietQR nhận tiền) và vận hành chi nhánh (`MANAGER`, `STAFF`, `KITCHEN`, `INVENTORY`).
- **Dual Authentication an toàn:**
  - Trình duyệt Web sử dụng `HttpOnly`, `SameSite=Lax`, `Secure` Cookie + **CSRF Double-Submit** (`X-CSRF-Token`) cho mọi request thay đổi trạng thái.
  - Mobile sử dụng Bearer JWT Access ngắn hạn (`15 phút`) + Refresh Token Rotation (`14 ngày`) phát hiện tái sử dụng (*token reuse detection* → thu hồi toàn bộ chuỗi phiên).
- **Thu hồi phiên trong 0 giây (Zero-Latency Revocation):**
  - Mọi Access Token nhúng `fid` (Token Family ID) và được xác thực trực tiếp trạng thái sống qua `is_family_active()`. Khi bị khóa tài khoản, đá thiết bị, đổi chi nhánh (`POST /api/v1/stores/switch`), hoặc DLP cắt phiên → token cũ mất hiệu lực tức thì.
  - Kết nối realtime **SSE (`/api/v1/events/stream`)** tự kiểm tra lại trạng thái phiên theo mỗi nhịp heartbeat và trước khi phát sự kiện; nếu phiên đã bị thu hồi → gửi `event: stream.revoked` và ngắt luồng ngay lập tức.
- **2FA TOTP (RFC 6238) bắt buộc & Mã khôi phục:** Tài khoản `ADMIN`, `DIRECTOR`, `MANAGER` bắt buộc kích hoạt 2FA trước khi thực hiện thao tác quản trị (`CYBERHUB_REQUIRE_PRIVILEGED_2FA=true`), đi kèm 8 mã khôi phục dùng một lần (`sql/040_employee_2fa_recovery_codes.sql`) và quy trình `ADMIN` reset 2FA có kiểm toán.
- **Khóa vùng truy cập Backoffice:** Cho phép giới hạn đăng nhập nhân viên và toàn bộ API backoffice theo dải CIDR VLAN nội bộ / WireGuard VPN (`CYBERHUB_BACKOFFICE_ALLOWED_IPS`) trong khi Cổng khách hàng vẫn mở công khai.

### Lớp 4 — Phòng thủ Biên mạng, Giới hạn Tần suất & Cảnh báo SOC < 3 giây

- **WAF & Geo-Blocking:** Bộ quy tắc triển khai sẵn cho **Cloudflare WAF** và **ModSecurity OWASP CRS** chặn tool quét lỗ hổng (`sqlmap`, `nuclei`), tấn công SQLi/XSS, DDoS L7 và chỉ cho phép truy cập Backoffice từ IP Việt Nam ([`infra/waf/cloudflare_waf_rules.md`](infra/waf/cloudflare_waf_rules.md)).
- **Rate Limiting tầng ứng dụng (Redis / In-Memory Fallback):**
  - Chống brute-force đăng nhập & đăng ký.
  - Bảo vệ các webhook công khai (`/api/v1/webhooks/vietqr`, `/ads/callback`, `/partners/*`) theo IP và theo chữ ký sai liên tiếp (fail-closed HMAC/API Key + cảnh báo `WEBHOOK_AUTH_FAILED_BURST`).
  - Chống lạm dụng hạn mức Google Gemini API tại `/api/v1/backoffice/assistant/chat` (`20 req / 10 phút / tài khoản`) — đồng thời Trợ lý AI được thiết kế **Zero-PII** (tuyệt đối không gửi SĐT, Email, CCCD khách hàng ra ngoài Google API).
- **Cảnh báo tức thời (Real-time Alerting):** Module [`security_alerts.py`](src/cyberhub_manager/infrastructure/security_alerts.py) đẩy cảnh báo bất đồng bộ (< 3 giây) về **Telegram Bot** của Giám đốc hoặc **Webhook SIEM/Slack/Discord** (có ký `HMAC-SHA256`) kèm cooldown chống ngập cho mọi sự kiện rủi ro cao (`BULK_PHONE_REVEAL`, `INVOICE_EXPORT_CSV`, `BRUTE_FORCE_LOGIN`, `VIETQR_CONFIG_CHANGED`, `PRIVILEGE_ESCALATION`, `WEBHOOK_AUTH_FAILED_BURST`, `AI_ASSISTANT_RATE_LIMITED`).

### Lớp 5 — Vận hành DB Quyền tối thiểu, Hạ tầng OSI L1–L4 & CI Security Gate

- **Quyền tối thiểu MySQL:** Script [`infra/mysql/init_roles.sql`](infra/mysql/init_roles.sql) cấp cho `cyberhub_app` duy nhất `SELECT, INSERT, UPDATE, DELETE` trên đúng CSDL ứng dụng — tuyệt đối không cấp `FILE`, `SUPER`, `DROP`, `SHUTDOWN` (ngăn trích xuất tệp qua `SELECT ... INTO OUTFILE`).
- **Cô lập mạng & Mã hóa đường truyền (TLS):** Overlay [`docker-compose.prod-tls.yml`](docker-compose.prod-tls.yml) đẩy MySQL 8.4 và Redis 7 vào mạng Docker `backend_internal` (`internal: true`), bắt buộc TLS nội bộ cho MySQL (`--require_secure_transport=ON`), mật khẩu bắt buộc cho Redis, Caddy TLS 1.2/1.3 + HSTS, ẩn OpenAPI docs ở Production (`CYBERHUB_API_DOCS_ENABLED=false`) và chỉ tin cậy header proxy từ dải IP nội bộ (`UVICORN_FORWARDED_ALLOW_IPS`, `CYBERHUB_TRUSTED_PROXIES`).
- **Sao lưu mã hóa hằng ngày:** [`scripts/backup_mysql_encrypted.py`](scripts/backup_mysql_encrypted.py) nén và mã hóa bản dump bằng khóa tách biệt `BACKUP_ENCRYPTION_KEY` (AES-256-CTR + HMAC-SHA256), lưu tách biệt khỏi `.env.production`.
- **Bảo vệ Vật lý, Mạng LAN & Hệ điều hành:**
  - Phân tách 3 VLAN (Khách / Thu ngân / Quản trị): [`infra/network/vlan_firewall_policy.md`](infra/network/vlan_firewall_policy.md).
  - Hardening máy trạm Windows Gaming (khóa USB storage, chặn PowerShell/CMD không phép): [`infra/workstation/harden_gaming_pc.ps1`](infra/workstation/harden_gaming_pc.ps1).
  - Hardening máy chủ Ubuntu/Debian (SSH Key-only, UFW, Fail2ban, unattended-upgrades): [`infra/server/harden_linux_server.sh`](infra/server/harden_linux_server.sh).
- **Cổng kiểm soát bảo mật tự động (CI Security Gate):** Workflow [`.github/workflows/security-gate.yml`](.github/workflows/security-gate.yml) chạy `Gitleaks`, `Bandit`, `pip-audit`, `npm audit` và bộ test bảo mật cho mọi PR/Push cũng như định kỳ hằng tuần.

---

## 2. Tuân thủ Quyền Riêng tư (Nghị định 13/2023/NĐ-CP)

Cổng khách hàng cung cấp sẵn các công cụ tự phục vụ đáp ứng quyền của chủ thể dữ liệu:
- **Ghi nhận đồng ý xử lý dữ liệu (`privacy_consent_at`):** Lưu dấu vết thời điểm và phiên bản chính sách bảo mật.
- **Quyền truy cập & xuất dữ liệu cá nhân:** Khách hàng tự tải gói dữ liệu cá nhân định dạng JSON có cấu trúc.
- **Quyền xóa / ẩn danh hóa dữ liệu:** Khách hàng có thể yêu cầu tự ẩn danh hóa tài khoản khi không còn số dư/nợ mở — xóa sạch PII mã hóa trong khi vẫn bảo toàn tính hợp lệ kế toán của các hóa đơn đã phát hành.

---

## 3. Danh sách Kiểm tra An toàn trước khi Go-Live Production

Trước khi mở dịch vụ ra Internet, vận hành viên bắt buộc xác nhận:

1. Đã sinh cấu hình bằng `python -m scripts.generate_prod_env --domain <domain> --out .env.production` và vượt qua kiểm định `--check`.
2. `CYBERHUB_JWT_SECRET`, `CYBERHUB_PII_ENCRYPTION_KEY`, `BACKUP_ENCRYPTION_KEY` là 3 khóa 256-bit độc lập và được sao lưu ngoại tuyến an toàn (tách biệt thư mục backup DB).
3. `CYBERHUB_COOKIE_SECURE=true`, `CYBERHUB_HSTS_ENABLED=true`, `CYBERHUB_API_DOCS_ENABLED=false`, `MYSQL_REQUIRE_TLS=true`, `CYBERHUB_REQUIRE_PRIVILEGED_2FA=true`.
4. Đã cấu hình `CYBERHUB_ALERT_TELEGRAM_BOT_TOKEN` & `CYBERHUB_ALERT_TELEGRAM_CHAT_ID` (hoặc Webhook SIEM) và kiểm thử nhận cảnh báo thành công.
5. Toàn bộ tài khoản `ADMIN`, `DIRECTOR`, `MANAGER` đã hoàn tất bật 2FA TOTP và lưu giữ 8 mã khôi phục.

---

## 4. Báo cáo Lỗ hổng Bảo mật (Responsible Disclosure)

Nếu bạn phát hiện bất kỳ lỗ hổng bảo mật nào trong mã nguồn hoặc cấu hình hạ tầng của CyberHub Manager:

- **Không tạo Issue công khai** mô tả chi tiết cách khai thác trên GitHub.
- Gửi báo cáo bảo mật trực tiếp tới quản trị viên kho mã nguồn (hoặc qua tính năng **GitHub Security Advisories — Private Vulnerability Reporting** của repository) kèm theo:
  - Mô tả lỗ hổng, phạm vi ảnh hưởng (endpoint/component) và mức độ nghiêm trọng dự kiến.
  - Các bước tái hiện tối thiểu (Proof of Concept an toàn, không dùng dữ liệu khách hàng thật).
  - Đề xuất bản vá (nếu có).
- Cam kết phản hồi xác nhận trong vòng **48 giờ** và phối hợp phát hành bản vá kèm regression test trước khi công bố.
