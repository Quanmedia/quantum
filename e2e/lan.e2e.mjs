// After build:single, run "node e2e/lan.e2e.mjs [path/to/quantum-chat.html]".
// Two clean browser profiles, no application HTTP server or relay.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const file = pathToFileURL(resolve(process.argv[2] || "dist/index.html")).href;
const fixture = execFileSync(process.execPath, ["node_modules/vite-node/vite-node.mjs", "e2e/gen-shards.ts",
  "https://example.invalid/", "wss://relay.invalid", "alice", "bob"], { encoding: "utf8" });
const { urls } = JSON.parse(fixture.trim().split("\n").pop());
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH,
  args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] });
const external = [];
try {
  async function open(slug) {
    const ctx = await browser.newContext();
    await ctx.route(/^https?:/, route => { external.push("HTTP"); return route.abort(); });
    await ctx.routeWebSocket(/^wss?:/, socket => { external.push("WS"); socket.close(); });
    const page = await ctx.newPage();
    page.on("dialog", dialog => dialog.accept());
    await page.goto(file + new URL(urls[slug]).hash);
    await page.getByRole("button", { name: "LAN", exact: true }).click();
    return page;
  }
  const alice = await open("alice");
  const bob = await open("bob");
  async function readCode(page) {
    const field = page.getByLabel("Kod do przekazania");
    await field.waitFor();
    return field.inputValue();
  }
  async function importCode(page, code) {
    await page.getByLabel("Kod od rozmówcy").fill(code);
    await page.getByRole("button", { name: "Wczytaj kod LAN" }).click();
  }
  await alice.getByRole("button", { name: "Utwórz zaproszenie LAN" }).click();
  await importCode(bob, await readCode(alice));
  await importCode(alice, await readCode(bob));
  for (const page of [alice, bob]) {
    await page.getByText("Połączono bezpośrednio", { exact: false }).waitFor();
    await page.getByRole("button", { name: "LAN", exact: true }).click();
  }
  async function send(from, to, text) {
    const input = from.getByPlaceholder("napisz wiadomosc...");
    await input.fill(text);
    await input.press("Enter");
    await to.getByText(text, { exact: true }).waitFor();
    await from.getByTitle("co najmniej jedno urządzenie każdego odbiorcy potwierdziło odbiór").first().waitFor();
  }
  await send(alice, bob, "A do B przez LAN");
  await send(bob, alice, "B do A przez LAN");
  await alice.getByRole("button", { name: "CALL", exact: true }).click();
  await bob.getByRole("button", { name: "ODBIERZ" }).click();
  for (const page of [alice, bob]) {
    await page.getByRole("button", { name: "MUTE OFF" }).waitFor();
    await page.waitForFunction(() => Array.from(document.querySelectorAll("audio"))
      .some(audio => audio.srcObject?.getAudioTracks().some(track => track.readyState === "live") && audio.currentTime > 0));
  }
  await alice.getByRole("button", { name: "ROZLACZ" }).click();
  await alice.getByRole("button", { name: "LAN", exact: true }).click();
  await alice.getByRole("button", { name: "Zakończ sesję LAN" }).click();
  await bob.reload();
  await bob.getByText("A do B przez LAN", { exact: true }).waitFor();
  const secondAlice = await open("alice");
  await alice.getByLabel("Odbiorca zaproszenia").selectOption("alice");
  await alice.getByRole("button", { name: "Utwórz zaproszenie LAN" }).click();
  await importCode(secondAlice, await readCode(alice));
  await importCode(alice, await readCode(secondAlice));
  for (const text of ["A do B przez LAN", "B do A przez LAN"]) {
    await secondAlice.getByText(text, { exact: true }).waitFor();
  }
  assert.deepEqual(external, [], "External HTTP or WebSocket attempt from cold file build");
  console.log("OK: file:// cold import, signed LAN pairing, bidirectional delivery and acknowledgements, mock-microphone call, offline history after reload");
} finally {
  await browser.close();
}
