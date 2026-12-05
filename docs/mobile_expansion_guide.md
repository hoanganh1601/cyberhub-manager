# Hướng dẫn Mở rộng Mobile App (`apps/mobile`) — CyberHub Manager v2

CyberHub Manager v2 đã được thiết kế sẵn theo kiến trúc **API-First + Monorepo + Dual Auth** để đội phát triển có thể bổ sung ứng dụng di động **React Native (Expo)** hoặc **Flutter** mà **không phải viết lại một dòng backend nào**.

---

## 1. Tại sao Backend đã sẵn sàng 100% cho Mobile?

| Hạng mục | Đã triển khai trong v2 | Cách Mobile App sử dụng |
| :--- | :--- | :--- |
| **Hợp đồng OpenAPI 3.1** | `packages/api-contract/openapi.json` (**131 endpoints**) | Sinh client TypeScript trực tiếp cho React Native (`@cyberhub/api-contract`), hoặc dùng `openapi-generator` cho Dart/Flutter. |
| **Xác thực Bearer JWT** | `POST /api/v1/auth/login` với `client_type: "MOBILE"` | Trả `access_token` (15 phút) + `refresh_token` (14 ngày); **không yêu cầu cookie hay CSRF**. |
| **Xoay vòng Refresh Token & Chống trộm** | `POST /api/v1/auth/refresh` (SHA-256 + `token_family_id`) | Tự động thu hồi toàn bộ chuỗi thiết bị nếu phát hiện token cũ bị phát lại (reuse detection) hoặc khi đổi mật khẩu (`auth_version`). |
| **Single-Flight 401 Dedup** | `createCyberHubClient({ mode: "mobile", tokenStore })` | Nhiều request song song bị 401 chỉ kích hoạt đúng 1 lần gọi `/auth/refresh`. |
| **Realtime SSE** | `GET /api/v1/events/stream` + `Authorization: Bearer` + `Last-Event-ID` | Nhận thông báo đơn đồ ăn, nạp tiền ví, trạng thái máy tức thì; tự ngắt với sự kiện `stream.revoked` ngay khi phiên bị thu hồi. |

---

## 2. Cấu trúc Monorepo khi thêm `apps/mobile` (React Native / Expo)

```text
cyberhub-manager-v2/
├── packages/
│   └── api-contract/          # Dùng chung 100% cho cả apps/web và apps/mobile
├── apps/
│   ├── web/                   # React 19 + Vite (đã hoàn thành)
│   └── mobile/                # [MỞ RỘNG] Expo Router + React Native + TanStack Query
│       ├── package.json       # dependency: "@cyberhub/api-contract": "*"
│       └── src/lib/api.ts     # Khởi tạo client với mode: "mobile" + expo-secure-store
```

---

## 3. Code mẫu khởi tạo `api.ts` trên React Native (Expo)

```ts
import * as SecureStore from "expo-secure-store";
import { createCyberHubClient, type MobileTokenStore } from "@cyberhub/api-contract";

const ACCESS_KEY = "cyberhub_access_token";
const REFRESH_KEY = "cyberhub_refresh_token";

const secureTokenStore: MobileTokenStore = {
  getAccessToken: () => SecureStore.getItemAsync(ACCESS_KEY),
  getRefreshToken: () => SecureStore.getItemAsync(REFRESH_KEY),
  async setTokens(accessToken, refreshToken) {
    await Promise.all([
      SecureStore.setItemAsync(ACCESS_KEY, accessToken),
      SecureStore.setItemAsync(REFRESH_KEY, refreshToken),
    ]);
  },
  async clearTokens() {
    await Promise.all([
      SecureStore.deleteItemAsync(ACCESS_KEY),
      SecureStore.deleteItemAsync(REFRESH_KEY),
    ]);
  },
};

export const mobileApi = createCyberHubClient({
  baseUrl: process.env.EXPO_PUBLIC_API_URL ?? "https://api.cyberhub.vn",
  mode: "mobile",
  tokenStore: secureTokenStore,
  onUnauthorized: () => {
    // Điều hướng về màn hình đăng nhập Expo Router
  },
});
```

---

## 4. Kết nối SSE Realtime trên Mobile

Sử dụng `react-native-sse` (hoặc `eventsource` trên Dart/Flutter) với Bearer token:

```ts
import EventSource from "react-native-sse";

const es = new EventSource(`${API_URL}/api/v1/events/stream`, {
  headers: {
    Authorization: `Bearer ${accessToken}`,
    ...(lastEventId ? { "Last-Event-ID": lastEventId } : {}),
  },
});

es.addEventListener("pos.order_updated", (event) => {
  const data = JSON.parse(event.data ?? "{}");
  // Hiển thị local push notification & invalidate TanStack Query cache
});

es.addEventListener("stream.revoked", async () => {
  // Phiên đăng nhập đã bị thu hồi (đổi cơ sở, khóa tài khoản, đá thiết bị hoặc DLP)
  es.close();
  await secureTokenStore.clearTokens();
  // Điều hướng về màn hình đăng nhập
});
```

---

## 5. Checklist trước khi phát hành Store (iOS / Android)

1. Bật `HTTPS` + `CYBERHUB_RBAC_POLICY=separated` + Redis 7 (`REDIS_URL`) cho rate-limit và SSE pub/sub đa worker.
2. Cấu hình `CYBERHUB_JWT_SECRET` và `CYBERHUB_PII_ENCRYPTION_KEY` là hai khóa 256-bit độc lập từ Secrets Manager.
3. Chạy worker nền song song: `python -m scripts.run_operations_worker --mode mysql --interval 30`.
4. Kiểm thử lại toàn bộ contract trước khi build IPA/AAB:
   ```powershell
   python -m scripts.export_openapi
   npm run contract:generate
   npm run typecheck
   ```
