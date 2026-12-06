/**
 * Shared typed HTTP client for CyberHub Manager API v1.
 *
 * Designed for BOTH:
 * - Web (`mode: "web"`): HttpOnly SameSite=Lax cookies + Double-Submit `X-CSRF-Token` header.
 * - Mobile (`mode: "mobile"`): `Authorization: Bearer <JWT>` + Rotating Refresh Tokens via `tokenStore`.
 *
 * Includes single-flight 401 refresh deduplication so parallel requests never trigger
 * false refresh-token replay revocation.
 */

import type { components } from "./schema";

export type ApiSchemas = components["schemas"];

export interface ApiErrorBody {
  code: string;
  message: string;
  field_errors: Record<string, string>;
  details: Record<string, unknown>;
  request_id: string;
}

export interface DomainEventEnvelope {
  id: string;
  event: string;
  channel: string;
  ts: string;
  payload: Record<string, unknown>;
}

export type HealthLive = ApiSchemas["HealthLiveResponse"];
export type HealthReady = ApiSchemas["HealthReadyResponse"];
export type EmployeeSession = ApiSchemas["EmployeeSessionDTO"];
export type CustomerSession = ApiSchemas["CustomerSessionDTO"];
export type SessionState = ApiSchemas["SessionStateResponse"];
export type LoginPayload = ApiSchemas["LoginRequest"];
export type AuthTokens = ApiSchemas["AuthTokenResponse"];
export type RegisterCustomerPayload = ApiSchemas["RegisterCustomerRequest"];
export type ChangeEmployeePasswordPayload = ApiSchemas["ChangeEmployeePasswordRequest"];
export type LogoutResult = ApiSchemas["LogoutResponse"];
export type Store = ApiSchemas["StoreDTO"];
export type Machine = ApiSchemas["MachineDTO"];
export type MachineCounts = ApiSchemas["MachineCountsDTO"];
export type MachineList = ApiSchemas["MachineListResponse"];
export type ActiveSessionEstimate = ApiSchemas["ActiveSessionEstimateDTO"];
export type SessionSummary = ApiSchemas["SessionSummaryDTO"];
export type SessionSegment = ApiSchemas["SessionSegmentDTO"];
export type UnsettledPosOrder = ApiSchemas["UnsettledPosOrderDTO"];
export type TransferMachineResult = ApiSchemas["TransferMachineResultDTO"];
export type CreateMachinePayload = ApiSchemas["CreateMachineRequest"];
export type UpdateMachinePayload = ApiSchemas["UpdateMachineRequest"];
export type MachineArchiveResult = ApiSchemas["MachineArchiveResultDTO"];
export type OpenSessionPreview = ApiSchemas["OpenSessionPreviewDTO"];
export type CheckoutPreview = ApiSchemas["CheckoutPreviewDTO"];
export type CheckoutRequestPayload = ApiSchemas["CheckoutRequest"];
export type CheckoutResult = ApiSchemas["CheckoutResultDTO"];
export type Customer = ApiSchemas["CustomerDTO"] & { phone_masked?: boolean };
export interface CustomerPhoneReveal {
  customer_id: number;
  phone: string;
}
export type CreateCustomerPayload = ApiSchemas["CreateCustomerRequest"];
export type UpdateCustomerPayload = ApiSchemas["UpdateCustomerRequest"];
export type Transaction = ApiSchemas["TransactionDTO"];
export type TopUpQuote = ApiSchemas["TopUpQuoteDTO"];
export type TopUpRequestPayload = ApiSchemas["TopUpRequest"];
export type TopUpResult = ApiSchemas["TopUpResultDTO"];
export type InvoiceSummary = ApiSchemas["InvoiceSummaryDTO"];
export type InvoiceDetail = ApiSchemas["InvoiceDetailDTO"];
export type InvoiceRefund = ApiSchemas["InvoiceRefundDTO"];
export type CreateRefundPayload = ApiSchemas["CreateRefundRequest"];
export type DecideRefundPayload = ApiSchemas["DecideRefundRequest"];
export type RevenueResponse = ApiSchemas["RevenueResponse"];
export type DailyRevenue = ApiSchemas["DailyRevenueDTO"];
export type ForecastingDashboard = ApiSchemas["ForecastingDashboardResponse"];

// Stage 4: POS F&B, KDS, Vouchers & Customer Gaming Portal
export type MenuCategory = ApiSchemas["MenuCategoryDTO"];
export type SaveMenuCategoryPayload = ApiSchemas["SaveMenuCategoryRequest"];
export type MenuItem = ApiSchemas["MenuItemDTO"];
export type SaveMenuItemPayload = ApiSchemas["SaveMenuItemRequest"];
export type MenuItemChange = ApiSchemas["MenuItemChangeDTO"];
export type PosMenuManage = ApiSchemas["PosMenuManageResponse"];
export type MenuOrderLine = ApiSchemas["MenuOrderLineDTO"];
export type MenuOrder = ApiSchemas["MenuOrderDTO"];
export type UpdatePosOrderStatusPayload = ApiSchemas["UpdatePosOrderStatusRequest"];
export type PayPosOrderPayload = ApiSchemas["PayPosOrderRequest"];
export type PosPromotion = ApiSchemas["PosPromotionDTO"];
export type SavePosPromotionPayload = ApiSchemas["SavePosPromotionRequest"];
export type PosReversal = ApiSchemas["PosReversalDTO"];
export type RequestPosReversalPayload = ApiSchemas["RequestPosReversalRequest"];
export type DecidePosReversalPayload = ApiSchemas["DecidePosReversalRequest"];
export type VoucherView = ApiSchemas["VoucherViewDTO"];
export type PosVoucherLookup = ApiSchemas["PosVoucherLookupResponse"];
export type PosVoucherRedeemPayload = ApiSchemas["PosVoucherRedeemRequest"];
export type PosVoucherRedeemResult = ApiSchemas["PosVoucherRedeemResultDTO"];

export type PortalDashboard = ApiSchemas["PortalDashboardResponse"];
export type PortalAvailability = ApiSchemas["PortalAvailabilityResponse"];
export type PortalHistory = ApiSchemas["PortalHistoryResponse"];
export type PortalUsageAnalysis = ApiSchemas["PortalUsageAnalysisResponse"];
export type PortalMember = ApiSchemas["PortalMemberResponse"];
export type PortalNotification = ApiSchemas["PortalNotificationDTO"];
export type PortalNotifications = ApiSchemas["PortalNotificationsResponse"];
export type PortalPromotionQuote = ApiSchemas["PortalPromotionQuoteResponse"];
export type PortalMenu = ApiSchemas["PortalMenuResponse"];
export type PlacePortalOrderPayload = ApiSchemas["PlacePortalOrderRequest"];
export type PortalVouchers = ApiSchemas["PortalVouchersResponse"];
export type PortalGame = ApiSchemas["PortalGameResponse"];
export type GameSpinResult = ApiSchemas["GameSpinResultDTO"];
export type RedeemCoinRewardResult = ApiSchemas["RedeemCoinRewardResultDTO"];

export interface GameLeaderboardEntry {
  rank: number | null;
  display_name: string;
  username: string;
  coins_earned: number;
  sessions: number;
  best_prize: number;
  current_balance: number;
  is_me: boolean;
}

export interface PortalGameLeaderboard {
  period: "week" | "all";
  items: GameLeaderboardEntry[];
  me: GameLeaderboardEntry;
  as_of: string;
}

export interface VietQrBank {
  bin: string;
  short_name: string;
  name: string;
}

