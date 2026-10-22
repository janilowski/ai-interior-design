# Atelier

Lokalne demo projektowania wnętrz w 3D i przez rozmowę z Codexem. Jedna przestrzeń: MIA02_13, poziom 00S. Bun 1.4+.

```sh
bun install --frozen-lockfile
bun run dev
```

Otwórz **http://127.0.0.1:5173**. Proces działa wyłącznie na loopback. Nie wystawiaj go przez tunel ani reverse proxy.

## Edytor

- Przeciąganie tła obraca kamerę, kółko przybliża, prawy przycisk przesuwa widok.
- Chwyć wyposażenie myszą lub jednym palcem, aby przesunąć je po podłodze przypisanego pomieszczenia. Podstawa automatycznie trafia na Y=0; cały obrócony obrys musi mieścić się na podłodze, poza jej otworami. Poza nią pozostaje ostatnie poprawne położenie. Puszczenie zapisuje jeden krok historii; Esc, utrata chwytu lub drugi palec anulują gest. Kliknięcie bez przeciągnięcia tylko zaznacza. Architektura i lampy nie podlegają temu gestowi; w spacerze i VR jest wyłączony.
- Wybierz przestrzeń z listy lub obiekt w scenie. Przyciski nad sceną chowają osobno nawigator i panel właściwości/AI, także na desktopie.
- Pasek nad sceną dodaje gabloty, postumenty, panele i ławki. Właściwości zmieniają pozycję podstawy, obrót, wymiary i kolor. Duplikowanie i usuwanie dotyczą aranżacji.
- Cztery elementy w przestrzeni 011 są wyraźnie oznaczone jako demo. Położenie, obrót, wymiary, otwory i kolizje architektury źródłowej są chronione. Jej wykończenia można zmieniać osobno.
- Wybierz powierzchnię modelu albo rozwiń „Materiał i faktura” wyposażenia. Dostępne są farba, kamień, cegła, drewno i beton oraz kolor, szorstkość, rozmiar wzoru i siła wypukłości 0–2. Wypukłość jest optyczna: nie zmienia siatki ani kolizji. Szkło i metalowe ramy wyposażenia zachowują własne materiały. Dla ścian można zastosować wykończenie do całego pomieszczenia jednym krokiem historii.
- `V` przełącza tryb skupienia: ukrywa panele i paski, pozostawiając scenę oraz przycisk powrotu. Kamera i zaznaczenie nie są resetowane. Preferencje paneli i jakości zapisują się osobno od projektu; tryb skupienia jest tymczasowy.
- Każda zmiana zapisuje projekt w `localStorage` tej przeglądarki i tego adresu. Eksport JSON jest przenośną kopią. Import i reset także można cofnąć. Historia obejmuje bieżącą sesję; po odświeżeniu pozostaje projekt, nie historia cofania.
- Błąd odczytu lub zapisu jest widoczny. Przy uszkodzonym zapisie aplikacja otwiera demo i nie nadpisuje błędnego zapisu do następnej świadomej edycji.

| Skrót | Działanie |
| --- | --- |
| Ctrl/Cmd+Z | Cofnij |
| Ctrl/Cmd+Shift+Z lub Ctrl/Cmd+Y | Ponów |
| Ctrl/Cmd+D | Duplikuj zaznaczenie |
| Delete / Backspace | Usuń element aranżacji |
| Strzałki / Shift+strzałki | Przesuń element o 0,25 / 1 m |
| T / H / F | Widok z góry / cały budynek / zaznaczenie |
| V | Tryb skupienia / powrót do narzędzi |
| Esc | Anuluj przeciąganie / wyjdź ze spaceru, następnie z trybu skupienia / usuń zaznaczenie |

Skróty edycji nie przechwytują pisania w polach formularzy.

## Wyposażenie z Revita

Kliknij „Biblioteka modeli” nad sceną, wybierz `Revit files.zip`, obejrzyj podgląd i dodaj wybrany mebel do pomieszczenia. Dla dostarczonej paczki pozostaw **metry, Z-up**. Import odczytuje największy OBJ i jego MTL, nie natywne RVT ani FBX. Przetwarzanie odbywa się lokalnie w workerze przeglądarki; pliki nie są wysyłane na serwer. Archiwum i model źródłowy budynku pozostają niezmienione.

