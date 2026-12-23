"use client";

import { Component, type ReactNode } from "react";
import { t } from "@/lib/play/copy";

/** Catches a draw surface that fails to start (no WebGL), so the rest of the table goes on working. */
export class GlBoundary extends Component<{ onFail: (error: unknown) => void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  componentDidCatch(error: unknown): void {
    this.props.onFail(error);
  }

  render(): ReactNode {
    return this.state.failed ? null : this.props.children;
  }
}

/** Where the battlefield would be: why it is not there, and how to bring it back. The bands above and below still work. */
export function GlOff() {
  return (
    <div className="play-gl-off" role="alert">
      <div>
        <p className="play-caps" style={{ color: "var(--w-accent)" }}>
          {t("table.gl.title")}
        </p>
        <p className="text-[14px] leading-snug">{t("table.gl.body")}</p>
        <p className="text-[13px] opacity-60">{t("table.gl.note")}</p>
        <p>
          <button type="button" className="play-act" onClick={() => window.location.reload()}>
            {t("table.gl.retry")}
          </button>
        </p>
      </div>
    </div>
  );
}
