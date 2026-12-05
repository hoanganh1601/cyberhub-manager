# CyberHub Manager v2

> **Nền tảng vận hành đa chi nhánh chuẩn doanh nghiệp cho chuỗi Gaming Center & Cybercafe** — Kiến trúc 4 tầng Clean Architecture, FastAPI + OpenAPI 3.1, Realtime SSE + Redis 7, React 19 SPA, tự động đối soát VietQR, dự báo doanh thu ML, Trợ lý AI Zero-PII và phòng thủ bảo mật đa tầng chuẩn ngân hàng (OSI L1–L7).

![Python](https://img.shields.io/badge/Python-3.11%2B-3776AB?logo=python&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-OpenAPI%203.1-009688?logo=fastapi&logoColor=white)
![React](https://img.shields.io/badge/React-19.1%20%2B%20TypeScript%205.8-61DAFB?logo=react&logoColor=black)
![MySQL](https://img.shields.io/badge/MySQL-8.4%20(3NF%20%2B%20TLS)-4479A1?logo=mysql&logoColor=white)
![Redis](https://img.shields.io/badge/Redis-7%20(SSE%20%2B%20Rate%20Limit)-DC382D?logo=redis&logoColor=white)
![Security](https://img.shields.io/badge/Security-5--Layer%20Defense--in--Depth-1E293B?logo=shield&logoColor=white)
![CI Security Gate](https://img.shields.io/badge/CI%20Gate-Gitleaks%20%7C%20Bandit%20%7C%20Audit-16A34A?logo=githubactions&logoColor=white)

---

## Mục lục

1. [Tổng quan hệ thống](#tổng-quan-hệ-thống)
2. [Kiến trúc hệ thống (Architecture)](#kiến-trúc-hệ-thống-architecture)
3. [Các phân hệ nghiệp vụ cốt lõi](#các-phân-hệ-nghiệp-vụ-cốt-lõi)
4. [Kiến trúc bảo mật 5 lớp (Defense-in-Depth)](#kiến-trúc-bảo-mật-5-lớp-defense-in-depth)
5. [Công nghệ sử dụng (Tech Stack)](#công-nghệ-sử-dụng-tech-stack)
6. [Cài đặt & Khởi chạy nhanh](#cài-đặt--khởi-chạy-nhanh)
7. [Cơ sở dữ liệu & Migration](#cơ-sở-dữ-liệu--migration)
8. [Kiểm thử tự động & Cổng bảo mật CI](#kiểm-thử-tự-động--cổng-bảo-mật-ci)
9. [Cấu trúc thư mục Repository](#cấu-trúc-thư-mục-repository)
10. [Trung tâm tài liệu kỹ thuật](#trung-tâm-tài-liệu-kỹ-thuật)

---

## Tổng quan hệ thống

**CyberHub Manager v2** được thiết kế để giải quyết toàn diện bài toán vận hành chuỗi phòng máy nhiều cơ sở — từ quầy thu ngân, bếp F&B, kho định lượng, vận hành ca tiền mặt, bảo trì phần cứng, quản trị nhân sự đa vai trò, cho đến cổng tự phục vụ khách hàng (Customer Portal) và nạp ví tự động qua ngân hàng (VietQR).

Điểm khác biệt về mặt kỹ thuật của dự án:

- **Kiến trúc 4 tầng nghiêm ngặt (Clean / Layered Architecture):** Cô lập hoàn toàn `Domain` (luật nghiệp vụ thuần túy, không phụ thuộc SQL/HTTP/UI), `Application` (biên giới transaction nguyên tử, RBAC phân tách, sự kiện nghiệp vụ), `Infrastructure` (MySQL 8.4, Redis 7, mã hóa PII, cảnh báo Telegram/Webhook, Gemini RAG) và `Presentation` (FastAPI REST + SSE, React 19 SPA, Desktop CustomTkinter). Ranh giới import được kiểm chứng tự động bằng AST test ([`test_layered_architecture.py`](tests/unit/test_layered_architecture.py)).
- **Hợp đồng API thống nhất (Contract-First OpenAPI 3.1):** Backend sinh OpenAPI schema tự động sang package [`@cyberhub/api-contract`](packages/api-contract/) để Frontend React 19 và Mobile App (iOS/Android) tiêu thụ an toàn kiểu dữ liệu (type-safe), kết hợp cơ chế **Dual Authentication** (HttpOnly Cookie + CSRF Double-Submit cho trình duyệt; Bearer Access/Refresh JWT rotation cho Mobile).
- **Kế toán bất biến & Toàn vẹn dữ liệu 3NF:** 40 file schema migration (`sql/001`–`040`) đạt chuẩn 3NF, ràng buộc phạm vi chi nhánh bằng trigger/FK, sổ cái ví & tồn kho ghi nối (append-only ledger) và cơ chế hoàn/hủy hóa đơn có kiểm toán đầy đủ.
- **Phòng thủ bảo mật đa tầng (5-Layer Bank-Grade Security):** Bảo vệ dữ liệu khách hàng ở cả 3 trạng thái (*at rest*, *in transit*, *in use*) — mã hóa PII cấp trường (AES-256-CTR + HMAC-SHA256 + Blind Index), chống trích xuất hàng loạt (Active DLP), thu hồi phiên và luồng SSE tức thời trong 0 giây, 2FA TOTP bắt buộc cho cấp quản trị, cảnh báo SOC tức thời qua Telegram/Webhook và cổng kiểm tra bảo mật tự động trên GitHub Actions.

---

## Kiến trúc hệ thống (Architecture)

```mermaid
flowchart LR
    subgraph Clients["Kênh người dùng (Clients)"]
        SPA["React 19 SPA<br/>(Quầy / Bếp / Quản lý / Khách)"]
        MOBILE["Mobile App (Future)<br/>(Bearer JWT + Refresh)"]
        DESKTOP["Desktop App<br/>(CustomTkinter Counter)"]
    end

    subgraph Edge["Biên mạng & Bảo vệ L3–L7"]
        WAF["Cloudflare WAF /<br/>ModSecurity OWASP CRS"]
        CADDY["Caddy TLS 1.3<br/>(HSTS + Reverse Proxy)"]
        NGINX["Nginx Static SPA<br/>(Reverse Proxy /api)"]
    end

    subgraph AppTier["Tầng Ứng dụng (Presentation + Application)"]
        API["FastAPI v2 ASGI<br/>(16 Routers + OpenAPI 3.1 + SSE)"]
        GUARD["Security Controls<br/>(Zero-Trust IP Allowlist / 0s fid Revoke /<br/>Active DLP / 2FA TOTP / Rate Limiter)"]
        WORKER["Operations Worker<br/>(Hold Timeout / Outbox / Alerts)"]
    end

    subgraph DataTier["Tầng Dữ liệu & Hạ tầng (backend_internal)"]
        MYSQL[("MySQL 8.4 (TLS)<br/>40 Migrations 3NF<br/>AES-256 PII + Blind Index")]
        REDIS[("Redis 7 (Auth)<br/>SSE Pub/Sub + Rate Limits")]
        BACKUP["Daily AES-256 Backup<br/>(backup_mysql_encrypted.py)"]
    end

    subgraph External["Tích hợp bên ngoài"]
        VIETQR["VietQR Webhook<br/>(SePay / PayOS HMAC)"]
        GEMINI["Google Gemini API<br/>(RAG Zero-PII Assistant)"]
        ALERT["Telegram Bot / SIEM<br/>(Real-time SOC Alerts)"]
    end

    SPA --> WAF --> CADDY --> NGINX --> API
    MOBILE --> WAF
    DESKTOP --> MYSQL

    API --- GUARD
    API --> MYSQL
    API --> REDIS
    WORKER --> MYSQL
    WORKER --> REDIS
    MYSQL --> BACKUP

    VIETQR -->|"HMAC / API Key"| API
    API -->|"Aggregated Metrics Only"| GEMINI
    GUARD -->|"Async < 3s"| ALERT
```

> Chi tiết sơ đồ 4 tầng mã nguồn, quy tắc phụ thuộc giữa các layer và chiến lược mở rộng Mobile được trình bày trong [`docs/architecture/OVERVIEW.md`](docs/architecture/OVERVIEW.md) và [`docs/mobile_expansion_guide.md`](docs/mobile_expansion_guide.md).

---

## Các phân hệ nghiệp vụ cốt lõi

| Phân hệ | Năng lực chính | API Router / Trang Web |
| :--- | :--- | :--- |
| **Quản lý sàn máy & Phiên chơi** | Sơ đồ máy realtime theo khu/phòng (`STANDARD`, `VIP`, `COUPLE`, `TOURNAMENT`), mở máy, đổi máy có tính phân đoạn giá (`session_segments`), kết thúc phiên, thanh toán ví/tiền mặt, hoàn/hủy hóa đơn có lý do kiểm toán | `floor_machines.py`, `billing_refunds.py` · `FloorOperationsPage`, `BillingRefundsPage` |
| **Khách hàng, Ví trả trước & VietQR** | Tra cứu nhanh bằng Blind Index / 4 số cuối SĐT, nạp/trừ ví nguyên tử, kích hoạt tài khoản qua email outbox, tạo mã QR động chuẩn EMVCo VietQR và tự động cộng tiền qua webhook SePay/PayOS | `customers_wallet.py`, `vietqr_payments.py`, `customer_email.py`, `webhooks.py` · `CustomersWalletPage` |
| **POS F&B, Bếp (KDS) & Kho định lượng** | Đặt món tại quầy hoặc từ máy khách, giữ tồn kho tự động có timeout (`CYBERHUB_POS_HOLD_MINUTES`), trừ kho theo công thức món (BOM), điều phối màn hình Bếp (KDS), kiểm kê & hoàn đơn POS | `pos_kitchen.py` · `PosKitchenPage` |
| **Vận hành chi nhánh & Hậu cần** | Đóng/mở ca tiền mặt đối soát chênh lệch (`cash_shifts`), phiếu sự cố & bảo trì thiết bị (`machine_incidents`), đơn đặt hàng nhà cung cấp (`procurement`) | `store_logistics.py` · `StoreLogisticsPage` |
| **Cổng khách hàng & Gamification** | Tự theo dõi số dư, lịch sử phiên/hóa đơn, hạng thành viên, điểm thưởng, đổi voucher, mini-game tích điểm, thưởng xem quảng cáo ký SSV, quyền riêng tư Nghị định 13/2023/NĐ-CP (xuất dữ liệu & tự ẩn danh) | `customer_portal.py`, `rewards_marketing_admin.py` · `CustomerPortalPage` |
| **Tổ chức, Nhân sự & Phân quyền RBAC** | Quản trị đa chi nhánh, hồ sơ nhân sự tự phục vụ (Self-Service HR, CCCD mã hóa AES-256), quản lý thiết bị đăng nhập, cài đặt 2FA TOTP & mã khôi phục, nhật ký kiểm toán (`audit_logs`) | `organization_admin.py`, `auth.py` · `OrganizationAdminPage` |
| **Phân tích doanh thu, Dự báo ML & AI** | Báo cáo doanh thu đa chiều bằng ECharts 6, xuất CSV có dấu watermark kiểm toán, dự báo doanh thu/lưu lượng offline bằng `scikit-learn`, Trợ lý AI RAG sử dụng Google Gemini (tuyệt đối không gửi PII ra ngoài) | `revenue_forecasting.py`, `ai_assistant.py` · `RevenueForecastPage`, `AiAssistantPage` |
| **Đồng bộ Realtime & Tác vụ nền** | Luồng sự kiện Server-Sent Events (`/api/v1/events/stream`) qua Redis Pub/Sub tự động đẩy cập nhật sàn máy/đơn bếp/ví tới toàn bộ màn hình; Worker nền xử lý hold timeout, outbox và dọn dẹp | `realtime_events.py`, `scripts/run_operations_worker.py` |

---

## Kiến trúc bảo mật 5 lớp (Defense-in-Depth)

Toàn bộ yêu cầu bảo mật từ lớp ứng dụng đến hạ tầng mạng/hệ điều hành đã được thiết kế và triển khai đầy đủ theo mô hình phòng thủ nhiều lớp:

| Lớp phòng thủ | Biện pháp kỹ thuật đã triển khai | Tài liệu / Mã nguồn tham chiếu |
| :--- | :--- | :--- |
| **Lớp 1 — Chống lộ dữ liệu khi mất DB (Field-Level Encryption)** | Mã hóa **AES-256-CTR + HMAC-SHA256** (Encrypt-then-MAC, chuẩn FIPS-197) cho `customers.phone`, `customers.email`, `employees.national_id` và `totp_secret` bằng khóa tách biệt `CYBERHUB_PII_ENCRYPTION_KEY`. Tra cứu & chống trùng bằng **Blind Index** (`phone_hash`, `email_hash` = HMAC-SHA256) và `phone_last4`. | [`pii_crypto.py`](src/cyberhub_manager/infrastructure/pii_crypto.py), [`sql/039`](sql/039_encrypt_customer_pii_and_blind_indexes.sql), [`encrypt_existing_pii.py`](scripts/encrypt_existing_pii.py) |
| **Lớp 2 — Chống hút dữ liệu & Nội gián (Active Anti-Scraping DLP)** | Mặc định che SĐT/Email trên mọi API; xem SĐT rõ yêu cầu lý do + ghi audit bắt buộc (`CUSTOMER_PHONE_REVEALED`). Giới hạn cứng 10 lần/15 phút và 30 lần/ngày → vượt ngưỡng **tự động thu hồi toàn bộ phiên đăng nhập**. Chặn tấn công dò tiền tố (*Prefix Oracle*), giới hạn tần suất tìm kiếm & xuất CSV kèm header watermark truy vết. | [`customers_wallet.py`](src/cyberhub_manager/presentation/api/routers/customers_wallet.py), [`rate_limiter.py`](src/cyberhub_manager/infrastructure/rate_limiter.py) |
| **Lớp 3 — Zero-Trust & Kiểm soát phiên tức thời (0-Second Revocation)** | Mọi Access JWT mang `fid` (session family ID) được xác thực sống qua `is_family_active()` (0 giây trễ khi khóa tài khoản/đá thiết bị/đổi cơ sở). Kết nối **SSE realtime** kiểm tra trạng thái phiên định kỳ và gửi `event: stream.revoked` ngay khi phiên bị thu hồi. Bắt buộc **2FA TOTP (RFC 6238)** + 8 mã khôi phục dùng một lần cho `ADMIN`/`DIRECTOR`/`MANAGER`. Giới hạn Backoffice theo dải IP/VPN (`CYBERHUB_BACKOFFICE_ALLOWED_IPS`). | [`auth_session_service.py`](src/cyberhub_manager/application/services/auth_session_service.py), [`realtime_events.py`](src/cyberhub_manager/presentation/api/routers/realtime_events.py), [`totp.py`](src/cyberhub_manager/infrastructure/totp.py) |
| **Lớp 4 — Khiên ngoài Internet, Rate-Limit & Cảnh báo SOC < 3s** | Bộ luật **Cloudflare WAF / ModSecurity OWASP CRS** (chặn `sqlmap`/`nuclei`, SQLi/XSS, Geo-blocking Việt Nam cho Backoffice). Rate-limit tầng ứng dụng cho public webhooks (`/api/v1/webhooks/*`) và Trợ lý AI Gemini. Hệ thống cảnh báo bất đồng bộ tới **Telegram Bot / Slack / SIEM Webhook** có chữ ký HMAC cho các sự kiện nghiêm trọng (`BULK_PHONE_REVEAL`, `INVOICE_EXPORT_CSV`, `BRUTE_FORCE_LOGIN`, `VIETQR_CONFIG_CHANGED`, `WEBHOOK_AUTH_FAILED_BURST`, nâng quyền tài khoản). | [`security_alerts.py`](src/cyberhub_manager/infrastructure/security_alerts.py), [`cloudflare_waf_rules.md`](infra/waf/cloudflare_waf_rules.md), [`webhooks.py`](src/cyberhub_manager/presentation/api/routers/webhooks.py) |
| **Lớp 5 — Kỷ luật Vận hành DB, Hạ tầng OSI L1–L4 & CI Gate** | Quyền tối thiểu MySQL (`SELECT/INSERT/UPDATE`, cấm `FILE/SUPER/DROP`). Cô lập mạng Docker (`backend_internal`), bắt buộc TLS nội bộ MySQL + Redis Auth, Caddy TLS 1.3 + HSTS, bản sao lưu MySQL mã hóa AES-256 hằng ngày. Tài liệu phân tách **3-VLAN** (Khách / Thu ngân / Quản trị), script khóa USB/PowerShell máy trạm khách, script hardening máy chủ Linux (UFW, SSH Key-only, Fail2ban) và **CI Security Gate** tự động (`Gitleaks`, `Bandit`, `pip-audit`, `npm audit`). | [`SECURITY.md`](SECURITY.md), [`INFRASTRUCTURE_OSI_HARDENING.md`](docs/guides/INFRASTRUCTURE_OSI_HARDENING.md), [`init_roles.sql`](infra/mysql/init_roles.sql), [`security-gate.yml`](.github/workflows/security-gate.yml) |

> Xem đặc tả chi tiết thuật toán mật mã, chính sách tuân thủ Nghị định 13/2023/NĐ-CP và quy trình báo cáo lỗ hổng tại [`SECURITY.md`](SECURITY.md).

---

## Công nghệ sử dụng (Tech Stack)

| Tầng | Công nghệ & Phiên bản |
| :--- | :--- |
| **Backend API** | Python 3.11+ (khuyến nghị 3.13), FastAPI, Uvicorn ASGI, Pydantic v2, PyJWT, bcrypt 5.0 |
| **Frontend SPA** | React 19.1, TypeScript 5.8, Vite 6.2, Tailwind CSS 4.1, TanStack Query v5, React Router 7, ECharts 6.1, Framer Motion 12, Lucide Icons, Sonner |
| **API Contract** | OpenAPI 3.1 tự sinh (`scripts/export_openapi.py`) + TypeScript Workspace `@cyberhub/api-contract` |
| **Cơ sở dữ liệu & Cache** | MySQL 8.4 (`mysql-connector-python`, 3NF, TLS), Redis 7 (`redis-py`, SSE Pub/Sub & Sliding-Window Rate Limiting) |
| **AI & Forecasting** | Google Gemini API (RAG grounded trên `docs/knowledge-base/`), `scikit-learn` (dự báo doanh thu/lưu lượng offline) |
| **Desktop & Legacy Web** | CustomTkinter 6.0 (ứng dụng quầy Desktop), Flask 3.1 (adapter web kế thừa dùng chung tầng Application) |
| **Hạ tầng & DevOps** | Docker / Docker Compose (Multi-profile `prod` + `prod-tls` + `email`), Caddy 2 TLS 1.3, Nginx, Render / Railway Blueprints |
| **Kiểm thử & Bảo mật CI** | Pytest 9.1, `httpx`, Playwright E2E, Gitleaks, Bandit, `pip-audit`, `npm audit`, GitHub Actions |

---

## Cài đặt & Khởi chạy nhanh

### Yêu cầu môi trường

- **Python** `>= 3.11` (khuyến nghị `3.13`)
- **Node.js** `>= 22` và `npm` (cho React 19 SPA & Playwright)
- **Docker Engine / Docker Desktop** (khi chạy MySQL 8.4 + Redis 7 hoặc triển khai Production)

---

### Chế độ 1: Demo Full-Stack v2 (Không cần cài MySQL — Chạy trong 60 giây)

Phù hợp để đánh giá toàn bộ tính năng giao diện, luồng nghiệp vụ đa vai trò, realtime SSE và các cơ chế bảo mật ngay trên máy cục bộ.

**1. Cài đặt môi trường Python & Node:**

```powershell
# Windows PowerShell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
python -m pip install -e ".[api,forecast,dev]"
npm ci
```

<details>
<summary>Linux / macOS (Bash/Zsh)</summary>

```bash
python3 -m venv .venv
source .venv/bin/activate
python -m pip install --upgrade pip
python -m pip install -e ".[api,forecast,dev]"
npm ci
```

</details>

**2. Mở Terminal 1 — Khởi động FastAPI v2 (Chế độ Demo):**

```powershell
$env:CYBERHUB_API_MODE = "demo"
$env:CYBERHUB_JWT_SECRET = "dev-local-jwt-secret-change-me-at-least-32-chars"
$env:CYBERHUB_PII_ENCRYPTION_KEY = "dev-local-pii-key-distinct-from-jwt-32-chars"
cyberhub-api
# Backend API sẵn sàng tại http://127.0.0.1:8000 (OpenAPI Docs: http://127.0.0.1:8000/api/v1/docs)
```

**3. Mở Terminal 2 — Khởi động Frontend React 19 (Vite HMR):**

```powershell
npm run dev:web
# Giao diện Web sẵn sàng tại http://localhost:5173
```

#### Tài khoản Demo tích hợp sẵn (Mật khẩu chung: `demo123`)

| Tài khoản | Vai trò (RBAC `separated`) | Phạm vi quyền hạn |
| :--- | :--- | :--- |
| `admin01` | **ADMIN** | Quản trị hệ thống thuần túy: tài khoản nhân sự, phân quyền, khôi phục 2FA, nhật ký bảo mật (tách biệt nghiệp vụ tài chính) |
| `giamdoc01` | **DIRECTOR** | Giám đốc chuỗi: toàn quyền báo cáo liên chi nhánh, duyệt cấu hình VietQR nhận tiền, đối tác thương mại, phê duyệt tài chính |
| `quanly01` | **MANAGER** | Quản lý chi nhánh: vận hành sàn máy, ca tiền mặt, hoàn/hủy hóa đơn, khuyến mãi, kho & nhân sự trong chi nhánh |
| `nhanvien01` | **STAFF** | Nhân viên quầy: mở/đóng phiên chơi, nạp ví, tạo đơn POS, tra cứu khách hàng (có kiểm soát DLP) |
| `bep01` | **KITCHEN** | Nhân viên bếp: màn hình điều phối đơn F&B (KDS), cập nhật trạng thái chế biến & giao món |
| `thukho01` | **INVENTORY** | Thủ kho: nhập xuất nguyên liệu, kiểm kê kho, theo dõi định lượng tồn kho |
| `nguyenvanan` | **CUSTOMER** | Cổng khách hàng (Customer Portal): xem số dư ví, nạp VietQR, đặt món, đổi voucher, mini-game, quản lý quyền riêng tư |

---

### Chế độ 2: Phát triển cục bộ với MySQL 8.4 + Redis 7 thật

```powershell
# 1. Tạo file cấu hình cục bộ từ mẫu
Copy-Item .env.example .env
# Điền MYSQL_PASSWORD, CYBERHUB_JWT_SECRET (>=32 ký tự) và CYBERHUB_PII_ENCRYPTION_KEY (>=32 ký tự, khác JWT secret)

# 2. Khởi chạy MySQL 8.4 và Redis 7 (chỉ mở trên 127.0.0.1)
docker compose up -d mysql redis

# 3. Khởi tạo toàn bộ 40 migrations (sql/001..040) và dữ liệu mẫu
python -m scripts.init_db
python -m scripts.seed_db
python -m scripts.bootstrap_admin

# 4. Chạy API, Operations Worker và Web SPA
$env:CYBERHUB_API_MODE = "mysql"
cyberhub-api                                      # Terminal 1
python -m scripts.run_operations_worker           # Terminal 2
npm run dev:web                                   # Terminal 3
```

---

### Chế độ 3: Triển khai Production HTTPS/TLS + Cô lập mạng + Backup Mã hóa

```bash
# 1. Sinh file .env.production với toàn bộ khóa 256-bit ngẫu nhiên chuẩn mật mã
python -m scripts.generate_prod_env --domain app.cyberhub.vn --out .env.production

# 2. Kiểm định tính hợp lệ & độ mạnh khóa trước khi triển khai
python -m scripts.generate_prod_env --check .env.production

# 3. Khởi chạy toàn bộ Production Stack (Caddy TLS 1.3 + Nginx SPA + FastAPI + Worker + MySQL TLS + Redis Auth + Daily AES-256 Backup)
docker compose --env-file .env.production \
  -f docker-compose.yml -f docker-compose.prod-tls.yml \
  --profile prod up -d --build

# 4. (Nếu nâng cấp từ DB cũ có PII plaintext) Kiểm thử trước và mã hóa hàng loạt dữ liệu hiện hữu
python -m scripts.encrypt_existing_pii --dry-run
python -m scripts.encrypt_existing_pii --apply
```

> Xem hướng dẫn đầy đủ (bao gồm cấu hình Cloudflare WAF, tài khoản MySQL quyền tối thiểu, 3-VLAN, hardening Ubuntu & máy trạm Windows) tại [`docs/guides/PRODUCTION_DEPLOYMENT_V2.md`](docs/guides/PRODUCTION_DEPLOYMENT_V2.md) và [`docs/guides/INFRASTRUCTURE_OSI_HARDENING.md`](docs/guides/INFRASTRUCTURE_OSI_HARDENING.md).

---

### Chế độ 4: Ứng dụng Desktop cho Quầy (CustomTkinter)

```powershell
# Chế độ Demo không cần MySQL
python -m cyberhub_manager.app --mock

# Chế độ kết nối MySQL thật (đọc cấu hình từ .env)
python -m cyberhub_manager.app
```

---

## Cơ sở dữ liệu & Migration

- **40 file migration đánh số tuần tự** (`sql/001_initial_schema.sql` → `sql/040_employee_2fa_recovery_codes.sql`) cùng bộ seed khởi tạo (`sql/seed.sql`), được quản lý tập trung qua `scripts/init_db.py` kèm xác thực checksum SHA-256 chống sửa đổi ngầm lịch sử schema.
- **Chuẩn hóa nghiêm ngặt 3NF & Toàn vẹn tài chính:** Tách bạch bảng giao dịch bất biến (`wallet_transactions`, `inventory_movements`, `audit_logs`, `invoice_refunds`), trigger chặn gán chéo chi nhánh và lưu trữ dữ liệu nhạy cảm dạng ciphertext (`phone_hash`, `email_hash`, `phone_last4`, `national_id` mã hóa AES-256).
- **Quy tắc bất di bất dịch:** Không chỉnh sửa file migration cũ đã phát hành; mọi thay đổi cấu trúc mới phải thêm file `sql/041_*.sql` và cập nhật lại Từ điển dữ liệu qua `python -m scripts.gen_data_dictionary`.

---

## Kiểm thử tự động & Cổng bảo mật CI

Hệ thống có bộ kiểm thử nhiều lớp bảo vệ cả nghiệp vụ, ranh giới kiến trúc lẫn an toàn thông tin:

```powershell
# 1. Toàn bộ Unit Tests & Kiểm tra ranh giới Kiến trúc 4 tầng (AST)
pytest tests/unit -q

# 2. Bộ test chuyên sâu Bảo mật (AES-256 PII, Blind Index, DLP, Zero-Trust 2FA/IP, SSE Revoke, VietQR HMAC, Infra Hardening)
pytest tests/unit/test_security_osi_hardening.py `
       tests/unit/test_customer_pii_encryption.py `
       tests/unit/test_api_auth_and_realtime.py `
       tests/unit/test_vietqr_payments_and_webhooks.py `
       tests/unit/test_infra_security_tools.py -q

# 3. Kiểm tra kiểu TypeScript & Build Production React 19 SPA
npm run typecheck
npm run build:web

# 4. Kiểm thử tích hợp MySQL (CHỈ chạy trên DB test cô lập cyberhub_manager_test)
python -m scripts.prepare_test_db
$env:MYSQL_DATABASE = "cyberhub_manager_test"
pytest tests/integration -q

# 5. Kiểm thử đầu-cuối (Playwright E2E — tự khởi động API + Vite + Browser)
powershell -ExecutionPolicy Bypass -File scripts/run_e2e.ps1
```

### CI Security Gate (`.github/workflows/security-gate.yml`)

Mọi Pull Request / Push lên `main`, `develop`, `feat/v2-platform` và lịch quét hằng tuần đều tự động chạy qua 5 cổng kiểm duyệt:
1. **Gitleaks** (`.gitleaks.toml`) — chặn lộ khóa API, mật khẩu, private key.
2. **Bandit** — phân tích tĩnh lỗ hổng mã nguồn Python (`src/`, `scripts/`).
3. **pip-audit** & **npm audit** — phát hiện CVE trong thư viện phụ thuộc Python & Node.js.
4. **Security & Architecture Regression Suite** — chạy tự động toàn bộ bộ test bảo mật & kiến trúc.

---

## Cấu trúc thư mục Repository

```text
cyberhub-manager/
├── .github/workflows/          # CI Security Gate (Gitleaks, Bandit, pip-audit, npm audit, pytest)
├── apps/
│   └── web/                    # Frontend SPA v2 (React 19 + TypeScript + Vite 6 + Tailwind 4 + ECharts 6)
├── packages/
│   └── api-contract/           # OpenAPI 3.1 schema & TypeScript API client tự sinh
├── src/cyberhub_manager/
│   ├── domain/                 # Tầng 1: Entities, Enums, Policies, Exceptions, VietQR/Loyalty/Billing rules
│   ├── application/            # Tầng 2: Services, Transaction boundaries, RBAC, Events, AI RAG, Forecasting, Mocks
│   ├── infrastructure/         # Tầng 3: MySQL Repositories, Redis Broker, PII AES-256, TOTP, Rate Limiter, Alerts
│   └── presentation/
│       ├── api/                # Tầng 4a: FastAPI v2 ASGI (16 routers, Dual Auth, SSE, OpenAPI)
│       ├── desktop/            # Tầng 4b: Ứng dụng Desktop quầy (CustomTkinter)
│       └── web/                # Tầng 4c: Adapter Web Flask kế thừa
├── sql/                        # 40 schema migrations (001..040) chuẩn 3NF + seed.sql
├── scripts/                    # 24 công cụ vận hành: init_db, generate_prod_env, encrypt_existing_pii, backup, worker, e2e
├── infra/
│   ├── caddy/                  # Caddyfile TLS 1.3 + HSTS tự động
│   ├── nginx/                  # Cấu hình Nginx Reverse Proxy (dev & TLS hardening)
│   ├── mysql/                  # init_roles.sql phân quyền tối thiểu DB (chống INTO OUTFILE / DROP)
│   ├── waf/                    # Bộ luật Cloudflare WAF & ModSecurity OWASP CRS
│   ├── network/                # Thiết kế phân tách 3-VLAN & tường lửa nội bộ
│   ├── server/                 # Script hardening máy chủ Ubuntu/Debian (UFW, SSH Key, Fail2ban)
│   └── workstation/            # Script khóa máy trạm gaming Windows (USB storage, PowerShell, ICMP)
├── docs/                       # Tài liệu kiến trúc, vận hành, bảo mật, CSDL và Knowledge Base cho AI
├── tests/                      # Unit tests, Integration tests (MySQL), Browser & Playwright E2E tests
├── docker-compose.yml          # Stack Local & Production tiêu chuẩn
├── docker-compose.prod-tls.yml # Overlay Production TLS 1.3 + cô lập mạng + Backup mã hóa hằng ngày
├── Dockerfile.api              # Container FastAPI + Worker (non-root user)
├── Dockerfile.frontend         # Container Nginx phục vụ React 19 SPA
├── Dockerfile.web              # Container All-in-One (FastAPI + SPA) cho PaaS (Render / Railway)
└── SECURITY.md                 # Chính sách bảo mật, đặc tả mật mã & tuân thủ Nghị định 13/2023/NĐ-CP
```

---

## Trung tâm tài liệu kỹ thuật

| Tài liệu | Nội dung chính |
| :--- | :--- |
| [`SECURITY.md`](SECURITY.md) | Kiến trúc bảo mật 5 lớp, đặc tả thuật toán mật mã, kiểm soát Zero-Trust/DLP, Nghị định 13/2023/NĐ-CP & quy trình báo cáo lỗ hổng |
| [`docs/README.md`](docs/README.md) | Bản đồ toàn bộ tài liệu kỹ thuật trong dự án |
| [`docs/architecture/OVERVIEW.md`](docs/architecture/OVERVIEW.md) | Thiết kế 4 tầng Clean Architecture, ranh giới module và luồng xử lý giao dịch |
| [`docs/guides/QUICKSTART.md`](docs/guides/QUICKSTART.md) | Hướng dẫn chạy nhanh trong 5 phút (Demo v2, MySQL cục bộ, Desktop) |
| [`docs/guides/DEVELOPMENT.md`](docs/guides/DEVELOPMENT.md) | Quy trình phát triển, sinh OpenAPI contract, tạo migration mới và chạy bộ test |
| [`docs/guides/PRODUCTION_DEPLOYMENT_V2.md`](docs/guides/PRODUCTION_DEPLOYMENT_V2.md) | Hướng dẫn triển khai Production Docker Compose + HTTPS/TLS + Workers + Backup |
| [`docs/guides/INFRASTRUCTURE_OSI_HARDENING.md`](docs/guides/INFRASTRUCTURE_OSI_HARDENING.md) | Runbook siết bảo mật hạ tầng từ OSI L1 đến L7 (VLAN, USB, Linux, WAF, TLS, Backup) |
| [`docs/guides/WEB_DEPLOYMENT.md`](docs/guides/WEB_DEPLOYMENT.md) | Triển khai nhanh All-in-One Container lên Render / Railway |
| [`docs/mobile_expansion_guide.md`](docs/mobile_expansion_guide.md) | Hướng dẫn tích hợp ứng dụng Mobile (iOS/Android) qua Dual Auth & OpenAPI Contract |
| [`docs/RBAC_PERMISSION_MATRIX.md`](docs/RBAC_PERMISSION_MATRIX.md) | Ma trận phân quyền chi tiết cho 6 vai trò nhân sự & Khách hàng |
| [`docs/diagrams/data_dictionary.md`](docs/diagrams/data_dictionary.md) | Từ điển dữ liệu chi tiết toàn bộ bảng, khóa và ràng buộc 3NF (kèm [`current_erd.md`](docs/diagrams/current_erd.md)) |

---

## Quy ước phát triển & An toàn vận hành

- **Tuyệt đối không commit bí mật:** Không đưa `.env`, `.env.production`, khóa API hay chứng chỉ TLS vào Git (được bảo vệ bởi `.gitignore` và `Gitleaks` trong CI).
- **Bảo vệ CSDL thật:** Mọi lệnh kiểm thử tích hợp chỉ chạy trên database có hậu tố `_test` (mặc định `cyberhub_manager_test`).
- **Tôn trọng ranh giới 4 tầng:** Không import `infrastructure` hoặc `presentation` vào `domain`; mọi thao tác ghi nhiều bảng phải đi qua `TransactionManager` ở tầng `application`.
