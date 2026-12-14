# Quantum Chat

Szyfrowany komunikator z **ceremonią papierowego klucza**. Uczestnicy mogą korzystać z wymiennych przekaźników internetowych lub połączyć dwie kopie bezpośrednio w sieci lokalnej. Dołączenie wymaga skrawka. Konto na VPS-ie i numer telefonu są zbędne.

> ⚠ kod amatorski, nie audytowany kryptograficznie. **nie używaj w sytuacjach,
> gdzie od poufności zależy czyjeś życie**.

## Filozofia

- **Przekaźniki Nostr** przekazują zaszyfrowaną treść. Widzą połączenia IP, czas i rozmiar ruchu, identyfikator grupy i nazwy uczestników w nagłówku koperty. Operator może zapisać ten ruch. Tryb „Tylko LAN” pozwala zrezygnować z przekaźników.
- **Wymiana kluczy offline.** Klucze są generowane lokalnie, drukowane na
  jednej kartce A4 z liniami do rozdarcia. Wymiana kluczy odbywa się
  fizycznie: spotykasz się, rozdzieracie kartkę, każdy bierze swój skrawek.
  Nigdy żaden klucz prywatny nie wędruje przez sieć.
- **Skrawek = pełny dostęp.** Twój skrawek pozwala ci kryptograficznie
  autoryzować się jako jeden z N uczestników i odszyfrować wiadomości
  pozostałych. Każda kopia skrawka lub zaimportowanego seeda zachowuje dostęp.
- **PWA, brak store-ów.** Jeden kod, działa w przeglądarce na desktopie i
  mobilnie po dodaniu do ekranu. Żaden Apple/Google nie musi cię akceptować.

## Instalacja dla użytkowników

Workflow wydania uruchamia się ręcznie. Opis [wydania rolling](../../releases/tag/rolling) wskazuje commit użyty do budowy opublikowanych paczek. Suma SHA-256 pozwala porównać pobrany plik z zaufanym wzorcem.

### 1. Wersja hostowana (najprostsze)

- GitHub Pages: https://quanmedia.github.io/quantum/
- Dodatkowe mirrory: Cloudflare Pages / Netlify (patrz niżej)

