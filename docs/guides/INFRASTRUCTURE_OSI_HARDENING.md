# Hướng Dẫn Triển Khai Hạ Tầng Bảo Mật Production (OSI Tầng 1–4)

Tài liệu vận hành (Runbook) hướng dẫn triển khai **CyberHub Manager v2** ra môi trường thực tế tại phòng máy / Cyber Game với đầy đủ lớp bảo vệ hạ tầng ngoài mã nguồn: **khóa vật lý/USB dàn máy khách**, **phân tách 3 VLAN**, **HTTPS/TLS + cô lập mạng DB/Redis**, **quản lý khóa `.env.production`**, và **lịch sao lưu mã hóa AES-256-CTR + HMAC-SHA256**.

---

## 1. Kiến Trúc Phòng Thủ Đa Tầng (OSI Tầng 1–4)

| Tầng OSI | Thành phần triển khai | Tài nguyên đi kèm trong repo |
| --- | --- | --- |
| **Tầng 1 (Physical)** | Khóa BIOS/UEFI, tắt USB boot, khóa cơ thùng máy, khóa USB Mass Storage (giữ nguyên chuột/phím/tai nghe USB HID) | [`infra/workstation/harden_gaming_pc.ps1`](../../infra/workstation/harden_gaming_pc.ps1) |
| **Tầng 2–3 (Data Link & Network)** | Tách 3 VLAN (`VLAN 10` Máy khách / `VLAN 20` Quầy+Bếp / `VLAN 30` Server+DB), bật Port Isolation, Firewall Inter-VLAN Default-Deny | [`infra/network/vlan_firewall_policy.md`](../../infra/network/vlan_firewall_policy.md) |
| **Tầng 4 (Transport & Edge TLS)** | Bắt buộc HTTPS TLS 1.2/1.3 (Caddy hoặc Nginx), HSTS, Cookie `Secure`, MySQL `--require_secure_transport=ON`, cô lập DB/Redis trong mạng nội bộ `backend_internal` | [`docker-compose.prod-tls.yml`](../../docker-compose.prod-tls.yml), [`infra/caddy/Caddyfile`](../../infra/caddy/Caddyfile), [`infra/nginx/cyberhub-tls.conf`](../../infra/nginx/cyberhub-tls.conf) |
| **Tầng 4–6 (Secrets & Encrypted DR)** | Sinh & kiểm toán `.env.production` khóa 256-bit CSPRNG; sao lưu MySQL nén + mã hóa AES-256-CTR + Encrypt-then-MAC HMAC-SHA256 kèm `.sha256` manifest | [`scripts/generate_prod_env.py`](../../scripts/generate_prod_env.py), [`scripts/backup_mysql_encrypted.py`](../../scripts/backup_mysql_encrypted.py) |

---

## 2. Bước 1 — Tầng 1–2: Phân Tách 3 VLAN & Khóa Dàn Máy Khách

### 2.1. Phân tách 3 VLAN trên Router & Managed Switch
Làm theo hướng dẫn và copy bộ luật mẫu trong [`infra/network/vlan_firewall_policy.md`](../../infra/network/vlan_firewall_policy.md):
1. Tạo 3 VLAN độc lập: `VLAN 10` (`10.10.10.0/24` – Dàn máy khách), `VLAN 20` (`10.10.20.0/24` – Quầy thu ngân, Bếp KDS, Kho, Quản lý), `VLAN 30` (`10.10.30.0/24` – Server & DB).
2. Bật **Port Isolation / Private VLAN** + **DHCP Snooping** + **ARP Inspection** trên toàn bộ cổng dàn máy khách (`VLAN 10`).
3. Áp dụng luật Firewall Default-Deny: chỉ mở duy nhất `TCP 443` từ `VLAN 10` và `VLAN 20` tới IP Reverse Proxy (`10.10.30.10`). Chặn toàn bộ `3306`, `6379`, `8000`, `22` và chặn hoàn toàn `VLAN 10 -> VLAN 20`.

### 2.2. Khóa cổng USB lưu trữ & Hardening máy khách Windows
Trên ảnh Image BootROM (hoặc từng máy khách Windows 10/11):

