# Hướng dẫn Phát triển (Development Guide)

Tài liệu này mô tả chuẩn mực kỹ thuật, quy trình phát triển full-stack v2, quản lý hợp đồng API, quy tắc migration cơ sở dữ liệu và hệ thống kiểm thử nhiều lớp của **CyberHub Manager v2**.

---

## 1. Quy tắc Kiến trúc 4 Tầng (Bắt buộc)

Mã nguồn Python nằm trong `src/cyberhub_manager/` và tuân thủ ranh giới phụ thuộc một chiều:

1. `domain/`: Thực thể (`models`, `enums`, `policies`, `exceptions`, `vietqr`, `loyalty`, `billing_models`). **Tuyệt đối không** import MySQL, FastAPI, Flask, CustomTkinter hay thư viện I/O.
2. `application/`: Các Service nghiệp vụ (`application/services/`), điều phối transaction (`TransactionManager`), phân quyền `access.py`, sự kiện miền `events.py`, Trợ lý AI RAG (`application/ai/`) và bộ Mock demo (`application/services/mocks/`).
3. `infrastructure/`: Repository MySQL (`infrastructure/repositories/`), Redis Event Broker (`event_broker.py`), mã hóa AES-256 PII (`pii_crypto.py`), TOTP RFC 6238 (`totp.py`), Rate Limiter (`rate_limiter.py`), cảnh báo Telegram/Webhook (`security_alerts.py`), Gemini client (`infrastructure/ai/gemini.py`).
4. `presentation/`:
   - `presentation/api/`: **FastAPI v2** (16 routers, Dual Auth Cookie+CSRF / Bearer JWT, Realtime SSE, OpenAPI 3.1).
   - `presentation/desktop/`: Ứng dụng quầy **CustomTkinter**.
   - `presentation/web/`: Adapter Flask kế thừa.

Ranh giới import được kiểm chứng tự động bằng AST test:

```powershell
pytest tests/unit/test_layered_architecture.py tests/unit/test_architecture_facades.py -q
```

---

## 2. Chu trình Phát triển Full-Stack v2 (Contract-First)

Frontend React 19 (`apps/web/`) giao tiếp với FastAPI thông qua kiểu dữ liệu sinh tự động từ OpenAPI 3.1 trong workspace `@cyberhub/api-contract`.

Khi bạn thêm hoặc thay đổi schema Pydantic / endpoint trong `src/cyberhub_manager/presentation/api/`:

```powershell
# 1. Xuất OpenAPI 3.1 JSON mới từ FastAPI
python -m scripts.export_openapi

# 2. Sinh lại TypeScript types cho @cyberhub/api-contract
npm run contract:generate

# 3. Kiểm tra khớp kiểu toàn bộ workspace Frontend
npm run typecheck
npm run build:web
```

---

## 3. Quy tắc Migration Cơ sở dữ liệu (`sql/`)

Hiện tại hệ thống có **40 file migration** (`sql/001_initial_schema.sql` → `sql/040_employee_2fa_recovery_codes.sql`) cùng `sql/seed.sql`.

- **Không sửa file migration đã tồn tại:** `scripts/init_db.py` lưu checksum SHA-256 của từng file trong bảng `schema_migrations`; việc sửa file cũ sẽ gây lỗi checksum trên mọi môi trường đã chạy.
- **Tạo migration mới:** Đặt tên tiếp theo tuần tự (`sql/041_<mo_ta_ngan>.sql`), đảm bảo chuẩn 3NF, ràng buộc khóa ngoại cùng `store_id` và tương thích ngược khi nâng cấp.
- **Cập nhật Từ điển Dữ liệu sau khi đổi schema:**

```powershell
python -m scripts.init_db
python -m scripts.gen_data_dictionary
```

- **Mã hóa dữ liệu PII:** Tuyệt đối không lưu plaintext SĐT/Email/CCCD/TOTP secret. Mọi cột PII mới phải mã hóa qua `infrastructure/pii_crypto.py` và dùng Blind Index (`HMAC-SHA256`) nếu cần tra cứu hoặc ràng buộc `UNIQUE`.

---

## 4. Quy tắc Bảo mật khi viết Endpoint API mới

Trước khi mở Pull Request, kiểm tra danh sách sau cho mọi router mới trong `presentation/api/routers/`:

