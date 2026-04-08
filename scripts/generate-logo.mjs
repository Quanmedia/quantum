#!/usr/bin/env node
// Generates public/logo.svg — the Quantum pixel-art wordmark + Gadsden snake.
// Re-run this script (`node scripts/generate-logo.mjs`) if you want to tweak the
// bitmap font or the snake pattern. Output is checked into git so the runtime
// does not need to run Node.

import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = resolve(HERE, "..", "public", "logo.svg");
const FAVICON_OUT = resolve(HERE, "..", "public", "favicon.svg");

// ---------------------------------------------------------------------------
// 6x9 blocky pixel font — just the letters we need for "QUANTUM" and for the
// tagline. Each letter is a 6-wide, 9-tall bitmap. "X" = on, "." = off.
// ---------------------------------------------------------------------------
const FONT_BIG = {
  Q: [
    ".XXXX.",
    "X....X",
    "X....X",
    "X....X",
    "X....X",
    "X..X.X",
    "X...XX",
    ".XXXX.",
    ".....X",
  ],
  U: [
    "X....X",
    "X....X",
    "X....X",
    "X....X",
    "X....X",
    "X....X",
    "X....X",
    "X....X",
    ".XXXX.",
  ],
  A: [
    "..XX..",
    ".X..X.",
    "X....X",
    "X....X",
    "X....X",
    "XXXXXX",
    "X....X",
    "X....X",
    "X....X",
  ],
  N: [
    "X....X",
    "XX...X",
    "XX...X",
    "X.X..X",
    "X.X..X",
    "X..X.X",
    "X..X.X",
    "X...XX",
    "X....X",
  ],
  T: [
    "XXXXXX",
    "..XX..",
    "..XX..",
    "..XX..",
    "..XX..",
    "..XX..",
    "..XX..",
    "..XX..",
    "..XX..",
  ],
  M: [
    "X....X",
    "XX..XX",
    "XX..XX",
    "X.XX.X",
    "X.XX.X",
    "X....X",
    "X....X",
    "X....X",
    "X....X",
  ],
};

// A smaller 5x7 pixel font for the tagline. Only the glyphs we actually use.
const FONT_SMALL = {
  A: ["..X..", ".X.X.", "X...X", "X...X", "XXXXX", "X...X", "X...X"],
  C: [".XXXX", "X....", "X....", "X....", "X....", "X....", ".XXXX"],
  D: ["XXXX.", "X...X", "X...X", "X...X", "X...X", "X...X", "XXXX."],
  E: ["XXXXX", "X....", "X....", "XXXX.", "X....", "X....", "XXXXX"],
  F: ["XXXXX", "X....", "X....", "XXXX.", "X....", "X....", "X...."],
  I: ["XXXXX", "..X..", "..X..", "..X..", "..X..", "..X..", "XXXXX"],
  L: ["X....", "X....", "X....", "X....", "X....", "X....", "XXXXX"],
  M: ["X...X", "XX.XX", "X.X.X", "X.X.X", "X...X", "X...X", "X...X"],
  N: ["X...X", "XX..X", "X.X.X", "X.X.X", "X.X.X", "X..XX", "X...X"],
  O: [".XXX.", "X...X", "X...X", "X...X", "X...X", "X...X", ".XXX."],
  P: ["XXXX.", "X...X", "X...X", "XXXX.", "X....", "X....", "X...."],
  R: ["XXXX.", "X...X", "X...X", "XXXX.", "X.X..", "X..X.", "X...X"],
  S: [".XXXX", "X....", "X....", ".XXX.", "....X", "....X", "XXXX."],
  T: ["XXXXX", "..X..", "..X..", "..X..", "..X..", "..X..", "..X.."],
  Y: ["X...X", "X...X", ".X.X.", "..X..", "..X..", "..X..", "..X.."],
  Z: ["XXXXX", "....X", "...X.", "..X..", ".X...", "X....", "XXXXX"],
  "'": ["..X..", "..X..", ".X...", ".....", ".....", ".....", "....."],
  " ": [".....", ".....", ".....", ".....", ".....", ".....", "....."],
  "•": [".....", ".....", "..X..", ".XXX.", "..X..", ".....", "....."],
};

// ---------------------------------------------------------------------------
// Pixel-art rattlesnake, coiled, loosely following the Gadsden silhouette.
// Grid is 40 cols wide by 44 rows tall. "X" draws a yellow pixel.
// Hand-crafted; not a faithful reproduction of any specific Gadsden sprite,
// just a recognizable coiled serpent with raised head and rattle.
// ---------------------------------------------------------------------------
const SNAKE = [
  "........................................",
  "........................................",
  ".............XXX........................",
  "............X...X.......................",
  "............X.X.X.......................",
  "...........X.X.X.X......................",
  "............X...X.......................",
  ".............XXX........................",
  "..............X.........................",
  "..............X.........................",
  ".............XX.........................",
  "............XX..........................",
  "...........XX...........................",
  "..........XX............................",
  ".........XX.............................",
  "........XX..............................",
  ".......XX...............................",
  "......XX................................",
  ".....XX.................................",
  "....XX..................................",
  "...XX...XXXXXXXXXXXXXXX.................",
  "..XX..XXX.............XXX...............",
  ".XX..XX.................XX..............",
  ".X..XX...XXXXXXXXXXX.....XX.............",
  "XX.XX..XXX.........XXX....XX............",
  "X..X..XX.............XX....XX...........",
  "X.XX.XX..XXXXXXXXX....XX....XX..........",
  "X.X.XX..XX.......XX....XX....XX.........",
  "X.X.X..XX.........XX....X.....XX........",
  "X.X.X.XX...XXXXX...XX...XX.....XX.......",
  "X.X.X.X...XX...XX...XX..XX......XX......",
  "X.X.X.X..XX.XXX.XX..XX...X.......XX.....",
  "X.X.X.X..X.X...X.X..X....XX.......XX....",
  "X.X.X.XX.X.X.X.X.X.XX....X.........XX...",
  "X.X.X..X.X.X.X.X.X.X....XX.....XX...XX..",
  "X.X.XX.X.X.X.X.X.X.X....X.....X..X..XX..",
  "X.X..X.X.X.X.X.X.X.X...XX....XX..XX..XX.",
  ".X.XX.X.X.X.X.X.X.X.X..X....XX...X.XXXX.",
  ".X..XXX.X.X.X.X.X.X.XXX....XX...XX.XX...",
  "..XX...X.X.X.X.X.X.X......XX...XX.......",
  "...XX..X.X.X.X.X.X.X....XXX...XX........",
  "....XXXX.X.X.X.X.X.XXXXXX....XX.........",
  "........X.XXXXXXX.X.........XX..........",
  "........XXXX...XXXX........XX...........",
];