```powershell
# 1. Xem trước toàn bộ chính sách sẽ áp dụng (không sửa máy)
.\infra\workstation\harden_gaming_pc.ps1 -DryRun

# 2. Áp dụng thật bằng PowerShell (Run as Administrator)
#    -> Khóa USB Mass Storage (USBSTOR=4 + Removable Storage Deny), giữ nguyên chuột/phím/tai nghe USB HID
#    -> Tắt AutoRun, chặn Regedit/CMD/Win+R, đặt khóa màn hình nhàn rỗi 10 phút, tắt SMBv1, bật Firewall
.\infra\workstation\harden_gaming_pc.ps1 -Apply -IdleTimeoutSeconds 600

# 3. Kiểm tra nhanh trạng thái tuân thủ
.\infra\workstation\harden_gaming_pc.ps1 -Status

# (Khi kỹ thuật viên cần bảo trì / cắm ổ cứng chép game)
.\infra\workstation\harden_gaming_pc.ps1 -Revert
```

Đồng thời hoàn thành **Checklist BIOS/UEFI vật lý** (đặt BIOS Supervisor Password, tắt Boot từ USB, bật Secure Boot, khóa cơ thùng máy).

---

## 3. Bước 2 — Sinh & Kiểm Toán Cấu Hình `.env.production`

**Không bao giờ** dùng lại khóa mặc định từ `.env.example` khi chạy thật. Sử dụng công cụ CSPRNG có sẵn:

```bash
# 1. Sinh file .env.production với các khóa ngẫu nhiên 256-bit độc lập cho từng mục đích
python -m scripts.generate_prod_env --domain app.cyberhub.vn --out .env.production

# 2. Kiểm toán tự động trước khi triển khai (bắt buộc trả về [OK], exit code = 0)
python -m scripts.generate_prod_env --check .env.production
```

Công cụ sẽ đảm bảo toàn bộ cấu hình cốt lõi sau đạt chuẩn:
- `CYBERHUB_API_MODE=mysql` & `CYBERHUB_RBAC_POLICY=separated`
- `CYBERHUB_JWT_SECRET` (>= 32 ký tự, tách riêng với mọi khóa khác)
- `CYBERHUB_PII_ENCRYPTION_KEY` (>= 32 ký tự — khóa AES-256 mã hóa SĐT/Email khách hàng, CCCD/CMND nhân sự và khóa 2FA TOTP tại DB)
- `CYBERHUB_COOKIE_SECURE=true`, `CYBERHUB_HSTS_ENABLED=true`, `CYBERHUB_API_DOCS_ENABLED=false`
- `MYSQL_REQUIRE_TLS=true`, `MYSQL_PASSWORD` / `MYSQL_ROOT_PASSWORD` / `REDIS_PASSWORD` mạnh >= 20 ký tự
- `BACKUP_ENCRYPTION_KEY` (>= 32 ký tự — khóa AES-256 riêng cho bản sao lưu DB)
- `CYBERHUB_CORS_ORIGINS=https://<domain>` (cấm `http://` và `*`)

> **Cảnh báo vận hành khóa (Key Custody):**
> 1. Trên Linux, đặt quyền `chmod 600 .env.production` và **không bao giờ commit** `.env.production` lên Git.
> 2. Lưu bản dự phòng ngoại tuyến (Password Manager doanh nghiệp / két sắt của Giám đốc) cho hai khóa **`CYBERHUB_PII_ENCRYPTION_KEY`** và **`BACKUP_ENCRYPTION_KEY`**. Nếu mất `BACKUP_ENCRYPTION_KEY`, mọi file `.sql.gz.enc` sẽ **không thể giải mã** khi gặp sự cố.

---

## 4. Bước 3 — Tầng 4: Triển Khai HTTPS/TLS & Cô Lập Mạng DB/Redis

### Phương án A (Khuyến nghị): Caddy Tự Động HTTPS/TLS + Docker Production Override

`docker-compose.prod-tls.yml` tự động:
- Gỡ bỏ hoàn toàn việc mở cổng ra host (`ports: !reset []`) của `mysql`, `redis`, `api`, `web`.
- Cô lập `mysql`, `redis`, `migrate`, `worker`, `backup` trong mạng Docker `backend_internal` (`internal: true`).
- Ép MySQL 8.4 bật `--require_secure_transport=ON` (từ chối mọi kết nối không mã hóa TLS).
- Khởi chạy **Caddy 2.8** mở cổng `80`/`443` với chứng chỉ Let's Encrypt tự động gia hạn, HSTS, và zero-buffering cho luồng SSE (`/api/v1/events/stream`).
- Khởi chạy dịch vụ **backup** tự động nén & mã hóa DB định kỳ mỗi 24 giờ.

