import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.js";
import { applyTextSize, loadTextSize } from "./features/text-size/textSize.js";
import "./styles.css";
import "./features/network-log/networkLog.css";

// Apply the saved text size before the first paint so the UI does not flash at 100%.
applyTextSize(loadTextSize());

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
