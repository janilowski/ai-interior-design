<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import Cube from '~icons/ph/cube';
  import ArrowCounterClockwise from '~icons/ph/arrow-counter-clockwise';
  import ArrowClockwise from '~icons/ph/arrow-clockwise';
  import DownloadSimple from '~icons/ph/download-simple';
  import UploadSimple from '~icons/ph/upload-simple';
  import ArrowsOut from '~icons/ph/arrows-out';
  import House from '~icons/ph/house';
  import Stack from '~icons/ph/stack';
  import PersonSimpleWalk from '~icons/ph/person-simple-walk';
  import SquaresFour from '~icons/ph/squares-four';
  import MagnifyingGlass from '~icons/ph/magnifying-glass';
  import LockSimple from '~icons/ph/lock-simple';
  import Copy from '~icons/ph/copy';
  import Trash from '~icons/ph/trash';
  import Plus from '~icons/ph/plus';
  import PaperPlaneTilt from '~icons/ph/paper-plane-tilt';
  import Sparkle from '~icons/ph/sparkle';
  import Check from '~icons/ph/check';
  import WarningCircle from '~icons/ph/warning-circle';
  import X from '~icons/ph/x';
  import ArrowSquareOut from '~icons/ph/arrow-square-out';
  import Viewport from '#lib/components/Viewport.svelte';
  import SurfaceEditor from '#lib/components/SurfaceEditor.svelte';
  import { defaultSurfaceMaterial } from '#lib/materials.js';
  import {
    createProject, createObject, ProjectHistory, loadProject, saveProject,
    parseProject, serializeProject,
    type Project, type Operation, type ObjectKind
  } from '#lib/project.js';
  import type { PageData } from './$types';

  let { data }: { data: PageData } = $props();
  const source = untrack(() => data.source);
  const kinds: { id: ObjectKind; label: string; short: string }[] = [
    { id: 'showcase', label: 'Gablota', short: 'Przeszklona ekspozycja' },
    { id: 'pedestal', label: 'Postument', short: 'Podstawa pod eksponat' },
    { id: 'panel', label: 'Panel', short: 'Panel wystawowy' },
    { id: 'bench', label: 'Ławka', short: 'Miejsce odpoczynku' }
  ];

  let project = $state.raw<Project>(createProject(source));
  let history: ProjectHistory;
  let ready = $state(false);
  let selectedId = $state<string | null>('design-demo-1');
  let roomCode = $state('011');
  let leftTab = $state<'rooms' | 'objects'>('rooms');
  let query = $state('');
  let showCeilings = $state(false);
  let walking = $state(false);
  let showNavigator = $state(false);
  let showInspector = $state(true);
  let canUndo = $state(false);
  let canRedo = $state(false);
  let saveMessage = $state('Otwieranie projektu…');
  let error = $state('');
  let resetPending = $state(false);
  let fileInput: HTMLInputElement;
  let command = $state<{ type: 'top' | 'home' | 'room' | 'walk' | 'orbit' | 'focus'; serial: number }>({ type: 'room', serial: 0 });
  let messages = $state<{ role: 'user' | 'assistant'; text: string; changes?: number }[]>([]);
  let draft = $state('');
  let busy = $state(false);
  let agentChecked = $state(false);
  let agentAvailable = $state(false);
  let agentMessage = $state('Sprawdzanie lokalnego Codexa…');
  let models = $state<{ id: string; label: string }[]>([]);
  let model = $state('');
  let conversationId = $state<string | undefined>();
  let messageList: HTMLDivElement;

  const room = $derived(source.rooms.find((item) => item.sourceCode === roomCode)!);
  const selected = $derived(project.objects.find((item) => item.id === selectedId));
  const original = $derived(source.objects.find((item) => item.id === selectedId));
  const originalMaterial = $derived(original ? project.materialOverrides[original.id] ?? defaultSurfaceMaterial(source, original) : null);
  const roomObjects = $derived(project.objects.filter((item) => item.roomCode === roomCode));
  const roomWalls = $derived(source.objects.filter((item) => item.category === 'walls' && item.roomIds.includes(roomCode)));
  const filteredRooms = $derived(source.rooms.filter((item) => `${item.sourceCode} ${item.name}`.toLowerCase().includes(query.toLowerCase())));
  const filteredObjects = $derived([
    ...roomObjects.map((item) => ({ id: item.id, name: item.name, locked: false })),
    ...source.objects.filter((item) => item.roomIds.includes(roomCode)).map((item) => ({ id: item.id, name: item.name, locked: true }))
  ].filter((item) => `${item.name} ${item.id}`.toLowerCase().includes(query.toLowerCase())));

  onMount(() => {
    const loaded = loadProject(source, localStorage);
    project = loaded.project;
    history = new ProjectHistory(source, project);
    selectedId = project.objects.find((item) => item.roomCode === '011')?.id ?? null;
    ready = true;
    if (loaded.error) {
      error = loaded.error;
      saveMessage = 'Nie zapisano — sprawdź komunikat';
    } else {
      persist();
    }
    void checkAgent();
  });

  function persist() {
    const result = saveProject(localStorage, project);
    saveMessage = result.ok ? 'Zapisano na tym urządzeniu' : 'Błąd zapisu lokalnego';
    if (!result.ok) {
      error = result.error;
    }
    canUndo = history.canUndo;
    canRedo = history.canRedo;
  }

  function apply(operations: Operation[], expectedRevision = project.revision) {
    if (!ready || busy) { return; }
    try {
      project = history.apply({ expectedRevision, operations });
      error = '';
      persist();
    } catch (cause) {
      error = cause instanceof Error ? cause.message : 'Nie udało się zmienić projektu.';
    }
  }

  function travel(direction: 'undo' | 'redo') {
    if (!ready || busy) { return; }
    project = direction === 'undo' ? history.undo() : history.redo();
    error = '';
    persist();
  }

  function view(type: typeof command.type) {
    command = { type, serial: command.serial + 1 };
  }

  function selectRoom(code: string) {
    roomCode = code;
    selectedId = null;
    showNavigator = false;
    view('room');
  }

  function selectObject(id: string) {
    selectedId = id;
    const object = project.objects.find((item) => item.id === id);
    const sourceObject = source.objects.find((item) => item.id === id);
    roomCode = object?.roomCode ?? sourceObject?.roomIds[0] ?? roomCode;
  }

  function add(kind: ObjectKind) {
    try {
      const object = createObject(source, roomCode, kind);
      apply([{ type: 'addObject', object }]);
      selectedId = object.id;
      leftTab = 'objects';
      query = '';
    } catch (cause) {
      error = cause instanceof Error ? cause.message : 'Nie udało się dodać obiektu.';
    }
  }

  function duplicate() {
    if (!selected) { return; }
    const copy = {
      ...selected,
      id: `design-${crypto.randomUUID()}`,
      name: `${selected.name} — kopia`,
      origin: 'user' as const,
      position: [selected.position[0] + 1, selected.position[1], selected.position[2]] as const
    };
    apply([{ type: 'addObject', object: copy }]);
    selectedId = copy.id;
  }

  function move(axis: number, value: number) {
    if (!selected) { return; }
    const position = [...selected.position] as [number, number, number];
    position[axis] = value;
    apply([{ type: 'moveObject', id: selected.id, position }]);
  }

  function resize(axis: number, value: number) {
    if (!selected) { return; }
    const dimensions = [...selected.dimensions] as [number, number, number];
    dimensions[axis] = value;
    apply([{ type: 'resizeObject', id: selected.id, dimensions }]);
  }

  function remove() {
    if (!selected) { return; }
    apply([{ type: 'removeObject', id: selected.id }]);
    selectedId = null;
  }

  function exportProject() {
    const url = URL.createObjectURL(new Blob([serializeProject(project)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `mia02-13-aranzacja-r${project.revision}.json`;
    link.click();
    URL.revokeObjectURL(url);
  }

  async function importProject(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (!file || busy) { return; }
    try {
      if (file.size > 1_000_000) { throw new Error('Plik projektu może mieć najwyżej 1 MB.'); }
      const imported = parseProject(source, JSON.parse(await file.text()));
      if (busy) { throw new Error('Poczekaj na zakończenie odpowiedzi Codexa przed importem.'); }
      project = history.replace(imported);
      selectedId = project.objects[0]?.id ?? null;
      error = '';
      persist();
    } catch (cause) {
      error = cause instanceof Error ? cause.message : 'Nieprawidłowy plik projektu.';
    }
    input.value = '';
  }

  function reset() {
    if (!ready || busy) { return; }
    project = history.replace(createProject(source));
    selectedId = project.objects[0]?.id ?? null;
    resetPending = false;
    persist();
  }

  async function checkAgent() {
    agentChecked = false;
    try {
      const response = await fetch('/api/codex/status');
      const status = await response.json();
      if (!response.ok) { throw new Error(status.error ?? 'Nie udało się połączyć z lokalnym Codexem.'); }
      const exhausted = [status.rateLimits?.primary, status.rateLimits?.secondary].some((window) => window?.usedPercent >= 100);
      agentAvailable = status.available === true && status.authenticated === true && !exhausted;
      agentMessage = [status.message, status.instruction].filter(Boolean).join(' ') || 'Uruchom bunx --bun @openai/codex login w terminalu.';
      models = (status.models ?? []).map((item: { id?: string; model?: string; displayName?: string }) => ({ id: item.id ?? item.model ?? '', label: item.displayName ?? item.model ?? item.id ?? '' })).filter((item: { id: string }) => item.id);
      if (!models.some((item) => item.id === model)) { model = models[0]?.id ?? ''; }
    } catch (cause) {
      agentAvailable = false;
      agentMessage = cause instanceof Error ? cause.message : 'Lokalny Codex jest niedostępny.';
    }
    agentChecked = true;
  }

  async function send() {
    const text = draft.trim();
    if (!text || busy || !agentAvailable) { return; }
    messages.push({ role: 'user', text });
    draft = '';
    busy = true;
    try {
      const response = await fetch('/api/codex/chat', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: text, model, project, selectedRoomCode: roomCode, selectedObjectId: selectedId, conversationId })
      });
      const answer = await response.json();
      if (!response.ok) { throw new Error(answer.error ?? 'Codex nie ukończył zmiany. Projekt pozostaje bez zmian.'); }
      const operations = answer.operations as Operation[];
      if (operations?.length) {
        project = history.apply({ expectedRevision: answer.expectedRevision, operations });
        persist();
        const added = operations.findLast((operation) => operation.type === 'addObject');
        if (added?.type === 'addObject') { selectedId = added.object.id; }
      }
      conversationId = answer.conversationId;
      messages.push({ role: 'assistant', text: answer.message || 'Zakończono.', changes: operations?.length ?? 0 });
    } catch (cause) {
      messages.push({ role: 'assistant', text: cause instanceof Error ? cause.message : 'Błąd połączenia z Codexem.' });
    } finally {
      busy = false;
      requestAnimationFrame(() => messageList?.scrollTo({ top: messageList.scrollHeight, behavior: 'smooth' }));
    }
  }

  function keydown(event: KeyboardEvent) {
    if (event.target instanceof HTMLElement && (event.target.matches('input,textarea,select') || event.target.isContentEditable)) { return; }
    const modifier = event.ctrlKey || event.metaKey;
    if (modifier && event.key.toLowerCase() === 'z') { event.preventDefault(); travel(event.shiftKey ? 'redo' : 'undo'); return; }
    if (modifier && event.key.toLowerCase() === 'y') { event.preventDefault(); travel('redo'); return; }
    if (modifier && event.key.toLowerCase() === 'd') { event.preventDefault(); if (!busy) { duplicate(); } return; }
    if (event.key === 'Delete' || event.key === 'Backspace') { if (selected && !busy) { event.preventDefault(); remove(); } return; }
    if (event.key === 'Escape') { selectedId = null; return; }
    if (modifier || event.altKey || walking) { return; }
    if (event.key.toLowerCase() === 't') { view('top'); }
    if (event.key.toLowerCase() === 'h') { view('home'); }
    if (event.key.toLowerCase() === 'f') { view('focus'); }
    if (selected && !busy && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
      event.preventDefault();
      const step = event.shiftKey ? 1 : 0.25;
      const axis = event.key === 'ArrowLeft' || event.key === 'ArrowRight' ? 0 : 2;
      const direction = event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 1;
      move(axis, selected.position[axis] + direction * step);
    }
  }