```bash
# Đảm bảo bản ghi DNS A của app.cyberhub.vn đã trỏ về IP công cộng (hoặc DNS nội bộ)
docker compose \
  --env-file .env.production \
  -f docker-compose.yml \
  -f docker-compose.prod-tls.yml \
  --profile prod \
  up -d --build

# Nếu nâng cấp từ DB đã có dữ liệu khách/nhân sự cũ, chạy mã hóa 1 lần toàn bộ SĐT, Email, CCCD:
docker compose --env-file .env.production -f docker-compose.yml -f docker-compose.prod-tls.yml \
  exec api python -m scripts.encrypt_existing_pii --dry-run
docker compose --env-file .env.production -f docker-compose.yml -f docker-compose.prod-tls.yml \
  exec api python -m scripts.encrypt_existing_pii --apply
```

### Phương án B: Nginx + Certbot (Nếu máy chủ đã vận hành sẵn Nginx)

1. Chép [`infra/nginx/cyberhub-tls.conf`](../../infra/nginx/cyberhub-tls.conf) vào `/etc/nginx/sites-available/cyberhub-tls.conf` và thay `app.cyberhub.vn` bằng tên miền thật.
2. Cấp chứng chỉ TLS bằng Certbot:
   ```bash
   sudo certbot certonly --webroot -w /var/www/certbot -d app.cyberhub.vn
   sudo ln -s /etc/nginx/sites-available/cyberhub-tls.conf /etc/nginx/sites-enabled/
   sudo nginx -t && sudo systemctl reload nginx
   ```

### Kiểm chứng sau khi bật HTTPS

```bash
# 1. Kiểm tra chuyển hướng HTTP -> HTTPS 301/308
curl -I http://app.cyberhub.vn/healthz/ready

# 2. Kiểm tra HTTPS hoạt động & có header Strict-Transport-Security (HSTS)
curl -I https://app.cyberhub.vn/healthz/ready

# 3. Kiểm tra /docs và /openapi.json đã bị tắt ở production (trả về 404)
curl -s -o /dev/null -w "%{http_code}\n" https://app.cyberhub.vn/docs

# 4. Kiểm tra trên host máy chủ KHÔNG còn cổng 3306 hay 6379 lắng nghe công khai
ss -tlnp | grep -E '3306|6379|8000' || echo "OK - DB/Redis/API da duoc co lap hoan toan"
```

---

## 5. Bước 4 — Lịch Sao Lưu Mã Hóa Định Kỳ & Diễn Tập Phục Hồi (3-2-1)

### 5.1. Tự động trong Docker (mặc định với `--profile prod`)
Service `backup` trong `docker-compose.prod-tls.yml` chạy nền liên tục (`--daemon`) mỗi `BACKUP_INTERVAL_SECONDS=86400` giây (24h), lưu file `.sql.gz.enc` + `.sql.gz.enc.sha256` vào volume `encrypted_backups` và tự xóa bản quá `BACKUP_RETENTION_DAYS=30` ngày.

### 5.2. Chạy theo lịch ngoài Docker (Linux Cron hoặc Windows Task Scheduler)

**Linux (`crontab -e`, chạy lúc 03:30 sáng mỗi ngày):**
```cron
30 3 * * * cd /opt/cyberhub-manager && set -a && . ./.env.production && set +a && /opt/cyberhub-manager/.venv/bin/python -m scripts.backup_mysql_encrypted --out-dir /var/backups/cyberhub --retention-days 30 >> /var/log/cyberhub-backup.log 2>&1
```

**Windows Server (PowerShell đăng ký Task Scheduler lúc 03:30 hằng ngày):**
```powershell
$Action = New-ScheduledTaskAction -Execute "D:\cyberhub-manager\.venv\Scripts\python.exe" `
    -Argument "-m scripts.backup_mysql_encrypted --out-dir D:\CyberHubBackups --retention-days 30" `
    -WorkingDirectory "D:\cyberhub-manager"
$Trigger = New-ScheduledTaskTrigger -Daily -At 3:30AM
Register-ScheduledTask -TaskName "CyberHub-Daily-Encrypted-Backup" -Action $Action -Trigger $Trigger -RunLevel Highest
```

### 5.3. Kiểm tra toàn vẹn & Diễn tập phục hồi (Khuyến nghị mỗi tuần/tháng)

