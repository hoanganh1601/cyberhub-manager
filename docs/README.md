# Trung tâm Tài liệu Kỹ thuật — CyberHub Manager v2

Thư mục `docs/` là nguồn tài liệu chuẩn hóa cho toàn bộ kiến trúc hệ thống, mô hình dữ liệu 3NF, phân quyền RBAC, vận hành bảo mật đa tầng và kho tri thức cho Trợ lý AI.

---

## 1. Bắt đầu & Vận hành (Guides)

| Tài liệu | Mục đích |
| :--- | :--- |
| [README.md](../README.md) | Tổng quan dự án, sơ đồ kiến trúc, 5 lớp bảo mật, tech stack và cấu trúc repository |
| [QUICKSTART.md](guides/QUICKSTART.md) | Cài đặt & chạy nhanh trong 5 phút (Demo v2, MySQL 8.4 + Redis 7 cục bộ, Desktop) |
| [DEVELOPMENT.md](guides/DEVELOPMENT.md) | Quy trình phát triển v2, OpenAPI Contract, tạo migration mới, kiểm thử & CI Gate |
| [PRODUCTION_DEPLOYMENT_V2.md](guides/PRODUCTION_DEPLOYMENT_V2.md) | Triển khai Production Docker Compose (HTTPS/TLS 1.3, Worker, Backup mã hóa, Alerting) |
| [INFRASTRUCTURE_OSI_HARDENING.md](guides/INFRASTRUCTURE_OSI_HARDENING.md) | Runbook bảo mật hạ tầng từ OSI L1 đến L7 (3-VLAN, USB, Linux, MySQL TLS, Backup) |
| [WEB_DEPLOYMENT.md](guides/WEB_DEPLOYMENT.md) | Triển khai All-in-One Container (`Dockerfile.web`) lên Render / Railway |
| [GEMINI_API_RUNBOOK.md](guides/GEMINI_API_RUNBOOK.md) | Cấu hình, đánh giá chất lượng và vận hành Trợ lý AI RAG sử dụng Google Gemini |
| [mobile_expansion_guide.md](mobile_expansion_guide.md) | Kiến trúc tích hợp ứng dụng Mobile (iOS/Android) dùng Bearer JWT + OpenAPI 3.1 |

---

## 2. Bảo mật & Phân quyền (Security & Governance)

| Tài liệu | Mục đích |
| :--- | :--- |
| [SECURITY.md](../SECURITY.md) | Kiến trúc phòng thủ 5 lớp (AES-256 PII + Blind Index, DLP, Zero-Trust, WAF/Alerting, CI Gate) & Nghị định 13/2023/NĐ-CP |
| [RBAC_DESIGN.md](RBAC_DESIGN.md) | Thiết kế phân tách quyền hạn `ADMIN` / `DIRECTOR` / `MANAGER` / `STAFF` / `KITCHEN` / `INVENTORY` / `CUSTOMER` |
| [RBAC_PERMISSION_MATRIX.md](RBAC_PERMISSION_MATRIX.md) | Ma trận quyền chi tiết theo từng phân hệ và hành động |
| [cloudflare_waf_rules.md](../infra/waf/cloudflare_waf_rules.md) | Bộ quy tắc Cloudflare WAF, Geo-blocking Việt Nam và ModSecurity OWASP CRS |
| [vlan_firewall_policy.md](../infra/network/vlan_firewall_policy.md) | Chính sách phân tách 3 VLAN (Khách / Thu ngân / Quản trị) và ACL tường lửa |
| [security-gate.yml](../.github/workflows/security-gate.yml) | Cấu hình GitHub Actions CI Security Gate (`Gitleaks`, `Bandit`, `pip-audit`, `npm audit`) |

---

## 3. Kiến trúc & Cơ sở dữ liệu (Architecture & Diagrams)

