import { ErrorBoundary } from "./components/ErrorBoundary";
import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { DynamicPill } from "./components/DynamicPill";
import "./App.css";

const isPillWindow =
  new URLSearchParams(window.location.search).get("window") === "pill";

if (isPillWindow) {
  document.documentElement.classList.add("pill-mode");
}

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <ErrorBoundary>{isPillWindow ? <DynamicPill /> : <App />}</ErrorBoundary>
  </React.StrictMode>
);
