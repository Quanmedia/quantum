import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter, HashRouter } from "react-router-dom";
import App from "./App";
import "./styles/index.css";
import { routerBasename } from "./appBase";

// PWA service worker (autoUpdate). Wrapped in dynamic import so unit
// tests in jsdom don't try to load the virtual module.
if (typeof window !== "undefined" && "serviceWorker" in navigator) {
  import("virtual:pwa-register")
    .then(({ registerSW }) => registerSW({ immediate: true }))
    .catch(() => {
      /* offline / dev fallback */
    });
}

// Wybór routera:
//  - file:// (self-replicated HTML) → HashRouter: pathname to ścieżka pliku
//    w systemie, BrowserRouter nie dopasuje żadnej trasy;
//  - build z bazą względną ("./": Docker, portable, IPFS, tar.gz) →
//    HashRouter: assety są ładowane względnie, więc odświeżenie na
//    /chat/xyz ładowało /chat/assets/*.js (= index.html z fallbacku) i
//    strona była pusta. Trasa w #/... zawsze ładuje korzeń aplikacji;
//  - baza absolutna (GitHub Pages "/quantum/") → BrowserRouter jak dotąd.
const isFileProtocol =
  typeof window !== "undefined" && window.location.protocol === "file:";
const relativeBase = !import.meta.env.BASE_URL.startsWith("/");
const useHashRouter = isFileProtocol || relativeBase;

const Router = useHashRouter ? HashRouter : BrowserRouter;
const basename = useHashRouter ? "" : routerBasename();

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <Router basename={basename}>
      <App />
    </Router>
  </React.StrictMode>,
);
