import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter, HashRouter } from "react-router-dom";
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

// Standalone / file:// detection. Self-replicated HTML opened via
// double-click uses file:// where BrowserRouter can't match routes
// (the pathname is the OS file path, not an app route). HashRouter
// puts the route in the URL fragment (#/) which works everywhere.
const isFileProtocol =
  typeof window !== "undefined" && window.location.protocol === "file:";

const Router = isFileProtocol ? HashRouter : BrowserRouter;
const basename = isFileProtocol
  ? ""
  : import.meta.env.BASE_URL.replace(/\/$/, "");

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <Router basename={basename}>
      <App />
    </Router>
  </React.StrictMode>,
);
