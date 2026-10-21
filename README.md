# Atelier

Lokalne demo projektowania wnętrz w 3D i przez rozmowę z Codexem. Jedna przestrzeń: MIA02_13, poziom 00S. Bun 1.4+.

```sh
bun install --frozen-lockfile
bun run dev
```

Otwórz **http://127.0.0.1:5173**. Proces działa wyłącznie na loopback. Nie wystawiaj go przez tunel ani reverse proxy.

## Edytor

- Przeciąganie obraca kamerę, kółko przybliża, prawy przycisk przesuwa widok.
- Wybierz przestrzeń z listy lub obiekt w scenie. Przycisk nawigatora odsłania listę na mniejszych ekranach.
- Pasek nad sceną dodaje gabloty, postumenty, panele i ławki. Właściwości zmieniają pozycję podstawy, obrót, wymiary i kolor. Duplikowanie i usuwanie dotyczą aranżacji.
- Cztery elementy w przestrzeni 011 są wyraźnie oznaczone jako demo. Położenie, obrót, wymiary, otwory i kolizje architektury źródłowej są chronione. Jej wykończenia można zmieniać osobno.
- Wybierz ścianę, podłogę lub inną powierzchnię modelu, następnie ustaw farbę, kamień, cegłę, drewno lub beton. Kolor, szorstkość i rozmiar wzoru są edytowalne; przycisk przywraca materiał źródłowy. Dla ścian można zastosować wykończenie do całego wybranego pomieszczenia jednym krokiem historii.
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
| Esc | Wyjdź ze spaceru / usuń zaznaczenie |

Skróty edycji nie przechwytują pisania w polach formularzy.

## Codex

Zależność `@openai/codex` jest lokalna i przypięta przez `bun.lock`. Sprawdzona wersja CLI: 0.163.0. Bridge uruchamia oficjalne `codex app-server --listen stdio://`, używa istniejącego logowania ChatGPT i pobiera dostępne modele przez `model/list`. Narzędzia dynamiczne są eksperymentalne; po aktualizacji CLI powtórz test integracji.

Jeśli panel wymaga logowania:

```sh
bunx --bun @openai/codex login
```

Wybierz ChatGPT, dokończ logowanie w przeglądarce, następnie kliknij „Sprawdź ponownie”. Demo nie przyjmuje klucza API ani nie przełącza się na płatne API. Brak logowania, wyczerpany limit lub błąd sieci nie blokują edytora ręcznego.

Przykład: „Dodaj trzy gabloty w zaznaczonym pomieszczeniu i ustaw je w równym odstępie”.

Wykończenia: „Niech ściany w przestrzeni 011 będą jak w zamku z kamienia” albo „Zmień podłogę w tym pomieszczeniu na drewno”. Agent może użyć `setSurfaceMaterial` na rzeczywistych identyfikatorach powierzchni. Zmiany dotyczą wyłącznie tekstury, koloru, szorstkości i skali wzoru; geometria pozostaje chroniona. Kamień i pozostałe wzory są generowane lokalnie jako tekstury koloru i bump, bez zewnętrznych obrazów, dodatkowych paneli ani displacementu.

Agent otrzymuje bieżące zaznaczenie i elementy wybranego pomieszczenia. Może odczytać katalog przestrzeni, geometrię konkretnego pomieszczenia i właściwości obiektu. Operacje `addObject`, `moveObject`, `rotateObject`, `resizeObject`, `setMaterial`, `removeObject` są walidowane przez ten sam moduł co edycja ręczna. Cała tura trafia do sceny dopiero po sukcesie, jako jeden krok historii. Błąd narzędzia, tury lub rewizji odrzuca wszystkie zmiany. Podczas odpowiedzi AI edycja projektu jest wstrzymana.

Bridge sprawdza Host, Origin i Fetch Metadata. Żądania zapisu wymagają Origin tej aplikacji. Uwierzytelnianie pozostaje w procesie Codexa; przeglądarka otrzymuje tylko stan konta, katalog modeli i wynik operacji. Proces pracuje w osobnym katalogu tymczasowym, w sandboxie read-only, z wyłączonymi narzędziami systemowymi i odziedziczonymi MCP. Nie ma endpointu powłoki. Każda tura używa nowego wątku; ciągłość rozmowy zapewnia ograniczony kontekst ostatnich wiadomości w pamięci procesu. Rozmowa nie jest zapisywana w projekcie ani po restarcie serwera.

## Spacer i model

Ikona spaceru uruchamia kamerę na wysokości 1,65 m. WASD lub strzałki poruszają; przeciągnięcie pozwala się rozejrzeć; Esc kończy spacer. Ruch sprawdza obrys ciała, podłogi z otworami, przeszkody architektoniczne i aktualne wyposażenie, także po zmianie jego wymiarów. Długie ruchy są dzielone na kroki, aby nie przenikać przez cienkie ściany.