Paczka zawiera siedem typów: dwa stoły konferencyjne, trzy krzesła i dwie szafy. Import składa kompletne rodziny z części, rozpoznaje 27 powtórzonych instancji i pomija 573 grupy architektury. Dodanie pierwszego mebla zapisuje bibliotekę siedmiu typów oraz jedną instancję jako jeden krok historii. Pozostałe można dodawać bez ponownego czytania archiwum. Nie przenosi automatycznie źródłowej aranżacji ani drugiego budynku.

Zachowane są rzeczywista siatka, kolory i przezroczystość MTL. Konwersja dotyczy wyłącznie importowanego wyposażenia: metry, Y-up, środek obrysu XZ i podstawa na Y=0. Mebel można przeciągać, obracać, skalować, duplikować i usuwać. Zmiana wykończenia dotyczy nieprzezroczystych, niemetalowych części; reset przywraca paletę z pliku. Kolizje spaceru/VR pozostają konserwatywnym obrysem całego mebla, nie siatką siedziska czy nóg.

Import zachowuje UV eksportu; skala nakładanej faktury zależy od tych UV i skalowania instancji. Nie odtwarzamy materiałów proceduralnych Revita ani ich fizycznego mapowania.

Biblioteka przechowuje każdą skompresowaną siatkę raz; instancje współdzielą bufory geometrii GPU. Dane tej paczki zajmują około 632 KB przed narzutem JSON. Zapis lokalny i eksport projektu v4 zawierają dane modeli, więc JSON działa także w nowej przeglądarce i w `/vr`, bez oryginalnego ZIP. Projekty v1–v3 są migrowane. Undo/redo zachowuje potrzebne siatki w pamięci bieżącej sesji. Codex dostaje tylko nazwy, identyfikatory, wymiary i liczniki, nie wierzchołki ani archiwum; może wstawiać instancje już zarejestrowanych modeli.

Pierwszy zakres obsługuje także osobny OBJ z MTL i pojedynczy kompletny obiekt OBJ. Automatyczne składanie wieloczęściowych rodzin jest zweryfikowane dla siedmiu rodzin z tej paczki. Inne niejednoznaczne grupy są odrzucane zamiast tworzyć niekompletne meble. Brak bezpośredniego odczytu RVT/RFA, zewnętrznych tekstur, animacji i ogólnego importera BIM. Nie dodawaj nieznanych rodzin przez zmianę samej nazwy.

Limity: pliki wejściowe 160 MB, OBJ 64 MiB, MTL 2 MiB, 24 typy, 50 tys. trójkątów na typ, 150 tys. w bibliotece i 500 tys. w instancjach. Dane modeli mają budżet 1,5 mln znaków base64, cały przenośny projekt 2 MB, a pamięć modeli historii 3 mln znaków. Zbyt duży lub niepoprawny import nie zmienia projektu. Błąd limitu `localStorage` jest widoczny; projekt można wyeksportować.

Diagnostyka rzeczywistej paczki bez zmiany plików:

```sh
bun scripts/prepare-props.ts 'Revit files.zip'
```

## Języki

Selektor w nagłówku przełącza polski, angielski i włoski. Polski jest domyślny. Wybór zapisuje cookie dla tego adresu, bez prefiksów językowych w URL. Codex otrzymuje instrukcję odpowiadania w wybranym języku.

Zmiana języka przeładowuje stronę standardowym `setLocale` Paraglide. Zapisany projekt i preferencje widoku pozostają; historia cofania, kamera, zaznaczenie i rozmowa zaczynają nową sesję. Podczas pracy AI i po błędzie zapisu przełącznik jest zablokowany. Niezapisane zmiany można zabezpieczyć eksportem JSON. Własne nazwy obiektów, identyfikatory i dane CAD nie są tłumaczone ani przepisywane.

Tłumaczenia są w `messages/pl.json`, `messages/en.json` i `messages/it.json`. Dodając tekst, uzupełnij wszystkie trzy katalogi i użyj typowanej funkcji z `#lib/paraglide/messages.js`. Liczby mnogie mają warianty zgodne z regułami danego języka. `project.inlang/` konfiguruje Paraglide JS 2; plugin formatu JSON jest lokalną zależnością, bez pobierania z CDN podczas kompilacji. Wygenerowany `src/lib/paraglide/` nie trafia do Git. Dev/build oraz skrypty check/test kompilują go automatycznie.

