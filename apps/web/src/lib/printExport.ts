/**
 * Excel-safe UTF-8 BOM CSV export & 80mm Thermal Receipt / Kitchen Ticket builders.
 * Zero inline scripts (100% compatible with strict Content-Security-Policy).
 */

import type { InvoiceDetail, InvoiceSummary, MenuOrder } from "@cyberhub/api-contract";
import { formatDateTime, formatVnd } from "./utils";

function escapeCsvCell(raw: string | number | null | undefined): string {
  if (raw === null || raw === undefined) return "";
  let str = String(raw);
  // Prevent Excel CSV formula injection while preserving pure numeric values (e.g. -50000)
  if (/^[=+@\t\r]/.test(str) || (/^-/.test(str) && !/^-\d+(\.\d+)?$/.test(str))) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Download a UTF-8 BOM `.csv` file that opens cleanly in Microsoft Excel with
 * full Vietnamese diacritic support.
 */
export function downloadExcelCsv(
  filename: string,
  headers: string[],
  rows: (string | number | null | undefined)[][],
): void {
  const lines = [
    headers.map(escapeCsvCell).join(","),
    ...rows.map((row) => row.map(escapeCsvCell).join(",")),
  ];
  const blob = new Blob(["\uFEFF" + lines.join("\r\n")], {
    type: "text/csv;charset=utf-8;",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename.endsWith(".csv") ? filename : `${filename}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export interface ThermalTicketLine {
  label: string;
  qty?: number;
  amount?: string;
}

export interface ThermalTicketSummaryRow {
  label: string;
  value: string;
  bold?: boolean;
}

export interface ThermalTicketData {
  kind: "INVOICE" | "KITCHEN_TICKET" | "POS_RECEIPT";
  storeName: string;
  title: string;
  subtitle?: string;
  heroBadge?: string;
  code: string;
  createdAt: string;
  meta: { label: string; value: string }[];
  lines: ThermalTicketLine[];
  note?: string;
  summary: ThermalTicketSummaryRow[];
  statusBadge?: string;
  footer: string;
}

export function buildInvoiceThermalTicket(
  inv: InvoiceSummary,
  detail?: InvoiceDetail | null,
): ThermalTicketData {
  const session = detail?.session;
  const lines: ThermalTicketLine[] = [];
  if (session) {
    lines.push({
      label: `Giờ chơi ${session.machine_code} (${session.session_code})`,
      amount: formatVnd(inv.usage_cost),
    });
  } else {
    lines.push({
      label: "Tiền giờ sử dụng máy",
      amount: formatVnd(inv.usage_cost),
    });
  }
  if (inv.settlement_amount > 0) {
    lines.push({
      label: "Thu bổ sung tại quầy",
      amount: formatVnd(inv.settlement_amount),
    });
  }
  if (inv.bonus_used > 0) {
    lines.push({
      label: "Khuyến mãi áp dụng",
      amount: `-${formatVnd(inv.bonus_used)}`,
    });
  }

  return {
    kind: "INVOICE",
    storeName: inv.store_name || "CyberHub Gaming Center",
    title: "PHIẾU TÍNH TIỀN",
    subtitle: "Hóa đơn thanh toán dịch vụ phòng máy",
    code: inv.invoice_code,
    createdAt: formatDateTime(inv.created_at),
    meta: [
      { label: "Khách hàng", value: inv.customer_name },
      { label: "Thu ngân", value: inv.employee_name },
      ...(session ? [{ label: "Máy trạm", value: `${session.machine_code} (${session.machine_name})` }] : []),
    ],
    lines,
    summary: [
      { label: "Tiền giờ máy", value: formatVnd(inv.usage_cost) },
      ...(inv.bonus_used > 0 ? [{ label: "Trừ ví khuyến mãi", value: formatVnd(inv.bonus_used) }] : []),
      ...(inv.settlement_amount > 0
        ? [{ label: "Thu thêm tại quầy", value: formatVnd(inv.settlement_amount) }]
        : []),
      { label: "TỔNG THANH TOÁN", value: formatVnd(inv.total_amount), bold: true },
    ],
    statusBadge: inv.status === "PAID" ? "ĐÃ THANH TOÁN" : "ĐÃ HỦY (VOID)",
    footer: "Cảm ơn quý khách đã trải nghiệm tại CyberHub!",
  };
}

const POS_PAYMENT_LABEL: Record<string, string> = {
  CASH: "Tiền mặt",
  TRANSFER: "Chuyển khoản",
};

const POS_STATUS_PRINT: Record<string, string> = {
  NEW: "ĐƠN MỚI - CHỜ CHẾ BIẾN",
  PREPARING: "ĐANG CHẾ BIẾN",
  SERVED: "ĐÃ GIAO TỚI MÁY",
  PAID: "ĐÃ THANH TOÁN",
  CANCELLED: "ĐÃ HỦY",
  REFUNDED: "ĐÃ HOÀN TIỀN",
};

export function buildPosThermalTicket(
  order: MenuOrder,
  options: { storeName: string; kitchenOnly: boolean },
): ThermalTicketData {
  const { storeName, kitchenOnly } = options;
  return {
    kind: kitchenOnly ? "KITCHEN_TICKET" : "POS_RECEIPT",
    storeName: storeName || "CyberHub Gaming Center",
    title: kitchenOnly ? "PHIẾU CHẾ BIẾN BẾP" : "PHIẾU ĐƠN POS F&B",
    subtitle: kitchenOnly ? "Kitchen Display System (80mm)" : "Hóa đơn đồ ăn & nước uống",
    heroBadge: `MÁY ${order.machine_code}`,
    code: order.code,
    createdAt: formatDateTime(order.created_at),
    meta: [
      { label: "Hội viên", value: order.customer_name },
      { label: "Trạng thái", value: POS_STATUS_PRINT[order.status] ?? order.status },
      ...(!kitchenOnly && order.payment_method
        ? [{ label: "Thanh toán", value: POS_PAYMENT_LABEL[order.payment_method] ?? order.payment_method }]
        : []),
    ],
    lines: order.lines.map((ln) => ({
      label: ln.item_name,
      qty: ln.quantity,
      amount: kitchenOnly ? undefined : formatVnd(ln.amount),
    })),
    note: order.note?.trim() || undefined,
    summary: kitchenOnly
      ? [
          {
            label: "TỔNG SỐ MÓN",
            value: `${order.lines.reduce((acc, l) => acc + l.quantity, 0)} món`,
            bold: true,
          },
        ]
      : [
          { label: "Tạm tính", value: formatVnd(order.total_amount) },
          ...(order.discount_amount > 0
            ? [
                {
                  label: order.promotion_code ? `Giảm giá (${order.promotion_code})` : "Giảm giá",
                  value: `-${formatVnd(order.discount_amount)}`,
                },
              ]
            : []),
          { label: "THÀNH TIỀN", value: formatVnd(order.net_amount), bold: true },
        ],
    statusBadge: POS_STATUS_PRINT[order.status] ?? order.status,
    footer: kitchenOnly
      ? "Kiểm đủ món & ghi chú trước khi giao tới máy!"
      : "Chúc quý khách ngon miệng & leo rank mượt mà!",
  };
}
