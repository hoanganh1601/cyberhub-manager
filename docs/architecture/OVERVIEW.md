# Kiến trúc Tổng quan — CyberHub Manager v2

CyberHub Manager v2 được xây dựng theo **Kiến trúc 4 tầng nghiêm ngặt (Clean / Layered Architecture)** nhằm tách bạch hoàn toàn luật nghiệp vụ khỏi công nghệ cơ sở dữ liệu, giao thức mạng và giao diện người dùng — cho phép cùng một lõi nghiệp vụ phục vụ đồng thời **FastAPI v2 + React 19 SPA**, **Mobile App (OpenAPI 3.1 + Bearer JWT)**, **Operations Worker** và **Desktop App (CustomTkinter)**.

---

## 1. Sơ đồ 4 Tầng & Luồng Phụ thuộc

```mermaid
flowchart TB
    subgraph L4["Tầng 4: Presentation (Giao tiếp & Giao diện)"]
        SPA["apps/web/<br/>React 19 + TS 5.8 + Tailwind 4 + ECharts 6"]
        CONTRACT["packages/api-contract/<br/>OpenAPI 3.1 Generated Client"]
        API["presentation/api/<br/>FastAPI v2 (16 Routers + Dual Auth + SSE)"]
        DESKTOP["presentation/desktop/<br/>CustomTkinter Counter App"]
        WEB_LEGACY["presentation/web/<br/>Legacy Flask Adapter"]
    end

    subgraph L2["Tầng 2: Application (Điều phối Nghiệp vụ & Transaction)"]
        SVC["application/services/<br/>Auth, Session, Wallet, VietQR, POS, Inventory,<br/>CashShift, Maintenance, Procurement, Reports, Security P2"]
        ACCESS["access.py & events.py<br/>Separated RBAC + Domain Events"]
        AI_APP["application/ai/ & forecasting/<br/>Zero-PII RAG + Offline ML Forecasting"]
        MOCKS["application/services/mocks/<br/>In-Memory Demo & Test Doubles"]
    end

    subgraph L1["Tầng 1: Domain (Luật Nghiệp vụ Thuần túy)"]
        DOM["domain/<br/>Entities, Enums, Billing/Loyalty/VietQR Policies,<br/>Business Time, Exceptions (Zero I/O)"]
    end

    subgraph L3["Tầng 3: Infrastructure (Dữ liệu, Mật mã & Tích hợp ngoài)"]
        REPOS["infrastructure/repositories/<br/>MySQL 8.4 Repositories (3NF + TLS)"]
        SEC["infrastructure/ Security Adapters<br/>pii_crypto (AES-256 + Blind Index), totp,<br/>token_crypto, rate_limiter, security_alerts"]
        BROKER["infrastructure/event_broker.py<br/>Redis 7 Pub/Sub (SSE Fan-out)"]
        GEMINI["infrastructure/ai/gemini.py<br/>Google Gemini Client & KB Loader"]
    end

    SPA --> CONTRACT --> API
    API --> SVC
    DESKTOP --> SVC
    WEB_LEGACY --> SVC

    SVC --> ACCESS
    SVC --> DOM
    SVC --> REPOS
    SVC --> SEC
    SVC --> BROKER
    AI_APP --> GEMINI
    MOCKS --> DOM
    REPOS --> DOM
```

---

## 2. Nguyên tắc Ranh giới giữa các Tầng

1. **`domain/` (Tầng cốt lõi):**
   - Chỉ chứa mô hình miền bất biến, enum trạng thái, quy tắc tính tiền giờ/phân đoạn (`session_segments`), VietQR EMVCo payload, bậc thành viên/voucher và các ngoại lệ nghiệp vụ (`CyberHubError`).
   - **Cấm tuyệt đối:** không import `mysql`, `fastapi`, `flask`, `redis`, `customtkinter`, `requests`, hay bất kỳ module nào từ `application`, `infrastructure`, `presentation`.
2. **`application/` (Tầng điều phối):**
   - Định nghĩa **biên giới transaction nguyên tử** qua `TransactionManager` (đảm bảo mọi luồng đa bảng như kết thúc phiên → lập hóa đơn → trừ ví → ghi sổ cái thành công toàn bộ hoặc rollback toàn bộ).
   - Thi hành phân quyền tách biệt (`separated` RBAC) qua `access.py`, kiểm tra phạm vi chi nhánh (`store_id`) và phát sự kiện miền (`events.py`) cho SSE realtime.
   - Chứa bộ `mocks/` đầy đủ giúp chạy chế độ `demo` và hàng trăm unit test với tốc độ dưới 1 giây mà không cần MySQL.
3. **`infrastructure/` (Tầng kỹ thuật & bảo mật):**
   - Hiện thực các Repository MySQL 8.4 (40 migrations chuẩn 3NF), quản lý connection pool & TLS (`database/connection.py`, `database/transaction.py`).
   - Cung cấp các bộ chuyển đổi bảo mật chuyên biệt:
     - `pii_crypto.py`: Mã hóa AES-256-CTR + HMAC-SHA256 và Blind Index HMAC-SHA256 cho SĐT/Email/CCCD/TOTP secret.
     - `totp.py` & `token_crypto.py`: Xác thực 2FA RFC 6238, mã khôi phục dùng một lần và băm token.
     - `rate_limiter.py`: Bộ giới hạn tần suất sliding-window (Redis / in-memory fallback) cho Anti-Scraping DLP, đăng nhập, webhook và Gemini AI.
     - `security_alerts.py`: Đẩy cảnh báo SOC bất đồng bộ (< 3 giây) tới Telegram Bot và Webhook có chữ ký HMAC.
     - `event_broker.py`: Kênh Redis Pub/Sub phân phối sự kiện realtime tới nhiều worker API.
