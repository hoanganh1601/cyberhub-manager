---
id: shared-role-policy
title: Chính sách phân quyền vận hành CyberHub
audience:
  - STAFF
  - KITCHEN
  - INVENTORY
  - MANAGER
  - ADMIN
status: APPROVED
version: 3
language: vi
updated_at: 2026-12-05
tags:
  - authorization
  - roles
  - rbac
  - sod
---

# Chính sách phân quyền vận hành CyberHub

## Phân quyền hiện hành (Chế độ tách quyền `separated`)

- `STAFF` (Nhân viên quầy): vận hành máy, mở/đổi/kết thúc phiên chơi, nạp ví, bán POS,
  tra cứu khách hàng (SĐT che mặc định, xem SĐT rõ phải nhập lý do và chịu giới hạn DLP),
  mở/đóng ca tiền mặt và đề xuất kiểm kê; không duyệt phiếu và không xem báo cáo doanh thu.
- `KITCHEN` (Nhân viên bếp): chỉ xem đơn POS trên màn hình KDS, chuyển đơn sang
  `PREPARING` / `SERVED` và xem tồn. Bếp không thu tiền, không hủy/hoàn đơn, không nhập/xuất kho.
- `INVENTORY` (Thủ kho): quản lý nguyên liệu, công thức định lượng (BOM), nhập/xuất/trả kho
  và đề xuất kiểm kê. Thủ kho không xem đơn POS, không thu tiền và không tự duyệt phiếu kiểm kê.
- `MANAGER` (Quản lý cơ sở): điều hành toàn bộ vận hành trong cơ sở được phân công, xem doanh thu
  cơ sở, duyệt kiểm kê, duyệt hoàn hóa đơn, quản lý khuyến mãi, ca tiền mặt và bảo trì; không quản
  trị tài khoản đăng nhập hoặc cơ sở ngoài phạm vi được giao.
- `DIRECTOR` (Giám đốc chuỗi): điều hành toàn chuỗi cơ sở, xem doanh thu liên chi nhánh,
  duy nhất có quyền cấu hình tài khoản ngân hàng nhận tiền VietQR của từng cơ sở, quản lý đối tác
  thương mại và phê duyệt tài chính; không tự cấp/sửa thông tin đăng nhập nhân viên.
- `ADMIN` (Quản trị hệ thống): ở chế độ `separated` (mặc định của v2), `ADMIN` chỉ quản trị
  tài khoản đăng nhập, gán vai trò, đặt lại mật khẩu tạm, reset 2FA khẩn cấp cho nhân sự khác
  và xem nhật ký bảo mật (`audit_logs`); không thu tiền, không xem doanh thu và không can thiệp nghiệp vụ kinh doanh.

## Nguyên tắc tách nhiệm vụ (Maker–Checker / SoD) và xác thực phiên

- Mọi nghiệp vụ nhạy cảm (duyệt kiểm kê, hoàn tiền hóa đơn, hoàn/hủy đơn POS, duyệt chênh lệch ca,
  phê duyệt mua hàng/công nợ) bắt buộc tách nhiệm vụ (`decided_by != requested_by`): người lập phiếu
  không thể tự phê duyệt phiếu của chính mình.
- Backend luôn đọc lại trạng thái `ACTIVE`, `auth_version`, phiên sống (`token_family_id`) và vai trò
  từ DB/session; không tin role hoặc store ID do trình duyệt tự gửi. Khi chuyển cơ sở hoặc bị thu hồi phiên,
  token cũ và luồng SSE realtime bị ngắt ngay lập tức trong 0 giây.

## Nguồn đối chiếu

- `src/cyberhub_manager/domain/policies.py` — Ma trận permission hiện hành
- `docs/features/POS_INVENTORY_LIFECYCLE.md` — Phân quyền POS và kho
- `docs/RBAC_DESIGN.md` — Thiết kế tách quyền separated và Maker-Checker
