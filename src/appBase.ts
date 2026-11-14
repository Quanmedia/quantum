/**
 * Absolutna ścieżka korzenia aplikacji (zawsze z "/" na końcu).
 *
 * Przy buildzie z bazą względną ("./" — domyślny `npm run build`, Docker,
 * portable, IPFS, tar.gz) `import.meta.env.BASE_URL` to "./", co dawało
 * `<BrowserRouter basename=".">` — react-router nie dopasowywał wtedy
 * ŻADNEGO adresu i renderował pustą stronę. Linki do skrawków budowane jako
 * `origin + "./"` też były zepsute ("http://host./#z=...").
 *
 * Dla bazy względnej liczymy korzeń z adresu, z którego załadował się
 * bundle: główny chunk leży w `<korzeń>/assets/`, więc korzeń to "../".
 */
export function appRootPath(): string {
  const base = import.meta.env.BASE_URL || "/";
  if (base.startsWith("/")) return base.endsWith("/") ? base : base + "/";
  try {
    // zmienna zamiast literału: Vite przepisuje `new URL("lit", import.meta.url)`
    const up = "../";
    const u = new URL(up, import.meta.url);
    if (u.protocol === "http:" || u.protocol === "https:") return u.pathname;
  } catch {
    /* fallback poniżej */
  }
  return "/";
}

export function routerBasename(): string {
  return appRootPath().replace(/\/$/, "");
}
