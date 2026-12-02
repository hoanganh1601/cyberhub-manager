# Kiến Trúc Phân Tách 3 VLAN & Chính Sách Tường Lửa (OSI Tầng 1–3)

Tài liệu thiết kế mạng triển khai thực tế cho hệ thống **CyberHub Manager v2** tại phòng máy / Cyber Game. Mục tiêu là chặn triệt để kịch bản **di chuyển ngang (lateral movement)** từ dàn máy khách sang quầy thu ngân hoặc trực tiếp vào cơ sở dữ liệu MySQL/Redis.

---

## 1. Sơ Đồ Phân Vùng 3 VLAN Chuẩn 802.1Q

| VLAN ID | Tên VLAN | Dải IP (Subnet) | Gateway | Thiết bị thuộc vùng | Mức độ tin cậy |
| --- | --- | --- | --- | --- | --- |
| **VLAN 10** | `VLAN_GAMING_CLIENTS` | `10.10.10.0/24` | `10.10.10.1` | Toàn bộ dàn máy khách, PC Gaming, Kiosk tự phục vụ | **Không tin cậy (Untrusted)** |
| **VLAN 20** | `VLAN_OPERATIONS_POS` | `10.10.20.0/24` | `10.10.20.1` | Máy quầy thu ngân (STAFF), Màn hình bếp (KDS), Máy kiểm kho (INVENTORY), Máy Quản lý/Giám đốc, Máy in bill LAN | **Tin cậy nội bộ (Restricted)** |
| **VLAN 30** | `VLAN_SERVER_DB` | `10.10.30.0/24` | `10.10.30.1` | Máy chủ chạy Docker CyberHub (Caddy/Nginx TLS, FastAPI, MySQL 8.4 TLS, Redis 7, Backup Worker) | **Vùng lõi (High Security)** |
| **VLAN 99** *(khuyến nghị)* | `VLAN_MGMT_ADMIN` | `10.10.99.0/28` | `10.10.99.1` | Máy trạm Admin / VPN quản trị kỹ thuật (SSH, Switch WebUI, Router WinBox) | **Quản trị hạ tầng (Admin Only)** |

> **Nguyên tắc sống còn ở Tầng 2 (Data Link):**
> - Trên **VLAN 10**, bắt buộc bật **Port Isolation / Private VLAN (PVLAN)** ở Switch quản lý (Managed Switch) để các máy khách **không thể giao tiếp trực tiếp với nhau** (`PC-01` không ping/ARP-spoof được `PC-02`).
> - Trên **VLAN 30**, container `mysql` (`:3306`) và `redis` (`:6379`) nằm trong mạng nội bộ Docker `backend_internal` (`internal: true` trong `docker-compose.prod-tls.yml`), **không publish cổng ra IP máy chủ**. Máy chủ chỉ mở cổng `:443` (và `:80` chuyển hướng sang `:443`).

---

## 2. Ma Trận Quy Tắc Tường Lửa Inter-VLAN (Default-Deny)

Mọi lưu lượng không khớp các dòng `ALLOW` bên dưới **bắt buộc bị chặn (`DROP`) và ghi log**.

