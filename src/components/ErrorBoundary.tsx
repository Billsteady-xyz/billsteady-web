import { Component, type ReactNode } from "react";

/**
 * Without this, any render error - or a screen chunk that fails to download
 * on a weak connection, or that a new release has replaced - leaves a blank
 * page.
 */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div role="alert" className="flex flex-1 flex-col items-center justify-center gap-4 px-6 py-16 text-center">
        <h2 className="text-xl font-bold text-stone-900">This page didn't load</h2>
        <p className="max-w-xs text-sm text-stone-600">
          Check your internet, then reload. If you already approved a payment, don't pay again: it will show up here
          after you reload.
        </p>
        <button type="button" onClick={() => window.location.reload()} className="btn-primary px-6">
          Reload
        </button>
      </div>
    );
  }
}