To konserwatywny spacer po płaskiej rekonstrukcji, nie zweryfikowana nawigacja budynku. Pomieszczenia 004, 025, 026, 013b, 020b, 027, 032 i 033 pozostają wyłączone. Nie modelujemy schodów, pochylni, stopni, siadania ani VR. Wąskie przejścia mogą być niedostępne.

Źródła w `MIA02_13_00S-3D-model/space-model/` pozostają niezmienione. `scene.json` jest źródłem prawdy. Renderer tworzy geometrię z JSON, z otworami i stabilnymi identyfikatorami `objects[].id`; nie nakłada nieaktualnego GLB. `GLB extras.objectId` służy do porównania tożsamości w testach. Kody `roomIds`, np. `011`, różnią się od katalogowych ID `room-011`.

Współrzędne są już w metrach, Y-up, z podłogą na Y=0. Wysokości i materiały są założone; oryginalny DWG nie został zdekodowany. Jedna ściana ma niemanifoldową topologię opisaną w raporcie. Nie jest to pomiarowy BIM. Nowe elementy mają pochodzenie `demo`, `user` lub `ai`, bez wymyślonych uchwytów CAD. Edycja dopuszcza swobodne pozycjonowanie w granicach liczbowych; nie jest solverem kolizji mebli ani ogólnym CAD-em.

## Tłumaczenia

Katalogi PL/EN/IT są w `messages/`, a konfiguracja Paraglide JS 2 w `project.inlang/`. Kompilacja używa zainstalowanego lokalnie pluginu JSON, bez pobierania z CDN. Wygenerowany `src/lib/paraglide/` jest ignorowany przez Git; dev, build, check i test kompilują go automatycznie. Ręczna kompilacja: `bun run i18n:compile`.

Język żądania pochodzi z cookie; bez poprawnego wyboru pozostaje polski. Middleware izoluje język równoległych żądań, również błędów bridge’a. Nie zmienia danych projektu ani nazw CAD. Testy sprawdzają zgodność kluczy i parametrów, liczby mnogie oraz izolację SSR.

## Sprawdzenia

```sh
bun run check
bun test
bun run build
bun run test:browser
```

Test przeglądarki wymaga uruchomionego `bun run dev` i Chromium z Playwright (`bunx playwright install chromium`, jeśli nie ma go lokalnie). `CHROMIUM_PATH` pozwala wskazać istniejący plik wykonywalny; `DEMO_URL` zmienia adres. Domyślnie test nie zużywa limitu konta. `CODEX_SMOKE=1 bun run test:browser` dodatkowo wysyła rzeczywiste polecenie do zalogowanego Codexa.

`APPEARANCE_SMOKE=1 bun run test:browser` zamiast dodawania gablot sprawdza rzeczywistą zmianę wszystkich ścian przestrzeni 011 na kamień, zachowanie wyposażenia i cofnięcie całej transakcji.

`bun scripts/probe-codex.ts` sprawdza stan połączenia. Dodanie `--turn` wykonuje rzeczywistą zmianę koloru w projekcie testowym w pamięci, bez nadpisywania aranżacji przeglądarki. Wewnętrzny host narzędzi pozostaje włączony, ponieważ obsługuje także narzędzia sceny; dostęp do powłoki, plików i odziedziczonych MCP jest blokowany osobno. Nietypowe nazwy MCP zawierające znaki poza literami, cyframi, `_` i `-` powodują bezpieczne zatrzymanie tury z instrukcją.

Testy logiki sprawdzają walidację, uprawnienia, atomowość, rewizje, undo/redo, import/eksport, zapis oraz geometrię i kolizje. Dane spaceru i `collision.glb` są porównywane ze źródłem; nie stanowi to pomiarowej certyfikacji przejść.

Format projektu v2 zapisuje wykończenia osobno w `materialOverrides`. Starsze pliki i zapisy v1 są automatycznie odczytywane z zachowaniem aranżacji i rewizji. Źródłowy `scene.json` pozostaje niezmieniony. Wykończenie dotyczy całego obiektu powierzchni, także gdy fragment ściany jest współdzielony przez pomieszczenia; malowanie pojedynczej strony ściany nie jest obsługiwane.

Opcjonalnie uruchom wersję zbudowaną lokalnie:

```sh
bun run build
bun run start
```

Adres: **http://127.0.0.1:3000**. To inny origin niż serwer deweloperski, więc ma osobny zapis przeglądarki; projekt przenieś przez eksport/import.

Oficjalne dokumentacje użyte przy implementacji: [Svelte](https://svelte.dev/docs), [pełna dokumentacja Svelte](https://svelte.dev/llms-full.txt), [SvelteKit 3](https://svelte.dev/docs/kit/migrating-to-sveltekit-3), [Threlte](https://threlte.xyz/docs/learn/getting-started/introduction/), [Codex App Server](https://learn.chatgpt.com/docs/app-server).
