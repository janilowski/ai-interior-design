# Renderowanie — pomiar lokalny

Pomiar 2026-10-20. Chromium z ANGLE SwiftShader, viewport 1440 × 1000,
canvas 864 × 784, DPR 1. To programowe renderowanie, nie test GPU ani gogli.
Scenariusz: domyślny projekt 011, 24 kroki orbitowania, 1 s spaceru i 1 s
bezczynności. Profile zmierzone kolejno, ustawione przed ładowaniem sceny.

| Kontrola | Przed zmianą | Zrównoważona | Oszczędna |
| --- | ---: | ---: | ---: |
| Renderowanie w spoczynku / 1 s | 0 | 0 | 0 |
| Średnie wywołania rysowania przy orbitowaniu | 601,67 | 601,67 | 601,67 |
| Średnie trójkąty przy orbitowaniu | 14 172,67 | 14 172,67 | 14 172,67 |
| Przebiegi offscreen podczas orbitowania/spaceru | nie mierzono | 0 | 0 |
| Alokacje/usunięcia tekstur podczas orbitowania | nie mierzono | 0 / 0 | 0 / 0 |
| Pozostałe alokacje tekstur WebGL po scenariuszu | nie mierzono | 8 | 5 |

Ostatni wiersz dotyczy domyślnej aranżacji bez tekstur użytkownika. Liczba
alokacji nie jest liczbą bajtów. Profil oszczędny przy zimnym starcie nie
generuje mapy środowiska ani mapy cieni. Po przełączeniu ze zrównoważonego
zachowuje już utworzone zasoby do ponownego użycia.

Budżety: jedno źródło cienia PCF 1024², PMREM 128 px generowany raz,
DPR maksymalnie 1,5 lub 1 w profilu oszczędnym. Cztery teksturowane
wykończenia współdzielą maksymalnie osiem obrazów 256² RGBA, około 2 MiB
surowych pikseli przed mipmapami. Zmiana skali wzoru nie kopiuje bitmap.
Test obejmuje 200 różnych skal współdzielących te same źródła obrazów.

Przebiegi offscreen są liczone przez rzeczywiste bindFramebuffer/draw calls,
nie przez deklaracje konfiguracji. Dodatkowy przebieg jest potrzebny po
zmianie geometrii, położenia lub widoczności przeszkód. Edycja materiału
zachowuje geometrię i bufor cieni. Podłogi tylko odbierają cienie, aby uniknąć
artefaktów samocieniowania płaskiej rekonstrukcji.

Skrypt mierzy odcinek od pierwszego do ostatniego wywołania rysowania
w synchronicznej partii JavaScript. Nie mierzy całej klatki ani pracy GPU;
nie wyprowadzamy z niego FPS. Pierwsze wywołanie WebGL może należeć do
PMREM i nie oznacza gotowości obrazu. Spacer czasowy może pokonać różny
dystans na programowym rendererze, więc porównanie liczby klatek spaceru
nie jest benchmarkiem komfortu ruchu.

```sh
bun run dev
# W drugim terminalu, kolejno:
BENCHMARK_LABEL=balanced RENDER_QUALITY=balanced bun run benchmark:render
BENCHMARK_LABEL=economy RENDER_QUALITY=economy bun run benchmark:render
```

Surowe wyniki: `.impeccable/review/render-{baseline,balanced,economy}.json`.
To ignorowane artefakty lokalne. Skrypt kończy się błędem przy renderowaniu
w spoczynku, nowych przebiegach offscreen podczas ruchu kamery albo nowych
alokacjach tekstur przy orbitowaniu. Nie wymusza niestabilnych progów czasu.

Do sprawdzenia na sprzęcie: czas GPU, p95 całych klatek, pobór energii,
mobilny limit DPR oraz stereo na rzeczywistych goglach w zadaniu #4.

## Lampy i mocniejszy relief

Porównanie z tej samej sesji po dodaniu lamp (Chromium SwiftShader, ten sam
model, widok i 24 kroki orbitowania). Osiem lamp to mieszanka sufitowych,
reflektorów i punktowych, rozmieszczonych w przestrzeni 011. Czasy przesyłania
wywołań są zmienne i nie stanowią dowodu sprzętowej płynności.

