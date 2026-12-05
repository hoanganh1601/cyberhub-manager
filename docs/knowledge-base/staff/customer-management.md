---
id: staff-customer-management
title: Tạo và cập nhật hồ sơ khách hàng
audience:
  - STAFF
  - MANAGER
  - ADMIN
status: APPROVED
version: 2
language: vi
updated_at: 2026-12-05
tags:
  - customer
  - validation
  - privacy
  - dlp
  - account
---

# Tạo và cập nhật hồ sơ khách hàng

## Dữ liệu cần kiểm tra

- Họ tên: 2–100 ký tự sau khi bỏ khoảng trắng đầu/cuối.
- Điện thoại: 10 chữ số, bắt đầu bằng 0, duy nhất toàn hệ thống (lưu mã hóa AES-256 kèm Blind Index chống trùng).
- Username: 4–30 ký tự gồm chữ Latin, số, gạch dưới và dấu chấm, không trùng.
- Mật khẩu: tối thiểu 6 ký tự, tối đa 72 byte UTF-8; nhập qua form bảo mật.
- Xác nhận mật khẩu phải khớp khi giao diện yêu cầu.

Mã khách và mã tài khoản do hệ thống tạo. Tài khoản mới có số dư khởi tạo 0;
không sửa số dư qua form thông tin khách hàng.

## Tạo khách hàng

1. Mở Khách hàng → Tạo khách hàng.
2. Nhập thông tin hợp lệ, đối chiếu khách đã có để tránh tạo trùng.
3. Xác nhận tạo hồ sơ và tài khoản qua service.
4. Nếu trùng điện thoại hoặc username, chỉnh lại dữ liệu theo thông báo.
5. Nạp tiền bằng chức năng riêng sau khi tạo thành công nếu khách có nhu cầu.

## Bảo vệ dữ liệu cá nhân (PII), che SĐT và chống hút dữ liệu (DLP)

- Số điện thoại (`SĐT`) và Email của khách hàng được **mã hóa AES-256-CTR + HMAC-SHA256** trong CSDL và **che mặc định** (`091***6789`) trên mọi màn hình danh sách.
- Nhân viên có thể tra cứu nhanh khách tại quầy bằng họ tên, mã khách, username, đầy đủ 10 số SĐT hoặc **4 số cuối SĐT** (`phone_last4`); hệ thống chặn tra cứu dò tiền tố từng số (*Prefix Oracle*).
- Khi thật sự cần xem SĐT đầy đủ để liên hệ nghiệp vụ, nhân viên dùng chức năng **Xem SĐT có kiểm toán** và nhập rõ lý do (ghi vết `CUSTOMER_PHONE_REVEALED`).
- **Giới hạn chống hút dữ liệu (DLP):** tối đa **10 lần xem SĐT trong 15 phút** và **30 lần trong ngày** cho mỗi tài khoản nhân viên. Vượt ngưỡng hệ thống **tự động thu hồi toàn bộ phiên đăng nhập** ngay lập tức và gửi cảnh báo khẩn `BULK_PHONE_REVEAL` tới Giám đốc.

## Cập nhật và khóa tài khoản

Form chỉnh sửa cập nhật thông tin được phép, không sửa mã và định danh tài khoản.
STAFF có thể tra cứu/tạo/sửa theo quyền vận hành; thao tác khóa/mở khách cần
Manager/Admin. Khóa hoặc ngừng hoạt động không xóa lịch sử giao dịch.
Khách/tài khoản không hoạt động không được mở phiên mới.

## Dữ liệu khách hàng

Ví khách dùng chung giữa các cơ sở; không xem đây là ví riêng từng cửa hàng.
Trợ lý tài liệu chỉ mô tả quy trình, không lấy danh sách điện thoại, mật khẩu,
số dư hoặc giao dịch của khách để trả trong chat.

## Nguồn đối chiếu

- `src/cyberhub_manager/application/services/customer_service.py`
- `src/cyberhub_manager/infrastructure/pii_crypto.py`
- `sql/039_encrypt_customer_pii_and_blind_indexes.sql`
