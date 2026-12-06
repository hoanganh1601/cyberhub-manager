---
id: customer-vietqr-and-privacy
title: Nạp ví VietQR, quản lý phiên và quyền riêng tư Nghị định 13
audience:
  - CUSTOMER
status: APPROVED
version: 1
language: vi
updated_at: 2026-12-05
tags:
  - vietqr
  - privacy
  - nd13
  - sessions
  - security
---

# Nạp ví VietQR, quản lý phiên và quyền riêng tư Nghị định 13

## Tự nạp ví bằng chuyển khoản VietQR và hạn mức tối đa

1. Đăng nhập Cổng khách hàng (`/customer`) và mở mục **Nạp ví VietQR**.
2. Chọn cơ sở, nhập số tiền nạp VietQR theo hạn mức tối thiểu **10.000 VND** và tối đa **50.000.000 VND** rồi tạo mã QR động chuẩn NAPAS.
3. Quét mã bằng ứng dụng ngân hàng; giữ nguyên **nội dung chuyển khoản** chứa mã lệnh để hệ thống tự động nhận diện.
4. Mã QR có hiệu lực trong **15 phút**. Sau khi ngân hàng xác nhận qua webhook tự động, tiền được cộng vào ví tức thời và hiển thị trong lịch sử giao dịch.
5. Nếu chuyển thiếu số tiền hoặc quá hạn mã QR, lệnh sẽ hiển thị `UNDERPAID` hoặc `EXPIRED` — liên hệ quầy thu ngân kèm biên lai chuyển khoản để được đối soát.

## Quản lý thiết bị đang đăng nhập

- Tại mục Hồ sơ & Bảo mật, khách hàng có thể xem danh sách các thiết bị/phiên đang đăng nhập trên Web và Mobile.
- Khách có thể thu hồi riêng từng thiết bị lạ hoặc chọn **Đăng xuất mọi thiết bị khác**; phiên bị thu hồi mất hiệu lực ngay lập tức trong 0 giây (kể cả kết nối realtime SSE).

## Quyền riêng tư theo Nghị định 13/2023/NĐ-CP

- **Đồng ý xử lý dữ liệu cá nhân:** Khi đăng ký hoặc cập nhật tại Cổng khách hàng, hệ thống ghi nhận phiên bản chính sách và thời điểm khách xác nhận đồng ý (`ND13`).
- **Xuất dữ liệu cá nhân (Data Portability):** Khách hàng có thể tự tải về toàn bộ dữ liệu cá nhân của mình (hồ sơ, ví, giao dịch, phiên chơi, hóa đơn, voucher, phiên đăng nhập) dưới định dạng JSON có cấu trúc.
- **Đóng và ẩn danh hóa tài khoản (Right to Erasure):** Khách hàng có thể yêu cầu đóng và xóa sạch dữ liệu cá nhân (họ tên, SĐT, email, ảnh đại diện) khi thỏa đồng thời:
  - Không còn phiên chơi máy nào đang hoạt động (`ACTIVE`).
  - Số dư tiền mặt trong ví (`cash_balance`) bằng **0 VND** (cần dùng hết hoặc làm thủ tục hoàn tiền tại quầy trước).
  - Xác thực lại mật khẩu hiện tại và nhập chính xác chuỗi xác nhận `XOA TAI KHOAN`.
- Sau khi ẩn danh, tài khoản bị khóa vĩnh viễn và toàn bộ phiên đăng nhập bị thu hồi ngay; chỉ giữ lại mã hóa đơn ẩn danh phục vụ lưu trữ kế toán theo quy định pháp luật.

## Nguồn đối chiếu

- `src/cyberhub_manager/application/services/vietqr_payment_service.py`
- `src/cyberhub_manager/application/services/security_p2_service.py`
- `sql/038_p2_security_2fa_and_privacy_consent.sql`