</script>

<svelte:head>
  <title>Atelier — projektowanie przestrzeni</title>
  <meta name="description" content="Lokalny warsztat aranżacji przestrzeni MIA02_13. Edycja w 3D i rozmowa z Codexem." />
</svelte:head>

<svelte:window onkeydown={keydown} />

<div class="workspace">
  <header class="app-header">
    <a href="/" class="brand" aria-label="Atelier — strona główna"><Cube /><span>atelier<span class="brand-dot">.</span></span></a>
    <div class="project-heading"><span class="project-title">Studium przestrzeni</span><span class="project-location">MIA02_13 <span aria-hidden="true">/</span> Poziom 00S</span></div>
    <span class="save-state" title={saveMessage}><Check />{saveMessage}</span>
    <nav class="header-actions" aria-label="Projekt">
      <div class="button-group"><button class="icon-button" title="Cofnij (Ctrl+Z)" aria-label="Cofnij" disabled={!canUndo || busy} onclick={() => travel('undo')}><ArrowCounterClockwise /></button><button class="icon-button" title="Ponów (Ctrl+Shift+Z)" aria-label="Ponów" disabled={!canRedo || busy} onclick={() => travel('redo')}><ArrowClockwise /></button></div>
      <button class="button quiet import-button" aria-label="Importuj" disabled={!ready || busy} onclick={() => fileInput.click()}><UploadSimple /><span>Importuj</span></button>
      <button class="button" aria-label="Eksportuj" disabled={!ready || busy} onclick={exportProject}><DownloadSimple /><span>Eksportuj</span></button>
      <input bind:this={fileInput} type="file" accept="application/json,.json" class="visually-hidden" aria-label="Importuj projekt JSON" onchange={importProject} />
    </nav>
  </header>

  <div class="work-area" class:navigator-open={showNavigator} class:inspector-open={showInspector}>
    <aside class="navigator" aria-label="Przestrzenie i obiekty">
      <div class="sidebar-heading"><h1>Projekt</h1><button class="icon-button mobile-close" aria-label="Zamknij listę" onclick={() => showNavigator = false}><X /></button><span class="local-label">Lokalny</span></div>
      <div class="tabs" role="tablist" aria-label="Nawigator"><button role="tab" aria-selected={leftTab === 'rooms'} onclick={() => { leftTab = 'rooms'; query = ''; }}>Przestrzenie <span>{source.rooms.length}</span></button><button role="tab" aria-selected={leftTab === 'objects'} onclick={() => { leftTab = 'objects'; query = ''; }}>Obiekty</button></div>
      <label class="search-field"><MagnifyingGlass /><input aria-label={leftTab === 'rooms' ? 'Szukaj pomieszczenia' : 'Szukaj obiektu'} bind:value={query} placeholder={leftTab === 'rooms' ? 'Szukaj przestrzeni…' : 'Szukaj w tej przestrzeni…'} /></label>
      <div class="navigator-list">
        {#if leftTab === 'rooms'}
          {#each filteredRooms as item (item.id)}
            <button class="room-row" class:active={roomCode === item.sourceCode} onclick={() => selectRoom(item.sourceCode)} aria-pressed={roomCode === item.sourceCode}>
              <SquaresFour /><span class="row-text"><span>{item.sourceCode === '011' ? 'Sala główna' : `Przestrzeń ${item.sourceCode}`}</span><span class="row-subtitle">{item.sourceCode}{item.flatStairPlaceholder ? ' · schody / wyłączona' : ''}</span></span><span class="room-area">{Math.round(item.netAreaM2)}<small> m²</small></span>
            </button>
          {/each}
        {:else}
          <p class="list-context">Przestrzeń {roomCode} · {roomObjects.length} elementów aranżacji</p>
          {#each filteredObjects as item (item.id)}
            <button class="object-row" data-object-id={item.id} class:active={selectedId === item.id} onclick={() => selectObject(item.id)} aria-pressed={selectedId === item.id}>{#if item.locked}<LockSimple />{:else}<Cube />{/if}<span class="row-text"><span>{item.name}</span><span class="row-subtitle">{item.locked ? 'Model źródłowy' : 'Aranżacja'}</span></span></button>
          {/each}
        {/if}
        {#if (leftTab === 'rooms' ? filteredRooms : filteredObjects).length === 0}<p class="empty-copy">Brak wyników. Zmień wyszukiwanie.</p>{/if}
      </div>
      <div class="source-note"><div><LockSimple /><span>Geometria architektury chroniona</span></div><p>Wykończenia można zmieniać. Rekonstrukcja planu 2D: wysokości są założone, schody i pochyłości nieodtworzone.</p><button class="text-button" disabled={!ready || busy} onclick={() => resetPending = !resetPending}>Przywróć aranżację demo</button>{#if resetPending}<div class="reset-confirm"><p>Zastąpić aranżację i wykończenia? Zmianę można cofnąć.</p><button class="button" onclick={reset}>Przywróć</button><button class="text-button" onclick={() => resetPending = false}>Anuluj</button></div>{/if}</div>
    </aside>

    <main class="studio">
      <div class="scene-heading"><div class="scene-title"><button class="icon-button navigator-toggle" aria-label="Pokaż przestrzenie" onclick={() => showNavigator = !showNavigator}><SquaresFour /></button><span>{roomCode === '011' ? 'Sala główna' : `Przestrzeń ${roomCode}`}</span><span class="scene-area">{roomCode} · {room.netAreaM2.toLocaleString('pl-PL', { maximumFractionDigits: 1 })} m²</span></div><button class="icon-button inspector-toggle" aria-label="Pokaż panel właściwości i AI" onclick={() => showInspector = !showInspector}><Stack /></button></div>
      <div class="scene-toolbar" aria-label="Narzędzia aranżacji"><span class="toolbar-label">Dodaj</span>{#each kinds as kind}<button class="add-button" disabled={!ready || busy || walking} title={kind.short} onclick={() => add(kind.id)}><Plus /><span>{kind.label}</span></button>{/each}</div>
      <div class="viewport-area">
        <Viewport {source} {project} {selectedId} {roomCode} {showCeilings} {command} onselect={selectObject} onroom={(code) => roomCode = code} onerror={(message) => error = message} onmodechange={(value) => walking = value} />
        <div class="view-tools" aria-label="Kamera"><button class="icon-button" title="Przywróć widok (H)" aria-label="Przywróć widok" onclick={() => view('home')}><House /></button><button class="icon-button" title="Widok z góry (T)" aria-label="Widok z góry" onclick={() => view('top')}><SquaresFour /></button><button class="icon-button" title="Przybliż zaznaczenie (F)" aria-label="Przybliż zaznaczenie" onclick={() => view('focus')}><ArrowsOut /></button><div class="tool-divider"></div><button class="icon-button" class:pressed={showCeilings} title="Pokaż sufity" aria-label="Pokaż sufity" aria-pressed={showCeilings} onclick={() => showCeilings = !showCeilings}><Stack /></button><button class="icon-button" class:pressed={walking} title="Spacer (WASD, wyjście Esc)" aria-label={walking ? 'Zakończ spacer' : 'Rozpocznij spacer'} aria-pressed={walking} onclick={() => view(walking ? 'orbit' : 'walk')}><PersonSimpleWalk /></button></div>
        <div class="canvas-caption"><span class="view-indicator"></span>{walking ? 'Spacer · WASD / strzałki · przeciągnij, by spojrzeć · Esc, by wyjść' : 'Perspektywa · przeciągnij, by obrócić · kółko, by przybliżyć'}</div>
        <div class="scale-note">Metry <span aria-hidden="true">·</span> Y-up</div>
      </div>
      <footer class="scene-status"><span><Cube />{selected?.name ?? original?.name ?? 'Kliknij obiekt w scenie'}</span><span>{project.objects.length} elementów aranżacji <span aria-hidden="true">·</span> Rewizja {project.revision}</span></footer>
      {#if error}<div class="error-bar" role="alert"><WarningCircle /><span>{error}</span><button class="icon-button" aria-label="Zamknij komunikat" onclick={() => error = ''}><X /></button></div>{/if}
    </main>

    <aside class="inspector" aria-label="Właściwości i asystent">
      <section class="properties" aria-label="Właściwości obiektu">
        <div class="panel-title"><h2>Właściwości</h2>{#if selected}<span class="local-label">{selected.origin === 'demo' ? 'Obiekt demo' : selected.origin === 'ai' ? 'Dodany przez AI' : 'Aranżacja'}</span>{:else if original}<LockSimple />{/if}</div>
        {#if selected}
          <div class="object-title"><Cube /><div><h3>{selected.name}</h3><p>Przestrzeń {selected.roomCode} · {kinds.find((kind) => kind.id === selected.kind)?.label}</p></div></div>
          <fieldset disabled={!ready || busy}>
            <div class="property-group"><h4>Położenie <span>m</span></h4><div class="triple-input">{#each ['X', 'Y', 'Z'] as axis, index}<label><span>{axis}</span><input type="number" step="0.25" aria-label={`Położenie ${axis}`} value={selected.position[index]} onchange={(event) => move(index, event.currentTarget.valueAsNumber)} /></label>{/each}</div></div>
            <div class="property-group"><h4>Wymiary <span>m</span></h4><div class="triple-input">{#each ['Szer.', 'Wys.', 'Gł.'] as axis, index}<label><span>{axis}</span><input type="number" min="0.05" max="20" step="0.1" aria-label={`Wymiar ${axis}`} value={selected.dimensions[index]} onchange={(event) => resize(index, event.currentTarget.valueAsNumber)} /></label>{/each}</div></div>
            <div class="property-pair"><label class="field-label">Obrót <div class="unit-input"><input type="number" step="15" aria-label="Obrót w stopniach" value={Math.round(selected.rotationY * 180 / Math.PI * 10) / 10} onchange={(event) => apply([{ type: 'rotateObject', id: selected!.id, rotationY: event.currentTarget.valueAsNumber * Math.PI / 180 }])} /><span>°</span></div></label><label class="field-label">Kolor <div class="color-input"><input type="color" aria-label="Kolor obiektu" value={selected.color} onchange={(event) => apply([{ type: 'setMaterial', id: selected!.id, color: event.currentTarget.value }])} /><span>{selected.color.toUpperCase()}</span></div></label></div>
            <div class="object-actions"><button class="button quiet" onclick={duplicate}><Copy />Duplikuj</button><button class="icon-button danger" aria-label="Usuń obiekt" title="Usuń (Delete)" onclick={remove}><Trash /></button><button class="icon-button" aria-label="Przybliż obiekt" title="Przybliż (F)" onclick={() => view('focus')}><ArrowsOut /></button></div>
          </fieldset>
        {:else if original && originalMaterial}
          <div class="object-title"><LockSimple /><div><h3>{original.name}</h3><p>Geometria chroniona · wykończenie edytowalne</p></div></div>
          {#if original.roomIds.some((code) => code !== roomCode)}<p class="inspector-hint">Wykończenie obejmuje cały element, także od strony przestrzeni {original.roomIds.filter((code) => code !== roomCode).join(', ')}.</p>{/if}
          <SurfaceEditor material={originalMaterial} disabled={!ready || busy} hasOverride={Boolean(project.materialOverrides[original.id])} hasSharedWalls={roomWalls.some((item) => item.roomIds.some((code) => code !== roomCode))}
            onapply={(material) => apply([{ type: 'setSurfaceMaterial', ids: [original!.id], material }])}
            onapplyToWalls={original.category === 'walls' ? (material) => apply([{ type: 'setSurfaceMaterial', ids: roomWalls.map((item) => item.id), material }]) : undefined} />
          <p class="inspector-hint">Położenie, obrót, wymiary i kolizje modelu źródłowego są zablokowane.</p>
          <dl class="source-properties"><div><dt>ID</dt><dd>{original.id}</dd></div><div><dt>Kategoria</dt><dd>{original.category}</dd></div><div><dt>Wysokość</dt><dd>{original.geometry.height} m · założona</dd></div><div><dt>Uchwyty CAD</dt><dd>{original.source.handles.join(', ') || 'Brak'}</dd></div></dl>
        {:else}
          <div class="empty-inspector"><ArrowsOut /><h3>Wybierz element</h3><p>Kliknij obiekt w scenie lub na liście. Dodaj własny element z paska nad widokiem.</p><button class="button" disabled={!ready || busy} onclick={() => add('showcase')}><Plus />Dodaj gablotę</button></div>
        {/if}
      </section>

      <section class="assistant" aria-label="Asystent projektowy">
        <div class="panel-title"><h2><Sparkle />Asystent projektu</h2><span class="connection-dot" class:connected={agentAvailable} title={agentAvailable ? 'Codex połączony' : 'Codex niedostępny'}></span></div>
        <div class="agent-context"><span>Przestrzeń {roomCode}</span><span>{selected ? '1 zaznaczony obiekt' : 'Kontekst pomieszczenia'}</span></div>
        <div class="messages" bind:this={messageList} role="log" aria-live="polite" aria-label="Rozmowa z Codexem">
          {#if messages.length === 0}<div class="assistant-intro"><div class="assistant-symbol"><Sparkle /></div><h3>Zaprojektujmy tę przestrzeń.</h3><p>Opisz zmianę. Codex może dodawać i ustawiać elementy w tej samej scenie.</p><button class="suggestion" disabled={!agentAvailable || busy} onclick={() => draft = 'Dodaj trzy gabloty w zaznaczonym pomieszczeniu i ustaw je w równym odstępie.'}>„Dodaj trzy gabloty w równych odstępach”<ArrowSquareOut /></button><p class="reversible-note"><ArrowCounterClockwise />Całą zmianę AI cofniesz jednym ruchem.</p></div>{/if}
          {#each messages as message}<div class="message" class:user-message={message.role === 'user'}><span class="message-author">{message.role === 'user' ? 'Ty' : 'Codex'}</span><p>{message.text}</p>{#if message.changes}<span class="change-receipt"><Check />Zastosowano {message.changes} operacji · jeden krok historii</span>{/if}</div>{/each}
          {#if busy}<div class="agent-working"><span class="working-dot"></span>Codex pracuje nad aranżacją…</div>{/if}
        </div>
        {#if !agentAvailable}<div class="agent-unavailable"><WarningCircle /><div><p>{agentMessage}</p>{#if agentChecked}<button class="text-button" onclick={checkAgent}>Sprawdź ponownie</button>{/if}</div></div>{/if}
        <form class="chat-form" onsubmit={(event) => { event.preventDefault(); void send(); }}>
          <label class="visually-hidden" for="chat-message">Wiadomość do Codexa</label><textarea id="chat-message" bind:value={draft} placeholder={agentAvailable ? 'Co zmieniamy w tej przestrzeni?' : 'Połącz Codexa, aby projektować rozmową'} disabled={!agentAvailable || busy} rows="2" onkeydown={(event) => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); void send(); } }}></textarea>
          <div class="chat-controls">{#if models.length}<select bind:value={model} disabled={busy} aria-label="Model Codex">{#each models as item}<option value={item.id}>{item.label}</option>{/each}</select>{:else}<span>Codex · konto ChatGPT</span>{/if}<button class="send-button" type="submit" aria-label="Wyślij wiadomość" disabled={!agentAvailable || busy || !draft.trim()}><PaperPlaneTilt /></button></div>
        </form>
      </section>
    </aside>
  </div>
</div>