```bash
# Kiểm tra chữ ký SHA-256 + HMAC-SHA256 + giải mã thử (không ghi đè DB hiện tại)
python -m scripts.backup_mysql_encrypted \
  --verify /var/backups/cyberhub/cyberhub_20261202_033000Z.sql.gz.enc

# Giải mã ra file .sql khi cần phục hồi thảm họa (Disaster Recovery)
python -m scripts.backup_mysql_encrypted \
  --restore /var/backups/cyberhub/cyberhub_20261202_033000Z.sql.gz.enc \
  --output /tmp/restored.sql

# Xóa file .sql giải mã ngay sau khi nạp xong vào MySQL để tránh lộ dữ liệu thô
shred -u /tmp/restored.sql
```

### 5.4. Quy tắc sao lưu 3-2-1 (Đẩy bản mã hóa ra ngoài phòng máy)
Vì file `.sql.gz.enc` đã được mã hóa AES-256-CTR + HMAC-SHA256 trước khi ghi đĩa, có thể đồng bộ an toàn lên kho lưu trữ ngoài phòng máy (Cloudflare R2 / AWS S3 / Backblaze B2 / Google Drive) bằng `rclone`:
```bash
rclone sync /var/backups/cyberhub remote_r2:cyberhub-encrypted-backups/ --transfers 2
```

---

## 6. Bảng Nghiệm Thu Trước Khi Go-Live

- [ ] Toàn bộ máy khách thuộc `VLAN 10` không thể kết nối vào cổng `3306`, `6379`, `8000`, `22` và không ping được sang `VLAN 20` hay máy khách kế bên.
- [ ] `harden_gaming_pc.ps1 -Status` báo `Compliant = True` trên image dàn máy khách; BIOS đã đặt Supervisor Password và tắt USB Boot.
- [ ] `python -m scripts.generate_prod_env --check .env.production` trả về `[OK]`.
- [ ] Truy cập `https://<domain>` có khóa xanh TLS 1.2/1.3, header `Strict-Transport-Security`, cookie có `HttpOnly; Secure; SameSite=Lax`, và `/docs` trả về `404`.
- [ ] Toàn bộ tài khoản `DIRECTOR` và `ADMIN` đã bật xác thực 2 bước **2FA TOTP** trong mục Hồ sơ & Bảo mật và lưu ngoại tuyến 8 mã khôi phục dự phòng (`CYBERHUB_REQUIRE_PRIVILEGED_2FA=true`).
- [ ] Khóa truy cập Backoffice theo mạng nội bộ quán / VPN (`CYBERHUB_BACKOFFICE_ALLOWED_IPS=10.10.20.0/24,10.10.99.0/28,10.8.0.0/24,127.0.0.1` và bật khối `@backoffice_api` trong `Caddyfile` / `cyberhub-tls.conf`) trong khi Cổng khách hàng `/api/v1/portal/*` vẫn mở công khai bình thường.
- [ ] Đã kích hoạt **Cloudflare WAF + Geo-blocking** (hoặc ModSecurity OWASP CRS) theo [`infra/waf/cloudflare_waf_rules.md`](../../infra/waf/cloudflare_waf_rules.md) và cấu hình `CYBERHUB_ALERT_TELEGRAM_BOT_TOKEN` + `CYBERHUB_ALERT_TELEGRAM_CHAT_ID` để nhận cảnh báo tức thời (< 3 giây).
- [ ] Đã chạy tách quyền tối thiểu MySQL (`cyberhub_app` không có `FILE`/`SUPER`/`DROP`, bật `REQUIRE SSL`) theo [`infra/mysql/init_roles.sql`](../../infra/mysql/init_roles.sql) và hardening máy chủ Linux (`SSH key-only`, `fail2ban`, `unattended-upgrades`, tách thư mục khóa khỏi thư mục backup) bằng [`infra/server/harden_linux_server.sh`](../../infra/server/harden_linux_server.sh).
- [ ] Workflow CI Security Gate ([`.github/workflows/security-gate.yml`](../../.github/workflows/security-gate.yml): `gitleaks`, `bandit`, `pip-audit`, `npm audit` + bộ test bảo mật) xanh 100% trước khi phát hành.
- [ ] Đã kiểm chứng thành công ít nhất 1 file sao lưu bằng `--verify` và đồng bộ ra ngoài phòng máy (3-2-1).