// ---------------------------------------------------------------------------
// Renderers. Each turns a bitmap into a string of <rect /> elements.
// ---------------------------------------------------------------------------
function renderGlyph(bitmap, ox, oy, px) {
  const rects = [];
  for (let r = 0; r < bitmap.length; r++) {
    const row = bitmap[r];
    for (let c = 0; c < row.length; c++) {
      if (row[c] === "X") {
        rects.push(
          `<rect x="${ox + c * px}" y="${oy + r * px}" width="${px}" height="${px}"/>`,
        );
      }
    }
  }
  return rects.join("");
}

function renderText(text, font, ox, oy, px, gap) {
  const glyphW = font[Object.keys(font)[0]][0].length;
  let cursor = ox;
  const parts = [];
  for (const ch of text) {
    const bmp = font[ch];
    if (!bmp) {
      cursor += (glyphW + gap) * px;
      continue;
    }
    parts.push(renderGlyph(bmp, cursor, oy, px));
    cursor += (glyphW + gap) * px;
  }
  return { svg: parts.join(""), width: cursor - ox - gap * px };
}

function measureText(text, font, px, gap) {
  const glyphW = font[Object.keys(font)[0]][0].length;
  return text.length * (glyphW + gap) * px - gap * px;
}

// ---------------------------------------------------------------------------
// Compose the 1024x1024 SVG.
// ---------------------------------------------------------------------------
const BG = "#0a0a0a";
const FG = "#ffd60a";
const SIZE = 1024;

const parts = [];
parts.push(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${SIZE} ${SIZE}" shape-rendering="crispEdges" role="img" aria-label="Quantum — don't tread on freedom">`,
);
parts.push(`<rect width="${SIZE}" height="${SIZE}" fill="${BG}"/>`);
parts.push(`<g fill="${FG}">`);

// Snake: center it horizontally, place above the wordmark.
const snakeRows = SNAKE.length;
const snakeCols = SNAKE[0].length;
const snakePx = 14;
const snakeW = snakeCols * snakePx;
const snakeH = snakeRows * snakePx;
const snakeX = Math.round((SIZE - snakeW) / 2);
const snakeY = 40;
parts.push(renderGlyph(SNAKE, snakeX, snakeY, snakePx));

// Wordmark: "QUANTUM" — 6x9 font, pixel size 16, 1-pixel gap between letters.
const bigPx = 16;
const bigGap = 1;
const bigW = measureText("QUANTUM", FONT_BIG, bigPx, bigGap);
const bigX = Math.round((SIZE - bigW) / 2);
const bigY = snakeY + snakeH + 50;
parts.push(renderText("QUANTUM", FONT_BIG, bigX, bigY, bigPx, bigGap).svg);

// Tagline: "DON'T TREAD ON FREEDOM • DECENTRALIZED • ENCRYPTED" — 5x7 font.
// 50 glyphs * (5+1) = 300 font cells; pick px so it fits under 900 wide.
const tagline = "DON'T TREAD ON FREEDOM • DECENTRALIZED • ENCRYPTED";
const smallPx = 3;
const smallGap = 1;
const smallW = measureText(tagline, FONT_SMALL, smallPx, smallGap);
const smallX = Math.round((SIZE - smallW) / 2);
const smallY = bigY + 9 * bigPx + 48;
parts.push(renderText(tagline, FONT_SMALL, smallX, smallY, smallPx, smallGap).svg);

parts.push(`</g>`);
parts.push(`</svg>`);

const svg = parts.join("");
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, svg + "\n");
console.log(`wrote ${OUT} (${svg.length} bytes)`);

// ---------------------------------------------------------------------------
// Favicon: the same Q glyph on a black rounded-corner tile. Kept in sync with
// the wordmark so the app mark matches the logo.
// ---------------------------------------------------------------------------
const FAV_SIZE = 64;
const favPx = 5;
const favGlyphW = FONT_BIG.Q[0].length * favPx;
const favGlyphH = FONT_BIG.Q.length * favPx;
const favX = Math.round((FAV_SIZE - favGlyphW) / 2);
const favY = Math.round((FAV_SIZE - favGlyphH) / 2);

const favParts = [
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${FAV_SIZE} ${FAV_SIZE}" shape-rendering="crispEdges">`,
  `<rect width="${FAV_SIZE}" height="${FAV_SIZE}" rx="8" fill="${BG}"/>`,
  `<g fill="${FG}">`,
  renderGlyph(FONT_BIG.Q, favX, favY, favPx),
  `</g>`,
  `</svg>`,
];
const favSvg = favParts.join("");
writeFileSync(FAVICON_OUT, favSvg + "\n");
console.log(`wrote ${FAVICON_OUT} (${favSvg.length} bytes)`);