| # | Nguồn (Source) | Đích (Destination) | Giao thức / Cổng | Hành động | Mục đích & Giải thích |
| --- | --- | --- | --- | --- | --- |
| 1 | Bất kỳ | Bất kỳ | `ESTABLISHED, RELATED` | **ALLOW** | Cho phép gói phản hồi của các kết nối hợp lệ đã thiết lập |
| 2 | `VLAN 10` (`10.10.10.0/24`) | `10.10.30.10` (CyberHub Proxy) | `TCP 443` (HTTPS) | **ALLOW** | Máy khách truy cập Cổng khách hàng CyberHub qua HTTPS/TLS |
| 3 | `VLAN 10` (`10.10.10.0/24`) | `VLAN 30` (`10.10.30.0/24`) | `TCP 3306, 6379, 8000, 22` | **DROP + LOG** | Cấm tuyệt đối truy cập DB, Redis, API nội bộ, SSH từ máy khách |
| 4 | `VLAN 10` (`10.10.10.0/24`) | `VLAN 20` (`10.10.20.0/24`) | **ALL** | **DROP + LOG** | Cô lập hoàn toàn máy khách khỏi quầy thu ngân, bếp KDS, máy in bill |
| 5 | `VLAN 10` (`10.10.10.0/24`) | `VLAN 99` (`10.10.99.0/28`) | **ALL** | **DROP + LOG** | Cấm máy khách chạm vào giao diện quản trị Router/Switch |
| 6 | `VLAN 10` (`10.10.10.0/24`) | `WAN / Internet` | DNS/HTTP/HTTPS/Game Ports | **ALLOW** | Khách chơi game, lướt web bình thường (chặn outbound SMTP `25` chống spam) |
| 7 | `VLAN 20` (`10.10.20.0/24`) | `10.10.30.10` (CyberHub Proxy) | `TCP 443` (HTTPS) | **ALLOW** | Thu ngân, Bếp, Kho, Quản lý truy cập Web App & SSE realtime qua HTTPS |
| 8 | `VLAN 20` (`10.10.20.0/24`) | `VLAN 30` (`10.10.30.0/24`) | `TCP 3306, 6379, 8000, 22` | **DROP + LOG** | Kể cả máy thu ngân cũng không được kết nối trực tiếp vào MySQL/Redis/SSH |
| 9 | `VLAN 20` (`10.10.20.0/24`) | `VLAN 10` (`10.10.10.0/24`) | **ALL** *(trừ công cụ quản lý phòng máy nếu có)* | **DROP** | Giảm bề mặt tấn công; nếu dùng phần mềm tính tiền bootrom thì chỉ mở đúng cổng agent cụ thể |
| 10 | `VLAN 30` (`10.10.30.0/24`) | `WAN / Internet` | `TCP 443, 80`, `UDP 53, 123` | **ALLOW** | Cấp phát chứng chỉ TLS Let's Encrypt, gọi API VietQR/SePay/PayOS/Gemini, đồng bộ giờ NTP, tải bản vá |
| 11 | `VLAN 99` (`10.10.99.0/28`) | `VLAN 30` (`10.10.30.10`) | `TCP 22` (SSH Key only) | **ALLOW** | Quản trị viên bảo trì máy chủ Linux/Docker qua SSH key (tắt đăng nhập mật khẩu) |
| 12 | `VLAN 10, 20, 30` | Các VLAN nội bộ khác | **ALL** | **DROP + LOG** | Luật Default-Deny cuối cùng (Zero-Trust nội bộ) |

---

## 3. Cấu Hình Thực Tế Trên MikroTik RouterOS v7 (Phổ Biến Tại Phòng Máy VN)

Giả định:
- `bridge-lan`: bridge gộp các cổng LAN nối xuống Managed Switch (Trunk 802.1Q).
- `ether1-wan`: cổng ra Internet (WAN).
- Máy chủ CyberHub có IP tĩnh `10.10.30.10` trong `VLAN 30`.

