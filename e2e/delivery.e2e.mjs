// E2E: dwie niezależne przeglądarki (osobne IndexedDB) rozmawiają przez
// lokalny relay. Lista relayów zawiera też domyślne publiczne relaye,
// które w tym środowisku są nieosiągalne — jak "martwe" relaye w praktyce.
//
//   npm run build && node e2e/delivery.e2e.mjs
import { chromium } from "playwright";
import { spawn, execFileSync } from "node:child_process";
import { writeFileSync, mkdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { TestRelay } from "../scripts/test-relay.mjs";

const PORT = 4173;
const RELAY_PORT = 7777;
// E2E_PAGES=1 → build:pages (baza "/quantum/", BrowserRouter); domyślnie
// baza względna "./" (Docker/portable/IPFS, HashRouter).
const PAGES = process.env.E2E_PAGES === "1";
const BASE = `http://127.0.0.1:${PORT}${PAGES ? "/quantum/" : "/"}`;
const R = PAGES ? "" : "#/"; // prefiks tras
const OUT = process.env.E2E_OUT || "e2e-out";
mkdirSync(OUT, { recursive: true });

const results = [];
async function step(name, fn) {
  const t0 = Date.now();
  try {
    await fn();
    results.push({ name, ok: true, ms: Date.now() - t0 });
    console.log(`✔ ${name} (${Date.now() - t0} ms)`);
  } catch (err) {
    results.push({ name, ok: false, ms: Date.now() - t0, err: String(err?.message || err) });
    console.log(`✘ ${name}: ${err?.message || err}`);
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitHttp(url, timeoutMs = 20000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    try {
      const r = await fetch(url);
      if (r.ok) return;
    } catch {
      /* not yet */
    }
    await sleep(200);
  }
  throw new Error("server did not start: " + url);
}

const relay = await new TestRelay({ port: RELAY_PORT, maxMessageBytes: 64 * 1024 }).start();
let relayRef = relay;
// bezpośrednio vite.js (nie npx), żeby kill() zabił właściwy proces
const preview = process.env.E2E_PORTABLE
  ? spawn(resolve(process.env.E2E_PORTABLE, "miniserve.exe"),
    ["--port", String(PORT), "--interfaces", "127.0.0.1", "--index", "index.html", "--spa", "."],
    { cwd: process.env.E2E_PORTABLE, stdio: "ignore" })
  : spawn(process.execPath, ["node_modules/vite/bin/vite.js", "preview", "--port", String(PORT), "--strictPort", "--host", "127.0.0.1", "--outDir", process.env.E2E_DIST || "dist"], {
  stdio: "ignore",
  env: { ...process.env, ...(PAGES ? { VITE_BASE_URL: "/quantum/" } : {}) },
});
const cleanup = () => {
  try {
    preview.kill();
  } catch {
    /* noop */
  }
};
process.on("exit", cleanup);
process.on("uncaughtException", (e) => {
  console.error(e);
  cleanup();
  process.exit(1);
});
await waitHttp(BASE);

const gen = JSON.parse(
  execFileSync(process.execPath, ["node_modules/vite-node/vite-node.mjs", "e2e/gen-shards.ts", BASE, `ws://127.0.0.1:${RELAY_PORT}`, "alice", "bob"], {
    encoding: "utf8",
  })
    .trim()
    .split("\n")
    .pop(),
);
const gid = gen.groupId;

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
  args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"],
});
const ctxA = await browser.newContext();
const ctxB = await browser.newContext();

