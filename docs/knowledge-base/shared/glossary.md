---
id: shared-glossary
title: Thuật ngữ CyberHub Manager
audience:
  - CUSTOMER
  - STAFF
  - KITCHEN
  - INVENTORY
  - MANAGER
  - ADMIN
status: APPROVED
version: 4
language: vi
updated_at: 2026-12-05
tags:
  - glossary
  - abbreviations
  - wallet
  - membership
  - security
---

# Thuật ngữ CyberHub Manager

## Máy và phiên chơi

- `AVAILABLE`: máy đang ở trạng thái trống; để mở phiên còn phải đủ các điều kiện
  hoạt động, số dư và không trùng phiên.
- `IN_USE`: máy đang được sử dụng.
- `MAINTENANCE`: máy bảo trì, không nhận phiên mới.
- Phiên `ACTIVE`: đang diễn ra; `COMPLETED`: đã kết thúc; `CANCELLED`: đã hủy.
- Phân đoạn phiên (`session_segments`): khi khách đổi sang máy khác giữa phiên, hệ thống
  chốt số phút và đơn giá của máy cũ thành một phân đoạn bất biến rồi tính tiếp theo đơn giá máy mới.
- Máy thường (`STANDARD`), VIP (`VIP`), Couple (`COUPLE`) và Siêu VIP (`SUPER_VIP`)
  là phân loại máy. Máy chưa phân loại được tính là máy thường; đổi loại không tự đổi giá giờ.
- Phòng VIP thường bố trí khoảng 4–5 máy với nhiều tiện ích chung; phòng Couple hướng đến
  hai người với 2 máy; phòng Siêu VIP là phòng riêng cho một người với 1 máy. Hệ thống
  chỉ tổng hợp số máy theo loại, chưa lưu số phòng vật lý hoặc tình trạng trống cả phòng.

## Số dư

- Tổng số dư (`balance`) = số dư chính (`cash_balance`) + khuyến mãi (`bonus_balance`).
- Tiền khuyến mãi được dùng trước khi thanh toán phí chơi và không đổi tiền mặt.
- Tiền bù là khoản thanh toán thêm khi số dư chưa đủ kết thúc phiên, không phải
  nạp tiền được hưởng thưởng khuyến mãi.
- Tiền khách đưa là tiền mặt thực tế khách đưa cho thu ngân, không phải số dư ví.
  Khoản bù được ghi bằng đúng khoản thiếu; tiền mặt đưa dư thì thu ngân trả lại
  tiền thừa. Muốn nạp phần dư vào ví phải thực hiện luồng nạp tiền riêng.
- Số dư trên tài khoản chưa tự trừ phí ước tính của phiên đang chơi; số dư dự kiến
  sau thanh toán có thể khác số dư hiện tại.

## Hóa đơn và thành viên

- `PAID`: hóa đơn đã thanh toán; `VOID`: hóa đơn đã hủy.
- Điểm thành viên được ghi theo phí chơi hợp lệ từng hóa đơn PAID, không phải
  tiền trong ví và hiện chưa có chức năng tiêu điểm.
- Hạng Đồng/Bạc/Vàng/Kim cương dựa trên tổng chi tiêu hợp lệ, không dựa trực tiếp
  vào số điểm. Mã nội bộ Kim cương là `PLATINUM`.
- Ưu đãi cá nhân hóa phải đồng thời thỏa các điều kiện do chương trình đặt ra.

## Viết tắt định danh và tài khoản (SĐT, CCCD, MK, TK)

- `SĐT` / `SDT`: Số điện thoại khách hàng hoặc nhân sự (10 chữ số bắt đầu bằng 0; được mã hóa AES-256 trong CSDL và che mặc định trên giao diện).
- `CCCD` / `CMND`: Căn cước công dân / Chứng minh nhân dân nhân sự (lưu dạng mã hóa AES-256, ẩn khỏi tài khoản `ADMIN` ở chế độ tách quyền).
- `MK` / `PW` / `PASS`: Mật khẩu đăng nhập (lưu dạng băm bcrypt, không bao giờ hiển thị hoặc gửi trong chat).
- `TK` / `ACC`: Tài khoản đăng nhập và ví trả trước của khách hàng (`KH` / `HV`: Khách hàng / Hội viên; `NV` / `QL` / `GĐ`: Nhân viên / Quản lý / Giám đốc).

