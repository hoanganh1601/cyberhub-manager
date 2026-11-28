import { useQuery } from "@tanstack/react-query";
import { BarChart3, Receipt, TrendingUp } from "lucide-react";
import { Skeleton } from "@/components/ui";
import { api } from "@/lib/api";
import { formatVnd } from "@/lib/utils";

export function RevenuePage() {
  const revenueQuery = useQuery({
    queryKey: ["revenue"],
    queryFn: () => api.revenue.daily(),
  });

  const data = revenueQuery.data;
  const days = data?.days ?? [];
  const maxRevenue = Math.max(1, ...days.map((d) => d.revenue));
  const avgPerInvoice =
    data && data.total_invoices > 0 ? Math.round(data.total_revenue / data.total_invoices) : 0;

  return (
    <div className="space-y-6">
      <div>
        <div className="flex items-center gap-2 text-xs font-medium text-cyan-600 dark:text-cyan-400">
          <BarChart3 className="h-3.5 w-3.5" />
          <span>Phân tích tài chính</span>
        </div>
        <h1 className="mt-1 text-2xl font-bold tracking-tight text-fg">
          Báo cáo doanh thu 30 ngày
        </h1>
        <p className="mt-1 text-xs text-fg-muted">
          Tổng hợp doanh thu thực thu từ các hóa đơn PAID tại cơ sở đang chọn.
        </p>
      </div>

      {revenueQuery.isLoading ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <Skeleton className="h-28 rounded-2xl" />
          <Skeleton className="h-28 rounded-2xl" />
          <Skeleton className="h-28 rounded-2xl" />
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <div className="rounded-2xl border border-border bg-surface p-5">
              <div className="flex items-center justify-between text-xs text-fg-muted">
                <span>Tổng doanh thu kỳ</span>
                <TrendingUp className="h-4 w-4 text-emerald-500" />
              </div>
              <div className="mt-2 font-mono text-2xl font-bold text-fg tabular-nums">
                {formatVnd(data?.total_revenue ?? 0)}
              </div>
              <div className="mt-1 font-mono text-[11px] text-fg-subtle">
                {data?.date_from} → {data?.date_to}
              </div>
            </div>

            <div className="rounded-2xl border border-border bg-surface p-5">
              <div className="flex items-center justify-between text-xs text-fg-muted">
                <span>Tổng số hóa đơn PAID</span>
                <Receipt className="h-4 w-4 text-cyan-500" />
              </div>
              <div className="mt-2 font-mono text-2xl font-bold text-fg tabular-nums">
                {data?.total_invoices ?? 0}
              </div>
              <div className="mt-1 text-[11px] text-fg-subtle">Hóa đơn hợp lệ trong kỳ</div>
            </div>

            <div className="rounded-2xl border border-border bg-surface p-5">
              <div className="flex items-center justify-between text-xs text-fg-muted">
                <span>Giá trị trung bình / hóa đơn</span>
                <BarChart3 className="h-4 w-4 text-indigo-500" />
              </div>
              <div className="mt-2 font-mono text-2xl font-bold text-fg tabular-nums">
                {formatVnd(avgPerInvoice)}
              </div>
              <div className="mt-1 text-[11px] text-fg-subtle">AOV trên mỗi phiên hoàn tất</div>
            </div>
          </div>

          {/* Interactive Bar Chart */}
          <div className="rounded-2xl border border-border bg-surface p-6">
            <div className="mb-6 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-fg">Biểu đồ doanh thu theo ngày</h2>
              <span className="font-mono text-xs text-fg-subtle">{days.length} ngày có dữ liệu</span>
            </div>
            {days.length === 0 ? (
              <div className="py-12 text-center text-sm text-fg-muted">
                Chưa phát sinh doanh thu trong khoảng thời gian này.
              </div>
            ) : (
              <div className="flex h-56 items-end gap-2 overflow-x-auto pb-2">
                {days.map((d) => {
                  const pct = Math.max(8, Math.round((d.revenue / maxRevenue) * 100));
                  return (
                    <div
                      key={d.date}
                      className="group flex min-w-[44px] flex-1 flex-col items-center gap-2"
                    >
                      <div className="font-mono text-[10px] font-medium text-fg-muted opacity-0 transition group-hover:opacity-100 tabular-nums">
                        {Math.round(d.revenue / 1000)}k
                      </div>
                      <div className="flex h-40 w-full items-end justify-center">
                        <div
                          title={`${d.date}: ${formatVnd(d.revenue)} (${d.invoice_count} hóa đơn)`}
                          style={{ height: `${pct}%` }}
                          className="w-full max-w-[36px] rounded-t-lg bg-gradient-to-t from-sky-600 to-cyan-400 opacity-85 transition-all group-hover:opacity-100"
                        />
                      </div>
                      <span className="font-mono text-[10px] text-fg-subtle tabular-nums">
                        {d.date.slice(5)}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