| Kontrola | Przed lampami | Bez lamp po zmianie | Osiem, zrównoważona | Osiem, oszczędna |
| --- | ---: | ---: | ---: | ---: |
| Renderowanie w spoczynku / 1 s | 0 | 0 | 0 | 0 |
| Średnie wywołania rysowania przy orbitowaniu | 601,67 | 601,67 | 617,67 | 617,67 |
| Średnie trójkąty przy orbitowaniu | 14 172,67 | 14 172,67 | 15 180,67 | 15 180,67 |
| Przebiegi offscreen przy ruchu kamery | 0 | 0 | 0 | 0 |
| Alokacje/usunięcia tekstur przy orbitowaniu | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 |
| Pozostałe alokacje tekstur WebGL | 8 | 8 | 12 | 5 |

Każda oprawa ma dwie małe siatki, współdzielone geometrie i materiał obudowy.
Osiem lamp dodaje 16 wywołań i 1008 trójkątów w tym scenariuszu. W profilu
zrównoważonym najwyżej dwa reflektory mają cienie 512², aktualizowane po
zmianie geometrii, położenia przeszkód, źródła lub kierunku światła. Zmiana
koloru i mocy używa istniejącej mapy. Światła punktowe i pozostałe lampy są
bez cieni i mogą prześwietlać ściany. Oszczędny profil nie tworzy lokalnych
map cieni. Zmiana dziennego wypełnienia nie generuje kolejnego PMREM.

Test `bun run test:surfaces` porównuje kontrolowany próbnik z rzeczywistym
rendererem materiałów, stałą kamerą, kolorem i bocznym światłem. Średnia
bezwzględna różnica RGB względem siły 0 przy sile 1 wynosi: kamień 5,16,
cegła 10,07, beton 4,80 (kanały 0–255, wraz z tłem). Przy sile 2: 9,64 / 14,62 /
8,21. Porównanie wizualne potwierdza szersze skosy kamieni i cegieł oraz
spójne pory betonu. Liczba tekstur, geometrii i programów shaderów nie zmienia
się przy regulacji siły; nadal dwa obrazy 256² RGBA na wykończenie. To efekt
normalnych oświetlenia, nie geometryczny displacement ani nowe kolizje.

```sh
BENCHMARK_LABEL=lights-after RENDER_QUALITY=balanced bun run benchmark:render
BENCHMARK_LABEL=lights-eight RENDER_QUALITY=balanced LIGHT_COUNT=8 bun run benchmark:render
BENCHMARK_LABEL=lights-eight-economy RENDER_QUALITY=economy LIGHT_COUNT=8 bun run benchmark:render
bun run test:surfaces
```

Artefakty: `.impeccable/review/render-lights-*.json`,
`surface-comparison.json` i `surface-comparison.png`. Dodatkowa praca
fragment shaderów dla ośmiu źródeł nie jest mierzona liczbą wywołań: wymaga
osobnego pomiaru czasu GPU na urządzeniu.

## WebXR

Sesja `immersive-vr` używa istniejącej pętli renderowania Threlte/Three,
bez dodatkowego requestAnimationFrame. Wymusza profil oszczędny: brak cieni
i odbić środowiska, skala framebufferu XR 0,75 i foveation 1, jeśli wspierana.
Nie zmienia DPR podczas prezentacji ani zapisanych preferencji. Zwykła
kamera, jakość i renderowanie na żądanie wracają po zakończeniu sesji.

`bun run test:vr` sprawdza natywną ścieżkę WebXR z IWER w Chromium:
dwa widoki oczu z osobnymi dodatnimi viewportami, rzeczywiste wywołania
WebGL, teleport i obrót zmieniające obraz oraz zero rysowania w spoczynku
po wyjściu. Emulator i SwiftShader nie mierzą sprzętowego czasu GPU,
stabilności klatek, opóźnienia śledzenia ani komfortu. Fizyczne gogle nadal
wymagają osobnego pomiaru w zadaniu #4; nie deklarujemy docelowego FPS.