```routeros
# ==============================================================================
# BƯỚC 1: KHỞI TẠO VLAN INTERFACES & ĐỊA CHỈ IP GATEWAY
# ==============================================================================
/interface vlan
add interface=bridge-lan name=vlan10-gaming vlan-id=10
add interface=bridge-lan name=vlan20-pos    vlan-id=20
add interface=bridge-lan name=vlan30-server vlan-id=30
add interface=bridge-lan name=vlan99-mgmt   vlan-id=99

/ip address
add address=10.10.10.1/24 interface=vlan10-gaming comment="GW VLAN 10 Gaming Clients"
add address=10.10.20.1/24 interface=vlan20-pos    comment="GW VLAN 20 POS/Cashier/Kitchen"
add address=10.10.30.1/24 interface=vlan30-server comment="GW VLAN 30 CyberHub Server/DB"
add address=10.10.99.1/28 interface=vlan99-mgmt   comment="GW VLAN 99 Admin Management"

# ==============================================================================
# BƯỚC 2: KHAI BÁO ADDRESS LISTS & INTERFACE LISTS
# ==============================================================================
/interface list
add name=WAN
add name=INTERNAL_VLANS

/interface list member
add interface=ether1-wan    list=WAN
add interface=vlan10-gaming list=INTERNAL_VLANS
add interface=vlan20-pos    list=INTERNAL_VLANS
add interface=vlan30-server list=INTERNAL_VLANS
add interface=vlan99-mgmt   list=INTERNAL_VLANS

/ip firewall address-list
add address=10.10.30.10   list=CYBERHUB_PROXY comment="IP tinh cua Caddy/Nginx Reverse Proxy"
add address=10.10.10.0/24 list=RFC1918_LOCAL
add address=10.10.20.0/24 list=RFC1918_LOCAL
add address=10.10.30.0/24 list=RFC1918_LOCAL
add address=10.10.99.0/28 list=RFC1918_LOCAL

# ==============================================================================
# BƯỚC 3: BẢO VỆ CHÍNH ROUTER (CHAIN INPUT)
# ==============================================================================
/ip firewall filter
add chain=input action=accept connection-state=established,related,untracked \
    comment="Allow established to router"
add chain=input action=drop connection-state=invalid \
    comment="Drop invalid packets"
# Chỉ cho phép VLAN 99 quản trị Router (WinBox/SSH/WebFig)
add chain=input action=accept in-interface=vlan99-mgmt \
    comment="Allow Admin VLAN 99 to manage router"
# Cho phép các VLAN hỏi DNS/DHCP từ Router (không cho WinBox/SSH/HTTP quản trị)
add chain=input action=accept in-interface-list=INTERNAL_VLANS protocol=udp dst-port=53,67 \
    comment="Allow DNS and DHCP requests from internal VLANs"
add chain=input action=accept in-interface-list=INTERNAL_VLANS protocol=tcp dst-port=53 \
    comment="Allow DNS TCP from internal VLANs"
add chain=input action=drop log=yes log-prefix="DROP_ROUTER_INPUT: " \
    comment="Default deny all other access to Router"

# ==============================================================================
# BƯỚC 4: CHÍNH SÁCH INTER-VLAN ZERO-TRUST (CHAIN FORWARD)
# ==============================================================================
/ip firewall filter
add chain=forward action=fasttrack-connection connection-state=established,related \
    hw-offload=yes comment="FastTrack established gaming traffic"
add chain=forward action=accept connection-state=established,related,untracked \
    comment="Accept established/related"
add chain=forward action=drop connection-state=invalid \
    comment="Drop invalid forward traffic"

# --- Cho phép VLAN 10 (Máy khách) & VLAN 20 (Quầy/Bếp) truy cập HTTPS :443 CyberHub ---
add chain=forward action=accept in-interface=vlan10-gaming out-interface=vlan30-server \
    dst-address-list=CYBERHUB_PROXY protocol=tcp dst-port=443 \
    comment="ALLOW VLAN 10 Gaming -> CyberHub HTTPS 443 only"
add chain=forward action=accept in-interface=vlan20-pos out-interface=vlan30-server \
    dst-address-list=CYBERHUB_PROXY protocol=tcp dst-port=443 \
    comment="ALLOW VLAN 20 POS/KDS -> CyberHub HTTPS 443 only"

# --- Cho phép Admin VLAN 99 SSH vào Server VLAN 30 ---
add chain=forward action=accept in-interface=vlan99-mgmt out-interface=vlan30-server \
    dst-address-list=CYBERHUB_PROXY protocol=tcp dst-port=22,443 \
    comment="ALLOW VLAN 99 Admin -> CyberHub SSH/HTTPS"

# --- Ghi log cảnh báo riêng nếu máy khách dò cổng DB/Redis/SSH ---
add chain=forward action=drop in-interface=vlan10-gaming out-interface=vlan30-server \
    protocol=tcp dst-port=22,3306,6379,8000 log=yes log-prefix="ALERT_VLAN10_PROBE_DB: " \
    comment="BLOCK & LOG VLAN 10 probing DB/Redis/API/SSH"

# --- Cho phép ra Internet (WAN) ---
add chain=forward action=drop in-interface=vlan10-gaming out-interface-list=WAN \
    protocol=tcp dst-port=25 comment="Block outbound SMTP spam from gaming PCs"
add chain=forward action=accept in-interface=vlan10-gaming out-interface-list=WAN \
    comment="ALLOW VLAN 10 Gaming -> Internet"
add chain=forward action=accept in-interface=vlan20-pos out-interface-list=WAN \
    comment="ALLOW VLAN 20 POS -> Internet"
add chain=forward action=accept in-interface=vlan30-server out-interface-list=WAN \
    protocol=tcp dst-port=80,443 comment="ALLOW VLAN 30 Server -> HTTPS/HTTP updates & payment APIs"
add chain=forward action=accept in-interface=vlan30-server out-interface-list=WAN \
    protocol=udp dst-port=53,123 comment="ALLOW VLAN 30 Server -> DNS & NTP"

# --- Luật chặn mặc định mọi lưu lượng Inter-VLAN trái phép ---
add chain=forward action=drop log=yes log-prefix="DROP_INTER_VLAN: " \
    comment="Default DENY all other inter-VLAN traffic"
```

---

## 4. Cấu Hình Tương Đương Cho pfSense / OPNsense

