import { Component, ErrorInfo, ReactNode } from "react";
import { AlertTriangle, RotateCcw } from "lucide-react";

interface Props {
  children: ReactNode;
  routeKey: string;
}

interface State {
  hasError: boolean;
  message: string;
}

export class StudioErrorBoundary extends Component<Props, State> {
  state: State = {
    hasError: false,
    message: "",
  };

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error?.message || "Terjadi kesalahan saat menampilkan halaman ini.",
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("MotionKu UI error:", error, info);
  }

  componentDidUpdate(prevProps: Props) {
    if (prevProps.routeKey !== this.props.routeKey && this.state.hasError) {
      this.setState({ hasError: false, message: "" });
    }
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="max-w-xl mx-auto my-12 rounded-2xl bg-[#11141B] border border-red-500/30 p-6 space-y-4">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-6 h-6 text-red-400 shrink-0 mt-0.5" />
            <div>
              <h2 className="text-base font-semibold text-zinc-100">
                Tampilan halaman mengalami kendala
              </h2>
              <p className="text-sm text-zinc-300 mt-1">{this.state.message}</p>
              <p className="text-xs text-zinc-400 mt-2">
                Proyek Anda tetap tersimpan otomatis di penyimpanan lokal browser.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => this.setState({ hasError: false, message: "" })}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium focus:outline-none focus:ring-2 focus:ring-blue-400"
          >
            <RotateCcw className="w-4 h-4" />
            Coba muat ulang
          </button>
        </div>
      );
    }

    return this.props.children;
  }
}