## Wizualizacja i wydajność

Ustawienia wizualizacji znajdują się pod ikoną suwaków w prawym górnym rogu sceny. Profil zrównoważony ma jasne światło dzienne, lokalną mapę odbić PBR 128 px, mapowanie tonów AgX i jeden buforowany cień PCF 1024². Kamera nie przelicza mapy cieni; aktualizują ją zmiany przeszkód i sufitów. Podłogi odbierają cienie, ale ich nie rzucają, aby uniknąć samocieniowania płaskiego modelu.

Profil oszczędny wyłącza cienie i odbicia środowiska oraz ogranicza DPR do 1 zamiast maksymalnie 1,5. Nie zmienia materiałów projektu. Przy przełączaniu zachowujemy raz utworzoną mapę środowiska do ponownego użycia; jest zwalniana przy zamknięciu viewportu. Scena renderuje na żądanie, nie w spoczynku.

Tekstury koloru i spakowane mapy bump/szorstkości są generowane lokalnie, po 256². Skale wzoru współdzielą obrazy i zasoby GPU, zamiast tworzyć osobną bitmapę dla każdego obiektu. Zmiana siły wypukłości nie kompiluje nowego shadera. Nie ma SSAO, ray tracingu, displacementu ani importu własnych map obrazowych.

Kamień i cegła mają szerokie fazowane krawędzie i głębokie fugi; beton ma spójne wielopikselowe pory. Preset kamienia ustawia wypukłość 2. Efekt oceń z bliska przy bocznym świetle, nie z widoku całego piętra. Wypukłość 0 zachowuje ten sam kolor i wzór, lecz wyłącza efekt reliefu. Obrys, otwory i kolizje pozostają płaskie: to nie wystająca geometria ani osobne cienie rzucane przez cegły.

## Lampy

„Dodaj światło” nad sceną wstawia lampę sufitową, reflektor lub światło punktowe do wybranego pomieszczenia. Wybierz lampę w scenie lub na liście obiektów. Panel zmienia nazwę, pozycję, barwę, strumień w lumenach, zasięg, włączanie oraz kierunek i pełny kąt wiązki lamp kierunkowych. Punkt celowania jest podany we współrzędnych sceny, w metrach. Pozycja oznacza samo źródło światła, nie podstawę mebla.

Lampy można duplikować, usuwać i cofać tak samo jak wyposażenie; działają także skróty edytora. Ich pozycja musi leżeć w obrysie podłogi wybranego pomieszczenia i poniżej założonego sufitu. Nie zmieniają architektury i nie tworzą nowych przeszkód spaceru.

Pod ikoną suwaków ustaw „Światło dzienne” na 0–100%, aby obejrzeć światło lamp bez jasnego wypełnienia dziennego. To ustawienie projektu, zapisywane i cofane, nie lokalna preferencja jakości. Przy 100% zachowany jest wcześniejszy wygląd dzienny.

Limit wynosi osiem lamp. W profilu zrównoważonym pierwsze dwie włączone lampy sufitowe lub reflektory o niezerowej mocy otrzymują buforowane cienie 512². Kolejność dotyczy całego projektu, nie tylko bieżącego pomieszczenia. Światła punktowe, dalsze lampy i profil oszczędny nie uwzględniają przesłaniania ścian; mogą świecić przez nie. Pozwala to uniknąć sześciu map cienia na każde światło punktowe. Nie jest to solver światła, GI, symulacja fotometryczna ani projekt instalacji elektrycznej.

Przykład dla Codexa: „Dodaj dwie ciepłe lampy sufitowe w przestrzeni 011, ustaw po 2400 lumenów i zmniejsz światło dzienne do 30%”. Agent używa operacji `addLight`, `updateLight`, `removeLight` i `setLighting` w tej samej atomowej transakcji co reszta sceny.

## Codex

Zależność `@openai/codex` jest lokalna i przypięta przez `bun.lock`. Sprawdzona wersja CLI: 0.163.0. Bridge uruchamia oficjalne `codex app-server --listen stdio://`, używa istniejącego logowania ChatGPT i pobiera dostępne modele przez `model/list`. Narzędzia dynamiczne są eksperymentalne; po aktualizacji CLI powtórz test integracji.

Jeśli panel wymaga logowania:

