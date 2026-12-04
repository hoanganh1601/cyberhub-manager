# Cấu Hình Lớp Khiên Ngoài Internet: Cloudflare WAF, Geo-Blocking & ModSecurity OWASP CRS

Tài liệu triển khai lớp phòng thủ ngoài biên (Edge WAF — Tầng 7) đứng trước Reverse Proxy Caddy/Nginx của **CyberHub Manager v2**, nhằm chặn tự động các công cụ quét lỗ hổng (`sqlmap`, `nuclei`, `nikto`), tấn công SQLi/XSS, DDoS L7, và truy cập Backoffice từ nước ngoài hoặc mạng ẩn danh Tor/Datacenter.

---

## 1. Phương Án A (Khuyến Nghị): Cloudflare WAF + Geo-Blocking

Áp dụng trong **Cloudflare Dashboard → Security → WAF → Custom Rules** (chế độ SSL/TLS bắt buộc đặt **Full (Strict)** + bật **Authenticated Origin Pulls** để hacker không đánh trực tiếp vào IP gốc bỏ qua Cloudflare).

### Rule 1 — Chặn công cụ quét lỗ hổng & Bot tự động (`Action: Block`)
```text
(
  lower(http.user_agent) contains "sqlmap" or
  lower(http.user_agent) contains "nuclei" or
  lower(http.user_agent) contains "nikto" or
  lower(http.user_agent) contains "acunetix" or
  lower(http.user_agent) contains "nessus" or
  lower(http.user_agent) contains "masscan" or
  lower(http.user_agent) contains "gobuster" or
  lower(http.user_agent) contains "ffuf" or
  lower(http.user_agent) contains "zgrab" or
  http.user_agent eq ""
)
```

### Rule 2 — Geo-Blocking Backoffice (Chỉ Việt Nam + Chặn Tor/Threat IP) (`Action: Block`)
> Giữ cổng khách hàng `/api/v1/portal/*` hoạt động mượt cho khách, nhưng **chặn triệt để** mọi truy cập từ ngoài Việt Nam hoặc mạng Tor/IP rủi ro cao vào khu vực quản trị, danh sách khách hàng, hóa đơn, POS:
```text
(
  (
    http.request.uri.path starts_with "/api/v1/backoffice" or
    http.request.uri.path starts_with "/api/v1/customers" or
    http.request.uri.path starts_with "/api/v1/invoices" or
    http.request.uri.path starts_with "/api/v1/pos" or
    http.request.uri.path starts_with "/api/v1/shifts" or
    http.request.uri.path starts_with "/api/v1/inventory"
  )
  and (
    ip.geoip.country ne "VN" or
    ip.geoip.country eq "T1" or
    cf.threat_score gt 14
  )
)
```
*(Gợi ý nâng cao: Nếu quán có IP tĩnh WAN `203.162.x.x` hoặc VPN WireGuard cố định, thay điều kiện `ip.geoip.country ne "VN"` thành `not (ip.src in {203.162.x.x/32 <VPN_IP>/32})` kết hợp với `CYBERHUB_BACKOFFICE_ALLOWED_IPS` trong `.env.production`.)*

### Rule 3 — Chặn truy cập trực tiếp tệp nhạy cảm & đường dẫn dò quét (`Action: Block`)
```text
(
  http.request.uri.path contains "/.env" or
  http.request.uri.path contains "/.git" or
  http.request.uri.path contains "/wp-admin" or
  http.request.uri.path contains "/phpmyadmin" or
  http.request.uri.path contains ".sql" or
  http.request.uri.path contains ".bak"
)
```

### Rule 4 — Cloudflare Managed Rulesets & Rate Limiting Rules
- **Bật Cloudflare Managed Ruleset** + **Cloudflare OWASP Core Ruleset (Paranoia Level 2)** (chặn tự động SQL Injection, XSS, RCE, Path Traversal, SSRF).
- **Rate Limiting Rule 1 (Chống Brute-Force đăng nhập):**
  - Expression: `http.request.uri.path eq "/api/v1/auth/login" and http.request.method eq "POST"`
  - Threshold: **10 requests / 1 phút / IP** → Action: **Block trong 10 phút**.
- **Rate Limiting Rule 2 (Chống quét SĐT & Email):**
  - Expression: `http.request.uri.path contains "/reveal-phone" or http.request.uri.path starts_with "/api/v1/customer-email/"`
  - Threshold: **15 requests / 5 phút / IP** → Action: **Block trong 15 phút**.
- **Chống Bypass Origin IP (Bắt buộc):**
  - Trên tường lửa máy chủ (UFW/MikroTik), **chỉ cho phép cổng `443` nhận kết nối từ dải IP công khai của Cloudflare** (`https://www.cloudflare.com/ips-v4`), chặn mọi truy cập trực tiếp vào IP WAN gốc.

---

## 2. Phương Án B (Tự Chủ Không Dùng Cloudflare): ModSecurity v3 + OWASP CRS

Nếu chạy hoàn toàn trên máy chủ riêng không qua Cloudflare, thêm dịch vụ `waf` đứng trước Caddy/Nginx bằng image chính thức `owasp/modsecurity-crs:nginx-alpine`:

```yaml
# Trích đoạn docker-compose override khi dùng ModSecurity OWASP CRS tự chủ
services:
  waf:
    image: owasp/modsecurity-crs:4-nginx-alpine
    restart: unless-stopped
    environment:
      BACKEND: "http://web:80"
      PARANOIA: "2"
      ANOMALY_INBOUND: "5"
      ANOMALY_OUTBOUND: "4"
      MODSEC_RULE_ENGINE: "On"
      BLOCKING_PARANOIA: "2"
      TZ: "Asia/Ho_Chi_Minh"
    ports:
      - "80:8080"
      - "443:8443"
    networks:
      - edge_proxy
```

---

## 3. Kiểm Chứng Lớp WAF Sau Khi Bật

```bash
# 1. Thử SQL Injection giả lập -> WAF phải trả về 403 Forbidden (không lọt vào FastAPI)
curl -i "https://app.cyberhub.vn/api/v1/customers?q=%27%20OR%201%3D1--"

# 2. Thử User-Agent sqlmap -> WAF phải trả về 403 Forbidden ngay lập tức
curl -i -A "sqlmap/1.8" "https://app.cyberhub.vn/healthz/ready"

# 3. Thử truy cập /.env -> WAF phải chặn 403
curl -i "https://app.cyberhub.vn/.env"
```
