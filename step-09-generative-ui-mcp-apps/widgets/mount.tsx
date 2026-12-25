import { createRoot } from "react-dom/client";
import type { ReactNode } from "react";
import "./widget.css";

export function mount(widget: ReactNode) {
  const container = document.getElementById("root");
  if (!container) throw new Error("Missing widget mount point");
  createRoot(container).render(widget);
}