Tạo alias `RFC1918_ALL` (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`) và alias `CYBERHUB_HTTPS_HOST` (`10.10.30.10`):

1. **Tab `VLAN10_GAMING`:**
   - `PASS`: `TCP` | Source `VLAN10 net` | Dest `CYBERHUB_HTTPS_HOST` | Port `443`
   - `PASS`: `UDP/TCP` | Source `VLAN10 net` | Dest `VLAN10 address` | Port `53` (DNS)
   - `BLOCK + LOG`: `ANY` | Source `VLAN10 net` | Dest `RFC1918_ALL` *(chặn toàn bộ VLAN 20, VLAN 30, VLAN 99)*
   - `PASS`: `ANY` | Source `VLAN10 net` | Dest `ANY` *(đi ra WAN Internet)*
2. **Tab `VLAN20_POS`:**
   - `PASS`: `TCP` | Source `VLAN20 net` | Dest `CYBERHUB_HTTPS_HOST` | Port `443`
   - `PASS`: `UDP/TCP` | Source `VLAN20 net` | Dest `VLAN20 address` | Port `53`
   - `BLOCK + LOG`: `ANY` | Source `VLAN20 net` | Dest `RFC1918_ALL`
   - `PASS`: `ANY` | Source `VLAN20 net` | Dest `ANY`
3. **Tab `VLAN30_SERVER`:**
   - `BLOCK + LOG`: `ANY` | Source `VLAN30 net` | Dest `RFC1918_ALL` *(máy chủ không tự khởi tạo kết nối ngược sang máy khách/quầy)*
   - `PASS`: `TCP` | Source `VLAN30 net` | Dest `ANY` | Port `80, 443`
   - `PASS`: `UDP` | Source `VLAN30 net` | Dest `ANY` | Port `53, 123`
   - `BLOCK + LOG`: `ANY` | Source `VLAN30 net` | Dest `ANY`

---

## 5. Checklist Hardening Managed Switch (OSI Tầng 1–2)

Trên Switch quản lý 802.1Q (TP-Link Omada / Cisco Catalyst / MikroTik CRS):

- [ ] **Port Tagging (802.1Q):**
  - Cổng Uplink nối Router: `Trunk` mang tagged VLAN `10, 20, 30, 99`.
  - Cổng dàn máy khách: `Access` untagged `VLAN 10` (PVID = 10).
  - Cổng quầy thu ngân / bếp KDS / máy in bill: `Access` untagged `VLAN 20` (PVID = 20).
  - Cổng máy chủ CyberHub: `Access` untagged `VLAN 30` (PVID = 30).
- [ ] **Port Isolation (Private VLAN Edge / Protected Ports):** Bật trên toàn bộ cổng dàn máy khách (`VLAN 10`) và chỉ cho phép truyền về cổng Uplink Router. Ngăn chặn 100% tấn công ARP Spoofing / MITM giữa các máy khách.
- [ ] **DHCP Snooping:** Bật trên `VLAN 10` và `VLAN 20`; chỉ đánh dấu `Trusted` cho cổng Uplink Router để chặn máy khách phát DHCP giả mạo.
- [ ] **Dynamic ARP Inspection (DAI):** Bật gắn với bảng DHCP Snooping trên `VLAN 10`.
- [ ] **Port Security (MAC Limiting):** Giới hạn tối đa `1` (hoặc `2` nếu dùng IP Phone) địa chỉ MAC trên mỗi cổng máy khách; chế độ xử lý `Restrict` + ghi log SNMP/Syslog.
- [ ] **Tắt cổng trống (Physical L1):** Chuyển trạng thái `Admin Disabled / Shutdown` và gán vào VLAN đen (Blackhole VLAN `999`) cho toàn bộ cổng RJ45 chưa dùng trên Switch và tường khu vực khách ngồi.
- [ ] **Bảo vệ tủ Rack vật lý (L1):** Đặt Router, Switch lõi và Server CyberHub trong tủ Rack khóa chìa tại phòng kỹ thuật riêng, cách ly hoàn toàn khu vực khách hàng.

---

## 6. Kiểm Chứng Sau Khi Triển Khai (Verification Tests)

Chạy PowerShell trên **một máy khách thuộc VLAN 10** để nghiệm thu trước khi đưa vào vận hành:

```powershell
# 1. Phải KẾT NỐI ĐƯỢC vào cổng HTTPS CyberHub (Kỳ vọng: TcpTestSucceeded = True)
Test-NetConnection -ComputerName 10.10.30.10 -Port 443

# 2. Phải BỊ CHẶN hoàn toàn vào MySQL, Redis, API nội bộ, SSH (Kỳ vọng: False hết)
3306, 6379, 8000, 22 | ForEach-Object {
    $res = Test-NetConnection -ComputerName 10.10.30.10 -Port $_ -WarningAction SilentlyContinue
    [PSCustomObject]@{ Port = $_; Blocked = (-not $res.TcpTestSucceeded) }
}

# 3. Phải BỊ CHẶN khi ping/kết nối sang quầy thu ngân VLAN 20 (Kỳ vọng: False)
Test-NetConnection -ComputerName 10.10.20.10 -Port 445 -WarningAction SilentlyContinue

# 4. Phải BỊ CHẶN khi ping sang máy khách kế bên cùng VLAN 10 (Port Isolation L2)
Test-Connection -ComputerName 10.10.10.12 -Count 2 -Quiet
```

Tất cả mục (2), (3), (4) phải trả về **Bị chặn (`Blocked = True` / `False`)** thì mạng mới đạt chuẩn cách ly 3 VLAN.
