import { useEffect, useRef } from "react";
import * as echarts from "echarts/core";
import { BarChart, LineChart, PieChart } from "echarts/charts";
import {
  DataZoomComponent,
  GridComponent,
  LegendComponent,
  TooltipComponent,
} from "echarts/components";
import { CanvasRenderer } from "echarts/renderers";
import type { EChartsCoreOption } from "echarts/core";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { cn } from "@/lib/utils";

echarts.use([
  BarChart,
  LineChart,
  PieChart,
  GridComponent,
  TooltipComponent,
  LegendComponent,
  DataZoomComponent,
  CanvasRenderer,
]);

interface EChartProps {
  option: EChartsCoreOption;
  className?: string;
}

function EChartCanvas({ option, className }: EChartProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const instanceRef = useRef<echarts.ECharts | null>(null);
  const latestOptionRef = useRef<EChartsCoreOption>(option);

  const buildOption = (raw: EChartsCoreOption): EChartsCoreOption => ({
    ...raw,
    textStyle: {
      fontFamily: '"Inter Variable", "Inter", system-ui, sans-serif',
      ...(typeof raw.textStyle === "object" && raw.textStyle !== null ? raw.textStyle : {}),
    },
  });

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    let disposed = false;
    const chart = echarts.init(el, undefined, { renderer: "canvas" });
    instanceRef.current = chart;

    const ro = new ResizeObserver(() => {
      chart.resize();
    });
    ro.observe(el);

    if (typeof document !== "undefined" && "fonts" in document) {
      void document.fonts.ready.then(() => {
        if (!disposed && instanceRef.current) {
          instanceRef.current.setOption(buildOption(latestOptionRef.current), {
            notMerge: true,
            lazyUpdate: true,
          });
        }
      });
    }

    return () => {
      disposed = true;
      ro.disconnect();
      chart.dispose();
      instanceRef.current = null;
    };
  }, []);

  useEffect(() => {
    latestOptionRef.current = option;
    if (!instanceRef.current) return;
    instanceRef.current.setOption(buildOption(option), { notMerge: true, lazyUpdate: true });
  }, [option]);

  return <div ref={containerRef} className={cn("h-72 w-full", className)} />;
}

export function EChart(props: EChartProps) {
  return (
    <ErrorBoundary
      compact
      title="Không thể hiển thị biểu đồ"
      description="Biểu đồ gặp dữ liệu bất thường. Nhấn Thử lại để dựng lại biểu đồ."
    >
      <EChartCanvas {...props} />
    </ErrorBoundary>
  );
}