export interface StorePaymentAccountDTO {
  configured: boolean;
  store_id: number;
  bank_bin: string;
  bank_short_name: string;
  bank_name: string;
  account_number: string;
  account_holder: string;
  transfer_prefix: string;
  is_active: boolean;
  updated_by?: number | null;
  updated_at?: string | null;
  demo_mode: boolean;
}

export interface SaveStorePaymentAccountPayload {
  store_id: number;
  bank_bin: string;
  account_number: string;
  account_holder: string;
  transfer_prefix?: string;
  is_active?: boolean;
}

export interface PaymentIntentDTO {
  id: number;
  code: string;
  store_id: number;
  purpose: "TOP_UP" | "POS_ORDER";
  customer_id: number | null;
  account_id: number | null;
  customer_name: string;
  pos_order_id: number | null;
  pos_order_code: string | null;
  expected_amount: number;
  received_amount: number;
  status: "PENDING" | "PAID" | "UNDERPAID" | "EXPIRED" | "CANCELLED";
  bank_bin: string;
  bank_short_name: string;
  bank_name: string;
  account_number: string;
  account_holder: string;
  transfer_content: string;
  qr_payload: string;
  qr_size: number;
  qr_path: string;
  settled_via: string | null;
  external_tx_id: string | null;
  expires_at: string;
  paid_at: string | null;
  created_at: string;
  updated_at: string;
  demo_mode: boolean;
}

export interface CreatePaymentIntentPayload {
  purpose: "TOP_UP" | "POS_ORDER";
  amount?: number;
  customer_id?: number;
  pos_order_id?: number;
  store_id?: number;
  ttl_minutes?: number;
}

export interface VietQrSettlementResponse {
  ok?: boolean;
  outcome?: string;
  external_tx_id?: string;
  matched_code?: string | null;
  intent: PaymentIntentDTO | null;
  settlement: Record<string, unknown>;
}
export type PortalAdsStatus = ApiSchemas["PortalAdsStatusResponse"];
export type AdStartResult = ApiSchemas["AdStartResultDTO"];
export type AdCompleteResult = ApiSchemas["AdCompleteResultDTO"];
export type PortalProfile = ApiSchemas["PortalProfileDTO"];
export type UpdatePortalProfilePayload = ApiSchemas["UpdatePortalProfileRequest"];
export type ChangePortalPasswordPayload = ApiSchemas["ChangePortalPasswordRequest"];
export type AvatarUpdateResult = ApiSchemas["AvatarUpdateResponse"];

// Stage 5: Full Back-Office Administration & Gemini AI Assistant
export type SaveStorePayload = ApiSchemas["SaveStoreRequest"];
export type EmployeeItem = ApiSchemas["EmployeeDTO"] & {
  issued_temporary_password?: string | null;
};
export type SaveEmployeePayload = Omit<ApiSchemas["SaveEmployeeRequest"], "username" | "password"> & {
  username?: string;
  password?: string;
};
export interface EmployeeCredentialSuggestion {
  username: string;
  temporary_password: string;
  full_name: string;
  profile_code?: string | null;
}

export interface ActiveSessionDeviceDTO {
  session_id: string;
  client_type: string;
  device_label: string;
  created_at: string;
  expires_at: string;
  is_current: boolean;
}

export interface TwoFactorStatusDTO {
  enabled: boolean;
  supported: boolean;
  recommended: boolean;
  required?: boolean;
  recovery_codes_remaining?: number;
  recovery_codes?: string[] | null;
  enabled_at?: string | null;
}

export interface TwoFactorSetupDTO {
  secret: string;
  otpauth_uri: string;
  qr_size: number;
  qr_path: string;
}

export interface AuditLogEntryDTO {
  id: number;
  employee_id: number;
  actor_name: string;
  actor_username: string;
  actor_role: string;
  store_id: number;
  store_name: string;
  action: string;
  action_label: string;
  severity: "HIGH" | "MEDIUM" | "INFO";
  entity_id: number;
  created_at: string;
}

export interface AuditLogListResponse {
  items: AuditLogEntryDTO[];
  anomalies: { code: string; severity: "HIGH" | "MEDIUM" | "INFO"; message: string }[];
  summary: { total: number; high_severity: number; phone_reveals: number };
  scope: "CHAIN" | "STORE" | "IAM_ONLY";
}

export interface CustomerPrivacyStatusDTO {
  version: string;
  consented_at?: string | null;
  regulation: string;
}

export interface SelfEmployeeProfileDTO {
  id: number;
  employee_id: number;
  code: string;
  username: string;
  role: string;
  home_store_id: number;
  home_store_code: string;
  home_store_name: string;
  full_name: string;
  employment_status: "ACTIVE" | "INACTIVE";
  job_title?: string | null;
  employment_type: "FULL_TIME" | "PART_TIME" | "PROBATION";
  primary_shift: "MORNING" | "AFTERNOON" | "NIGHT" | "ROTATING";
  hire_date?: string | null;
  date_of_birth?: string | null;
  gender?: "MALE" | "FEMALE" | "OTHER" | null;
  national_id_masked?: string | null;
  has_national_id: boolean;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  emergency_contact_name?: string | null;
  emergency_contact_phone?: string | null;
  credential_update_required: boolean;
}

export interface UpdateSelfEmployeeProfilePayload {
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  emergency_contact_name?: string | null;
  emergency_contact_phone?: string | null;
}

export interface EmployeeProfileDTO {
  id: number;
  employee_id: number | null;
  code: string;
  home_store_id: number;
  full_name: string;
  employment_status: "ACTIVE" | "INACTIVE";
  phone?: string | null;
  email?: string | null;
  national_id_masked?: string | null;
  has_national_id?: boolean;
  date_of_birth?: string | null;
  gender?: "MALE" | "FEMALE" | "OTHER" | null;
  job_title?: string | null;
  recommended_role?: "STAFF" | "KITCHEN" | "INVENTORY" | "MANAGER" | "DIRECTOR" | "ADMIN";
  employment_type?: "FULL_TIME" | "PART_TIME" | "PROBATION";
  primary_shift?: "MORNING" | "AFTERNOON" | "NIGHT" | "ROTATING";
  hire_date?: string | null;
  address?: string | null;
  emergency_contact_name?: string | null;
  emergency_contact_phone?: string | null;
  hr_notes?: string | null;
  pii_redacted?: boolean;
}

