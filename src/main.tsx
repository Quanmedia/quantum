import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import App from "./App";
import "./styles/index.css";

// PWA service worker (autoUpdate). Wrapped in dynamic import so unit
// tests in jsdom don't try to load the virtual module.
if (typeof window !== "undefined" && "serviceWorker" in navigator) {
  import("virtual:pwa-register")
    .then(({ registerSW }) => registerSW({ immediate: true }))
    .catch(() => {
      /* offline / dev fallback */
    });
}

// Vite injects the base URL at build time. Strip the trailing slash so
// react-router treats "/quantum" the same as "/quantum/".
const basename = import.meta.env.BASE_URL.replace(/\/$/, "");

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <BrowserRouter basename={basename}>
      <App />
    </BrowserRouter>
  </React.StrictMode>,
);
