---
id: staff-vietqr-and-refunds
title: Quy trình VietQR và hoàn tiền hóa đơn Maker-Checker
audience:
  - STAFF
  - MANAGER
  - ADMIN
status: APPROVED
version: 1
language: vi
updated_at: 2026-12-05
tags:
  - vietqr
  - refund
  - maker-checker
  - sod
  - payment
---

# Quy trình VietQR và hoàn tiền hóa đơn Maker-Checker

## Thanh toán chuyển khoản VietQR động (Nạp ví và Đơn POS)

- CyberHub Manager v2 hỗ trợ tạo mã VietQR động chuẩn NAPAS EMVCo cho hai mục đích: nạp ví (`TOP_UP`, từ 10.000 đến 50.000.000 VND) và thanh toán đơn đồ ăn/uống (`POS_ORDER`).
- Mỗi lệnh VietQR có mã giao dịch duy nhất, hiệu lực mặc định 15 phút và chụp bất biến thông tin ngân hàng của cơ sở tại lúc tạo.
- Khi ngân hàng gửi thông báo qua webhook SePay hoặc PayOS có chữ ký hợp lệ, hệ thống tự động cộng ví hoặc quyết toán đơn POS (`SETTLED`) và chống cộng trùng bằng khóa `UNIQUE(provider, external_tx_id)`.
- Trường hợp khách chuyển thiếu tiền, lệnh chuyển sang `UNDERPAID`; trường hợp quá hạn chuyển sang `EXPIRED`. Nhân viên có quyền phù hợp chỉ xác nhận thủ công (`MANUAL_STAFF`) sau khi đối chiếu sao kê ngân hàng thực tế.
- **Phân quyền tài khoản nhận tiền:** Chỉ Giám đốc chuỗi (`DIRECTOR`) mới có quyền cấu hình hoặc thay đổi tài khoản ngân hàng nhận tiền VietQR của từng cơ sở; mọi thay đổi đều ghi audit và bắn cảnh báo khẩn.

## Quy trình hoàn tiền hóa đơn (Maker-Checker / SoD)

1. Khi có sai sót thanh toán hoặc cần hoàn tiền cho hóa đơn ở trạng thái `PAID`, nhân viên vận hành lập **phiếu yêu cầu hoàn tiền** (`invoice_refunds`) gồm phương thức hoàn (`WALLET`, `CASH` hoặc `TRANSFER`), số tiền hoàn và lý do tối thiểu 5 ký tự.
2. Số tiền yêu cầu hoàn phải dương và không được vượt quá phí giờ chơi (`usage_cost`) của hóa đơn gốc. Mỗi hóa đơn chỉ được tồn tại tối đa một yêu cầu hoàn đang chờ duyệt (`PENDING`) hoặc đã duyệt (`APPROVED`).
3. **Bắt buộc tách nhiệm vụ (SoD):** Quản lý cơ sở (`MANAGER`) hoặc Giám đốc (`DIRECTOR`) thực hiện phê duyệt/từ chối bắt buộc phải **khác người đã lập yêu cầu** (`decided_by != requested_by`).
4. Khi phiếu hoàn theo phương thức `WALLET` được duyệt (`APPROVED`), hệ thống tự động ghi một dòng sổ cái bất biến `INVOICE_REFUND` cộng tiền trả lại ví khách trong cùng transaction. Với `CASH` hoặc `TRANSFER`, quầy chi trả theo chứng từ đã duyệt.

## Nguồn đối chiếu

- `src/cyberhub_manager/application/services/vietqr_payment_service.py`
- `src/cyberhub_manager/application/services/invoice_refund_service.py`
- `sql/034_session_segments_and_invoice_refunds.sql`
- `sql/035_vietqr_payment_intents.sql`
