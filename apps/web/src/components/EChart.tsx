import { useEffect, useRef } from "react";
import * as echarts from "echarts";
import type { EChartsOption } from "echarts";
import { cn } from "@/lib/utils";

interface EChartProps {
  option: EChartsOption;
  className?: string;
}

export function EChart({ option, className }: EChartProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const instanceRef = useRef<echarts.ECharts | null>(null);
  const latestOptionRef = useRef<EChartsOption>(option);

  const buildOption = (raw: EChartsOption): EChartsOption => ({
    ...raw,
    textStyle: {
      fontFamily: '"Inter Variable", "Inter", system-ui, sans-serif',
      ...(raw.textStyle ?? {}),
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