Działa od razu, PWA można zainstalować przez przeglądarkę ("Dodaj do
ekranu"). Kamera (skan QR) działa, bo hosting jest pod HTTPS.

### 2. Wersja portable (klik-i-działa, offline, pełna funkcjonalność)

Pobierz z Releases odpowiednią paczkę i rozpakuj:

- `quantum-chat-portable-linux-x86_64.zip`
- `quantum-chat-portable-macos-aarch64.zip`
- `quantum-chat-portable-windows-x86_64.zip`

Uruchom `start.sh` (Linux/macOS) lub `start.bat` (Windows). Paczka
zawiera bundled [`miniserve`](https://github.com/svenstaro/miniserve),
który startuje mały lokalny serwer na `http://localhost:47821` i
otwiera domyślną przeglądarkę. `localhost` jest secure context, więc
kamera i WebCrypto działają end-to-end. Zero instalacji, zero
zewnętrznego internetu.

### 3. Single-file HTML (pendrive, mail, archiwum)

Pobierz `quantum-chat.html` i kliknij dwa razy — otwiera się w
przeglądarce jako `file://`. Cały kod aplikacji jest inline w jednym
pliku. W świeżym profilu lokalny HTML zaczyna w trybie „Tylko LAN”. W ustawieniach można włączyć publiczne przekaźniki. Jeśli kamera jest niedostępna, wybierz import skrawka i wklej zawartość QR. PWA, HTML i portable mogą mieć osobne magazyny kluczy i historii.

**Rozmowa bez WAN.** Na obu urządzeniach otwórz kopię, włącz „Tylko LAN” i zaimportuj odpowiedni skrawek. Połącz urządzenia z tym samym LAN lub hotspotem z dozwoloną komunikacją między klientami. W czacie wybierz **LAN**, wskaż rozmówcę i utwórz zaproszenie. Przekaż tekst drugiej osobie np. na nośniku. Druga osoba wczytuje kod i oddaje odpowiedź, którą wczytujesz u siebie. Po pojawieniu się potwierdzenia połączenia możesz wysyłać wiadomości. Wymiana kodów negocjuje jedno połączenie na czat. Po restarcie wymień nowe kody. Zdalne urządzenia bez osiągalnej trasy czekają na kolejne połączenie.

### 4. Docker (self-host)

```bash
docker run --rm -p 8080:80 ghcr.io/quanmedia/quantum:rolling
```

Otwórz `http://localhost:8080`. Obraz multi-arch (amd64 + arm64),
oparty o `nginx:alpine`, z SPA fallbackiem, gzipem i nagłówkami
security. Możesz też postawić za własnym reverse proxy z HTTPS.

### 5. Self-host statyczny

Pobierz `quantum-chat-dist.tar.gz` lub `.zip`, rozpakuj pod dowolny
web server (nginx, caddy, apache, `python3 -m http.server`). Dla SPA
routing zadbaj o fallback na `index.html` dla 404-ek.

### 6. IPFS

Release zawiera `quantum-chat.car` (CAR file) oraz CID w opisie
release'a. Zaimportuj lokalnie:

```bash
ipfs dag import quantum-chat.car
ipfs pin add <CID>
```

Albo otwórz przez publiczny gateway: `https://<cid>.ipfs.dweb.link`.

## Quickstart (dev)

```bash
npm install
npm run dev              # http://localhost:5173
npm run build            # domyślny build (base=./)
npm run build:pages      # base=/quantum/ — pod GitHub Pages
npm run build:relative   # base=./ — pod Docker/portable/IPFS
npm run build:single     # jeden plik dist/index.html
npm run preview
npm test                 # testy crypto + transport mock
```

### Pierwszy czat

1. Otwórz aplikację → **+ nowy czat**
2. Liczba uczestników → wpisz sluggi (np. `alice`, `bob`) → wybierz relaye
3. Aplikacja wygeneruje klucze i pokaże podgląd kartki A4
4. **Drukuj** lub **eksportuj PDF**. Klucze pozostałych uczestników żyją tylko
   w pamięci tej karty — jak zamkniesz zakładkę bez wydruku, są stracone
5. Wybierz swój slot → wejdź do czatu
6. Spotkaj się fizycznie z resztą, rozetnijcie kartkę, każdy zeskanuje QR ze
   swojego skrawka przez **Importuj skrawek**

## Schemat protokołu

### Manifest grupy

Kanonicznie zserializowany JSON, którego hash blake2b daje deterministyczny
`groupId`. Manifest jest **immutable** — każdy uczestnik ma kopię na swoim
skrawku, więc mapa `slug → klucz publiczny` jest niepodszywalna.

```json
{
  "v": 1,
  "createdAt": 1712534400,
  "participants": [
    { "slug": "alice", "edPub": "base32...", "xPub": "base32..." },
    { "slug": "bob",   "edPub": "base32...", "xPub": "base32..." }
  ],
  "relays": ["wss://relay.damus.io", "wss://nos.lol"]
}
```

- `participants` posortowane alfabetycznie po `slug`
- `groupId = hex(blake2b(canonicalJSON(manifest), 32))`
- `topicHex = hex(blake2b(groupId || "topic", 16))`

### Skrawek (zawartość QR)

```json
{
  "v": 1,
  "kind": "quantum-shard",
  "groupId": "hex...",
  "mySlug": "alice",
  "mySeed": "base32 32B",
  "manifest": { ... pełny manifest ... }
}
```

`mySeed` to 32 bajty. Para kluczy Ed25519 (sig) i X25519 (kem) jest z niego
deterministycznie wyprowadzona przez `blake2b(seed || "ed")` i `blake2b(seed || "kem")`.

### Pakiet wiadomości

Publikowany jako Nostr `kind 20000` (ephemeral), `tag ["t", topicHex]`,
`content` = base64 z poniższego JSON-a, `pubkey` = świeżo wygenerowany per
wiadomość. Nagłówek koperty nadal zawiera slug nadawcy.

```json
{
  "v": 1,
  "gid": "hex...",
  "ts": 1712534567890,
  "nonce": "hex 16B",
  "ephX": "base32 32B",
  "bodyNonce": "base32 24B",
  "recipients": [
    { "slug": "bob", "ek": "base32..." }
  ],
  "ct": "base32...",
  "fromSlug": "alice",
  "sig": "base32 64B"
}
```

Algorytm szyfrowania:

1. `K = randomBytes(32)`, `bodyNonce = randomBytes(24)`
2. `ct = XChaCha20Poly1305(K, bodyNonce).encrypt(utf8(plaintext))`
3. Generujemy świeżą efemeralną parę X25519
4. Dla każdego uczestnika, włącznie z nadawcą:
   - `shared = x25519(eph.xPriv, r.xPub)`
   - `wrapKey = blake2b(shared || "quantum-wrap-v1", 32)`
   - `headerNonce = blake2b(ephX || r.xPub, 24)` (deterministyczny — wrapKey
     jest już unikalny przez ephemeral)
   - `ek = XChaCha20Poly1305(wrapKey, headerNonce).encrypt(K)`
5. `sig = Ed25519.sign(blake2b(canonicalJSON(packet bez sig), 32), senderEdPriv)`

Odbiorca odrzuca pakiet, jeśli którekolwiek pole ma zły typ/długość, base32
nie jest w postaci kanonicznej albo lista `recipients` nie jest **dokładnie**
listą uczestników manifestu (nikt nie może wysłać wiadomości „tylko do części
grupy”). Deduplikacja po `nonce` następuje dopiero **po** weryfikacji podpisu.

### Niezawodne dostarczanie (ack / hello / chunk)

Eventy kind 20000 są ephemeral — relay ich nie przechowuje. Żeby wiadomość
nie ginęła, gdy odbiorca jest akurat offline albo zerwało mu połączenie:

- **Skrzynka nadawcza.** Każda wysłana wiadomość trafia (jako gotowy,
  zaszyfrowany pakiet) do lokalnej skrzynki w IndexedDB nadawcy, z listą
  uczestników, którzy jeszcze nie potwierdzili odbioru.
- **ack.** Odbiorca po odebraniu wiadomości odsyła (zbiorczo, ~0.4 s)
  zaszyfrowane potwierdzenie z listą `nonce`. Duplikat też jest potwierdzany.
- **hello.** Gdy klient (ponownie) połączy się z relayem albo wróci z tła,
  wysyła `hello`. Każdy, kto ma w skrzynce coś niepotwierdzonego dla tej
  osoby, dosyła ten sam pakiet (ten sam `nonce` → odbiorca deduplikuje) i
  odpowiada własnym `hello`, żeby druga strona też dosłała swoje zaległości.
- **chunk.** Wiadomości przekraczające budżet 16 000 bajtów UTF-8 (pliki, głosówki) są dzielone na
  kawałki — publiczne relaye (strfry) odrzucają eventy > 64 KB, a szyfrowanie
  i kodowanie powiększają treść ~2,2×.
- Wiadomość jest więc dostarczana, gdy **obie strony będą kiedykolwiek online
  w tym samym czasie** (przed wygaśnięciem skrzynki po 6,5 dnia), a nie tylko w chwili wysłania. Nadal
  żaden serwer niczego nie przechowuje — kopia czeka wyłącznie u nadawcy.

Statusy w UI: `…` wysyłanie · `✓` wysłano przez dostępne łącze · `✓✓` odbiór potwierdziło co najmniej jedno urządzenie każdego odbiorcy (w grupie `✓ 1/2` = potwierdziła część) · `⚠ nie wysłano`
żaden relay nie przyjął — ponawiane automatycznie.

Wiadomości sterujące mają postać `{"_q":"signal","to":"*","type":"ack"|"hello"|"chunk",...}`
— starsze wersje aplikacji ignorują sygnały z `to` innym niż własny slug,
więc nie pokazują ich jako śmieci.

Transport trzyma jedno połączenie na relay z automatycznym reconnectem
(backoff), po każdym połączeniu odnawia subskrypcję wszystkich czatów,
wykrywa „wiszące” połączenia (ping + kontrola EOSE) i reaguje na powrót
aplikacji z tła (`visibilitychange`, `online`, `focus`).

## Model zagrożeń

| Co chronimy | Jak |
|---|---|
| Poufność treści | XChaCha20-Poly1305 z kluczem ephemeral, szyfrowanym ECDH per odbiorca |
| Integralność | AEAD + Ed25519 podpis nadawcy nad blake2b kanonicznego JSON-a pakietu |
| Autoryzacja | Slug nadawcy weryfikowany przez immutable manifest grupy |
| Klucz publikacji Nostr | Świeży klucz dla każdej publikacji. Nagłówek wiadomości zawiera stałe nazwy uczestników. |
| Anty-replay | Dedup `nonce` (w pamięci, zasiany historią) + walidacja świeżości `ts` (7 dni wstecz, 1 h w przód) |

| Czego **nie** chronimy | Powód |
|---|---|
| Metadanych czasowych | Relay widzi czas opublikowania pakietów z danego topicu |
| Faktu komunikacji | Sam fakt subskrypcji topicu jest widoczny dla relayu |
| Korelacji topicu między relayami | Globalny pasywny adwersarz może łączyć ten sam `topicHex` na wielu relayach |
| Forward secrecy | Przejęty długoterminowy seed umożliwia odszyfrowanie wcześniej zapisanych kopert |
| Kompromitacji urządzenia | Malware na twoim laptopie ma dostęp do twojego seedu i historii (IndexedDB nie jest szyfrowane hasłem) |
| Zniszczenia/zgubienia skrawka | To jest cecha, nie błąd: tracisz dostęp i nie ma żadnego "reset password" |

## Świadome ograniczenia MVP

- **brak forward secrecy** — kompromitacja seeda = odszyfrowanie całej historii
- **Historia na kilku urządzeniach** jest uzupełniana z osiągalnego urządzenia z tym samym skrawkiem i obsługą synchronizacji. Obie kopie muszą się spotkać. Drukowany skrawek sam nie zawiera historii; kopia z historią nie zastępuje niedoręczonej skrzynki nadawczej.
- **brak przechowywania na serwerach** — kind 20000 jest ephemeral; niedoręczona
  wiadomość czeka w skrzynce nadawcy i dochodzi, gdy obie strony będą online
  w tym samym czasie (patrz „Niezawodne dostarczanie”). Jeśli nadawca skasuje
  aplikację zanim to nastąpi, wiadomość przepada
- **tekst, GIF-y, pliki/głosówki do 1 MB** — brak edycji i reakcji
- **brak push notifications** — wymagałyby FCM/APNs (Google/Apple)
- **brak fingerprintów out-of-band** — można dodać w przyszłej wersji
- **max 8 osób w grupie** — limit wielkości QR (powyżej kod staje się za gęsty do skanowania)
- Wyniki przeglądu i granice weryfikacji opisuje [raport audytu](docs/AUDYT-2026-12.md).

## Testy

```bash
npm test
```

Pokrycie:
- `transport/nostr.test.ts` — transport na prawdziwym WebSocket i lokalnym
  relayu (`scripts/test-relay.mjs`): reconnect po zerwaniu, restart relaya,
  półotwarte połączenie, odrzucenia, CLOSED, deduplikacja, sfałszowane id
- `state/store.delivery.test.ts` — 2–3 pełne instancje aplikacji: ack/✓✓,
  odbiorca offline, padnięty relay, restart nadawcy, pliki w kawałkach,
  zatruwanie nonce, podszywanie się w sygnalizacji, import skrawków
- `crypto/validate.test.ts`, `media/parse.test.ts` — walidacja danych z zewnątrz
- `crypto/encoding.test.ts` — kanoniczna serializacja, base32/hex roundtrip
- `crypto/keys.test.ts` — deterministyczne wyprowadzenie z seeda
- `crypto/manifest.test.ts` — niezależność `groupId` od kolejności wejścia
- `crypto/envelope.test.ts` — pełna ścieżka encrypt → publish → decrypt; ataki
  na sig, ct, group_id, próby odszyfrowania spoza grupy
- `transport/nostr.mock.test.ts` — end-to-end przez in-process bus

### E2E w przeglądarkach

```bash
npx playwright install chromium
npm run test:e2e         # build "./" (Docker/portable/IPFS) + 2 przeglądarki
npm run test:e2e:pages   # build "/quantum/" (GitHub Pages)
```

Dwa niezależne konteksty Chromium (osobne IndexedDB) + lokalny relay:
import z linku, ✓✓, odbiorca zamknął aplikację, utrata sieci, restart
relaya, plik 120 KB przez relay z limitem 64 KB, przeładowanie na głębokim
linku, dwie karty, seria 20 wiadomości.

### Test manualny end-to-end

1. `npm run dev` → otwórz w Chrome (normal) i Chrome (incognito) — niezależne IndexedDB
2. Karta 1: Nowy czat → 2 osoby `alice`/`bob` → eksport PDF
3. Karta 1: wybierz slot `alice` → wejście do czatu
4. Otwórz PDF, zrób screenshot QR slotu `bob`
5. Karta 2: Importuj skrawek → wklej JSON / zeskanuj kamerą
6. Wymień parę wiadomości w obie strony

## Licencja

MIT lub WTFPL — wybierz co wolisz. Kod jest na świat.