export interface SaveEmployeeProfilePayload {
  store_id: number;
  full_name: string;
  employment_status?: "ACTIVE" | "INACTIVE";
  phone?: string | null;
  email?: string | null;
  national_id?: string | null;
  date_of_birth?: string | null;
  gender?: "MALE" | "FEMALE" | "OTHER" | null;
  job_title?: string | null;
  recommended_role?: "STAFF" | "KITCHEN" | "INVENTORY" | "MANAGER" | "DIRECTOR" | "ADMIN";
  employment_type?: "FULL_TIME" | "PART_TIME" | "PROBATION";
  primary_shift?: "MORNING" | "AFTERNOON" | "NIGHT" | "ROTATING";
  hire_date?: string | null;
  address?: string | null;
  emergency_contact_name?: string | null;
  emergency_contact_phone?: string | null;
  hr_notes?: string | null;
}
export type TopUpPromotion = ApiSchemas["TopUpPromotionDTO"];
export type SaveTopUpPromotionPayload = ApiSchemas["SaveTopUpPromotionRequest"];
export type LoyaltySettings = ApiSchemas["LoyaltySettingsDTO"];
export type SaveRewardCatalogPayload = ApiSchemas["SaveRewardCatalogRequest"];
export type AssistantHistoryTurn = ApiSchemas["AssistantHistoryTurnDTO"];
export type AssistantChatPayload = ApiSchemas["AssistantChatRequest"];
export type PortalAssistantChatPayload = ApiSchemas["PortalAssistantChatRequest"];
export type AssistantChatResponse = ApiSchemas["AssistantChatResponse"];
export type AssistantFeedbackPayload = ApiSchemas["AssistantFeedbackRequest"];
export type AssistantFeedbackResponse = ApiSchemas["AssistantFeedbackResponse"];
export type AssistantFeedbackSummary = ApiSchemas["AssistantFeedbackSummaryResponse"];
export type SeatReservationDTO = ApiSchemas["SeatReservationDTO"];
export type CreatePortalReservationPayload = ApiSchemas["CreatePortalReservationRequest"];
export type CreateStaffReservationPayload = ApiSchemas["CreateStaffReservationRequest"];
export type CreateReservationResult = ApiSchemas["CreateReservationResultDTO"];
export type Floor3DMachine = ApiSchemas["Floor3DMachineDTO"];
export type Floor3DSnapshot = ApiSchemas["Floor3DSnapshotResponse"];

export interface MobileTokenStore {
  getAccessToken(): Promise<string | null> | string | null;
  getRefreshToken(): Promise<string | null> | string | null;
  setTokens(accessToken: string, refreshToken: string): Promise<void> | void;
  clearTokens(): Promise<void> | void;
}

export interface CyberHubClientOptions {
  baseUrl?: string;
  mode?: "web" | "mobile";
  tokenStore?: MobileTokenStore;
  fetchImpl?: typeof fetch;
  onUnauthorized?: () => void;
}

export class CyberHubApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly fieldErrors: Record<string, string>;
  readonly details: Record<string, unknown>;
  readonly requestId: string;

  constructor(status: number, body?: Partial<ApiErrorBody>, fallbackMessage?: string) {
    const message = body?.message || fallbackMessage || `HTTP ${status}`;
    super(message);
    this.name = "CyberHubApiError";
    this.status = status;
    this.code = body?.code || `HTTP_${status}`;
    this.fieldErrors = body?.field_errors ?? {};
    this.details = (body?.details as Record<string, unknown>) ?? {};
    this.requestId = body?.request_id || "";
  }
}

function readBrowserCookie(name: string): string | null {
  if (typeof document === "undefined" || !document.cookie) {
    return null;
  }
  const prefix = `${name}=`;
  const parts = document.cookie.split(";");
  for (const part of parts) {
    const trimmed = part.trim();
    if (trimmed.startsWith(prefix)) {
      return decodeURIComponent(trimmed.slice(prefix.length));
    }
  }
  return null;
}

