import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { EChartsOption } from "echarts";
import {
  ArrowDownRight,
  ArrowUpRight,
  BarChart3,
  BrainCircuit,
  CalendarDays,
  Cpu,
  Download,
  Monitor,
  Receipt,
  Sparkles,
  TrendingUp,
  Users,
  UtensilsCrossed,
} from "lucide-react";
import { toast } from "sonner";
import { EChart } from "@/components/EChart";
import { Button, Skeleton } from "@/components/ui";
import { api } from "@/lib/api";
import { downloadExcelCsv } from "@/lib/printExport";
import { useTheme } from "@/lib/theme";
import { cn, formatVnd, ROOM_META } from "@/lib/utils";

function isoDaysAgo(daysAgo: number): string {
  const now = new Date();
  const vnOffsetMs = 7 * 60 * 60 * 1000;
  const local = new Date(now.getTime() + vnOffsetMs);
  local.setUTCDate(local.getUTCDate() - daysAgo);
  return local.toISOString().slice(0, 10);
}

export function RevenueForecastPage() {
  const { theme } = useTheme();
  const [tab, setTab] = useState<"revenue" | "forecast">("revenue");
  const [preset, setPreset] = useState<7 | 30 | 90 | "custom">(30);
  const [dateFrom, setDateFrom] = useState(() => isoDaysAgo(29));
  const [dateTo, setDateTo] = useState(() => isoDaysAgo(0));
  const [horizon, setHorizon] = useState<7 | 30>(7);

  const revenueQuery = useQuery({
    queryKey: ["revenue", dateFrom, dateTo],
    queryFn: () => api.revenue.daily({ date_from: dateFrom, date_to: dateTo }),
  });

  const forecastQuery = useQuery({
    queryKey: ["forecasting", horizon],
    queryFn: () => api.forecasting.dashboard(horizon),
    enabled: tab === "forecast",
  });

  const isDark = theme === "dark";
  const axisColor = isDark ? "#94a3b8" : "#64748b";
  const splitColor = isDark ? "rgba(148,163,184,0.12)" : "rgba(15,23,42,0.08)";
  const tooltipBg = isDark ? "rgba(15, 22, 35, 0.96)" : "rgba(255, 255, 255, 0.96)";
  const tooltipText = isDark ? "#f1f5f9" : "#0f172a";

  function applyPreset(days: 7 | 30 | 90) {
    setPreset(days);
    setDateFrom(isoDaysAgo(days - 1));
    setDateTo(isoDaysAgo(0));
  }

  const rev = revenueQuery.data;
  const revDays = rev?.days ?? [];
  const avgPerInvoice =
    rev && rev.total_invoices > 0 ? Math.round(rev.machine_revenue / rev.total_invoices) : 0;

  // 1. Main Combined Revenue + Invoices ECharts Option
  const mainRevenueOption = useMemo<EChartsOption>(() => {
    const labels = revDays.map((d) => d.date.slice(5));
    const machineSeries = revDays.map((d) => d.machine_revenue);
    const posSeries = revDays.map((d) => d.menu_revenue);
    const invSeries = revDays.map((d) => d.invoice_count);

    return {
      backgroundColor: "transparent",
      tooltip: {
        trigger: "axis",
        backgroundColor: tooltipBg,
        borderColor: splitColor,
        textStyle: { color: tooltipText, fontFamily: "Inter Variable, Inter, sans-serif", fontSize: 12 },
        axisPointer: { type: "shadow" },
      },
      legend: {
        top: 0,
        textStyle: { color: axisColor, fontFamily: "Inter Variable, Inter, sans-serif", fontSize: 12 },
      },
      grid: { left: 68, right: 48, top: 44, bottom: 56 },
      dataZoom: [
        { type: "inside", start: 0, end: 100 },
        {
          type: "slider",
          height: 20,
          bottom: 8,
          borderColor: splitColor,
          textStyle: { color: axisColor },
        },
      ],
      xAxis: {
        type: "category",
        data: labels,
        axisLabel: { color: axisColor, fontFamily: "JetBrains Mono Variable, JetBrains Mono, monospace", fontSize: 11 },
        axisLine: { lineStyle: { color: splitColor } },
      },
      yAxis: [
        {
          type: "value",
          name: "VND",
          nameTextStyle: { color: axisColor, fontSize: 11 },
          axisLabel: {
            color: axisColor,
            fontFamily: "JetBrains Mono Variable, JetBrains Mono, monospace",
            formatter: (v: number) => (v >= 1_000_000 ? `${(v / 1_000_000).toFixed(1)}M` : `${Math.round(v / 1000)}k`),
          },
          splitLine: { lineStyle: { color: splitColor } },
        },
        {
          type: "value",
          name: "Hóa đơn",
          nameTextStyle: { color: axisColor, fontSize: 11 },
          axisLabel: { color: axisColor, fontFamily: "JetBrains Mono Variable, JetBrains Mono, monospace" },
          splitLine: { show: false },
        },
      ],
      series: [
        {
          name: "Tiền giờ máy",
          type: "bar",
          stack: "rev",
          barMaxWidth: 28,
          itemStyle: { color: "#06b6d4", borderRadius: [4, 4, 0, 0] },
          data: machineSeries,
        },
        {
          name: "POS Đồ ăn / Nước",
          type: "bar",
          stack: "rev",
          barMaxWidth: 28,
          itemStyle: { color: "#f59e0b", borderRadius: [4, 4, 0, 0] },
          data: posSeries,
        },
        {
          name: "Số hóa đơn",
          type: "line",
          yAxisIndex: 1,
          smooth: true,
          symbolSize: 6,
          lineStyle: { width: 2.5, color: "#818cf8" },
          itemStyle: { color: "#818cf8" },
          data: invSeries,
        },
      ],
    };
  }, [revDays, axisColor, splitColor, tooltipBg, tooltipText]);

  // 2. Peak Hours ECharts Option
  const peakHoursOption = useMemo<EChartsOption>(() => {
    const byHour = new Map((rev?.peak_hours ?? []).map((h) => [h.hour, h.revenue]));
    const hours = Array.from({ length: 24 }, (_, h) => `${String(h).padStart(2, "0")}h`);
    const values = Array.from({ length: 24 }, (_, h) => byHour.get(h) ?? 0);
    return {
      backgroundColor: "transparent",
      tooltip: {
        trigger: "axis",
        backgroundColor: tooltipBg,
        borderColor: splitColor,
        textStyle: { color: tooltipText, fontSize: 12 },
      },
      grid: { left: 56, right: 16, top: 20, bottom: 28 },
      xAxis: {
        type: "category",
        data: hours,
        axisLabel: { color: axisColor, fontFamily: "JetBrains Mono Variable, JetBrains Mono, monospace", fontSize: 10 },
        axisLine: { lineStyle: { color: splitColor } },
      },
      yAxis: {
        type: "value",
        axisLabel: {
          color: axisColor,
          fontFamily: "JetBrains Mono Variable, JetBrains Mono, monospace",
          formatter: (v: number) => `${Math.round(v / 1000)}k`,
        },
        splitLine: { lineStyle: { color: splitColor } },
      },
      series: [
        {
          name: "Doanh thu giờ",
          type: "line",
          smooth: true,
          areaStyle: {
            color: {
              type: "linear",
              x: 0,
              y: 0,
              x2: 0,
              y2: 1,
              colorStops: [
                { offset: 0, color: "rgba(34,211,238,0.35)" },
                { offset: 1, color: "rgba(34,211,238,0.02)" },
              ],
            },
          },
          lineStyle: { color: "#22d3ee", width: 2 },
          itemStyle: { color: "#22d3ee" },
          data: values,
        },
      ],
    };
  }, [rev?.peak_hours, axisColor, splitColor, tooltipBg, tooltipText]);

  // 3. Top Machines Horizontal Bar ECharts Option
  const topMachinesOption = useMemo<EChartsOption>(() => {
    const top = [...(rev?.top_machines ?? [])].slice(0, 8).reverse();
    return {
      backgroundColor: "transparent",
      tooltip: {
        trigger: "axis",
        backgroundColor: tooltipBg,
        borderColor: splitColor,
        textStyle: { color: tooltipText, fontSize: 12 },
      },
      grid: { left: 64, right: 24, top: 12, bottom: 24 },
      xAxis: {
        type: "value",
        axisLabel: {
          color: axisColor,
          fontFamily: "JetBrains Mono Variable, JetBrains Mono, monospace",
          formatter: (v: number) => `${Math.round(v / 1000)}k`,
        },
        splitLine: { lineStyle: { color: splitColor } },
      },
      yAxis: {
        type: "category",
        data: top.map((m) => m.machine_code),
        axisLabel: { color: axisColor, fontFamily: "JetBrains Mono Variable, JetBrains Mono, monospace", fontSize: 11 },
        axisLine: { lineStyle: { color: splitColor } },
      },
      series: [
        {
          name: "Doanh thu (VND)",
          type: "bar",
          barMaxWidth: 18,
          itemStyle: { color: "#38bdf8", borderRadius: [0, 6, 6, 0] },
          data: top.map((m) => m.revenue),
        },
      ],
    };
  }, [rev?.top_machines, axisColor, splitColor, tooltipBg, tooltipText]);

  // 4. ML Forecasting Combo Chart
  const fc = forecastQuery.data;
  const forecastSeriesOption = useMemo<EChartsOption>(() => {
    const preds = fc?.predictions ?? [];
    return {
      backgroundColor: "transparent",
      tooltip: {
        trigger: "axis",
        backgroundColor: tooltipBg,
        borderColor: splitColor,
        textStyle: { color: tooltipText, fontSize: 12 },
      },
      legend: { top: 0, textStyle: { color: axisColor, fontSize: 12 } },
      grid: { left: 68, right: 48, top: 44, bottom: 32 },
      xAxis: {
        type: "category",
        data: preds.map((p) => p.day.slice(5)),
        axisLabel: { color: axisColor, fontFamily: "JetBrains Mono Variable, JetBrains Mono, monospace", fontSize: 11 },
        axisLine: { lineStyle: { color: splitColor } },
      },
      yAxis: [
        {
          type: "value",
          name: "Doanh thu dự kiến",
          nameTextStyle: { color: axisColor, fontSize: 11 },
          axisLabel: {
            color: axisColor,
            fontFamily: "JetBrains Mono Variable, JetBrains Mono, monospace",
            formatter: (v: number) => `${(v / 1_000_000).toFixed(1)}M`,
          },
          splitLine: { lineStyle: { color: splitColor } },
        },
        {
          type: "value",
          name: "Phiên chơi",
          nameTextStyle: { color: axisColor, fontSize: 11 },
          axisLabel: { color: axisColor, fontFamily: "JetBrains Mono Variable, JetBrains Mono, monospace" },
          splitLine: { show: false },
        },
      ],
      series: [
        {
          name: "Doanh thu dự báo (VND)",
          type: "line",
          smooth: true,
          lineStyle: { width: 3, color: "#a855f7" },
          itemStyle: { color: "#a855f7" },
          areaStyle: {
            color: {
              type: "linear",
              x: 0,
              y: 0,
              x2: 0,
              y2: 1,
              colorStops: [
                { offset: 0, color: "rgba(168,85,247,0.32)" },
                { offset: 1, color: "rgba(168,85,247,0.02)" },
              ],
            },
          },
          data: preds.map((p) => Math.round(p.predicted_revenue)),
        },
        {
          name: "Số phiên dự kiến",
          type: "bar",
          yAxisIndex: 1,
          barMaxWidth: 20,
          itemStyle: { color: "rgba(34,211,238,0.55)", borderRadius: [4, 4, 0, 0] },
          data: preds.map((p) => p.predicted_sessions),
        },
      ],
    };
  }, [fc?.predictions, axisColor, splitColor, tooltipBg, tooltipText]);

  // 5. Room-Type Forecast Donut
  const roomDonutOption = useMemo<EChartsOption>(() => {
    const palette: Record<string, string> = {
      STANDARD: "#64748b",
      VIP: "#06b6d4",
      COUPLE: "#ec4899",
      SUPER_VIP: "#f59e0b",
    };
    return {
      backgroundColor: "transparent",
      tooltip: {
        trigger: "item",
        backgroundColor: tooltipBg,
        borderColor: splitColor,
        textStyle: { color: tooltipText, fontSize: 12 },
      },
      legend: { bottom: 0, textStyle: { color: axisColor, fontSize: 11 } },
      series: [
        {
          type: "pie",
          radius: ["48%", "74%"],
          center: ["50%", "44%"],
          label: { show: false },
          data: (fc?.room_types ?? []).map((r) => ({
            name: ROOM_META[r.room_type]?.label ?? r.room_type,
            value: Math.round(r.revenue),
            itemStyle: { color: palette[r.room_type] ?? "#38bdf8" },
          })),
        },
      ],
    };
  }, [fc?.room_types, axisColor, splitColor, tooltipBg, tooltipText]);

  return (
    <div className="space-y-6">
      {/* Header + Mode tabs */}
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <div className="flex items-center gap-2 text-sm font-medium text-cyan-600 dark:text-cyan-400">
            <BarChart3 className="h-4 w-4" />
            <span>Phân tích tài chính &amp; Dự báo ML (Apache ECharts)</span>
          </div>
          <h1 className="mt-1 text-3xl font-bold tracking-tight text-fg">
            Doanh thu &amp; Dự báo vận hành
          </h1>
          <p className="mt-1.5 text-sm text-fg-muted">
            Tổng hợp doanh thu tiền giờ máy + POS F&amp;B, so sánh kỳ trước, giờ cao điểm và dự báo
            nhu cầu phòng máy bằng Machine Learning.
          </p>
        </div>

        <div className="inline-flex rounded-xl border border-border bg-surface p-1">
          <button
            type="button"
            onClick={() => setTab("revenue")}
            className={cn(
              "inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition cursor-pointer",
              tab === "revenue"
                ? "bg-surface-elevated text-fg shadow-xs"
                : "text-fg-muted hover:text-fg",
            )}
          >
            <TrendingUp className="h-4 w-4 text-cyan-500" />
            Doanh thu thực tế
          </button>
          <button
            type="button"
            onClick={() => setTab("forecast")}
            className={cn(
              "inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition cursor-pointer",
              tab === "forecast"
                ? "bg-surface-elevated text-fg shadow-xs"
                : "text-fg-muted hover:text-fg",
            )}
          >
            <BrainCircuit className="h-4 w-4 text-fuchsia-400" />
            Dự báo ML (7/30 ngày)
          </button>
        </div>
      </div>

      {tab === "revenue" ? (
        <>
          {/* Date filter bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-surface/85 p-4">
            <div className="flex items-center gap-2">
              {([7, 30, 90] as const).map((days) => (
                <button
                  key={days}
                  type="button"
                  onClick={() => applyPreset(days)}
                  className={cn(
                    "rounded-xl px-3.5 py-2 text-sm font-medium transition cursor-pointer",
                    preset === days
                      ? "bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 ring-1 ring-cyan-500/30"
                      : "text-fg-muted hover:bg-surface-elevated hover:text-fg",
                  )}
                >
                  {days} ngày
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <CalendarDays className="h-4 w-4 text-fg-subtle" />
              <input
                type="date"
                value={dateFrom}
                onChange={(e) => {
                  setPreset("custom");
                  setDateFrom(e.target.value);
                }}
                className="h-9 rounded-xl border border-border bg-surface-elevated px-3 font-mono text-xs text-fg focus:border-cyan-500 focus:outline-none"
              />
              <span className="text-xs text-fg-subtle">→</span>
              <input
                type="date"
                value={dateTo}
                onChange={(e) => {
                  setPreset("custom");
                  setDateTo(e.target.value);
                }}
                className="h-9 rounded-xl border border-border bg-surface-elevated px-3 font-mono text-xs text-fg focus:border-cyan-500 focus:outline-none"
              />
              <Button
                variant="secondary"
                size="sm"
                disabled={revDays.length === 0}
                onClick={() => {
                  downloadExcelCsv(
                    `cyberhub-doanh-thu-${dateFrom}-den-${dateTo}.csv`,
                    [
                      "Ngày",
                      "Tiền giờ máy (VND)",
                      "Doanh thu POS F&B (VND)",
                      "Tổng doanh thu (VND)",
                      "Số hóa đơn",
                    ],
                    [
                      ...revDays.map((d) => [
                        d.date,
                        d.machine_revenue,
                        d.menu_revenue,
                        d.revenue,
                        d.invoice_count,
                      ]),
                      [
                        "TỔNG CỘNG",
                        rev?.machine_revenue ?? 0,
                        rev?.menu_revenue ?? 0,
                        rev?.total_revenue ?? 0,
                        rev?.total_invoices ?? 0,
                      ],
                    ],
                  );
                  toast.success(`Đã xuất báo cáo doanh thu ${revDays.length} ngày (CSV chuẩn Excel)`);
                }}
              >
                <Download className="h-4 w-4 text-cyan-500" />
                Xuất Excel CSV
              </Button>
            </div>
          </div>

          {revenueQuery.isLoading ? (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-4">
              {Array.from({ length: 4 }).map((_, i) => (
                <Skeleton key={i} className="h-28 rounded-2xl" />
              ))}
            </div>
          ) : (
            <>
              {/* 4 KPI cards */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <div className="rounded-2xl border border-border bg-surface p-5">
                  <div className="flex items-center justify-between text-xs text-fg-muted">
                    <span>Tổng doanh thu kỳ</span>
                    <TrendingUp className="h-4 w-4 text-emerald-500" />
                  </div>
                  <div className="mt-2 font-mono text-2xl font-bold text-fg tabular-nums">
                    {formatVnd(rev?.total_revenue ?? 0)}
                  </div>
                  <div className="mt-1.5 flex items-center gap-1.5 text-xs">
                    {rev?.change_percent !== null && rev?.change_percent !== undefined ? (
                      <span
                        className={cn(
                          "inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 font-mono font-semibold",
                          rev.change_percent >= 0
                            ? "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400"
                            : "bg-rose-500/12 text-rose-500",
                        )}
                      >
                        {rev.change_percent >= 0 ? (
                          <ArrowUpRight className="h-3.5 w-3.5" />
                        ) : (
                          <ArrowDownRight className="h-3.5 w-3.5" />
                        )}
                        {Math.abs(rev.change_percent)}%
                      </span>
                    ) : null}
                    <span className="text-fg-subtle">
                      Kỳ trước: {formatVnd(rev?.previous_total_revenue ?? 0)}
                    </span>
                  </div>
                </div>

                <div className="rounded-2xl border border-border bg-surface p-5">
                  <div className="flex items-center justify-between text-xs text-fg-muted">
                    <span>Doanh thu giờ máy</span>
                    <Monitor className="h-4 w-4 text-cyan-500" />
                  </div>
                  <div className="mt-2 font-mono text-2xl font-bold text-cyan-600 dark:text-cyan-300 tabular-nums">
                    {formatVnd(rev?.machine_revenue ?? 0)}
                  </div>
                  <div className="mt-1.5 text-xs text-fg-subtle">
                    {rev?.total_invoices ?? 0} hóa đơn PAID
                  </div>
                </div>

                <div className="rounded-2xl border border-border bg-surface p-5">
                  <div className="flex items-center justify-between text-xs text-fg-muted">
                    <span>Doanh thu POS F&amp;B</span>
                    <UtensilsCrossed className="h-4 w-4 text-amber-500" />
                  </div>
                  <div className="mt-2 font-mono text-2xl font-bold text-amber-600 dark:text-amber-300 tabular-nums">
                    {formatVnd(rev?.menu_revenue ?? 0)}
                  </div>
                  <div className="mt-1.5 text-xs text-fg-subtle">
                    {rev?.menu_order_count ?? 0} đơn món đã thu
                  </div>
                </div>

                <div className="rounded-2xl border border-border bg-surface p-5">
                  <div className="flex items-center justify-between text-xs text-fg-muted">
                    <span>Trung bình / hóa đơn giờ</span>
                    <Receipt className="h-4 w-4 text-indigo-400" />
                  </div>
                  <div className="mt-2 font-mono text-2xl font-bold text-fg tabular-nums">
                    {formatVnd(avgPerInvoice)}
                  </div>
                  <div className="mt-1.5 font-mono text-xs text-fg-subtle">
                    {rev?.date_from} → {rev?.date_to}
                  </div>
                </div>
              </div>

              {/* Main ECharts Revenue Chart */}
              <div className="rounded-2xl border border-border bg-surface p-6">
                <div className="mb-3 flex items-center justify-between">
                  <div>
                    <h2 className="text-base font-bold text-fg">
                      Biểu đồ doanh thu &amp; số hóa đơn theo ngày
                    </h2>
                    <p className="text-xs text-fg-muted">
                      Kéo thanh trượt phía dưới hoặc cuộn chuột để zoom khoảng ngày chi tiết.
                    </p>
                  </div>
                  <span className="font-mono text-xs text-fg-subtle">
                    {revDays.length} ngày có dữ liệu
                  </span>
                </div>
                {revDays.length === 0 ? (
                  <div className="py-16 text-center text-sm text-fg-muted">
                    Chưa phát sinh doanh thu trong khoảng ngày này.
                  </div>
                ) : (
                  <EChart option={mainRevenueOption} className="h-80" />
                )}
              </div>

              {/* Peak Hours & Top Machines */}
              <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
                <div className="rounded-2xl border border-border bg-surface p-6">
                  <h3 className="mb-1 text-base font-bold text-fg">Phân bổ doanh thu theo khung giờ</h3>
                  <p className="mb-4 text-xs text-fg-muted">
                    Nhận diện khung giờ vàng để bố trí ca trực và khuyến mãi giờ thấp điểm.
                  </p>
                  <EChart option={peakHoursOption} className="h-64" />
                </div>

                <div className="rounded-2xl border border-border bg-surface p-6">
                  <h3 className="mb-1 text-base font-bold text-fg">Top máy mang lại doanh thu cao nhất</h3>
                  <p className="mb-4 text-xs text-fg-muted">
                    Xếp hạng hiệu suất từng trạm máy trong kỳ đã chọn.
                  </p>
                  {(rev?.top_machines ?? []).length === 0 ? (
                    <div className="py-20 text-center text-sm text-fg-muted">
                      Chọn kỳ chuẩn 7 / 30 / 90 ngày để xem bảng xếp hạng máy.
                    </div>
                  ) : (
                    <EChart option={topMachinesOption} className="h-64" />
                  )}
                </div>
              </div>
            </>
          )}
        </>
      ) : (
        /* ML Forecasting Dashboard */
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-surface/85 p-4">
            <div className="flex items-center gap-2">
              {([7, 30] as const).map((h) => (
                <button
                  key={h}
                  type="button"
                  onClick={() => setHorizon(h)}
                  className={cn(
                    "rounded-xl px-4 py-2 text-sm font-semibold transition cursor-pointer",
                    horizon === h
                      ? "bg-fuchsia-500/15 text-fuchsia-600 dark:text-fuchsia-300 ring-1 ring-fuchsia-500/35"
                      : "text-fg-muted hover:bg-surface-elevated hover:text-fg",
                  )}
                >
                  Dự báo {h} ngày tới
                </button>
              ))}
            </div>
            {fc && (
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 font-mono font-semibold",
                    fc.is_simulated
                      ? "border-amber-500/35 bg-amber-500/10 text-amber-600 dark:text-amber-300"
                      : "border-emerald-500/35 bg-emerald-500/10 text-emerald-600 dark:text-emerald-300",
                  )}
                >
                  <Cpu className="h-3.5 w-3.5" />
                  {fc.is_simulated ? "DEMO SEASONAL BASELINE" : "TRAINED ML ARTIFACT"}
                </span>
                <span className="font-mono text-fg-subtle">
                  {fc.forecast_from} → {fc.forecast_to}
                </span>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={(fc.predictions?.length ?? 0) === 0}
                  onClick={() => {
                    downloadExcelCsv(
                      `cyberhub-du-bao-ml-${fc.horizon_days}ngay.csv`,
                      ["Ngày dự báo", "Doanh thu dự báo (VND)", "Số phiên dự kiến"],
                      (fc.predictions ?? []).map((p) => [
                        p.day,
                        Math.round(p.predicted_revenue),
                        p.predicted_sessions,
                      ]),
                    );
                    toast.success(`Đã xuất bảng dự báo ML ${fc.horizon_days} ngày (CSV chuẩn Excel)`);
                  }}
                >
                  <Download className="h-3.5 w-3.5 text-fuchsia-400" />
                  Xuất CSV
                </Button>
              </div>
            )}
          </div>

          {forecastQuery.isLoading || !fc ? (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-4">
              {Array.from({ length: 4 }).map((_, i) => (
                <Skeleton key={i} className="h-28 rounded-2xl" />
              ))}
            </div>
          ) : (
            <>
              {/* Forecast KPI cards */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <div className="rounded-2xl border border-border bg-surface p-5">
                  <div className="flex items-center justify-between text-xs text-fg-muted">
                    <span>Dự kiến doanh thu ({fc.horizon_days} ngày)</span>
                    <Sparkles className="h-4 w-4 text-fuchsia-400" />
                  </div>
                  <div className="mt-2 font-mono text-2xl font-bold text-fg tabular-nums">
                    {formatVnd(fc.summary.total_revenue)}
                  </div>
                  <div className="mt-1 text-xs text-fg-subtle">
                    TB/ngày: {formatVnd(fc.summary.average_daily_revenue)}
                  </div>
                </div>

                <div className="rounded-2xl border border-border bg-surface p-5">
                  <div className="flex items-center justify-between text-xs text-fg-muted">
                    <span>Dự kiến lượt khách &amp; phiên</span>
                    <Users className="h-4 w-4 text-cyan-500" />
                  </div>
                  <div className="mt-2 font-mono text-2xl font-bold text-fg tabular-nums">
                    {fc.summary.total_customers.toLocaleString("vi-VN")} khách
                  </div>
                  <div className="mt-1 text-xs text-fg-subtle">
                    {fc.summary.total_sessions.toLocaleString("vi-VN")} phiên (TB{" "}
                    {fc.summary.average_daily_sessions}/ngày)
                  </div>
                </div>

                <div className="rounded-2xl border border-border bg-surface p-5">
                  <div className="flex items-center justify-between text-xs text-fg-muted">
                    <span>Ngày cao điểm dự kiến</span>
                    <TrendingUp className="h-4 w-4 text-amber-500" />
                  </div>
                  <div className="mt-2 font-mono text-2xl font-bold text-amber-600 dark:text-amber-300 tabular-nums">
                    {fc.summary.peak_revenue_day}
                  </div>
                  <div className="mt-1 font-mono text-xs text-fg-subtle tabular-nums">
                    Đỉnh {formatVnd(fc.summary.peak_revenue)} ({fc.summary.peak_customer_count} khách)
                  </div>
                </div>

                <div className="rounded-2xl border border-border bg-surface p-5">
                  <div className="flex items-center justify-between text-xs text-fg-muted">
                    <span>Đề xuất nguồn lực vận hành</span>
                    <BrainCircuit className="h-4 w-4 text-emerald-500" />
                  </div>
                  <div className="mt-2 font-mono text-2xl font-bold text-emerald-600 dark:text-emerald-400">
                    +{fc.planning.suggested_extra_staff} nhân sự ca đỉnh
                  </div>
                  <div className="mt-1 text-xs text-fg-subtle">
                    Dự trù ~{fc.planning.estimated_drinks} đồ uống • {fc.planning.estimated_meals}{" "}
                    món ăn
                  </div>
                </div>
              </div>

              {/* Forecast Line/Bar + Room Type Donut */}
              <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
                <div className="rounded-2xl border border-border bg-surface p-6 xl:col-span-8">
                  <div className="mb-3 flex items-center justify-between">
                    <div>
                      <h2 className="text-base font-bold text-fg">
                        Đường cong dự báo doanh thu &amp; số phiên
                      </h2>
                      <p className="text-xs text-fg-muted">
                        Mô hình: {String(fc.selected_models?.revenue ?? "Ensemble Regressor")}
                      </p>
                    </div>
                    <span className="rounded-lg bg-surface-elevated px-2.5 py-1 font-mono text-xs text-fg-muted">
                      Mục tiêu (+5%): {formatVnd(fc.planning.revenue_target)}
                    </span>
                  </div>
                  <EChart option={forecastSeriesOption} className="h-80" />
                </div>

                <div className="rounded-2xl border border-border bg-surface p-6 xl:col-span-4">
                  <h2 className="mb-1 text-base font-bold text-fg">Tỷ trọng dự báo theo khu phòng</h2>
                  <p className="mb-3 text-xs text-fg-muted">
                    Khu trọng tâm:{" "}
                    <strong className="text-fg">
                      {ROOM_META[fc.planning.room_focus]?.label ?? fc.planning.room_focus}
                    </strong>
                  </p>
                  <EChart option={roomDonutOption} className="h-60" />
                  <div className="mt-3 space-y-2 border-t border-border pt-3 text-xs">
                    {fc.room_types.map((rt) => (
                      <div key={rt.room_type} className="flex items-center justify-between">
                        <span className="font-medium text-fg">
                          {ROOM_META[rt.room_type]?.label ?? rt.room_type}
                        </span>
                        <span className="font-mono text-fg-muted tabular-nums">
                          {rt.sessions} phiên •{" "}
                          <strong className="text-fg">{formatVnd(rt.revenue)}</strong>
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