```sh
bunx --bun @openai/codex login
```

Wybierz ChatGPT, dokończ logowanie w przeglądarce, następnie kliknij „Sprawdź ponownie”. Demo nie przyjmuje klucza API ani nie przełącza się na płatne API. Brak logowania, wyczerpany limit lub błąd sieci nie blokują edytora ręcznego.

Przykład: „Dodaj trzy gabloty w zaznaczonym pomieszczeniu i ustaw je w równym odstępie”.

Wykończenia: „Niech ściany w przestrzeni 011 będą jak w zamku z kamienia” albo „Zmień materiał zaznaczonej ławki na drewno, z wypukłością 1.4”. Agent używa `setSurfaceMaterial` na rzeczywistych identyfikatorach architektury lub wyposażenia. Geometria źródłowa pozostaje chroniona; wszystkie zmiany wyglądu nadal podlegają walidacji i historii.

Agent otrzymuje bieżące zaznaczenie i elementy wybranego pomieszczenia. Może odczytać katalog przestrzeni, geometrię konkretnego pomieszczenia i właściwości obiektu. Operacje `addObject`, `moveObject`, `rotateObject`, `resizeObject`, `setMaterial`, `removeObject` są walidowane przez ten sam moduł co edycja ręczna. Cała tura trafia do sceny dopiero po sukcesie, jako jeden krok historii. Błąd narzędzia, tury lub rewizji odrzuca wszystkie zmiany. Podczas odpowiedzi AI edycja projektu jest wstrzymana.

Bridge sprawdza Host, Origin i Fetch Metadata. Żądania zapisu wymagają Origin tej aplikacji. Uwierzytelnianie pozostaje w procesie Codexa; przeglądarka otrzymuje tylko stan konta, katalog modeli i wynik operacji. Proces pracuje w osobnym katalogu tymczasowym, w sandboxie read-only, z wyłączonymi narzędziami systemowymi i odziedziczonymi MCP. Nie ma endpointu powłoki. Każda tura używa nowego wątku; ciągłość rozmowy zapewnia ograniczony kontekst ostatnich wiadomości w pamięci procesu. Rozmowa nie jest zapisywana w projekcie ani po restarcie serwera.

## Spacer i model

Ikona spaceru uruchamia kamerę na wysokości 1,65 m. WASD lub strzałki poruszają; przeciągnięcie pozwala się rozejrzeć; Esc kończy spacer. Ruch sprawdza obrys ciała, podłogi z otworami, przeszkody architektoniczne i aktualne wyposażenie, także po zmianie jego wymiarów. Długie ruchy są dzielone na kroki, aby nie przenikać przez cienkie ściany.

To konserwatywny spacer po płaskiej rekonstrukcji, nie zweryfikowana nawigacja budynku. Pomieszczenia 004, 025, 026, 013b, 020b, 027, 032 i 033 pozostają wyłączone. Nie modelujemy schodów, pochylni, stopni ani siadania. Wąskie przejścia mogą być niedostępne.

Źródła w `MIA02_13_00S-3D-model/space-model/` pozostają niezmienione. `scene.json` jest źródłem prawdy. Renderer tworzy geometrię z JSON, z otworami i stabilnymi identyfikatorami `objects[].id`; nie nakłada nieaktualnego GLB. `GLB extras.objectId` służy do porównania tożsamości w testach. Kody `roomIds`, np. `011`, różnią się od katalogowych ID `room-011`.

Współrzędne są już w metrach, Y-up, z podłogą na Y=0. Wysokości i materiały są założone; oryginalny DWG nie został zdekodowany. Jedna ściana ma niemanifoldową topologię opisaną w raporcie. Nie jest to pomiarowy BIM. Nowe elementy mają pochodzenie `demo`, `user` lub `ai`, bez wymyślonych uchwytów CAD. Pola współrzędnych i operacje AI nadal dopuszczają swobodne pozycjonowanie w granicach liczbowych. Przeciąganie ogranicza obrys do podłogi, ale nie rozwiązuje kolizji ze ścianami ani innymi meblami i nie przenosi między pomieszczeniami.

## WebXR — eksperymentalny podgląd

