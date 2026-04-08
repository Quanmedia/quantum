/**
 * Domyślna lista publicznych darmowych Nostr relay-ów.
 * Im więcej relay-ów tym większa szansa, że obie strony konwersacji
 * znajdą się jednocześnie na tym samym z nich (ephemeral kind 20000
 * wymaga jednoczesnej obecności).
 *
 * Użytkownik może w każdej chwili zmienić listę w Settings — to nie
 * wymaga niczyjej zgody. Każdy relay można podmienić na własny
 * postawiony lokalnie.
 */
export const DEFAULT_RELAYS: string[] = [
  "wss://relay.damus.io",
  "wss://nos.lol",
  "wss://relay.nostr.band",
  "wss://relay.snort.social",
  "wss://relay.primal.net",
  "wss://nostr-pub.wellorder.net",
  "wss://offchain.pub",
  "wss://nostr.bitcoiner.social",
  "wss://nostr.mom",
  "wss://nostr.oxtr.dev",
  "wss://relay.nostr.bg",
  "wss://nostr.fmt.wiz.biz",
];

/**
 * Minimalny zestaw relay-ów zapisywany W MANIFEŚCIE grupy (a więc
 * częścią hashu groupId). Świadomie krótki, żeby QR kod z shardem był
 * mniejszy i łatwiej skanowalny.
 *
 * Lokalnie każdy uczestnik i tak subskrybuje ten zestaw PLUS swoje
 * własne `extraRelays` PLUS `globalRelays` z Settings (domyślnie
 * cały DEFAULT_RELAYS), więc wybór 3 relay-ów tutaj nie ogranicza
 * realnej dostępności — daje jedynie wspólny "startowy" punkt.
 */
export const CORE_RELAYS: string[] = [
  "wss://relay.damus.io",
  "wss://nos.lol",
  "wss://relay.primal.net",
];