4. **`presentation/` (Tầng giao tiếp):**
   - Không chứa SQL, không chứa tính toán tài chính trực tiếp; chỉ đảm nhiệm xác thực/giải mã đầu vào, kiểm tra Zero-Trust (IP allowlist, `fid` 0s revocation, 2FA gate, CSRF), gọi Application Service và tuần tự hóa kết quả (JSON/SSE/UI).

> Toàn bộ quy tắc phụ thuộc trên được bảo vệ liên tục bằng AST test tự động trong [`tests/unit/test_layered_architecture.py`](../../tests/unit/test_layered_architecture.py).

---

## 3. Cây Thư mục Kiến trúc Mã nguồn

```text
src/cyberhub_manager/
├── domain/                     # Entities, enums, policies, vietqr, loyalty, billing, exceptions
├── application/
│   ├── ai/                     # RAG chunking, lexical/semantic retrieval, prompts, grounded runner
│   ├── events.py               # Domain event bus & SSE payload definitions
│   └── services/
│       ├── forecasting/        # Dataset builder, feature engineering, scikit-learn trainer & dashboard
│       ├── mocks/              # In-memory store, fixtures, demo data & mock service factories
│       └── *.py                # 30+ application services (auth, session, wallet, vietqr, pos, inventory, security_p2, ...)
├── infrastructure/
│   ├── ai/                     # KB document loader (`docs/knowledge-base/`), Gemini client, policy store
│   ├── database/               # MySQL TLS connection factory & TransactionManager
│   ├── repositories/           # 24 MySQL repositories (strict 3NF, parameterized queries only)
│   ├── event_broker.py         # Redis 7 Pub/Sub + local broker fallback
│   ├── pii_crypto.py           # AES-256-CTR + HMAC-SHA256 + Blind Index HMAC
│   ├── rate_limiter.py         # Sliding-window DLP / Auth / Webhook / AI rate limiter
│   ├── security_alerts.py      # Async Telegram Bot & signed SIEM/Slack webhook dispatcher
│   ├── token_crypto.py         # SHA-256 / HMAC token & recovery code hashing
│   └── totp.py                 # RFC 6238 TOTP generator & verifier
└── presentation/
    ├── api/                    # FastAPI v2 ASGI, Dual Auth, Zero-Trust dependencies, 16 routers, OpenAPI 3.1
    ├── desktop/                # CustomTkinter desktop app (views, dialogs, components, localization)
    └── web/                    # Legacy Flask adapter sharing the exact same Application Services

apps/web/                       # React 19 + TypeScript + Vite 6 + Tailwind 4 + ECharts 6 SPA (11 feature pages)
packages/api-contract/          # Generated OpenAPI 3.1 TypeScript client & shared types
```

---

## 4. Điểm Khởi chạy Chính (Entry Points)

| Kênh / Tiến trình | Lệnh khởi chạy | Mục đích |
| :--- | :--- | :--- |
| **FastAPI v2 Server** | `cyberhub-api` (hoặc `uvicorn cyberhub_manager.presentation.api.asgi:app`) | API REST + OpenAPI 3.1 + SSE Realtime |
| **React 19 SPA (Dev)** | `npm run dev:web` | Giao diện Web v2 đa vai trò (Vite HMR cổng 5173) |
| **Operations Worker** | `python -m scripts.run_operations_worker` | Tác vụ nền định kỳ (POS hold timeout, dọn dẹp phiên/tồn kho) |
| **Customer Email Worker** | `python -m scripts.run_customer_email_worker` | Gửi email kích hoạt khách hàng theo mẫu Transactional Outbox |
| **Desktop App** | `python -m cyberhub_manager.app` (thêm `--mock` cho demo) | Ứng dụng quầy thu ngân CustomTkinter |
| **Encrypted DB Backup** | `python -m scripts.backup_mysql_encrypted --out-dir /var/backups/cyberhub` | Sao lưu MySQL mã hóa AES-256 định kỳ |

---

## 5. Tài liệu Liên quan

- Mô hình dữ liệu & chứng minh chuẩn 3NF: [`DATA_MODEL.md`](DATA_MODEL.md), [`DATABASE_3NF_PROOFS.md`](DATABASE_3NF_PROOFS.md), [`current_erd.md`](../diagrams/current_erd.md)
- Luồng nghiệp vụ chi tiết: [`BUSINESS_FLOWS.md`](BUSINESS_FLOWS.md)
- Kiến trúc bảo mật 5 lớp: [`SECURITY.md`](../../SECURITY.md) & [`INFRASTRUCTURE_OSI_HARDENING.md`](../guides/INFRASTRUCTURE_OSI_HARDENING.md)
- Mở rộng sang ứng dụng Mobile: [`mobile_expansion_guide.md`](../mobile_expansion_guide.md)