Ikona gogli uruchamia natywne `immersive-vr` po kliknięciu i zgodzie użytkownika. Wysokość oczu pochodzi z `local-floor` gogli, bez dodatkowego podnoszenia kamery o 1,65 m. Przytrzymaj spust kontrolera, wskaż podłogę i puść, aby teleportować się do zielonego celu. Czerwony cel oznacza niedostępne miejsce. Prawy drążek obraca skokowo o 30°, po powrocie do środka można obrócić ponownie. Nie ma płynnego ruchu drążkiem ani sterowania dłońmi. Zakończ sesję w przeglądarce/goglach albo przyciskiem „Wyjdź z VR”.

Teleport i przesunięcia śledzonej głowy sprawdzają te same podłogi, otwory, wyłączenia schodów, ściany i aktualne wyposażenie co spacer. VR rezerwuje konserwatywnie 2,2 m prześwitu. Utrata śledzenia anuluje celowanie. To nie jest system bezpieczeństwa fizycznego: używaj granic gogli i nie chodź w stronę rzeczywistych przeszkód. Model nadal jest płaską rekonstrukcją o założonych wysokościach.

VR używa istniejącej pętli Threlte/Three, profilu oszczędnego bez cieni i odbić, skali framebufferu 0,75 i foveation 1, jeżeli urządzenie ją wspiera. Sufity są widoczne podczas sesji. Wyjście przywraca zwykłą kamerę, preferencje i renderowanie na żądanie. Edycja jest zablokowana na czas sesji; projekt się nie zmienia. Brak WebXR lub odmowa zgody pozostawiają działający podgląd 3D.

### Gogle w sieci lokalnej

`http://127.0.0.1:5173/vr` pozwala sprawdzić podgląd na tym samym komputerze. Gogle wymagają własnego bezpiecznego kontekstu HTTPS. **Nie wystawiaj serwera edytora ani bridge’a Codex do sieci.** Osobny proces udostępnia tylko `/vr`, jego dane i zbudowane zasoby; blokuje endpointy AI, pozostałe strony i wszystkie metody poza GET/HEAD.

```sh
bun run build
VR_ORIGIN=https://192.168.1.20:8443 \
VR_HOST=192.168.1.20 \
VR_TLS_CERT=/absolute/path/viewer-cert.pem \
VR_TLS_KEY=/absolute/path/viewer-key.pem \
bun run vr:serve
```

Zastąp IP adresem komputera. Certyfikat musi obejmować ten adres i być zaufany przez przeglądarkę gogli; samo ominięcie ostrzeżenia TLS nie wystarcza. Przy lokalnym CA instaluj na urządzeniu wyłącznie jego certyfikat publiczny, nigdy klucz prywatny. Serwer domyślnie wiąże tylko `127.0.0.1`; nasłuch LAN wymaga jawnego `VR_HOST`. Origin musi być dokładnym adresem HTTPS z jawnym portem innym niż 443. Host, Origin i Fetch Metadata są sprawdzane przed obsługą aplikacji. Ogranicz zaporą dostęp do zaufanej sieci: podgląd modelu nie ma osobnego logowania.

Otwórz `https://192.168.1.20:8443/vr` w goglach i wczytaj JSON wyeksportowany z edytora. Inny origin ma osobny zapis przeglądarki. Widok `/vr` tylko odczytuje zapis istniejący pod swoim adresem; import jest tymczasowy, bez zapisu i bez połączenia z Codexem. Domyślnie pokazuje demonstracyjną aranżację.

Przeglądarkowy test z IWER potwierdza sesję, oba widoki stereo, śledzoną wysokość, teleport, obrót i powrót do bezczynności. **Nie potwierdza działania ani płynności na fizycznych goglach.** Przed użyciem sprawdź zaufanie TLS, kontrolery, wysokość i komfort na docelowym urządzeniu. Zadanie #4 pozostaje otwarte do tej weryfikacji.

## Sprawdzenia

```sh
bun run check
bun run test
bun run build
bun run test:browser
bun run test:i18n
bun run test:lights
bun run test:drag
bun run test:props
bun run test:surfaces
bun run test:vr
bun run test:vr-server
```

Test przeglądarki wymaga uruchomionego `bun run dev` i Chromium z Playwright (`bunx playwright install chromium`, jeśli nie ma go lokalnie). `CHROMIUM_PATH` pozwala wskazać istniejący plik wykonywalny; `DEMO_URL` zmienia adres. Domyślnie test nie zużywa limitu konta. `CODEX_SMOKE=1 bun run test:browser` dodatkowo wysyła rzeczywiste polecenie do zalogowanego Codexa.