async function open(ctx, url) {
  const page = await ctx.newPage();
  await page.routeWebSocket(/^wss:\/\//, (socket) => socket.close());
  page.on("dialog", (d) => d.accept());
  page.on("pageerror", (e) => console.log("  [pageerror]", e.message));
  await page.goto(url);
  return page;
}

const input = (p) => p.locator('textarea[placeholder="napisz wiadomosc..."]');
async function send(page, text) {
  await input(page).fill(text);
  await input(page).press("Enter");
}
const bubble = (page, text) => page.locator("div.border", { hasText: text }).last();
async function expectText(page, text, timeout = 10000) {
  await page.getByText(text, { exact: true }).first().waitFor({ timeout });
}
async function expectStatus(page, text, mark, timeout = 10000) {
  await bubble(page, text).getByText(mark, { exact: false }).first().waitFor({ timeout });
}

let pageA, pageB;

await step("import skrawków z linku (z potwierdzeniem)", async () => {
  pageA = await open(ctxA, gen.urls.alice);
  await pageA.waitForURL(/\/chat\//, { timeout: 15000 });
  pageB = await open(ctxB, gen.urls.bob);
  await pageB.waitForURL(/\/chat\//, { timeout: 15000 });
  await pageA.getByText("● połączono").waitFor({ timeout: 10000 });
  await pageB.getByText("● połączono").waitFor({ timeout: 10000 });
});

await step("alice → bob, potwierdzenie ✓✓", async () => {
  await send(pageA, "hej bob");
  await expectText(pageB, "hej bob");
  await expectStatus(pageA, "hej bob", "✓✓");
});

await step("bob → alice", async () => {
  await send(pageB, "hej alice");
  await expectText(pageA, "hej alice");
  await expectStatus(pageB, "hej alice", "✓✓");
});

await step("bob zamknął aplikację → wiadomość dochodzi po jego powrocie (na ekranie głównym)", async () => {
  await pageB.close();
  await send(pageA, "gdzie jesteś?");
  await expectStatus(pageA, "gdzie jesteś?", "✓");
  await sleep(1500);
  const delivered = await bubble(pageA, "gdzie jesteś?").getByText("✓✓").count();
  if (delivered) throw new Error("✓✓ przed powrotem boba?!");
  pageB = await open(ctxB, BASE); // ekran główny, NIE czat
  await pageB.getByText("gdzie jesteś?").first().waitFor({ timeout: 15000 }); // podgląd na liście
  await expectStatus(pageA, "gdzie jesteś?", "✓✓", 10000);
  await pageB.goto(`${BASE}${R}chat/${gid}`);
  await expectText(pageB, "gdzie jesteś?");
});

await step("bob traci sieć (offline) → po powrocie dostaje zaległe", async () => {
  await ctxB.setOffline(true);
  await sleep(500);
  await send(pageA, "podczas twojego offline");
  await sleep(2000);
  await ctxB.setOffline(false);
  await expectText(pageB, "podczas twojego offline", 20000);
  await expectStatus(pageA, "podczas twojego offline", "✓✓", 10000);
});

await step("relay pada → '⚠ nie wysłano' → relay wraca → samo się doręcza", async () => {
  await relayRef.stop();
  await send(pageA, "relay leży");
  await bubble(pageA, "relay leży").getByText("nie wysłano").waitFor({ timeout: 15000 });
  await pageA.getByText("brak połączenia").waitFor({ timeout: 5000 });
  relayRef = await new TestRelay({ port: RELAY_PORT, maxMessageBytes: 64 * 1024 }).start();
  await expectText(pageB, "relay leży", 40000);
  await expectStatus(pageA, "relay leży", "✓✓", 15000);
});

await step("plik 120 KB (relay limit 64 KB) → w kawałkach, bez odrzuceń", async () => {
  const before = relayRef.stats.rejected;
  const buf = Buffer.alloc(120 * 1024, 7);
  await pageA.locator('input[type="file"]').setInputFiles({ name: "zdjecie.bin", mimeType: "application/octet-stream", buffer: buf });
  await pageB.getByText("zdjecie.bin").first().waitFor({ timeout: 40000 });
  await expectStatus(pageA, "zdjecie.bin", "✓✓", 15000);
  if (relayRef.stats.rejected !== before) throw new Error(`relay odrzucił ${relayRef.stats.rejected - before} eventów`);
});

await step("przeładowanie bezpośrednio na /chat/... (wyścig init) → dalej odbiera", async () => {
  await pageB.goto(`${BASE}${R}chat/${gid}`);
  await pageB.reload(); // pełne przeładowanie dokumentu na głębokim linku
  await pageB.getByText("● połączono").waitFor({ timeout: 10000 });
  await expectText(pageB, "hej bob"); // historia z IndexedDB
  await send(pageA, "po przeładowaniu");
  await expectText(pageB, "po przeładowaniu");
});

await step("2 karty tej samej osoby → obie widzą wiadomości", async () => {
  const pageB2 = await open(ctxB, `${BASE}${R}chat/${gid}`);
  await pageB2.getByText("● połączono").waitFor({ timeout: 10000 });
  await send(pageA, "do obu kart");
  await expectText(pageB, "do obu kart");
  await expectText(pageB2, "do obu kart");
  await pageB2.close();
});

await step("seria 20 wiadomości bez strat i w kolejności", async () => {
  for (let i = 0; i < 20; i++) await send(pageA, `seria ${i}`);
  for (let i = 0; i < 20; i++) await expectText(pageB, `seria ${i}`, 15000);
  const order = await pageB.locator("text=/^seria \\d+$/").allTextContents();
  const nums = order.map((t) => Number(t.split(" ")[1]));
  if (nums.join() !== [...Array(20).keys()].join()) throw new Error("kolejność: " + nums.join());
});

await step("trzecia instalacja tego samego skrawka odzyskuje wiadomości z obu kierunków", async () => {
  const secondAlice = await browser.newContext();
  try {
    const other = await open(secondAlice, gen.urls.alice);
    await other.waitForURL(/\/chat\//);
    await expectText(other, "hej alice", 25000);
    await expectText(other, "hej bob");
    await send(other, "z drugiego urządzenia");
    await expectText(pageA, "z drugiego urządzenia");
    await expectText(pageB, "z drugiego urządzenia");
    await expectStatus(other, "z drugiego urządzenia", "✓✓");
  } finally {
    await secondAlice.close();
  }
});

await step("głosówka nagrana w przeglądarce daje się odtworzyć u rozmówcy", async () => {
  await pageA.getByRole("button", { name: "MIC", exact: true }).click();
  const stop = pageA.getByRole("button", { name: "STOP", exact: true });
  await stop.waitFor();
  await sleep(1400);
  await stop.click();
  await pageB.getByRole("button", { name: "Odtwórz głosówkę" }).last().click();
  await pageB.waitForFunction(() => Array.from(document.querySelectorAll("audio")).some(a => a.currentTime > 0));
});

await step("PWA po zamknięciu otwiera zapisaną rozmowę bez hostingu i WAN", async () => {
  await pageB.waitForFunction(async () => !!(await navigator.serviceWorker.getRegistration())?.active, undefined, { timeout: 20000 });
  await pageB.reload();
  await pageB.waitForFunction(() => !!navigator.serviceWorker.controller);
  await pageB.close();
  await ctxB.setOffline(true);
  try {
    pageB = await open(ctxB, BASE + R + "chat/" + gid);
    await expectText(pageB, "hej bob");
  } finally { await ctxB.setOffline(false); }
});

await step("eksport działającej aplikacji otwiera się jako lokalny HTML bez internetu", async () => {
  const page = await open(ctxA, BASE + R + "distribute");
  const downloaded = page.waitForEvent("download", { timeout: 15000 });
  await page.getByRole("button", { name: "eksportuj tę aplikację jako .html" }).click();
  const file = resolve(OUT, "exported.html");
  await (await downloaded).saveAs(file);
  await page.close();
  const offline = await browser.newContext({ offline: true });
  try {
    const copy = await open(offline, pathToFileURL(file).href);
    await copy.getByRole("link", { name: "chats", exact: true }).waitFor();
    await copy.goto(pathToFileURL(file).href + "#/new");
    await copy.getByRole("button", { name: "dalej →" }).click();
    await copy.getByRole("button", { name: "generuj klucze →" }).click();
    await copy.waitForFunction(() => {
      const codes = [...document.querySelectorAll('img[alt="qr"]')];
      return codes.length === 2 && codes.every(q => q.complete && q.naturalWidth > 0);
    });
    const [download] = await Promise.all([
      copy.waitForEvent("download", { timeout: 20000 }),
      copy.getByRole("button", { name: "↓ eksport PDF" }).click(),
    ]);
    const path = await download.path();
    if (!path || readFileSync(path).subarray(0, 5).toString() !== "%PDF-") throw Error("Brak PDF");
  } finally { await offline.close(); }
});

try {
  await pageA.setViewportSize({ width: 420, height: 820 });
  await pageA.screenshot({ path: `${OUT}/alice-chat.png` });
  await pageB.goto(`${BASE}${R}settings`);
  await pageB.screenshot({ path: `${OUT}/bob-settings.png`, fullPage: true });
} catch (e) {
  console.log("screenshots skipped:", e?.message || e);
}

await browser.close();
preview.kill();
await relayRef.stop();

writeFileSync(`${OUT}/results.json`, JSON.stringify(results, null, 2));
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} E2E kroków OK`);
process.exit(failed.length ? 1 : 0);
