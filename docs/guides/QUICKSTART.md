# Hướng dẫn Khởi chạy Nhanh (Quickstart)

Tài liệu này giúp bạn chạy **CyberHub Manager v2** trên máy cá nhân chỉ trong vài phút theo đúng nhu cầu: đánh giá nhanh không cần CSDL (**Demo v2**), phát triển cục bộ với **MySQL 8.4 + Redis 7**, hoặc chạy **Desktop App**.

---

## 1. Yêu cầu tiên quyết

- **Python** `>= 3.11` (khuyến nghị `3.13`)
- **Node.js** `>= 22` và `npm`
- **Docker** (chỉ cần nếu chạy chế độ MySQL 8.4 + Redis 7)

---

## 2. Cài đặt môi trường một lần

```powershell
# Windows PowerShell (từ thư mục gốc repository)
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
python -m pip install -e ".[api,forecast,dev]"
npm ci
```

> Trên Linux/macOS, thay lệnh kích hoạt bằng `source .venv/bin/activate`.

---

## 3. Chế độ A — Demo Full-Stack v2 (Không cần cài MySQL)

Chế độ này tự nạp dữ liệu mẫu phong phú trong bộ nhớ (đa chi nhánh, sàn máy, ví, đơn bếp, báo cáo doanh thu, mini-game, VietQR mô phỏng) để trải nghiệm đầy đủ giao diện React 19 + FastAPI + Realtime SSE.

**Terminal 1 — Khởi chạy Backend FastAPI v2:**

```powershell
$env:CYBERHUB_API_MODE = "demo"
$env:CYBERHUB_JWT_SECRET = "dev-local-jwt-secret-change-me-at-least-32-chars"
$env:CYBERHUB_PII_ENCRYPTION_KEY = "dev-local-pii-key-distinct-from-jwt-32-chars"
cyberhub-api
```

- API sẵn sàng tại `http://127.0.0.1:8000`
- Tài liệu Swagger/OpenAPI 3.1 tại `http://127.0.0.1:8000/api/v1/docs`

**Terminal 2 — Khởi chạy Frontend React 19 (Vite):**

```powershell
npm run dev:web
```

- Mở trình duyệt tại `http://localhost:5173`

### Danh sách Tài khoản Demo (Mật khẩu chung: `demo123`)

| Tài khoản | Vai trò (`separated` RBAC) | Trải nghiệm tiêu biểu |
| :--- | :--- | :--- |
| `admin01` | **ADMIN** | Quản trị tài khoản nhân sự, phân quyền, khôi phục 2FA, nhật ký bảo mật |
| `giamdoc01` | **DIRECTOR** | Báo cáo tổng hợp chuỗi, cấu hình tài khoản ngân hàng VietQR, đối tác thương mại |
| `quanly01` | **MANAGER** | Điều phối sàn máy, ca tiền mặt, hoàn/hủy hóa đơn, khuyến mãi & báo cáo chi nhánh |
| `nhanvien01` | **STAFF** | Quầy thu ngân: mở/đóng máy, nạp ví, bán F&B, tra cứu khách & xem SĐT có kiểm toán DLP |
| `bep01` | **KITCHEN** | Màn hình Bếp (KDS): nhận đơn realtime qua SSE, cập nhật trạng thái chế biến |
| `thukho01` | **INVENTORY** | Quản lý nguyên liệu, định lượng tồn kho và kiểm kê |
| `nguyenvanan` | **CUSTOMER** | Cổng khách hàng: số dư ví, nạp VietQR, đặt đồ ăn, đổi voucher, mini-game, quyền riêng tư NĐ 13 |

---

## 4. Chế độ B — Chạy cục bộ với MySQL 8.4 + Redis 7 thật

### Bước 1: Tạo file `.env`

```powershell
Copy-Item .env.example .env
```

Mở `.env` và thiết lập các biến tối thiểu sau (bắt buộc ở chế độ `mysql`):

```dotenv
MYSQL_HOST=127.0.0.1
MYSQL_PORT=3306
MYSQL_DATABASE=cyberhub_manager
MYSQL_USER=cyberhub_app
MYSQL_PASSWORD=cyberhub_app_dev
MYSQL_ROOT_PASSWORD=cyberhub_root_dev

CYBERHUB_API_MODE=mysql
CYBERHUB_RBAC_POLICY=separated
CYBERHUB_JWT_SECRET=replace-with-random-secret-at-least-32-chars
CYBERHUB_PII_ENCRYPTION_KEY=replace-with-distinct-pii-key-at-least-32-chars
REDIS_URL=redis://127.0.0.1:6379/0
```

> **Lưu ý bảo mật:** Ở chế độ `mysql`, hệ thống từ chối khởi động nếu `CYBERHUB_PII_ENCRYPTION_KEY` bị bỏ trống, ngắn hơn 32 ký tự hoặc trùng với `CYBERHUB_JWT_SECRET`.

### Bước 2: Khởi động Docker MySQL + Redis và nạp 40 migrations (`sql/001`–`040`)

```powershell
docker compose up -d mysql redis
python -m scripts.init_db
python -m scripts.seed_db
python -m scripts.bootstrap_admin
```

### Bước 3: Chạy API, Operations Worker và Web SPA

```powershell
# Terminal 1: FastAPI v2 (đọc tự động từ .env)
cyberhub-api

# Terminal 2: Operations Worker (xử lý POS hold timeout & tác vụ nền)
python -m scripts.run_operations_worker

# Terminal 3: React 19 SPA
npm run dev:web
```

---

## 5. Chế độ C — Ứng dụng Desktop (CustomTkinter)

```powershell
# Không cần MySQL (mock)
python -m cyberhub_manager.app --mock

# Kết nối MySQL thật (đọc .env)
python -m cyberhub_manager.app
```

> **Lưu ý về adapter Web Flask kế thừa:** Nếu cần chạy giao diện Flask v1 cũ để đối chiếu, cài thêm extra `pip install -e ".[web]"` và chạy `python -m cyberhub_manager.web --port 8001` (sử dụng biến `CYBERHUB_WEB_MODE`). Tuy nhiên mọi tính năng v2, Realtime SSE, VietQR và 5 lớp bảo mật mới đều nằm trên nền tảng **FastAPI v2 + React 19**.

---

## 6. Kiểm tra nhanh hệ thống sau khi cài đặt

```powershell
# Chạy Unit tests & kiểm tra kiến trúc 4 tầng
pytest tests/unit -q

# Kiểm tra TypeScript & build Frontend
npm run typecheck
npm run build:web
```

Tiếp theo, xem [`DEVELOPMENT.md`](DEVELOPMENT.md) để nắm quy trình phát triển hoặc [`PRODUCTION_DEPLOYMENT_V2.md`](PRODUCTION_DEPLOYMENT_V2.md) để triển khai Production.