## Viết tắt thanh toán, VietQR và hóa đơn (CK, QR, HĐ, KM)

- `CK` / `TRANSFER`: Chuyển khoản ngân hàng.
- `VietQR` / `QR`: Mã QR chuyển khoản ngân hàng động chuẩn NAPAS EMVCo, tự động đối soát cộng ví hoặc thanh toán POS qua webhook SePay / PayOS.
- `HĐ` / `HD`: Hóa đơn phiên chơi (`invoices`); `RF`: Phiếu hoàn tiền hóa đơn Maker–Checker (`invoice_refunds`).
- `KM` / `CTKM` / `VC`: Khuyến mãi / Chương trình khuyến mãi và Voucher ưu đãi.

## Viết tắt vận hành POS, bếp KDS, kho BOM và mua hàng (PR, PO, GRN, NCC)

- `POS` / `F&B`: Hệ thống bán đồ ăn và đồ uống tại quầy hoặc gọi từ máy khách.
- `KDS`: Màn hình điều phối bếp (`Kitchen Display System`) cho nhân viên `KITCHEN` xử lý đơn (`NEW` → `PREPARING` → `SERVED`).
- `BOM`: Định lượng công thức nguyên liệu cấu thành từng món ăn/đồ uống để trừ kho tự động.
- `PR` / `PO` / `GRN` / `NCC`: Quy trình mua hàng gồm Đề nghị mua hàng (`Purchase Request`), Đơn đặt hàng (`Purchase Order`), Phiếu nhập kho (`Goods Receipt`) và Nhà cung cấp.

## Viết tắt bảo mật, PII, DLP, NĐ13, SSE và SSV

- `2FA` / `TOTP` / `OTP`: Xác thực hai lớp chuẩn RFC 6238 dùng mã 6 số mỗi 30 giây, kèm 8 mã khôi phục dùng một lần.
- `PII`: Dữ liệu cá nhân nhạy cảm (SĐT, Email, CCCD) được bảo vệ bằng mã hóa AES-256-CTR + HMAC-SHA256 và Blind Index.
- `DLP`: Cơ chế chống hút dữ liệu hàng loạt (*Data Loss Prevention*), giới hạn lượt xem SĐT rõ và tự thu hồi phiên khi vượt ngưỡng.
- `NĐ13` / `ND13`: Nghị định 13/2023/NĐ-CP về Bảo vệ Dữ liệu Cá nhân (xuất dữ liệu JSON và tự ẩn danh tài khoản).
- `RBAC` / `SoD`: Phân quyền theo vai trò tách biệt (`separated`) và Tách nhiệm vụ (*Separation of Duties* — Maker–Checker).
- `SSE`: Luồng đẩy sự kiện thời gian thực (*Server-Sent Events*) cập nhật sàn máy/bếp/ví, tự ngắt bằng `stream.revoked` nếu phiên bị thu hồi.
- `SSV`: Xác minh thưởng phía máy chủ (*Server-Side Verification*) có chữ ký HMAC cho quảng cáo và đối tác thương mại.

## Giới hạn trợ lý

Tài liệu giải thích quy trình; không xác nhận số dư, máy trống hoặc ưu đãi hiện tại.
Trợ lý không được tự ghi giao dịch, sửa trạng thái tài khoản hoặc cấp phần thưởng.

## Nguồn đối chiếu

- `src/cyberhub_manager/domain/enums.py`
- `src/cyberhub_manager/domain/policies.py`
- `src/cyberhub_manager/domain/vietqr.py`
