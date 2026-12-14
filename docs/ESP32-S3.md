# Quantum na dwóch ESP32-S3

Projekt próby sprzętowej, 14 grudnia 2026. Repozytorium zawiera klienta przeglądarkowego. Poniższe parametry są propozycją prototypu. Wyniki pomiarów wymagają dwóch fizycznych urządzeń.

## Pierwszy wariant

Każda obudowa mieści ESP32-S3, mikrofon I²S, wzmacniacz I²S z głośnikiem, przycisk nadawania i wskaźnik stanu. Na stole zacząć od zasilania przez USB. Dobór pinów, zasilania i wymiarów obudowy zależy od dokładnego modelu płytki. Przycisk PTT pozwala zacząć od jednego aktywnego mikrofonu naraz i upraszcza kontrolę sprzężenia.

Telefon może pomóc odczytać publiczny kod parowania. Każdy moduł generuje własny klucz prywatny lokalnie. Podczas pierwszego parowania użytkownik potwierdza tożsamość obu modułów fizycznie, np. porównując krótki kod uwierzytelniający na zaufanym wyświetlaczu każdego urządzenia i naciskając przycisk. Bez wyświetlacza potrzebna jest inna zaufana metoda, np. fabrycznie przypisany QR z odciskiem klucza publicznego. Istniejący skrawek Quantum zawiera **sekret** i wymaga innego traktowania niż publiczny kod parowania. Zdjęcie skrawka nadaje fotografującemu uprawnienia jego posiadacza.

BLE służy do konfiguracji. Po sparowaniu oba urządzenia przechowują tożsamość rozmówcy i łączą się przez ESP-NOW na wspólnym kanale. Mikrofon i głośnik pracują przez I²S. ESP32-S3 obsługuje BLE, ale standardowy profil LE Audio jest na nim niedostępny. [Możliwości układów według Espressif](https://docs.espressif.com/projects/esp-adf/en/latest/solution-center/bluetooth-audio.html)

Na prototypie sprawdzić szyfrowane połączenie unicast, unikalne klucze dla pary, zachowanie po restarcie i odrzucanie powtórzonych ramek. Nie używać klucza wspólnego dla wszystkich egzemplarzy ani rozgłoszeń do przenoszenia prywatnego audio. Numer kolejny i ograniczony bufor odtwarzania pozwalają obsłużyć utratę ramek bez odgrywania spóźnionych fragmentów. Potwierdzenie ESP-NOW dotyczy warstwy radiowej. Komunikaty wymagające gwarancji zapisu, np. tekst lub zmiana ustawień, potrzebują potwierdzenia aplikacji. Transmisja radiowa ujawnia m.in. adresy warstwy łącza i czas aktywności. [Dokumentacja ESP-NOW](https://docs.espressif.com/projects/esp-idf/en/stable/esp32s3/api-reference/network/esp_now.html)

## Próba odbiorowa

1. Sparować dwa moduły, wyłączyć telefony i punkt dostępowy, odłączyć WAN, zrestartować oba moduły. Zapisać czas do gotowości oraz wynik dwukierunkowej rozmowy PTT.
2. Nagrać na torze pomiarowym impuls i odpowiedź głośnika. Podać medianę oraz 95. percentyl opóźnienia, liczbę przerw w odtwarzaniu i odsetek poprawnie rozpoznanych słów z tej samej listy w obu kierunkach.
3. Powtórzyć w jednym pomieszczeniu, za ścianą i na otwartej przestrzeni. Dla każdej próby zapisać odległość, kanał, poziom sygnału, odsetek brakujących ramek oraz czas powrotu po wyjściu poza zasięg. Oddzielnie zmierzyć pobór prądu w spoczynku, nasłuchu i nadawaniu.
4. Zresetować jeden moduł do ustawień fabrycznych. Poprzedni partner powinien wymagać nowego zatwierdzenia tożsamości. Sprawdzić procedurę usunięcia zgubionego urządzenia z zaufanych i ponowne sparowanie.

Do czasu sprawdzenia tych punktów zasięg, autonomia, jakość audio i bezpieczeństwo implementacji sprzętowej pozostają niezmierzone. Rozmowa dwóch przeglądarek przez WebRTC i rozmowa dwóch modułów przez ESP-NOW to osobne wyniki testów.