| Tài liệu | Mục đích |
| :--- | :--- |
| [OVERVIEW.md](architecture/OVERVIEW.md) | Kiến trúc 4 tầng Clean Architecture (`domain` → `application` → `infrastructure` → `presentation`) |
| [BUSINESS_FLOWS.md](architecture/BUSINESS_FLOWS.md) | Các luồng nghiệp vụ trọng tâm (phiên chơi, thanh toán, ví, hoàn hủy, chuyển ca) |
| [DATA_MODEL.md](architecture/DATA_MODEL.md) | Thiết kế mô hình dữ liệu và các bất biến tài chính |
| [DATABASE_3NF_PROOFS.md](architecture/DATABASE_3NF_PROOFS.md) | Chứng minh chuẩn hóa 3NF cho lược đồ cơ sở dữ liệu |
| [DATABASE_3NF_REMEDIATION_PLAN.md](architecture/DATABASE_3NF_REMEDIATION_PLAN.md) | Kế hoạch và lịch sử tinh gọn lược đồ chuẩn 3NF |
| [current_erd.md](diagrams/current_erd.md) | Sơ đồ thực thể kết hợp (ERD) cập nhật |
| [data_dictionary.md](diagrams/data_dictionary.md) | Từ điển dữ liệu đầy đủ (cập nhật tự động qua `python -m scripts.gen_data_dictionary`) |
| [system_uml.md](diagrams/system_uml.md) | Sơ đồ UML tổng quan các thành phần hệ thống |

### Phạm vi Migration SQL (`sql/`)
- `sql/001_initial_schema.sql` → `sql/032_strict_3nf_ledger_and_immutability.sql`: Nền tảng vận hành, POS F&B, kho định lượng, khuyến mãi, ca tiền mặt, bảo trì, mua sắm, đối tác thương mại, phân quyền RBAC tách biệt và chuẩn hóa 3NF nghiêm ngặt.
- `sql/033_auth_refresh_sessions.sql` → `sql/040_employee_2fa_recovery_codes.sql`: Nền tảng v2 — Refresh Token Rotation & Session Families (`033`), phân đoạn phiên & hoàn hóa đơn (`034`), thanh toán VietQR tự động (`035`), hồ sơ nhân sự tự phục vụ (`036`), mã hóa AES-256 CCCD nhân sự (`037`), 2FA TOTP & Nghị định 13/2023/NĐ-CP (`038`), mã hóa AES-256 SĐT/Email khách + Blind Index (`039`), mã khôi phục 2FA dùng một lần (`040`).
- `sql/seed.sql`: Dữ liệu danh mục & chi nhánh khởi tạo.

---

## 4. Đặc tả Phân hệ Nghiệp vụ (Features)

| Tài liệu | Mục đích |
| :--- | :--- |
| [OPERATIONS.md](features/OPERATIONS.md) | Quản lý ca tiền mặt, sự cố máy trạm & mua sắm nhà cung cấp |
| [POS_INVENTORY_LIFECYCLE.md](features/POS_INVENTORY_LIFECYCLE.md) | Vòng đời đơn POS F&B, giữ tồn kho (hold timeout), trừ kho định lượng & KDS bếp |
| [COMMERCIAL_PARTNERS.md](features/COMMERCIAL_PARTNERS.md) | Tích hợp đối tác thương mại, mini-game & webhook thưởng SSV |
| [FORECASTING.md](features/FORECASTING.md) | Quy trình huấn luyện & xuất bảng điều khiển dự báo doanh thu offline (`scikit-learn`) |

---

## 5. Kho Tri thức Trợ lý AI (RAG Knowledge Base)

Thư mục [`docs/knowledge-base/`](knowledge-base/README.md) được nạp trực tiếp lúc runtime bởi dịch vụ AI Assistant (`infrastructure/ai/documents.py`) và được kiểm định tự động trong test (`tests/unit/test_ai_knowledge_base.py`). **Không di chuyển hoặc đổi tên thư mục này** khi sắp xếp lại tài liệu.
