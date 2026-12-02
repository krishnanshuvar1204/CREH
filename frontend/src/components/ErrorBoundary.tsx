import { Component, type ReactNode } from "react";
import { captureError } from "../lib/errorTracking";

// Last-resort UI when rendering crashes: reports the error and offers a reload instead of a blank page.
export default class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown, info: { componentStack?: string | null }) {
    captureError(error, { componentStack: info.componentStack });
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="grid min-h-screen place-items-center bg-cream px-6 text-center text-ink">
        <div>
          <h1 className="text-3xl font-extrabold">Something went wrong</h1>
          <p className="mt-2 text-slate-600">The error has been reported. Reloading usually fixes it.</p>
          <button
            onClick={() => window.location.assign("/")}
            className="mt-6 rounded-full bg-emerald-600 px-6 py-3 font-bold text-white hover:bg-emerald-700"
          >
            Back to home
          </button>
        </div>
      </div>
    );
  }
}
