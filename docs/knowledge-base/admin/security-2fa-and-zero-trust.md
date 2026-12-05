---
id: admin-security-2fa-and-zero-trust
title: Bảo mật 2FA TOTP, Zero-Trust, mã hóa PII và cảnh báo SOC
audience:
  - ADMIN
status: APPROVED
version: 1
language: vi
updated_at: 2026-12-05
tags:
  - security
  - 2fa
  - totp
  - zero-trust
  - pii
  - dlp
---

# Bảo mật 2FA TOTP, Zero-Trust, mã hóa PII và cảnh báo SOC

## Xác thực 2 lớp (2FA TOTP) và 8 mã khôi phục dự phòng

- Hệ thống áp dụng xác thực hai lớp chuẩn **RFC 6238 TOTP** (mã OTP 6 số, chu kỳ 30 giây, chống phát lại theo bước thời gian) cho các vai trò quản trị gồm `ADMIN`, `DIRECTOR` và `MANAGER`.
- Khi bật `CYBERHUB_REQUIRE_PRIVILEGED_2FA=true` (mặc định ở Production), tài khoản thuộc nhóm vai trò trên bắt buộc hoàn tất thiết lập 2FA mới được thực hiện các thao tác quản trị nhạy cảm.
- Ngay khi kích hoạt 2FA thành công, hệ thống sinh **8 mã khôi phục dùng một lần** (định dạng `XXXX-XXXX`), chỉ hiển thị duy nhất một lần và lưu trong CSDL dưới dạng mã băm SHA-256 (`totp_recovery_hashes`).
- Khi nhân sự mất điện thoại và hết mã khôi phục, một tài khoản `ADMIN` khác có thể dùng chức năng **Đặt lại 2FA khẩn cấp** (`reset-2fa`); thao tác này cấm tự đặt lại cho chính mình, bắt buộc ghi nhật ký kiểm toán và lập tức thu hồi toàn bộ phiên đăng nhập cũ của nhân sự đó.

## Kiểm soát phiên 0 giây, SSE và khóa vùng IP Backoffice (Zero-Trust)

- Mọi Access Token nhúng `token_family_id` (`fid`) được kiểm tra trạng thái sống trực tiếp. Khi khóa tài khoản, đá thiết bị, đổi cơ sở (`POST /api/v1/stores/switch`) hoặc bị DLP chặn, cả token lẫn luồng realtime SSE (`/api/v1/events/stream`) đều bị thu hồi ngay trong **0 giây** (phát sự kiện `stream.revoked`).
- Biến môi trường `CYBERHUB_BACKOFFICE_ALLOWED_IPS` cho phép khóa đường vào đăng nhập nhân viên và toàn bộ Backoffice API về đúng dải IP VLAN thu ngân hoặc WireGuard VPN, trong khi Cổng khách hàng vẫn mở bình thường.

## Mã hóa PII cấp trường, DLP và cảnh báo tức thời SOC

- **Mã hóa PII (Lớp 1):** SĐT và Email khách hàng, CCCD nhân sự (`national_id`) và khóa bí mật `totp_secret` được mã hóa bằng **AES-256-CTR + HMAC-SHA256** với khóa tách biệt `CYBERHUB_PII_ENCRYPTION_KEY` (khác hoàn toàn `CYBERHUB_JWT_SECRET`), kết hợp Blind Index `HMAC-SHA256` (`phone_hash`, `email_hash`) và `phone_last4`.
- **Chống hút dữ liệu DLP (Lớp 2):** Xem SĐT rõ giới hạn 10 lần/15 phút và 30 lần/ngày; vượt ngưỡng tự động thu hồi toàn bộ phiên đăng nhập.
- **Cảnh báo SOC < 3 giây (Lớp 4):** Các sự kiện nguy cơ cao (`BULK_PHONE_REVEAL`, `INVOICE_EXPORT_CSV`, `BRUTE_FORCE_LOGIN`, `VIETQR_BANK_ACCOUNT_UPDATE`, `WEBHOOK_AUTH_FAILED_BURST`, `AI_ASSISTANT_RATE_LIMITED`, tạo/nâng quyền tài khoản) tự động bắn cảnh báo bất đồng bộ tới Telegram Bot Giám đốc hoặc SIEM Webhook có chữ ký HMAC-SHA256.

## Nguồn đối chiếu

- `src/cyberhub_manager/application/services/security_p2_service.py`
- `src/cyberhub_manager/infrastructure/pii_crypto.py`
- `src/cyberhub_manager/infrastructure/security_alerts.py`
- `SECURITY.md`
