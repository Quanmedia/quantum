/**
 * Pula ~250 śmiesznych jednowyrazowych slugów do losowego dobierania
 * przy tworzeniu nowego czatu. Wszystkie pasują do regexa
 * `[a-z0-9_-]{2,32}` (bez polskich znaków diakrytycznych).
 *
 * Po prostu śmieszne, w duchu primitive internet / IRC nicków.
 */
export const SLUG_POOL: readonly string[] = [
  // zwierzaki
  "kapibara",
  "wombat",
  "axolotl",
  "pingwin",
  "lemur",
  "surykatka",
  "lenistwo",
  "szop",
  "mors",
  "tapir",
  "fretka",
  "pancernik",
  "nosorozec",
  "orangutan",
  "chomik",
  "okapi",
  "mrowkojad",
  "dziobak",
  "kuna",
  "jenot",
  "borsuk",
  "wydra",
  "bobr",
  "lama",
  "alpaka",
  "zubr",
  "dzik",
  "rys",
  "zaba",
  "ropucha",
  "salamandra",
  "iguana",
  "kameleon",
  "waran",
  "krokodyl",
  "anakonda",
  "boa",
  "pyton",
  "kobra",
  "gepard",
  "pantera",
  "lampart",
  "jaguar",
  "ocelot",
  "serwal",
  "lynx",
  "panda",
  "koala",
  "kangur",
  "tasmanczyk",

  // mityczne / fantasy
  "yeti",
  "gremlin",
  "golem",
  "troll",
  "krasnal",
  "gnom",
  "ork",
  "elf",
  "wampir",
  "zombie",
  "wilkolak",
  "centaur",
  "minotaur",
  "bazyliszek",
  "smok",

  // żarcie polskie
  "pierog",
  "paczek",
  "oscypek",
  "bigos",
  "zurek",
  "nalesnik",
  "schabowy",
  "kabanos",
  "kielbasa",
  "szarlotka",
  "sernik",
  "piernik",
  "babka",
  "drozdzowka",
  "obwarzanek",
  "precel",
  "krupnik",
  "rosol",
  "golabki",
  "flaki",

  // żarcie międzynarodowe
  "kebab",
  "burrito",
  "taco",
  "sushi",
  "ramen",
  "pizza",
  "wafel",
  "nugget",
  "donut",
  "bagel",
  "croissant",
  "baklava",
  "tiramisu",
  "churro",
  "falafel",

  // warzywa / owoce
  "ziemniak",
  "burak",
  "cebula",
  "dynia",
  "ogorek",
  "marchew",
  "kapusta",
  "brokul",
  "kalafior",
  "seler",
  "pietruszka",
  "czosnek",
  "kukurydza",
  "fasolka",
  "baklazan",
  "cukinia",
  "arbuz",
  "ananas",
  "mango",
  "kiwi",

  // fizyka / nauka
  "kwark",
  "boson",
  "neutrino",
  "fermion",
  "higgs",
  "mion",
  "tau",
  "lepton",
  "graviton",
  "foton",
  "proton",
  "neutron",
  "atom",
  "plazma",
  "supernowa",

  // retro tech / internet
  "modem",
  "dyskietka",
  "piksel",
  "bajt",
  "winamp",
  "floppy",
  "kursor",
  "dialup",
  "ethernet",
  "router",
  "icmp",
  "ascii",
  "cobol",
  "fortran",
  "lisp",

  // kosmos / sci-fi
  "ufo",
  "mars",
  "saturn",
  "neptun",
  "pluton",
  "tardis",
  "droid",
  "android",
  "cyborg",
  "mecha",
  "asteroid",
  "kometa",
  "kwazar",
  "orbita",
  "galaktyka",

  // instrumenty
  "ukulele",
  "tuba",
  "trabka",
  "fortepian",
  "harfa",
  "cymbalki",
  "bongosy",
  "dudy",
  "lira",
  "teremin",

  // postacie / zawody / absurd
  "babcia",
  "dziadek",
  "hipster",
  "mietek",
  "zenek",
  "henio",
  "kazik",
  "krzysio",
  "wladek",
  "pirat",
  "ninja",
  "rycerz",
  "kosmonauta",
  "astronauta",
  "robot",

  // losowe absurdy
  "bambus",
  "paragon",
  "kwit",
  "boczek",
  "szafa",
  "lampa",
  "zegar",
  "zlewak",
  "miotla",
  "garnek",

  // --- expansion pack +50 ---

  // więcej zwierzaków
  "susel",
  "jez",
  "sowa",
  "kret",
  "swistak",
  "krab",
  "homar",
  "kalmar",
  "meduza",
  "slimak",
  "motyl",
  "biedronka",
  "koliber",
  "tukan",
  "flaming",

  // więcej mitycznych
  "feniks",
  "syrena",
  "jednorozec",
  "hydra",
  "kraken",

  // żywioły / natura
  "wulkan",
  "gejzer",
  "lodowiec",
  "tecza",
  "wodospad",
  "kaktus",
  "paproc",
  "szyszka",
  "blyskawica",

  // więcej tech / hacker culture
  "wifi",
  "perl",
  "tetris",
  "pacman",
  "saper",
  "emacs",
  "vim",
  "linux",

  // picie i jedzenie
  "kakao",
  "lemoniada",
  "piwo",
  "herbata",
  "miod",
  "konfitura",

  // mieszkaniowe absurdy
  "parasol",
  "doniczka",
  "dywan",
  "mlotek",
  "krzeslo",
  "zegarek",
  "tosty",
];

/**
 * Zwraca `n` unikalnych losowych slugów z puli, opcjonalnie pomijając
 * te już użyte. Jeśli `n` jest większe niż reszta puli, wpada w fallback
 * `slot1`, `slot2`, ...
 */
export function randomSlugs(n: number, exclude: readonly string[] = []): string[] {
  const used = new Set(exclude);
  const available = SLUG_POOL.filter((s) => !used.has(s));
  // Fisher-Yates na kopii
  const shuffled = [...available];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  const out = shuffled.slice(0, n);
  let i = out.length;
  while (out.length < n) {
    out.push(`slot${++i}`);
  }
  return out;
}