- **Xác thực & Phân quyền:** Dùng dependency chuẩn (`require_employee_roles(...)`, `require_customer`, `require_csrf`) — không tự parse JWT thủ công.
- **Zero-Trust:** Mọi route Backoffice tự động chịu kiểm soát `CYBERHUB_BACKOFFICE_ALLOWED_IPS`, kiểm tra sống `fid` (0s revocation) và ràng buộc 2FA đối với `ADMIN`/`DIRECTOR`/`MANAGER`.
- **DLP & PII:** Không trả SĐT/Email rõ trong response danh sách; chỉ lộ có kiểm toán qua endpoint chuyên biệt kèm ghi `audit_logs`.
- **Rate Limit & Cảnh báo:** Với mọi endpoint công khai (webhook, đăng nhập, đăng ký) hoặc endpoint gọi API trả phí bên ngoài (Gemini), bắt buộc áp dụng `rate_limiter.py` và bắn sự kiện qua `security_alerts.py` khi có hành vi bất thường.

---

## 5. Bộ Kiểm thử Toàn diện

### 5.1. Unit Tests & Security Tests (Chạy nhanh, không cần MySQL)

```powershell
# Toàn bộ unit tests (bao gồm nghiệp vụ, AI, forecasting, kiến trúc 4 tầng)
pytest tests/unit -q

# Chạy riêng nhóm kiểm thử Bảo mật 5 lớp (AES-256 PII, DLP, Zero-Trust, SSE Revoke, VietQR HMAC, Infra)
pytest tests/unit/test_security_osi_hardening.py `
       tests/unit/test_customer_pii_encryption.py `
       tests/unit/test_api_auth_and_realtime.py `
       tests/unit/test_vietqr_payments_and_webhooks.py `
       tests/unit/test_infra_security_tools.py -q
```

### 5.2. Integration Tests (MySQL thật — Cô lập DB `_test`)

> **Cảnh báo an toàn:** `tests/integration` thực hiện xóa/tạo lại bảng trong quá trình chạy. **Tuyệt đối không** trỏ vào `cyberhub_manager` dùng hằng ngày; luôn dùng tên DB kết thúc bằng `_test`.

```powershell
python -m scripts.prepare_test_db
$env:MYSQL_DATABASE = "cyberhub_manager_test"
pytest tests/integration -q
```

### 5.3. End-to-End Tests (Playwright)

```powershell
# Tự khởi động FastAPI demo + Vite SPA và chạy toàn bộ kịch bản trình duyệt
powershell -ExecutionPolicy Bypass -File scripts/run_e2e.ps1
```

### 5.4. Trợ lý AI & Dự báo Doanh thu (Tùy chọn)

```powershell
# Đánh giá độ chính xác RAG trên tập câu hỏi mẫu
python -m scripts.evaluate_rag

# Huấn luyện & xuất artifact dự báo doanh thu offline (yêu cầu extra `forecast`)
python -m scripts.run_forecasting --help
```

---

## 6. Cổng Kiểm duyệt Tự động (CI Security Gate)

Mọi PR lên `main`, `develop`, `feat/v2-platform` đều phải vượt qua [`.github/workflows/security-gate.yml`](../../.github/workflows/security-gate.yml):

| Cổng kiểm tra | Công cụ | Mục tiêu |
| :--- | :--- | :--- |
| Quét lộ bí mật | `Gitleaks` (`.gitleaks.toml`) | Chặn API key, mật khẩu DB, JWT/PII key lọt vào commit |
| Phân tích tĩnh Python | `Bandit` | Phát hiện SQLi, command injection, crypto yếu, hardcoded secret |
| Lỗ hổng phụ thuộc | `pip-audit` + `npm audit` | Phát hiện CVE nghiêm trọng trong thư viện Python & Frontend |
| Hồi quy Bảo mật & Kiến trúc | `pytest` | Chạy toàn bộ test bảo mật 5 lớp và kiểm tra ranh giới 4 tầng |

---

## 7. Mẹo Vệ sinh Git & Worktree

- Luôn kiểm tra `git status` và `git diff --check` trước khi commit để tránh khoảng trắng thừa hoặc file tạm.
- Không commit `.env`, `.env.production`, dữ liệu backup `.enc`, thư mục `node_modules/` hay `apps/web/dist/`.
- Khi phát triển song song nhánh v1 (`develop`) và v2 (`feat/v2-platform`) bằng `git worktree`, giữ ranh giới tuyệt đối giữa hai thư mục làm việc và định kỳ dọn các nhánh cũ đã gộp (`git fetch --prune`).