export function createCyberHubClient(options: CyberHubClientOptions = {}) {
  const baseUrl = (options.baseUrl ?? "").replace(/\/+$/, "");
  const mode = options.mode ?? "web";
  const fetchFn = options.fetchImpl ?? globalThis.fetch.bind(globalThis);

  let cachedCsrfToken: string | null = null;
  let inFlightRefresh: Promise<boolean> | null = null;

  function setCsrfToken(token: string | null | undefined) {
    if (token) {
      cachedCsrfToken = token;
    }
  }

  function resolveCsrfToken(): string | null {
    return readBrowserCookie("cyberhub_csrf") || cachedCsrfToken;
  }

  async function refreshSingleFlight(): Promise<boolean> {
    if (inFlightRefresh) {
      return inFlightRefresh;
    }
    inFlightRefresh = (async () => {
      try {
        const headers = new Headers({ "Content-Type": "application/json" });
        let body: Record<string, unknown> = {};
        if (mode === "mobile") {
          const rt = await options.tokenStore?.getRefreshToken();
          if (!rt) return false;
          body = { refresh_token: rt };
        } else {
          const csrf = resolveCsrfToken();
          if (csrf) headers.set("X-CSRF-Token", csrf);
        }
        const res = await fetchFn(`${baseUrl}/api/v1/auth/refresh`, {
          method: "POST",
          headers,
          body: JSON.stringify(body),
          credentials: mode === "web" ? "include" : "omit",
        });
        if (!res.ok) {
          if (mode === "mobile") {
            await options.tokenStore?.clearTokens();
          }
          options.onUnauthorized?.();
          return false;
        }
        const data = (await res.json()) as AuthTokens;
        setCsrfToken(data.csrf_token);
        if (mode === "mobile" && data.access_token && data.refresh_token) {
          await options.tokenStore?.setTokens(data.access_token, data.refresh_token);
        }
        return true;
      } catch {
        return false;
      } finally {
        inFlightRefresh = null;
      }
    })();
    return inFlightRefresh;
  }

  async function request<T>(
    method: string,
    path: string,
    opts: { body?: unknown; query?: Record<string, string | number | undefined | null>; skipAuthRetry?: boolean } = {},
  ): Promise<T> {
    const url = new URL(`${baseUrl}${path}`, typeof window !== "undefined" ? window.location.origin : "http://localhost");
    if (opts.query) {
      for (const [k, v] of Object.entries(opts.query)) {
        if (v !== undefined && v !== null && v !== "") {
          url.searchParams.set(k, String(v));
        }
      }
    }
    const targetUrl = baseUrl ? url.toString() : `${url.pathname}${url.search}`;

    const headers = new Headers({ Accept: "application/json" });
    if (opts.body !== undefined) {
      headers.set("Content-Type", "application/json");
    }
    if (mode === "mobile") {
      const token = await options.tokenStore?.getAccessToken();
      if (token) headers.set("Authorization", `Bearer ${token}`);
    } else if (!["GET", "HEAD", "OPTIONS"].includes(method.toUpperCase())) {
      const csrf = resolveCsrfToken();
      if (csrf) headers.set("X-CSRF-Token", csrf);
    }

    const res = await fetchFn(targetUrl, {
      method,
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      credentials: mode === "web" ? "include" : "omit",
    });

    if (res.status === 401 && !opts.skipAuthRetry && !path.startsWith("/api/v1/auth/")) {
      const refreshed = await refreshSingleFlight();
      if (refreshed) {
        return request<T>(method, path, { ...opts, skipAuthRetry: true });
      }
    }

    const rawText = await res.text();
    const parsed = rawText ? (JSON.parse(rawText) as Record<string, unknown>) : null;

    if (!res.ok) {
      const errBody = (parsed?.error as Partial<ApiErrorBody> | undefined) ?? undefined;
      throw new CyberHubApiError(res.status, errBody, res.statusText);
    }

    return parsed as T;
  }

  async function requestBinary<T>(
    method: string,
    path: string,
    binaryBody: Blob | ArrayBuffer | Uint8Array,
    opts: { contentType?: string; skipAuthRetry?: boolean } = {},
  ): Promise<T> {
    const targetUrl = baseUrl ? `${baseUrl}${path}` : path;
    const headers = new Headers({
      Accept: "application/json",
      "Content-Type":
        opts.contentType ||
        (binaryBody instanceof Blob && binaryBody.type ? binaryBody.type : "application/octet-stream"),
    });
    if (mode === "mobile") {
      const token = await options.tokenStore?.getAccessToken();
      if (token) headers.set("Authorization", `Bearer ${token}`);
    } else {
      const csrf = resolveCsrfToken();
      if (csrf) headers.set("X-CSRF-Token", csrf);
    }
    const res = await fetchFn(targetUrl, {
      method,
      headers,
      body: binaryBody as BodyInit,
      credentials: mode === "web" ? "include" : "omit",
    });
    if (res.status === 401 && !opts.skipAuthRetry) {
      const refreshed = await refreshSingleFlight();
      if (refreshed) {
        return requestBinary<T>(method, path, binaryBody, { ...opts, skipAuthRetry: true });
      }
    }
    const rawText = await res.text();
    const parsed = rawText ? (JSON.parse(rawText) as Record<string, unknown>) : null;
    if (!res.ok) {
      const errBody = (parsed?.error as Partial<ApiErrorBody> | undefined) ?? undefined;
      throw new CyberHubApiError(res.status, errBody, res.statusText);
    }
    return parsed as T;
  }

  return {
    getCsrfToken: resolveCsrfToken,
    setCsrfToken,

    health: {
      live: () => request<HealthLive>("GET", "/healthz/live", { skipAuthRetry: true }),
      ready: () => request<HealthReady>("GET", "/healthz/ready", { skipAuthRetry: true }),
    },

    auth: {
      session: async () => {
        const data = await request<SessionState>("GET", "/api/v1/auth/session", { skipAuthRetry: true });
        setCsrfToken(data.csrf_token);
        return data;
      },
      login: async (payload: {
        username: string;
        password: string;
        kind?: "staff" | "customer";
        client_type?: "WEB" | "MOBILE";
        device_label?: string;
        totp_code?: string;
      }) => {
        const clientType = payload.client_type ?? (mode === "mobile" ? "MOBILE" : "WEB");
        const data = await request<AuthTokens>("POST", "/api/v1/auth/login", {
          body: {
            kind: "staff",
            device_label: "",
            ...payload,
            client_type: clientType,
          },
          skipAuthRetry: true,
        });
        setCsrfToken(data.csrf_token);
        if (mode === "mobile" && data.access_token && data.refresh_token) {
          await options.tokenStore?.setTokens(data.access_token, data.refresh_token);
        }
        return data;
      },
      register: async (
        payload: Omit<RegisterCustomerPayload, "client_type" | "privacy_consent"> & {
          client_type?: "WEB" | "MOBILE";
          privacy_consent?: boolean;
        },
      ) => {
        const clientType = payload.client_type ?? (mode === "mobile" ? "MOBILE" : "WEB");
        const data = await request<AuthTokens>("POST", "/api/v1/auth/register", {
          body: { ...payload, privacy_consent: payload.privacy_consent ?? true, client_type: clientType },
          skipAuthRetry: true,
        });
        setCsrfToken(data.csrf_token);
        if (mode === "mobile" && data.access_token && data.refresh_token) {
          await options.tokenStore?.setTokens(data.access_token, data.refresh_token);
        }
        return data;
      },
      refresh: refreshSingleFlight,
      logout: async () => {
        const refreshToken = mode === "mobile" ? await options.tokenStore?.getRefreshToken() : undefined;
        const data = await request<LogoutResult>("POST", "/api/v1/auth/logout", {
          body: refreshToken ? { refresh_token: refreshToken } : {},
          skipAuthRetry: true,
        });
        setCsrfToken(data.csrf_token);
        if (mode === "mobile") {
          await options.tokenStore?.clearTokens();
        }
        return data;
      },
      changePassword: async (payload: ChangeEmployeePasswordPayload) => {
        const data = await request<AuthTokens>("POST", "/api/v1/auth/password", { body: payload });
        setCsrfToken(data.csrf_token);
        return data;
      },
      myProfile: () => request<SelfEmployeeProfileDTO>("GET", "/api/v1/auth/me/profile"),
      updateMyProfile: (payload: UpdateSelfEmployeeProfilePayload) =>
        request<SelfEmployeeProfileDTO>("PATCH", "/api/v1/auth/me/profile", { body: payload }),
      sessions: () => request<ActiveSessionDeviceDTO[]>("GET", "/api/v1/auth/sessions"),
      revokeSession: (sessionId: string) =>
        request<{ revoked_count: number }>(
          "DELETE",
          `/api/v1/auth/sessions/${encodeURIComponent(sessionId)}`,
        ),
      revokeOtherSessions: () =>
        request<{ revoked_count: number }>("POST", "/api/v1/auth/sessions/revoke-others"),
      twoFactorStatus: () => request<TwoFactorStatusDTO>("GET", "/api/v1/auth/2fa/status"),
      setupTwoFactor: (currentPassword: string) =>
        request<TwoFactorSetupDTO>("POST", "/api/v1/auth/2fa/setup", {
          body: { current_password: currentPassword },
        }),
      enableTwoFactor: (code: string) =>
        request<TwoFactorStatusDTO>("POST", "/api/v1/auth/2fa/enable", { body: { code } }),
      disableTwoFactor: (currentPassword: string, code: string) =>
        request<TwoFactorStatusDTO>("POST", "/api/v1/auth/2fa/disable", {
          body: { current_password: currentPassword, code },
        }),
    },

    customerEmail: {
      activate: (payload: { token: string; password: string; confirmation: string }) =>
        request<Record<string, unknown>>("POST", "/api/v1/customer-email/activate", {
          body: payload,
          skipAuthRetry: true,
        }),
      requestReset: (email: string) =>
        request<Record<string, unknown>>("POST", "/api/v1/customer-email/request-reset", {
          body: { email },
          skipAuthRetry: true,
        }),
      resendActivation: (email: string) =>
        request<Record<string, unknown>>("POST", "/api/v1/customer-email/resend", {
          body: { email },
          skipAuthRetry: true,
        }),
      resetPassword: (payload: { token: string; password: string; confirmation: string }) =>
        request<Record<string, unknown>>("POST", "/api/v1/customer-email/reset", {
          body: payload,
          skipAuthRetry: true,
        }),
    },

    stores: {
      list: () => request<Store[]>("GET", "/api/v1/stores"),
      switchStore: async (storeId: number) => {
        const data = await request<AuthTokens>("POST", "/api/v1/stores/switch", {
          body: { store_id: storeId },
        });
        setCsrfToken(data.csrf_token);
        return data;
      },
    },

    machines: {
      list: () => request<MachineList>("GET", "/api/v1/machines"),
      create: (payload: CreateMachinePayload) =>
        request<Machine>("POST", "/api/v1/machines", { body: payload }),
      update: (machineId: number, payload: UpdateMachinePayload) =>
        request<Machine>("PATCH", `/api/v1/machines/${machineId}`, { body: payload }),
      setRoomType: (machineId: number, roomType: "STANDARD" | "VIP" | "COUPLE" | "SUPER_VIP") =>
        request<{ machine_id: number; room_type: string }>(
          "PATCH",
          `/api/v1/machines/${machineId}/room-type`,
          { body: { room_type: roomType } },
        ),
      archive: (machineId: number) =>
        request<MachineArchiveResult>("POST", `/api/v1/machines/${machineId}/archive`),
      previewOpen: (machineId: number, customerId: number) =>
        request<OpenSessionPreview>("POST", `/api/v1/machines/${machineId}/open-preview`, {
          body: { customer_id: customerId },
        }),
      openSession: (machineId: number, customerId: number) =>
        request<SessionSummary>("POST", `/api/v1/machines/${machineId}/open`, {
          body: { customer_id: customerId },
        }),
      transfer: (machineId: number, targetMachineId: number) =>
        request<TransferMachineResult>("POST", `/api/v1/machines/${machineId}/transfer`, {
          body: { target_machine_id: targetMachineId },
        }),
      previewCheckout: (machineId: number) =>
        request<CheckoutPreview>("GET", `/api/v1/machines/${machineId}/checkout-preview`),
      checkout: (machineId: number, payload: Partial<CheckoutRequestPayload> = {}) =>
        request<CheckoutResult>("POST", `/api/v1/machines/${machineId}/checkout`, {
          body: { settlement_amount: 0, ...payload },
        }),
      cancelSession: (machineId: number) =>
        request<SessionSummary>("POST", `/api/v1/machines/${machineId}/cancel`),
      setMaintenance: (machineId: number, enabled: boolean) =>
        request<{ machine_id: number; machine_code: string; status: string }>(
          "POST",
          `/api/v1/machines/${machineId}/maintenance`,
          { body: { enabled } },
        ),
    },

    customers: {
      list: (q = "") => request<Customer[]>("GET", "/api/v1/customers", { query: { q } }),
      revealPhone: (customerId: number) =>
        request<CustomerPhoneReveal>("POST", `/api/v1/customers/${customerId}/reveal-phone`),
      create: (payload: CreateCustomerPayload) =>
        request<Customer>("POST", "/api/v1/customers", { body: payload }),
      registerWithEmail: (payload: { full_name: string; phone: string; email: string; username: string }) =>
        request<Record<string, unknown>>("POST", "/api/v1/customers/register-email", { body: payload }),
      update: (customerId: number, payload: UpdateCustomerPayload) =>
        request<Customer>("PATCH", `/api/v1/customers/${customerId}`, { body: payload }),
      setStatus: (customerId: number, status: "ACTIVE" | "INACTIVE") =>
        request<Customer>("POST", `/api/v1/customers/${customerId}/status`, { body: { status } }),
      transactions: (customerId: number) =>
        request<Transaction[]>("GET", `/api/v1/customers/${customerId}/transactions`),
      previewTopUp: (customerId: number, amount: number) =>
        request<TopUpQuote>("POST", `/api/v1/customers/${customerId}/topup-preview`, {
          body: { amount },
        }),
      topUp: (customerId: number, payload: TopUpRequestPayload) =>
        request<TopUpResult>("POST", `/api/v1/customers/${customerId}/topup`, { body: payload }),
    },

    invoices: {
      list: (params: { date_from?: string; date_to?: string; keyword?: string; status?: string } = {}) =>
        request<InvoiceSummary[]>("GET", "/api/v1/invoices", { query: params }),
      get: (invoiceId: number) => request<InvoiceDetail>("GET", `/api/v1/invoices/${invoiceId}`),
      voidInvoice: (invoiceId: number) =>
        request<InvoiceDetail>("POST", `/api/v1/invoices/${invoiceId}/void`),
      exportUrl: (invoiceId: number, format: "html" | "csv" = "html") =>
        `${baseUrl}/api/v1/invoices/${invoiceId}/export?format=${format}`,
      bulkCsvUrl: (params: { date_from?: string; date_to?: string; keyword?: string; status?: string } = {}) => {
        const qs = new URLSearchParams();
        for (const [k, v] of Object.entries(params)) {
          if (v) qs.set(k, v);
        }
        const suffix = qs.toString();
        return `${baseUrl}/api/v1/invoices/export-csv${suffix ? `?${suffix}` : ""}`;
      },
    },

    refunds: {
      list: (status?: "PENDING" | "APPROVED" | "REJECTED") =>
        request<InvoiceRefund[]>("GET", "/api/v1/refunds", { query: { status } }),
      request: (invoiceId: number, payload: CreateRefundPayload) =>
        request<InvoiceRefund>("POST", `/api/v1/invoices/${invoiceId}/refunds`, { body: payload }),
      decide: (refundId: number, payload: DecideRefundPayload) =>
        request<InvoiceRefund>("POST", `/api/v1/refunds/${refundId}/decide`, { body: payload }),
    },

    revenue: {
      daily: (params: { date_from?: string; date_to?: string } = {}) =>
        request<RevenueResponse>("GET", "/api/v1/revenue", { query: params }),
    },

    forecasting: {
      dashboard: (days: 7 | 30 = 7) =>
        request<ForecastingDashboard>("GET", "/api/v1/forecasting", { query: { days } }),
    },

    pos: {
      menu: () => request<PosMenuManage>("GET", "/api/v1/pos/menu"),
      createCategory: (payload: SaveMenuCategoryPayload) =>
        request<MenuCategory>("POST", "/api/v1/pos/categories", { body: payload }),
      updateCategory: (categoryId: number, payload: SaveMenuCategoryPayload) =>
        request<MenuCategory>("PATCH", `/api/v1/pos/categories/${categoryId}`, { body: payload }),
      createItem: (payload: SaveMenuItemPayload) =>
        request<MenuItem>("POST", "/api/v1/pos/items", { body: payload }),
      updateItem: (itemId: number, payload: SaveMenuItemPayload) =>
        request<MenuItem>("PATCH", `/api/v1/pos/items/${itemId}`, { body: payload }),
      setItemAvailable: (itemId: number, available: boolean) =>
        request<MenuItem>("POST", `/api/v1/pos/items/${itemId}/availability`, { body: { available } }),
      itemImageUrl: (itemId: number, version?: string | null) =>
        `${baseUrl}/api/v1/pos/items/${itemId}/image${version ? `?v=${encodeURIComponent(version)}` : ""}`,
      uploadItemImage: (itemId: number, file: Blob) =>
        requestBinary<MenuItem>("POST", `/api/v1/pos/items/${itemId}/image`, file),
      itemHistory: (itemId: number) =>
        request<MenuItemChange[]>("GET", `/api/v1/pos/items/${itemId}/history`),
      orders: (status = "ALL") =>
        request<MenuOrder[]>("GET", "/api/v1/pos/orders", { query: { status } }),
      updateOrderStatus: (orderId: number, payload: UpdatePosOrderStatusPayload) =>
        request<MenuOrder>("POST", `/api/v1/pos/orders/${orderId}/status`, { body: payload }),
      payOrder: (orderId: number, method: "CASH" | "TRANSFER") =>
        request<MenuOrder>("POST", `/api/v1/pos/orders/${orderId}/pay`, { body: { method } }),
      promotions: () => request<PosPromotion[]>("GET", "/api/v1/pos/promotions"),
      savePromotion: (payload: SavePosPromotionPayload) =>
        request<PosPromotion>("POST", "/api/v1/pos/promotions", { body: payload }),
      reversals: (status: "PENDING" | "APPROVED" | "REJECTED" = "PENDING") =>
        request<PosReversal[]>("GET", "/api/v1/pos/reversals", { query: { status } }),
      requestReversal: (orderId: number, payload: RequestPosReversalPayload) =>
        request<PosReversal>("POST", `/api/v1/pos/orders/${orderId}/reversals`, { body: payload }),
      decideReversal: (orderId: number, payload: DecidePosReversalPayload) =>
        request<PosReversal>("POST", `/api/v1/pos/orders/${orderId}/reversals/decide`, { body: payload }),
      lookupVoucher: (code: string) =>
        request<PosVoucherLookup>("GET", "/api/v1/pos/vouchers/lookup", { query: { code } }),
      redeemVoucher: (payload: PosVoucherRedeemPayload) =>
        request<PosVoucherRedeemResult>("POST", "/api/v1/pos/vouchers/redeem", { body: payload }),
    },

    portal: {
      dashboard: (days: 7 | 30 | 90 = 30, storeId?: number) =>
        request<PortalDashboard>("GET", "/api/v1/portal/dashboard", {
          query: { days, store_id: storeId },
        }),
      availability: (storeId: number) =>
        request<PortalAvailability>("GET", "/api/v1/portal/availability", {
          query: { store_id: storeId },
        }),
      history: (
        params: {
          kind?: "transactions" | "invoices" | "sessions";
          status?: string;
          date_from?: string;
          date_to?: string;
          page?: number;
          page_size?: 10 | 20 | 50;
        } = {},
      ) => request<PortalHistory>("GET", "/api/v1/portal/history", { query: params }),
      exportInvoiceUrl: (invoiceId: number, format: "html" | "csv" = "html", language: "vi" | "en" = "vi") =>
        `${baseUrl}/api/v1/portal/invoices/${invoiceId}/export?format=${format}&language=${language}`,
      usageAnalysis: (days: 7 | 30 | 90 = 30) =>
        request<PortalUsageAnalysis>("GET", "/api/v1/portal/usage-analysis", { query: { days } }),
      member: (page = 1) =>
        request<PortalMember>("GET", "/api/v1/portal/member", { query: { page } }),
      notifications: () => request<PortalNotifications>("GET", "/api/v1/portal/notifications"),
      markNotificationsRead: (keys: string[]) =>
        request<{ marked: number }>("POST", "/api/v1/portal/notifications/read", { body: { keys } }),
      promotionQuote: (storeId: number, amount: number) =>
        request<PortalPromotionQuote>("POST", "/api/v1/portal/promotion-quote", {
          body: { store_id: storeId, amount },
        }),
      menu: (storeId?: number) =>
        request<PortalMenu>("GET", "/api/v1/portal/menu", { query: { store_id: storeId } }),
      menuItemImageUrl: (itemId: number, version?: string | null) =>
        `${baseUrl}/api/v1/portal/menu/items/${itemId}/image${version ? `?v=${encodeURIComponent(version)}` : ""}`,
      placeOrder: (payload: PlacePortalOrderPayload) =>
        request<MenuOrder>("POST", "/api/v1/portal/orders", { body: payload }),
      vouchers: () => request<PortalVouchers>("GET", "/api/v1/portal/vouchers"),
      game: () => request<PortalGame>("GET", "/api/v1/portal/game"),
      gameLeaderboard: (period: "week" | "all" = "week", limit = 10) =>
        request<PortalGameLeaderboard>("GET", "/api/v1/portal/game/leaderboard", {
          query: { period, limit },
        }),
      spin: () => request<GameSpinResult>("POST", "/api/v1/portal/game/spin"),
      redeemCoinReward: (catalogId: number, requestKey: string) =>
        request<RedeemCoinRewardResult>("POST", "/api/v1/portal/game/redeem", {
          body: { catalog_id: catalogId, request_key: requestKey },
        }),
      ads: () => request<PortalAdsStatus>("GET", "/api/v1/portal/ads"),
      startAd: () => request<AdStartResult>("POST", "/api/v1/portal/ads/start"),
      completeAd: (token: string) =>
        request<AdCompleteResult>("POST", "/api/v1/portal/ads/complete", { body: { token } }),
      profile: () => request<PortalProfile>("GET", "/api/v1/portal/profile"),
      updateProfile: (payload: UpdatePortalProfilePayload) =>
        request<PortalProfile>("PATCH", "/api/v1/portal/profile", { body: payload }),
      changePassword: async (payload: ChangePortalPasswordPayload) => {
        const data = await request<AuthTokens>("POST", "/api/v1/portal/password", { body: payload });
        setCsrfToken(data.csrf_token);
        if (mode === "mobile" && data.access_token && data.refresh_token) {
          await options.tokenStore?.setTokens(data.access_token, data.refresh_token);
        }
        return data;
      },
      avatarUrl: (version?: string | null) =>
        `${baseUrl}/api/v1/portal/avatar${version ? `?v=${encodeURIComponent(version)}` : ""}`,
      uploadAvatar: (file: Blob) => requestBinary<AvatarUpdateResult>("POST", "/api/v1/portal/avatar", file),
      deleteAvatar: () => request<AvatarUpdateResult>("DELETE", "/api/v1/portal/avatar"),
      privacyStatus: () => request<CustomerPrivacyStatusDTO>("GET", "/api/v1/portal/privacy/status"),
      privacyExportUrl: () => `${baseUrl}/api/v1/portal/privacy/export`,
      closeAccount: async (payload: { current_password: string; confirmation_text: string }) => {
        const data = await request<{
          anonymized: boolean;
          customer_id: number;
          closed_at: string;
          csrf_token: string;
        }>("POST", "/api/v1/portal/privacy/close-account", { body: payload });
        setCsrfToken(data.csrf_token);
        if (mode === "mobile") {
          await options.tokenStore?.clearTokens();
        }
        return data;
      },
      commercialGames: (storeId = 1) =>
        request<Record<string, unknown>[]>("GET", "/api/v1/portal/commercial/games", {
          query: { store_id: storeId },
        }),
      launchCommercialGame: (placementCode: string, storeId: number) =>
        request<Record<string, unknown>>(
          "POST",
          `/api/v1/portal/commercial/games/${encodeURIComponent(placementCode)}/launch`,
          { body: { store_id: storeId } },
        ),
      recordCommercialEvent: (payload: {
        placement_code: string;
        store_id: number;
        event_type: "IMPRESSION" | "START" | "CLICK";
        event_key: string;
      }) => request<Record<string, unknown>>("POST", "/api/v1/portal/commercial/events", { body: payload }),
      assistantChat: (payload: PortalAssistantChatPayload) =>
        request<AssistantChatResponse>("POST", "/api/v1/portal/assistant/chat", { body: payload }),
      assistantFeedback: (payload: AssistantFeedbackPayload) =>
        request<AssistantFeedbackResponse>("POST", "/api/v1/portal/assistant/feedback", { body: payload }),
      reservations: () => request<SeatReservationDTO[]>("GET", "/api/v1/portal/reservations"),
      createReservation: (payload: CreatePortalReservationPayload) =>
        request<CreateReservationResult>("POST", "/api/v1/portal/reservations", { body: payload }),
      cancelReservation: (reservationId: number, reason?: string) =>
        request<SeatReservationDTO>("POST", `/api/v1/portal/reservations/${reservationId}/cancel`, {
          body: { reason },
        }),
    },

    backoffice: {
      // Stores & Employees HR
      createStore: (payload: SaveStorePayload) =>
        request<Store>("POST", "/api/v1/backoffice/stores", { body: payload }),
      updateStore: (storeId: number, payload: SaveStorePayload) =>
        request<Store>("PATCH", `/api/v1/backoffice/stores/${storeId}`, { body: payload }),
      employees: () => request<EmployeeItem[]>("GET", "/api/v1/backoffice/employees"),
      suggestEmployeeCredentials: (params: { profile_id?: number; full_name?: string } = {}) =>
        request<EmployeeCredentialSuggestion>("GET", "/api/v1/backoffice/employees/suggest-credentials", {
          query: params,
        }),
      createEmployee: (payload: SaveEmployeePayload) =>
        request<EmployeeItem>("POST", "/api/v1/backoffice/employees", { body: payload }),
      updateEmployee: (employeeId: number, payload: SaveEmployeePayload) =>
        request<EmployeeItem>("PATCH", `/api/v1/backoffice/employees/${employeeId}`, { body: payload }),
      resetEmployeePassword: (employeeId: number, temporaryPassword = "") =>
        request<EmployeeItem>("POST", `/api/v1/backoffice/employees/${employeeId}/reset-password`, {
          body: { temporary_password: temporaryPassword },
        }),
      resetEmployee2FA: (employeeId: number) =>
        request<Record<string, unknown>>("POST", `/api/v1/backoffice/employees/${employeeId}/reset-2fa`),
      employeeProfiles: () => request<EmployeeProfileDTO[]>("GET", "/api/v1/backoffice/employee-profiles"),
      auditLogs: (params: { action?: string; limit?: number } = {}) =>
        request<AuditLogListResponse>("GET", "/api/v1/backoffice/audit-logs", { query: params }),
      createEmployeeProfile: (payload: SaveEmployeeProfilePayload) =>
        request<EmployeeProfileDTO>("POST", "/api/v1/backoffice/employee-profiles", { body: payload }),
      updateEmployeeProfile: (profileId: number, payload: SaveEmployeeProfilePayload) =>
        request<EmployeeProfileDTO>("PATCH", `/api/v1/backoffice/employee-profiles/${profileId}`, {
          body: payload,
        }),
      managerStoreAssignments: (employeeId: number) =>
        request<number[]>("GET", `/api/v1/backoffice/employees/${employeeId}/store-assignments`),
      setManagerStoreAssignment: (employeeId: number, storeId: number, enabled: boolean) =>
        request<Record<string, unknown>>("POST", `/api/v1/backoffice/employees/${employeeId}/store-assignments`, {
          body: { store_id: storeId, enabled },
        }),

      // Top-up Promotions & Loyalty
      promotions: () => request<TopUpPromotion[]>("GET", "/api/v1/backoffice/promotions"),
      createPromotion: (payload: SaveTopUpPromotionPayload) =>
        request<TopUpPromotion>("POST", "/api/v1/backoffice/promotions", { body: payload }),
      updatePromotion: (promotionId: number, payload: SaveTopUpPromotionPayload) =>
        request<TopUpPromotion>("PATCH", `/api/v1/backoffice/promotions/${promotionId}`, { body: payload }),
      loyalty: () => request<LoyaltySettings>("GET", "/api/v1/backoffice/loyalty"),
      updateLoyalty: (payload: LoyaltySettings) =>
        request<LoyaltySettings>("PUT", "/api/v1/backoffice/loyalty", { body: payload }),

      // Rewards, Vouchers, Game & Ads Admin
      vouchers: () => request<Record<string, unknown>>("GET", "/api/v1/backoffice/vouchers"),
      createReward: (payload: SaveRewardCatalogPayload) =>
        request<Record<string, unknown>>("POST", "/api/v1/backoffice/vouchers/catalog", { body: payload }),
      updateReward: (catalogId: number, payload: SaveRewardCatalogPayload) =>
        request<Record<string, unknown>>("PATCH", `/api/v1/backoffice/vouchers/catalog/${catalogId}`, { body: payload }),
      issueVoucher: (catalogId: number, customerId: number) =>
        request<Record<string, unknown>>("POST", "/api/v1/backoffice/vouchers/issue", {
          body: { catalog_id: catalogId, customer_id: customerId },
        }),
      revokeVoucher: (voucherId: number, reason: string) =>
        request<Record<string, unknown>>("POST", `/api/v1/backoffice/vouchers/${voucherId}/revoke`, {
          body: { reason },
        }),
      game: () => request<Record<string, unknown>>("GET", "/api/v1/backoffice/game"),
      saveGameConfig: (payload: {
        is_active: boolean;
        daily_limit: number;
        min_interval_seconds: number;
        prizes: { label: string; coins: number; weight: number }[];
      }) => request<Record<string, unknown>>("PUT", "/api/v1/backoffice/game", { body: payload }),
      setGameWalletLock: (accountId: number, locked: boolean, reason = "") =>
        request<Record<string, unknown>>("POST", `/api/v1/backoffice/game/wallets/${accountId}/lock`, {
          body: { locked, reason },
        }),
      ads: () => request<Record<string, unknown>>("GET", "/api/v1/backoffice/ads"),
      saveAdSettings: (payload: {
        enabled: boolean;
        mode: "HOUSE" | "NETWORK";
        daily_cap: number;
        reward_type: "EXTRA_SPIN" | "COINS";
        reward_amount: number;
      }) => request<Record<string, unknown>>("PUT", "/api/v1/backoffice/ads/settings", { body: payload }),
      createAdCreative: (payload: {
        code: string;
        title: string;
        body: string;
        cta: string;
        duration_seconds: number;
        is_active: boolean;
      }) => request<Record<string, unknown>>("POST", "/api/v1/backoffice/ads/creatives", { body: payload }),
      updateAdCreative: (
        creativeId: number,
        payload: {
          code: string;
          title: string;
          body: string;
          cta: string;
          duration_seconds: number;
          is_active: boolean;
        },
      ) => request<Record<string, unknown>>("PATCH", `/api/v1/backoffice/ads/creatives/${creativeId}`, { body: payload }),

      // Inventory
      inventory: () => request<Record<string, unknown>>("GET", "/api/v1/backoffice/inventory"),
      addIngredient: (payload: { name: string; unit: "g" | "ml" | "each"; reorder_point: number }) =>
        request<Record<string, unknown>>("POST", "/api/v1/backoffice/inventory/ingredients", { body: payload }),
      receiveIngredient: (
        ingredientId: number,
        payload: { quantity: number; reference_code: string; request_id: string; note?: string },
      ) =>
        request<Record<string, unknown>>("POST", `/api/v1/backoffice/inventory/ingredients/${ingredientId}/receive`, {
          body: payload,
        }),
      moveIngredient: (
        ingredientId: number,
        payload: { kind: "ISSUE" | "RETURN"; quantity: number; reference_code: string; request_id: string; note: string },
      ) =>
        request<Record<string, unknown>>("POST", `/api/v1/backoffice/inventory/ingredients/${ingredientId}/move`, {
          body: payload,
        }),
      proposeCount: (
        ingredientId: number,
        payload: { counted_on_hand: number; reason: string; request_id: string },
      ) =>
        request<Record<string, unknown>>("POST", `/api/v1/backoffice/inventory/ingredients/${ingredientId}/counts`, {
          body: payload,
        }),
      decideCount: (countId: number, approve: boolean) =>
        request<Record<string, unknown>>("POST", `/api/v1/backoffice/inventory/counts/${countId}/decide`, {
          body: { approve },
        }),
      saveItemRecipe: (
        itemId: number,
        payload: { track_stock: boolean; parts: { ingredient_id: number; quantity_per_unit: number }[] },
      ) =>
        request<Record<string, unknown>>("PUT", `/api/v1/backoffice/inventory/items/${itemId}/recipe`, {
          body: payload,
        }),

      // Cash Shifts
      shifts: () => request<Record<string, unknown>>("GET", "/api/v1/backoffice/shifts"),
      openShift: (openingCash: number) =>
        request<Record<string, unknown>>("POST", "/api/v1/backoffice/shifts/open", {
          body: { opening_cash: openingCash },
        }),
      addShiftEntry: (payload: {
        kind: "EXPENSE" | "REFUND" | "CASH_DROP" | "ADJUSTMENT_IN" | "ADJUSTMENT_OUT";
        payment_method: "CASH" | "TRANSFER";
        amount: number;
        note: string;
      }) => request<Record<string, unknown>>("POST", "/api/v1/backoffice/shifts/entries", { body: payload }),
      closeShift: (countedCash: number) =>
        request<Record<string, unknown>>("POST", "/api/v1/backoffice/shifts/close", {
          body: { counted_cash: countedCash },
        }),
      reviewShift: (shiftId: number, note: string) =>
        request<Record<string, unknown>>("POST", `/api/v1/backoffice/shifts/${shiftId}/review`, {
          body: { note },
        }),

      // Maintenance
      maintenance: (status?: string) =>
        request<Record<string, unknown>>("GET", "/api/v1/backoffice/maintenance", { query: { status } }),
      reportIncident: (payload: {
        machine_id: number;
        severity: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
        title: string;
        description: string;
      }) => request<Record<string, unknown>>("POST", "/api/v1/backoffice/maintenance/incidents", { body: payload }),
      transitionIncident: (incidentId: number, payload: Record<string, unknown>) =>
        request<Record<string, unknown>>("POST", `/api/v1/backoffice/maintenance/incidents/${incidentId}/transition`, {
          body: payload,
        }),

      // Procurement
      procurement: () => request<Record<string, unknown>>("GET", "/api/v1/backoffice/procurement"),
      createSupplier: (payload: Record<string, unknown>) =>
        request<Record<string, unknown>>("POST", "/api/v1/backoffice/procurement/suppliers", { body: payload }),
      createPurchaseRequest: (payload: { reason: string; lines: { ingredient_id: number; quantity: number }[] }) =>
        request<Record<string, unknown>>("POST", "/api/v1/backoffice/procurement/requests", { body: payload }),
      decidePurchaseRequest: (requestId: number, approve: boolean) =>
        request<Record<string, unknown>>("POST", `/api/v1/backoffice/procurement/requests/${requestId}/decide`, {
          body: { approve },
        }),
      createPurchaseOrder: (payload: Record<string, unknown>) =>
        request<Record<string, unknown>>("POST", "/api/v1/backoffice/procurement/orders", { body: payload }),
      receivePurchaseOrder: (orderId: number, payload: Record<string, unknown>) =>
        request<Record<string, unknown>>("POST", `/api/v1/backoffice/procurement/orders/${orderId}/receive`, {
          body: payload,
        }),
      approvePayable: (payableId: number, note: string) =>
        request<Record<string, unknown>>("POST", `/api/v1/backoffice/procurement/payables/${payableId}/approve`, {
          body: { note },
        }),
      payPayable: (payableId: number, method: "CASH" | "TRANSFER") =>
        request<Record<string, unknown>>("POST", `/api/v1/backoffice/procurement/payables/${payableId}/pay`, {
          body: { method },
        }),

      // Commercial Partners
      commercial: () => request<Record<string, unknown>>("GET", "/api/v1/backoffice/commercial"),
      createPartner: (payload: Record<string, unknown>) =>
        request<Record<string, unknown>>("POST", "/api/v1/backoffice/commercial/partners", { body: payload }),
      createContract: (payload: Record<string, unknown>) =>
        request<Record<string, unknown>>("POST", "/api/v1/backoffice/commercial/contracts", { body: payload }),
      activateContract: (contractId: number) =>
        request<Record<string, unknown>>("POST", `/api/v1/backoffice/commercial/contracts/${contractId}/activate`),
      createCampaign: (payload: Record<string, unknown>) =>
        request<Record<string, unknown>>("POST", "/api/v1/backoffice/commercial/campaigns", { body: payload }),
      setCampaignStatus: (campaignId: number, status: "ACTIVE" | "PAUSED" | "ENDED") =>
        request<Record<string, unknown>>("POST", `/api/v1/backoffice/commercial/campaigns/${campaignId}/status`, {
          body: { status },
        }),
      createPlacement: (payload: {
        campaign_id: number;
        store_id?: number | null;
        code: string;
        placement_type: "AD" | "GAME";
        surface: "PORTAL_BANNER" | "REWARDED_AD" | "GAME_CENTER";
        embed_url?: string | null;
      }) => request<Record<string, unknown>>("POST", "/api/v1/backoffice/commercial/placements", { body: payload }),
      generateSettlement: (payload: Record<string, unknown>) =>
        request<Record<string, unknown>>("POST", "/api/v1/backoffice/commercial/settlements", { body: payload }),
      approveSettlement: (settlementId: number) =>
        request<Record<string, unknown>>("POST", `/api/v1/backoffice/commercial/settlements/${settlementId}/approve`),

      // Gemini AI Business Assistant
      assistantContext: (days: 7 | 30 | 90 = 30) =>
        request<Record<string, unknown>>("GET", "/api/v1/backoffice/assistant/context", { query: { days } }),
      assistantChat: (payload: AssistantChatPayload) =>
        request<AssistantChatResponse>("POST", "/api/v1/backoffice/assistant/chat", { body: payload }),
      assistantFeedback: (payload: AssistantFeedbackPayload) =>
        request<AssistantFeedbackResponse>("POST", "/api/v1/backoffice/assistant/feedback", { body: payload }),
      assistantFeedbackSummary: () =>
        request<AssistantFeedbackSummary>("GET", "/api/v1/backoffice/assistant/feedback/summary"),
    },

    floor3d: {
      snapshot: (storeId?: number) =>
        request<Floor3DSnapshot>("GET", "/api/v1/floor-3d/snapshot", {
          query: storeId ? { store_id: storeId } : undefined,
        }),
    },

    reservations: {
      list: (activeOnly = false) =>
        request<SeatReservationDTO[]>("GET", "/api/v1/reservations", {
          query: { active_only: activeOnly ? "true" : "false" },
        }),
      create: (payload: CreateStaffReservationPayload) =>
        request<SeatReservationDTO>("POST", "/api/v1/reservations", { body: payload }),
      checkIn: (reservationId: number) =>
        request<{ reservation: SeatReservationDTO; session: Record<string, unknown> }>(
          "POST",
          `/api/v1/reservations/${reservationId}/check-in`,
        ),
      cancel: (reservationId: number, reason?: string) =>
        request<SeatReservationDTO>("POST", `/api/v1/reservations/${reservationId}/cancel`, {
          body: { reason },
        }),
    },

    payments: {
      banks: () => request<VietQrBank[]>("GET", "/api/v1/payments/banks"),
      getStoreAccount: (storeId?: number) =>
        request<StorePaymentAccountDTO>("GET", "/api/v1/payments/store-account", {
          query: storeId ? { store_id: storeId } : undefined,
        }),
      saveStoreAccount: (payload: SaveStorePaymentAccountPayload) =>
        request<StorePaymentAccountDTO>("PUT", "/api/v1/payments/store-account", { body: payload }),
      createIntent: (payload: CreatePaymentIntentPayload) =>
        request<PaymentIntentDTO>("POST", "/api/v1/payments/intents", { body: payload }),
      listIntents: (limit = 25) =>
        request<PaymentIntentDTO[]>("GET", "/api/v1/payments/intents", { query: { limit } }),
      getIntent: (intentId: number) =>
        request<PaymentIntentDTO>("GET", `/api/v1/payments/intents/${intentId}`),
      confirmManual: (intentId: number) =>
        request<VietQrSettlementResponse>("POST", `/api/v1/payments/intents/${intentId}/confirm-manual`),
      cancelIntent: (intentId: number) =>
        request<PaymentIntentDTO>("POST", `/api/v1/payments/intents/${intentId}/cancel`),
      simulateWebhook: (intentId: number, payload: { amount?: number; external_tx_id?: string } = {}) =>
        request<VietQrSettlementResponse>("POST", `/api/v1/payments/intents/${intentId}/simulate-webhook`, {
          body: payload,
        }),
    },
  };
}

export type CyberHubClient = ReturnType<typeof createCyberHubClient>;
