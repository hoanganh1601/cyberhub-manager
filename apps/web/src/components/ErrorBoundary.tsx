import { Component, type ErrorInfo, type ReactNode } from "react";
import { AlertTriangle, RefreshCw } from "lucide-react";

interface ErrorBoundaryProps {
  children: ReactNode;
  /** Changing this key (e.g. `location.pathname`) automatically clears the error state. */
  resetKey?: string | number | null;
  /** Compact inline card for widgets, charts, or modals instead of a full-section panel. */
  compact?: boolean;
  title?: string;
  description?: string;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {
    hasError: false,
    errorMessage: "",
  };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || "Lỗi hiển thị không xác định.",
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    // Log structured details for diagnostics without crashing the surrounding app shell.
    console.error("[CyberHub ErrorBoundary]", error, info.componentStack);
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps) {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false, errorMessage: "" });
    }
  }

  private handleRetry = () => {
    this.setState({ hasError: false, errorMessage: "" });
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const title = this.props.title ?? "Đã xảy ra sự cố khi hiển thị mục này";
    const description =
      this.props.description ??
      "Phần còn lại của hệ thống vẫn hoạt động bình thường. Bạn có thể thử tải lại mục này hoặc chuyển sang trang khác.";

    if (this.props.compact) {
      return (
        <div
          role="alert"
          className="flex flex-col items-center justify-center gap-2.5 rounded-2xl border border-rose-500/30 bg-rose-500/[0.06] p-5 text-center"
        >
          <AlertTriangle className="h-6 w-6 text-rose-500" />
          <div className="text-sm font-semibold text-fg">{title}</div>
          {this.state.errorMessage && (
            <div className="max-w-md truncate font-mono text-xs text-fg-muted">
              {this.state.errorMessage}
            </div>
          )}
          <button
            type="button"
            onClick={this.handleRetry}
            className="inline-flex items-center gap-1.5 rounded-xl border border-border-strong bg-surface px-3.5 py-1.5 text-xs font-semibold text-fg transition hover:bg-surface-elevated cursor-pointer"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Thử lại
          </button>
        </div>
      );
    }

    return (
      <div
        role="alert"
        className="mx-auto my-8 flex max-w-lg flex-col items-center rounded-2xl border border-rose-500/30 bg-surface p-8 text-center shadow-lg"
      >
        <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-rose-500/12 text-rose-500 ring-1 ring-rose-500/25">
          <AlertTriangle className="h-6 w-6" />
        </div>
        <h2 className="mt-4 text-xl font-bold text-fg">{title}</h2>
        <p className="mt-2 text-sm leading-relaxed text-fg-muted">{description}</p>
        {this.state.errorMessage && (
          <div className="mt-4 w-full overflow-x-auto rounded-xl border border-border bg-surface-elevated px-3.5 py-2.5 font-mono text-xs text-fg-subtle">
            {this.state.errorMessage}
          </div>
        )}
        <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
          <button
            type="button"
            onClick={this.handleRetry}
            className="inline-flex items-center gap-2 rounded-xl bg-cyan-500 px-4 py-2 text-sm font-semibold text-slate-950 transition hover:bg-cyan-400 cursor-pointer"
          >
            <RefreshCw className="h-4 w-4" />
            Thử lại
          </button>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="inline-flex items-center gap-2 rounded-xl border border-border-strong bg-surface-elevated px-4 py-2 text-sm font-semibold text-fg transition hover:bg-surface cursor-pointer"
          >
            Tải lại trang
          </button>
        </div>
      </div>
    );
  }
}