`test:i18n` sprawdza języki, edycję, zachowanie zapisu po zmianie języka i układ mobilny. Stan konta Codex jest w tym teście zastąpiony kontrolowaną odpowiedzią; nie jest to test odpowiedzi modelu. Testy logiki dodatkowo sprawdzają kompletność katalogów, parametry, liczby mnogie i izolację języka równoległych żądań SSR.

`test:drag` sprawdza natywne przeciąganie myszą i dotykiem, podgląd bez zapisu i alokacji buforów/shaderów, przyciągnięcie do podłogi, jeden krok undo/redo, odświeżenie i anulowanie gestu. Weryfikuje ochronę architektury, brak edycji w `/vr` i brak rysowania WebGL w spoczynku. Status Codexa jest symulowany; test nie wysyła poleceń do modelu.

`test:props` wymaga dostarczonego `Revit files.zip` (lub `PROP_ARCHIVE` wskazującego tę samą paczkę). Sprawdza worker, siedem podglądów, rzeczywiste rysowanie indeksowanej geometrii, skalę, materiały, jeden krok historii, zapis, odświeżenie, przenośny JSON, mobile i read-only `/vr`. Symulowana odpowiedź AI sprawdza wspólne operacje i brak siatek w żądaniu; nie potwierdza rzeczywistej odpowiedzi Codexa ani wydajności fizycznych gogli.

`APPEARANCE_SMOKE=1 bun run test:browser` zamiast dodawania gablot sprawdza rzeczywistą zmianę wszystkich ścian przestrzeni 011 na kamień, zachowanie wyposażenia i cofnięcie całej transakcji.

`bun scripts/probe-codex.ts --details` wykonuje rzeczywistą zmianę materiału wyposażenia na drewno z wypukłością 1.4 w testowym projekcie w pamięci, bez nadpisywania aranżacji przeglądarki.

`bun scripts/probe-codex.ts --lights` sprawdza rzeczywiste dodanie lampy i zmianę światła dziennego przez Codexa. Używa projektu w pamięci; nie modyfikuje zapisu przeglądarki.

`bun scripts/probe-codex.ts --props` po sprawdzeniu logowania odczytuje rzeczywistą paczkę i prosi Codexa o dodanie jednej instancji Chair-Task. Sprawdza zarejestrowany zasób, skalę i jedną rewizję bez modyfikowania zapisu przeglądarki. Wysyła tylko metadane; wymaga działającego lokalnego procesu Codexa i dostępnego limitu konta.

`test:lights` sprawdza ręczną edycję lamp, zapis v4, undo/redo, import/eksport, dzień/noc oraz rzeczywistą zmianę pikseli i powrót identycznego obrazu po undo. Konto Codex jest w tym teście symulowane. `test:surfaces` tworzy bliskie porównanie kamienia, cegły i betonu przy wypukłości 0/1/2, bez zmiany koloru, kamery i światła. Sprawdza też zachowanie liczby tekstur, geometrii i shaderów. Oba testy używają Chromium i uruchomionego serwera deweloperskiego.

`test:vr` instaluje IWER wyłącznie wewnątrz testowanej strony. Sprawdza brak WebXR, odmowę zgody, natywną ścieżkę sesji, stereo i faktyczne rysowanie WebGL, ruch kontrolerem, zakończenie sesji, tymczasowy import oraz brak zapisów projektu i żądań API. Emulator jest zależnością deweloperską, nie trafia do aplikacji. `test:vr-server` wymaga wcześniejszego builda i OpenSSL; tworzy tymczasowy certyfikat testowy, uruchamia serwer tylko na loopback i sprawdza dopuszczone zasoby oraz blokady HTTP. Nie konfiguruje zaufania na urządzeniach ani serwera LAN.

Powtarzalny pomiar renderowania przy uruchomionym serwerze:

```sh
BENCHMARK_LABEL=balanced RENDER_QUALITY=balanced bun run benchmark:render
BENCHMARK_LABEL=economy RENDER_QUALITY=economy bun run benchmark:render
BENCHMARK_LABEL=lights-eight RENDER_QUALITY=balanced LIGHT_COUNT=8 bun run benchmark:render
```

