import { Component, ErrorInfo, ReactNode } from "react";

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, message: "" };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error?.message || "Unexpected UI error" };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Wav UI crash caught:", error, info);
  }

  render() {
    if (!this.state.hasError) return this.props.children;
    return (
      <div className="flex h-screen w-screen flex-col items-center justify-center bg-[#090a0e] p-6 text-center text-white">
        <div className="max-w-md space-y-3 rounded-3xl border border-white/15 bg-white/[0.05] p-8 backdrop-blur-xl">
          <h1 className="text-xl font-bold tracking-tight">Wav hit a snag</h1>
          <p className="text-xs text-white/60">{this.state.message}</p>
          <button
            onClick={() => window.location.reload()}
            className="mt-2 rounded-full bg-white px-5 py-2 text-xs font-semibold text-black hover:bg-white/90"
          >
            Reload Wav
          </button>
        </div>
      </div>
    );
  }
}