Wyniki JSON i zrzuty trafiają do ignorowanego `.impeccable/review/`. Skrypt sprawdza brak renderów w spoczynku, brak przeliczania cieni podczas ruchu kamery oraz alokacje tekstur. Używa programowego SwiftShadera: czas przesyłania wywołań WebGL nie jest pomiarem FPS ani czasu GPU. Uruchamiaj profile kolejno bez innych testów. Sprzętowe GPU i gogle wymagają osobnej weryfikacji.

Porównanie z bazowym rendererem, budżety i ograniczenia pomiaru: [PERFORMANCE.md](PERFORMANCE.md).

`bun scripts/probe-codex.ts` sprawdza stan połączenia. Dodanie `--turn` wykonuje rzeczywistą zmianę koloru w projekcie testowym w pamięci, bez nadpisywania aranżacji przeglądarki. Wewnętrzny host narzędzi pozostaje włączony, ponieważ obsługuje także narzędzia sceny; dostęp do powłoki, plików i odziedziczonych MCP jest blokowany osobno. Nietypowe nazwy MCP zawierające znaki poza literami, cyframi, `_` i `-` powodują bezpieczne zatrzymanie tury z instrukcją.

Testy logiki sprawdzają walidację, uprawnienia, atomowość, rewizje, undo/redo, import/eksport, zapis oraz geometrię i kolizje. Dane spaceru i `collision.glb` są porównywane ze źródłem; nie stanowi to pomiarowej certyfikacji przejść.

Format projektu v3 zapisuje wykończenia w `materialOverrides`, lampy osobno w `lights` i światło dzienne w `lighting`. Starsze pliki v1/v2 są automatycznie odczytywane bez utraty rewizji, wyposażenia i materiałów: otrzymują pustą listę lamp i światło dzienne 100%. Materiały bez `bumpStrength` przyjmują wartość 1. Klucz zapisu lokalnego pozostaje ten sam. Źródłowy `scene.json` pozostaje niezmieniony. Wykończenie dotyczy całego obiektu powierzchni, także gdy fragment ściany jest współdzielony przez pomieszczenia; malowanie pojedynczej strony ściany nie jest obsługiwane. Duplikowanie kopiuje materiał wyposażenia, a usuwanie czyści jego nadpisanie.

## Kolejny etap

Pracę porządkuje [zadanie nadrzędne #1](https://github.com/janilowski/ai-interior-design/issues/1): [grafika #2](https://github.com/janilowski/ai-interior-design/issues/2), [panele #3](https://github.com/janilowski/ai-interior-design/issues/3) i [spacer WebXR #4](https://github.com/janilowski/ai-interior-design/issues/4). Podgląd WebXR i izolowany HTTPS są zaimplementowane; pomiar stereo i test komfortu na fizycznych goglach pozostają do wykonania. Nie wymagają wystawiania lokalnego bridge’a Codex do sieci.

Tłumaczenia interfejsu śledzi [zadanie #5](https://github.com/janilowski/ai-interior-design/issues/5).

Lampy śledzi [zadanie #8](https://github.com/janilowski/ai-interior-design/issues/8), a mocniejszy relief materiałów [zadanie #7](https://github.com/janilowski/ai-interior-design/issues/7).

Przeciąganie wyposażenia śledzi [zadanie #11](https://github.com/janilowski/ai-interior-design/issues/11). Pomysły na [generowanie własnych modeli #10](https://github.com/janilowski/ai-interior-design/issues/10) i [import wyposażenia z Revita #12](https://github.com/janilowski/ai-interior-design/issues/12) pozostają w backlogu; wymagają wspólnego formatu i lokalnego zapisu zasobów modeli.

Opcjonalnie uruchom wersję zbudowaną lokalnie:

```sh
bun run build
bun run start
```

Adres: **http://127.0.0.1:3000**. To inny origin niż serwer deweloperski, więc ma osobny zapis przeglądarki; projekt przenieś przez eksport/import.

Oficjalne dokumentacje użyte przy implementacji: [Svelte](https://svelte.dev/docs), [pełna dokumentacja Svelte](https://svelte.dev/llms-full.txt), [SvelteKit 3](https://svelte.dev/docs/kit/migrating-to-sveltekit-3), [Threlte](https://threlte.xyz/docs/learn/getting-started/introduction/), [Codex App Server](https://learn.chatgpt.com/docs/app-server).
