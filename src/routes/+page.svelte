<script lang="ts">
  import { onMount, tick, untrack } from 'svelte';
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
  import FrameCorners from '~icons/ph/frame-corners';
  import SlidersHorizontal from '~icons/ph/sliders-horizontal';
  import PaintBrush from '~icons/ph/paint-brush';
  import Lightbulb from '~icons/ph/lightbulb';
  import VirtualReality from '~icons/ph/virtual-reality';
  import Viewport from '#lib/components/Viewport.svelte';
  import SurfaceEditor from '#lib/components/SurfaceEditor.svelte';
  import LanguageSwitcher from '#lib/components/LanguageSwitcher.svelte';
  import LightEditor from '#lib/components/LightEditor.svelte';
  import PropLibrary from '#lib/components/PropLibrary.svelte';
  import { loadProjectFile, parseProjectFile, saveProjectFile, serializeProjectFile } from '#lib/project-file.js';
  import { MAX_PROJECT_FILE_BYTES, MAX_SESSION_ASSET_DATA_CHARS, type AssetData, type AssetMeshes } from '#lib/props/types.js';
  import type { PropPreview } from '#lib/props/client.js';
  import { preparePropPlacement } from '#lib/props/placement.js';
  import { m } from '#lib/paraglide/messages.js';
  import { getLocale } from '#lib/paraglide/runtime.js';
  import { categoryLabel, kindLabel, objectLabel, lightKindLabel, lightLabel, vrStatusLabel } from '#lib/labels.js';
  import type { VrActions, VrStatus } from '#lib/scene/vr.js';
  import { LIGHT_KINDS, MAX_LIGHTS, type LightKind } from '#lib/lights.js';
  import { defaultDesignMaterial, defaultSurfaceMaterial } from '#lib/materials.js';
  import { DEFAULT_VIEW_PREFERENCES, loadViewPreferences, saveViewPreferences, type ViewPreferences } from '#lib/view-preferences.js';
  import {
    createProject, createObject, createLight, ProjectHistory,
    type Project, type Operation, type PrimitiveObjectKind
  } from '#lib/project.js';
  import type { PageData } from './$types';

  let { data }: { data: PageData } = $props();
  const source = untrack(() => data.source);
  const kinds: { id: PrimitiveObjectKind; label: string; short: string }[] = [
    { id: 'showcase', label: kindLabel('showcase'), short: m.ui_showcase_description() },
    { id: 'pedestal', label: kindLabel('pedestal'), short: m.ui_pedestal_description() },
    { id: 'panel', label: kindLabel('panel'), short: m.ui_panel_description() },
    { id: 'bench', label: kindLabel('bench'), short: m.ui_bench_description() }
  ];

  let project = $state.raw<Project>(createProject(source));
  let assetData = $state.raw<AssetData>({});
  let assetMeshes = $state.raw<AssetMeshes>({});
  let history: ProjectHistory;
  let ready = $state(false);
  let selectedId = $state<string | null>('design-demo-1');
  let roomCode = $state('011');
  let leftTab = $state<'rooms' | 'objects'>('rooms');
  let query = $state('');
  let showCeilings = $state(false);
  let walking = $state(false);
  let preferences = $state<ViewPreferences>({ ...DEFAULT_VIEW_PREFERENCES });
  let focusMode = $state(false);
  const showNavigator = $derived(preferences.navigatorOpen && !focusMode);
  const showInspector = $derived(preferences.inspectorOpen && !focusMode);
  let canUndo = $state(false);
  let canRedo = $state(false);
  let saveMessage = $state(m.ui_project_opening());
  let projectSaved = $state(false);
  let error = $state('');
  let resetPending = $state(false);
  let fileInput: HTMLInputElement;
  let command = $state<{ type: 'top' | 'home' | 'room' | 'walk' | 'orbit' | 'focus'; serial: number }>({ type: 'room', serial: 0 });
  let messages = $state<{ role: 'user' | 'assistant'; text: string; changes?: number }[]>([]);
  let draft = $state('');
  let vrActions = $state.raw<VrActions | null>(null);
  let vrStatus = $state<VrStatus>('checking');
  const vrBusy = $derived(vrStatus === 'active' || vrStatus === 'entering');
  let agentBusy = $state(false);
  let dragBusy = $state(false);
  let propsOpen = $state(false);
  let importBusy = $state(false);
  const busy = $derived(agentBusy || vrBusy || dragBusy || propsOpen || importBusy);
  let agentChecked = $state(false);
  let agentAvailable = $state(false);
  let agentMessage = $state<string>(m.ui_codex_checking());
  let models = $state<{ id: string; label: string }[]>([]);
  let model = $state('');
  let conversationId = $state<string | undefined>();
  let messageList: HTMLDivElement;

  const room = $derived(source.rooms.find((item) => item.sourceCode === roomCode)!);
  const selected = $derived(project.objects.find((item) => item.id === selectedId));
  const selectedLight = $derived(project.lights.find((item) => item.id === selectedId));
  const original = $derived(source.objects.find((item) => item.id === selectedId));
  const originalMaterial = $derived(original ? project.materialOverrides[original.id] ?? defaultSurfaceMaterial(source, original) : null);
  const selectedMaterial = $derived(selected ? project.materialOverrides[selected.id] ?? defaultDesignMaterial(selected) : null);
  const roomObjects = $derived(project.objects.filter((item) => item.roomCode === roomCode));
  const roomWalls = $derived(source.objects.filter((item) => item.category === 'walls' && item.roomIds.includes(roomCode)));
  const filteredRooms = $derived(source.rooms.filter((item) => `${item.sourceCode} ${item.name} ${item.sourceCode === '011' ? m.ui_main_hall() : m.ui_room_name({ code: item.sourceCode })}`.toLocaleLowerCase(getLocale()).includes(query.toLocaleLowerCase(getLocale()))));
  const filteredObjects = $derived([
    ...roomObjects.map((item) => ({ id: item.id, name: objectLabel(item), locked: false, light: false })),
    ...project.lights.filter((item) => item.roomCode === roomCode).map((item) => ({ id: item.id, name: lightLabel(item), locked: false, light: true })),
    ...source.objects.filter((item) => item.roomIds.includes(roomCode)).map((item) => ({ id: item.id, name: objectLabel(item), locked: true, light: false }))
  ].filter((item) => `${item.name} ${item.id}`.toLocaleLowerCase(getLocale()).includes(query.toLocaleLowerCase(getLocale()))));

  onMount(() => {
    let disposed = false;
    const view = loadViewPreferences(localStorage, matchMedia('(max-width: 1000px)').matches ? 'compact' : 'desktop');
    preferences = view.preferences;
    if (view.error) { error = view.error; }
    void loadProjectFile(source, localStorage).then((loaded) => {
      if (disposed) { return; }
      project = loaded.project;
      assetData = loaded.assetData;
      assetMeshes = loaded.meshes;
      history = new ProjectHistory(source, project);
      selectedId = project.objects.find((item) => item.roomCode === '011')?.id ?? null;
      ready = true;
      if (loaded.error) {
        error = loaded.error;
        saveMessage = m.ui_project_not_saved();
      } else { persist(); }
      void checkAgent();
    });
    return () => { disposed = true; };
  });

  function updateView(patch: Partial<ViewPreferences>) {
    preferences = { ...preferences, ...patch };
    const failure = saveViewPreferences(localStorage, preferences);
    if (failure) { error = failure; }
  }

  async function toggleFocus() {
    focusMode = !focusMode;
    await tick();
    if (focusMode) {
      document.querySelector<HTMLButtonElement>('[data-focus-return]')?.focus({ preventScroll: true });
    } else {
      document.querySelector<HTMLButtonElement>('[data-focus-toggle]')?.focus({ preventScroll: true });
    }
  }

  async function closeNavigator() {
    updateView({ navigatorOpen: false });
    await tick();
    document.querySelector<HTMLButtonElement>('[aria-controls="navigator-panel"]')?.focus({ preventScroll: true });
  }

  function persist() {
    // Retain data needed by undo/redo, not abandoned imported libraries.
    const retained = history.referencedAssetIds;
    assetData = Object.freeze(Object.fromEntries(Object.entries(assetData).filter(([id]) => retained.has(id))));
    assetMeshes = Object.freeze(Object.fromEntries(Object.entries(assetMeshes).filter(([id]) => retained.has(id))));
    const result = saveProjectFile(localStorage, project, assetData);
    projectSaved = result.ok;
    saveMessage = result.ok ? m.ui_project_saved() : m.ui_project_save_failed();
    if (!result.ok) {
      error = result.error;
    }
    canUndo = history.canUndo;
    canRedo = history.canRedo;
  }

  function apply(operations: Operation[], expectedRevision = project.revision) {
    if (!ready || busy) { return false; }
    try {
      project = history.apply({ expectedRevision, operations });
      error = '';
      persist();
      return true;
    } catch (cause) {
      error = cause instanceof Error ? cause.message : m.ui_project_change_failed();
      return false;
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
    if (matchMedia('(max-width: 1000px)').matches) { void closeNavigator(); }
    view('room');
  }

  function selectObject(id: string) {
    selectedId = id;
    const object = project.objects.find((item) => item.id === id);
    const light = project.lights.find((item) => item.id === id);
    const sourceObject = source.objects.find((item) => item.id === id);
    roomCode = object?.roomCode ?? light?.roomCode ?? sourceObject?.roomIds[0] ?? roomCode;
  }

  function addLight(kind: LightKind) {
    try {
      const light = createLight(source, roomCode, kind);
      if (!apply([{ type: 'addLight', light }])) { return; }
      selectedId = light.id;
      leftTab = 'objects';
      query = '';
      updateView({ inspectorOpen: true });
    } catch (cause) {
      error = cause instanceof Error ? cause.message : m.ui_object_add_failed();
    }
  }

  function add(kind: PrimitiveObjectKind) {
    try {
      const object = createObject(source, roomCode, kind);
      apply([{ type: 'addObject', object }]);
      selectedId = object.id;
      leftTab = 'objects';
      query = '';
    } catch (cause) {
      error = cause instanceof Error ? cause.message : m.ui_object_add_failed();
    }
  }

  function addProp(assetId: string, preview: PropPreview | null): boolean {
    if (!ready || agentBusy || vrBusy || dragBusy || importBusy) { return false; }
    try {
      const prepared = preparePropPlacement(source, project, { assetId, roomCode, preview: preview?.result ?? null, assetData });
      const next = history.apply(prepared.batch);
      assetData = prepared.assetData;
      assetMeshes = Object.freeze({ ...assetMeshes, ...preview?.meshes });
      project = next;
      selectedId = prepared.object.id;
      leftTab = 'objects';
      query = '';
      error = '';
      persist();
      view('focus');
      return true;
    } catch (cause) {
      error = cause instanceof Error ? cause.message : m.ui_object_add_failed();
      return false;
    }
  }

  function duplicate() {
    if (selectedLight) {
      const light = {
        ...selectedLight,
        id: `light-${crypto.randomUUID()}`,
        name: m.ui_object_copy_name({ name: lightLabel(selectedLight) }),
        origin: 'user' as const,
        position: [selectedLight.position[0] + 0.5, selectedLight.position[1], selectedLight.position[2]] as const,
        target: [selectedLight.target[0] + 0.5, selectedLight.target[1], selectedLight.target[2]] as const
      };
      if (apply([{ type: 'addLight', light }])) { selectedId = light.id; }
      return;
    }
    if (!selected) { return; }
    const copy = {
      ...selected,
      id: `design-${crypto.randomUUID()}`,
      name: m.ui_object_copy_name({ name: objectLabel(selected) }),
      origin: 'user' as const,
      position: [selected.position[0] + 1, selected.position[1], selected.position[2]] as const
    };
    const operations: Operation[] = [{ type: 'addObject', object: copy }];
    const material = project.materialOverrides[selected.id];
    if (material) { operations.push({ type: 'setSurfaceMaterial', ids: [copy.id], material }); }
    apply(operations);
    selectedId = copy.id;
  }

  function move(axis: number, value: number) {
    if (selectedLight) {
      const position = [...selectedLight.position] as [number, number, number];
      const target = [...selectedLight.target] as [number, number, number];
      target[axis] = target[axis]! + value - position[axis]!;
      position[axis] = value;
      apply([{ type: 'updateLight', id: selectedLight.id, patch: { position, target } }]);
      return;
    }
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
    if (selectedLight) {
      if (apply([{ type: 'removeLight', id: selectedLight.id }])) { selectedId = null; }
      return;
    }
    if (!selected) { return; }
    apply([{ type: 'removeObject', id: selected.id }]);
    selectedId = null;
  }

  function exportProject() {
    let text: string;
    try { text = serializeProjectFile(project, assetData); }
    catch (cause) { error = cause instanceof Error ? cause.message : m.ui_import_invalid(); return; }
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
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
    const expectedRevision = project.revision;
    importBusy = true;
    try {
      if (file.size > MAX_PROJECT_FILE_BYTES) { throw new Error(m.ui_import_too_large()); }
      const imported = await parseProjectFile(source, JSON.parse(await file.text()));
      if (agentBusy || vrBusy || dragBusy || project.revision !== expectedRevision) { throw new Error(m.ui_import_wait_for_codex()); }
      const nextData = { ...assetData, ...imported.assetData };
      if (Object.values(nextData).reduce((sum, data) => sum + data.length, 0) > MAX_SESSION_ASSET_DATA_CHARS) { throw new Error(m.prop_cache_full()); }
      const next = history.replace(imported.project);
      assetData = Object.freeze(nextData);
      assetMeshes = Object.freeze({ ...assetMeshes, ...imported.meshes });
      project = next;
      selectedId = project.objects[0]?.id ?? null;
      error = '';
      persist();
    } catch (cause) {
      error = cause instanceof Error ? cause.message : m.ui_import_invalid();
    } finally {
      importBusy = false;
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
      if (!response.ok) { throw new Error(status.error ?? m.ui_codex_connect_failed()); }
      const exhausted = [status.rateLimits?.primary, status.rateLimits?.secondary].some((window) => window?.usedPercent >= 100);
      agentAvailable = status.available === true && status.authenticated === true && !exhausted;
      agentMessage = [status.message, status.instruction].filter(Boolean).join(' ') || m.ui_codex_login_instruction();
      models = (status.models ?? []).map((item: { id?: string; model?: string; displayName?: string }) => ({ id: item.id ?? item.model ?? '', label: item.displayName ?? item.model ?? item.id ?? '' })).filter((item: { id: string }) => item.id);
      if (!models.some((item) => item.id === model)) { model = models[0]?.id ?? ''; }
    } catch (cause) {
      agentAvailable = false;
      agentMessage = cause instanceof Error ? cause.message : m.ui_codex_unavailable();
    }
    agentChecked = true;
  }

  async function send() {
    const text = draft.trim();
    if (!text || busy || !agentAvailable) { return; }
    messages.push({ role: 'user', text });
    draft = '';
    agentBusy = true;
    try {
      const response = await fetch('/api/codex/chat', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: text, model, project, selectedRoomCode: roomCode, selectedObjectId: selectedId, conversationId })
      });
      const answer = await response.json();
      if (!response.ok) { throw new Error(answer.error ?? m.ui_codex_change_failed()); }
      const operations = answer.operations as Operation[];
      if (operations?.length) {
        project = history.apply({ expectedRevision: answer.expectedRevision, operations });
        persist();
        const added = operations.findLast((operation) => operation.type === 'addObject' || operation.type === 'addLight');
        if (added?.type === 'addObject') { selectedId = added.object.id; }
        if (added?.type === 'addLight') { selectedId = added.light.id; }
      }
      conversationId = answer.conversationId;
      messages.push({ role: 'assistant', text: answer.message || m.ui_codex_done(), changes: operations?.length ?? 0 });
    } catch (cause) {
      messages.push({ role: 'assistant', text: cause instanceof Error ? cause.message : m.ui_codex_connection_error() });
    } finally {
      agentBusy = false;
      requestAnimationFrame(() => messageList?.scrollTo({ top: messageList.scrollHeight, behavior: 'smooth' }));
    }
  }

  function keydown(event: KeyboardEvent) {
    if (dragBusy || propsOpen || importBusy) { return; }
    if (event.target instanceof HTMLElement && (event.target.matches('input,textarea,select') || event.target.isContentEditable)) { return; }
    const modifier = event.ctrlKey || event.metaKey;
    if (modifier && event.key.toLowerCase() === 'z') { event.preventDefault(); travel(event.shiftKey ? 'redo' : 'undo'); return; }
    if (modifier && event.key.toLowerCase() === 'y') { event.preventDefault(); travel('redo'); return; }
    if (modifier && event.key.toLowerCase() === 'd') { event.preventDefault(); if (!busy) { duplicate(); } return; }
    if (event.key === 'Delete' || event.key === 'Backspace') { if ((selected || selectedLight) && !busy) { event.preventDefault(); remove(); } return; }
    if (event.key === 'Escape') {
      if (focusMode && !walking) { void toggleFocus(); return; }
      selectedId = null; return;
    }
    if (!modifier && !event.altKey && event.key.toLowerCase() === 'v' && !event.repeat) { event.preventDefault(); void toggleFocus(); return; }
    if (modifier || event.altKey || walking) { return; }
    if (event.key.toLowerCase() === 't') { view('top'); }
    if (event.key.toLowerCase() === 'h') { view('home'); }
    if (event.key.toLowerCase() === 'f') { view('focus'); }
    if ((selected || selectedLight) && !busy && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
      event.preventDefault();
      const step = event.shiftKey ? 1 : 0.25;
      const axis = event.key === 'ArrowLeft' || event.key === 'ArrowRight' ? 0 : 2;
      const direction = event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 1;
      move(axis, (selected ?? selectedLight)!.position[axis] + direction * step);
    }
  }
</script>

<svelte:head>
  <title>{m.ui_page_title()}</title>
  <meta name="description" content={m.ui_page_description()} />
</svelte:head>

<svelte:window onkeydown={keydown} />

<div class="workspace" class:focus-mode={focusMode}>
  <header class="app-header">
    <a href="/" class="brand" aria-label={m.ui_home_label()}><Cube /><span>atelier<span class="brand-dot">.</span></span></a>
    <div class="project-heading"><span class="project-title">{m.ui_project_title()}</span><span class="project-location">MIA02_13 <span aria-hidden="true">/</span> {m.ui_level()}</span></div>
    <span class="save-state" title={saveMessage}><Check />{saveMessage}</span>
    <nav class="header-actions" aria-label={m.ui_project()}>
    <LanguageSwitcher disabled={busy || !ready} unsaved={!projectSaved} />
      <div class="button-group"><button class="icon-button" title={m.ui_undo_shortcut()} aria-label={m.ui_undo()} disabled={!canUndo || busy} onclick={() => travel('undo')}><ArrowCounterClockwise /></button><button class="icon-button" title={m.ui_redo_shortcut()} aria-label={m.ui_redo()} disabled={!canRedo || busy} onclick={() => travel('redo')}><ArrowClockwise /></button></div>
      <button class="button quiet import-button" aria-label={m.ui_import()} disabled={!ready || busy} onclick={() => fileInput.click()}><UploadSimple /><span>{m.ui_import()}</span></button>
      <button class="button" aria-label={m.ui_export()} disabled={!ready || busy} onclick={exportProject}><DownloadSimple /><span>{m.ui_export()}</span></button>
      <input bind:this={fileInput} type="file" accept="application/json,.json" class="visually-hidden" aria-label={m.ui_import_json()} onchange={importProject} />
    </nav>
  </header>

  <div class="work-area" class:navigator-open={showNavigator} class:inspector-open={showInspector}>
    <aside class="navigator" id="navigator-panel" hidden={!showNavigator} aria-label={m.ui_spaces_objects()}>
      <div class="sidebar-heading"><h1>{m.ui_project()}</h1><button class="icon-button mobile-close" aria-label={m.ui_close_list()} onclick={closeNavigator}><X /></button><span class="local-label">{m.ui_local()}</span></div>
      <div class="tabs" role="tablist" aria-label={m.ui_navigator()}><button role="tab" aria-selected={leftTab === 'rooms'} onclick={() => { leftTab = 'rooms'; query = ''; }}>{m.ui_spaces()} <span>{source.rooms.length}</span></button><button role="tab" aria-selected={leftTab === 'objects'} onclick={() => { leftTab = 'objects'; query = ''; }}>{m.ui_objects()}</button></div>
      <label class="search-field"><MagnifyingGlass /><input aria-label={leftTab === 'rooms' ? m.ui_search_room() : m.ui_search_object()} bind:value={query} placeholder={leftTab === 'rooms' ? m.ui_search_spaces_placeholder() : m.ui_search_objects_placeholder()} /></label>
      <div class="navigator-list">
        {#if leftTab === 'rooms'}
          {#each filteredRooms as item (item.id)}
            <button class="room-row" class:active={roomCode === item.sourceCode} onclick={() => selectRoom(item.sourceCode)} aria-pressed={roomCode === item.sourceCode}>
              <SquaresFour /><span class="row-text"><span>{item.sourceCode === '011' ? m.ui_main_hall() : m.ui_room_name({ code: item.sourceCode })}</span><span class="row-subtitle">{item.sourceCode}{item.flatStairPlaceholder ? m.ui_stairs_excluded() : ''}</span></span><span class="room-area">{Math.round(item.netAreaM2).toLocaleString(getLocale())}<small> m²</small></span>
            </button>
          {/each}
        {:else}
          <p class="list-context">{m.ui_room_name({ code: roomCode })} · {m.ui_furnishing_count({ count: roomObjects.length })}</p>
          {#each filteredObjects as item (item.id)}
            <button class="object-row" data-object-id={item.id} class:active={selectedId === item.id} onclick={() => selectObject(item.id)} aria-pressed={selectedId === item.id}>{#if item.locked}<LockSimple />{:else if item.light}<Lightbulb />{:else}<Cube />{/if}<span class="row-text"><span>{item.name}</span><span class="row-subtitle">{item.locked ? m.ui_source_model() : item.light ? m.light_group() : m.ui_furnishing()}</span></span></button>
          {/each}
        {/if}
        {#if (leftTab === 'rooms' ? filteredRooms : filteredObjects).length === 0}<p class="empty-copy">{m.ui_no_results()}</p>{/if}
      </div>
      <div class="source-note"><div><LockSimple /><span>{m.ui_architecture_protected()}</span></div><p>{m.ui_source_caveat()}</p><button class="text-button" disabled={!ready || busy} onclick={() => resetPending = !resetPending}>{m.ui_reset_demo()}</button>{#if resetPending}<div class="reset-confirm"><p>{m.ui_reset_confirmation()}</p><button class="button" onclick={reset}>{m.ui_reset()}</button><button class="text-button" onclick={() => resetPending = false}>{m.ui_cancel()}</button></div>{/if}</div>
    </aside>

    <main class="studio">
      <div class="scene-heading"><div class="scene-title"><button class="icon-button navigator-toggle" aria-label={showNavigator ? m.ui_hide_spaces() : m.ui_show_spaces()} title={m.ui_spaces_objects()} aria-expanded={showNavigator} aria-controls="navigator-panel" onclick={() => updateView({ navigatorOpen: !preferences.navigatorOpen })}><SquaresFour /></button><span>{roomCode === '011' ? m.ui_main_hall() : m.ui_room_name({ code: roomCode })}</span><span class="scene-area">{roomCode} · {room.netAreaM2.toLocaleString(getLocale(), { maximumFractionDigits: 1 })} m²</span></div><div class="header-actions"><button class="icon-button" data-focus-toggle aria-label={m.ui_focus_mode()} title={m.ui_focus_shortcut()} aria-pressed={focusMode} onclick={toggleFocus}><FrameCorners /></button><button class="icon-button inspector-toggle" aria-label={showInspector ? m.ui_hide_inspector() : m.ui_show_inspector()} title={m.ui_properties_assistant()} aria-expanded={showInspector} aria-controls="inspector-panel" onclick={() => updateView({ inspectorOpen: !preferences.inspectorOpen })}><Stack /></button></div></div>
      <div class="scene-toolbar" aria-label={m.ui_furnishing_tools()}><span class="toolbar-label">{m.ui_add()}</span>{#each kinds as kind}<button class="add-button" disabled={!ready || busy || walking} title={kind.short} onclick={() => add(kind.id)}><Plus /><span>{kind.label}</span></button>{/each}
        <button class="add-button" disabled={!ready || busy || walking} onclick={() => { error = ''; propsOpen = true; }}><Cube /><span>{m.prop_library()}</span></button>
        <label class="light-add"><Lightbulb /><span class="visually-hidden">{m.light_add()}</span><select class="select-field" aria-label={m.light_add()} disabled={!ready || busy || walking || project.lights.length >= MAX_LIGHTS} value="" onchange={(event) => { const kind = LIGHT_KINDS.find((item) => item === event.currentTarget.value); if (kind) { addLight(kind); } event.currentTarget.value = ''; }}><option value="" disabled>{m.light_add()}</option>{#each LIGHT_KINDS as kind}<option value={kind}>{lightKindLabel(kind)}</option>{/each}</select></label></div>
      <div class="viewport-area">
        <Viewport {source} {project} {assetMeshes} {selectedId} {roomCode} {showCeilings} {command} renderQuality={preferences.renderQuality} onselect={selectObject} onroom={(code) => roomCode = code} onerror={(message) => error = message} onmodechange={(value) => walking = value} onvrready={(actions) => vrActions = actions} onvrstatus={(status) => vrStatus = status} canEdit={ready && !agentBusy && !vrBusy && !propsOpen && !importBusy} onedit={(batch) => apply([...batch.operations], batch.expectedRevision)} ondragchange={(active) => dragBusy = active} />
        {#if focusMode}<button class="button focus-return" data-focus-return title={m.ui_show_tools_shortcut()} onclick={toggleFocus}><FrameCorners />{m.ui_show_tools()}</button>{/if}
        <details class="view-settings">
          <summary title={m.ui_view_settings()}><SlidersHorizontal /><span class="visually-hidden">{m.ui_view_settings()}</span></summary>
          <div class="view-settings-content">
            <label class="field-label">{m.ui_render_quality()}<select class="select-field" aria-label={m.ui_render_quality()} value={preferences.renderQuality} disabled={vrBusy} onchange={(event) => updateView({ renderQuality: event.currentTarget.value as ViewPreferences['renderQuality'] })}><option value="balanced">{m.ui_render_balanced()}</option><option value="economy">{m.ui_render_economy()}</option></select></label>
            <p>{m.ui_render_economy_description()}</p>
            <label class="field-label property-group">{m.light_daylight()}<div class="unit-input"><input type="number" aria-label={m.light_daylight()} min="0" max="100" step="10" value={Math.round(project.lighting.daylight * 100)} disabled={!ready || busy} onchange={(event) => apply([{ type: 'setLighting', daylight: event.currentTarget.valueAsNumber / 100 }])} /><span>%</span></div></label>
            <p>{m.light_daylight_help()}</p><p>{m.light_limits({ maximum: MAX_LIGHTS })}</p>
            <a class="text-button" href="/vr"><VirtualReality />{m.vr_open_viewer()}</a>
            <p role="status">{vrStatusLabel(vrStatus)}</p><p>{m.vr_economy()}</p><p>{m.vr_safety()}</p>
          </div>
        </details>
        <div class="view-tools" aria-label={m.ui_camera()}><button class="icon-button" title={m.ui_home_view_shortcut()} aria-label={m.ui_home_view()} onclick={() => view('home')}><House /></button><button class="icon-button" title={m.ui_top_view_shortcut()} aria-label={m.ui_top_view()} onclick={() => view('top')}><SquaresFour /></button><button class="icon-button" title={m.ui_focus_selection_shortcut()} aria-label={m.ui_focus_selection()} onclick={() => view('focus')}><ArrowsOut /></button><div class="tool-divider"></div><button class="icon-button" class:pressed={showCeilings} title={m.ui_show_ceilings()} aria-label={m.ui_show_ceilings()} aria-pressed={showCeilings} onclick={() => showCeilings = !showCeilings}><Stack /></button><button class="icon-button" class:pressed={walking} title={m.ui_walk_shortcut()} aria-label={walking ? m.ui_walk_end() : m.ui_walk_start()} aria-pressed={walking} onclick={() => view(walking ? 'orbit' : 'walk')}><PersonSimpleWalk /></button><button class="icon-button" title={vrStatusLabel(vrStatus)} aria-label={vrStatus === 'active' ? m.vr_exit() : m.vr_enter()} aria-pressed={vrStatus === 'active'} disabled={!vrActions || agentBusy || dragBusy || (vrStatus !== 'ready' && vrStatus !== 'active')} onclick={() => { if (vrStatus === 'active') { void vrActions?.exit(); } else { error = ''; void vrActions?.enter(); } }}><VirtualReality /></button></div>
        <div class="canvas-caption" role="status"><span class="view-indicator"></span>{dragBusy ? m.ui_drag_help() : walking ? m.ui_walk_help() : m.ui_orbit_help()}</div>
        <div class="scale-note">{m.ui_metres()} <span aria-hidden="true">·</span> Y-up</div>
      </div>
      <footer class="scene-status"><span>{#if selectedLight}<Lightbulb />{:else}<Cube />{/if}{selected ? objectLabel(selected) : selectedLight ? lightLabel(selectedLight) : original ? objectLabel(original) : m.ui_click_object()}</span><span>{m.ui_furnishing_count({ count: project.objects.length })} <span aria-hidden="true">·</span> {m.ui_revision({ revision: project.revision })}</span></footer>
      {#if error}<div class="error-bar" role="alert"><WarningCircle /><span>{error}</span><button class="icon-button" aria-label={m.ui_close_message()} onclick={() => error = ''}><X /></button></div>{/if}
    </main>

    <aside class="inspector" id="inspector-panel" hidden={!showInspector} aria-label={m.ui_properties_assistant()}>
      <section class="properties" aria-label={m.ui_object_properties()}>
        <div class="panel-title"><h2>{m.ui_properties()}</h2>{#if selectedLight}<span class="local-label">{m.light_group()}</span>{:else if selected}<span class="local-label">{selected.origin === 'demo' ? m.ui_demo_object() : selected.origin === 'ai' ? m.ui_ai_object() : m.ui_furnishing()}</span>{:else if original}<LockSimple />{/if}</div>
        {#if selectedLight}
          <div class="object-title"><Lightbulb /><div><h3>{lightLabel(selectedLight)}</h3><p>{m.ui_room_name({ code: selectedLight.roomCode })} · {lightKindLabel(selectedLight.kind)}</p></div></div>
          <LightEditor light={selectedLight} disabled={!ready || busy} onapply={(patch) => apply([{ type: 'updateLight', id: selectedLight!.id, patch }])} onduplicate={duplicate} onremove={remove} onfocus={() => view('focus')} />
        {:else if selected}
          <div class="object-title"><Cube /><div><h3>{objectLabel(selected)}</h3><p>{m.ui_room_name({ code: selected.roomCode })} · {kindLabel(selected.kind)}</p></div></div>
          <fieldset disabled={!ready || busy}>
            <div class="property-group"><h4>{m.ui_position()} <span>m</span></h4><div class="triple-input">{#each ['X', 'Y', 'Z'] as axis, index}<label><span>{axis}</span><input type="number" step="0.25" aria-label={m.ui_position_axis({ axis })} value={selected.position[index]} onchange={(event) => move(index, event.currentTarget.valueAsNumber)} /></label>{/each}</div></div>
            <div class="property-group"><h4>{m.ui_dimensions()} <span>m</span></h4><div class="triple-input">{#each [m.ui_width_short(), m.ui_height_short(), m.ui_depth_short()] as axis, index}<label><span>{axis}</span><input type="number" min="0.05" max="20" step="0.1" aria-label={m.ui_dimension_axis({ axis })} value={selected.dimensions[index]} onchange={(event) => resize(index, event.currentTarget.valueAsNumber)} /></label>{/each}</div></div>
            <div class="property-pair"><label class="field-label">{m.ui_rotation()} <div class="unit-input"><input type="number" step="15" aria-label={m.ui_rotation_degrees()} value={Math.round(selected.rotationY * 180 / Math.PI * 10) / 10} onchange={(event) => apply([{ type: 'rotateObject', id: selected!.id, rotationY: event.currentTarget.valueAsNumber * Math.PI / 180 }])} /><span>°</span></div></label><label class="field-label">{m.ui_color()} <div class="color-input"><input type="color" aria-label={m.ui_object_color()} value={selected.color} onchange={(event) => apply([{ type: 'setMaterial', id: selected!.id, color: event.currentTarget.value }])} /><span>{selected.color.toUpperCase()}</span></div></label></div>
            <div class="object-actions"><button class="button quiet" onclick={duplicate}><Copy />{m.ui_duplicate()}</button><button class="icon-button danger" aria-label={m.ui_delete_object()} title={m.ui_delete_shortcut()} onclick={remove}><Trash /></button><button class="icon-button" aria-label={m.ui_focus_object()} title={m.ui_focus_object_shortcut()} onclick={() => view('focus')}><ArrowsOut /></button></div>
          </fieldset>
          {#if selectedMaterial}<details class="object-materials"><summary><PaintBrush />{m.ui_material_texture()}</summary>
            <SurfaceEditor material={selectedMaterial} disabled={!ready || busy} hasOverride={Boolean(project.materialOverrides[selected.id])} resetLabel={m.ui_reset_base_material()} onapply={(material) => apply([{ type: 'setSurfaceMaterial', ids: [selected!.id], material }])} />
          </details>{/if}
        {:else if original && originalMaterial}
          <div class="object-title"><LockSimple /><div><h3>{objectLabel(original)}</h3><p>{m.ui_geometry_locked_material_editable()}</p></div></div>
          {#if original.roomIds.some((code) => code !== roomCode)}<p class="inspector-hint">{m.ui_shared_object_material_note({ rooms: original.roomIds.filter((code) => code !== roomCode).join(', ') })}</p>{/if}
          <SurfaceEditor material={originalMaterial} disabled={!ready || busy} hasOverride={Boolean(project.materialOverrides[original.id])} hasSharedWalls={roomWalls.some((item) => item.roomIds.some((code) => code !== roomCode))}
            onapply={(material) => apply([{ type: 'setSurfaceMaterial', ids: [original!.id], material }])}
            onapplyToWalls={original.category === 'walls' ? (material) => apply([{ type: 'setSurfaceMaterial', ids: roomWalls.map((item) => item.id), material }]) : undefined} />
          <p class="inspector-hint">{m.ui_source_geometry_locked()}</p>
          <dl class="source-properties"><div><dt>ID</dt><dd>{original.id}</dd></div><div><dt>{m.ui_category()}</dt><dd>{categoryLabel(original.category)}</dd></div><div><dt>{m.ui_height()}</dt><dd>{m.ui_assumed_height({ height: original.geometry.height.toLocaleString(getLocale()) })}</dd></div><div><dt>{m.ui_cad_handles()}</dt><dd>{original.source.handles.join(', ') || m.ui_none()}</dd></div></dl>
        {:else}
          <div class="empty-inspector"><ArrowsOut /><h3>{m.ui_select_element()}</h3><p>{m.ui_select_element_help()}</p><button class="button" disabled={!ready || busy} onclick={() => add('showcase')}><Plus />{m.ui_add_showcase()}</button></div>
        {/if}
      </section>

      <section class="assistant" aria-label={m.ui_design_assistant()}>
        <div class="panel-title"><h2><Sparkle />{m.ui_project_assistant()}</h2><span class="connection-dot" class:connected={agentAvailable} title={agentAvailable ? m.ui_codex_connected() : m.ui_codex_disconnected()}></span></div>
        <div class="agent-context"><span>{m.ui_room_name({ code: roomCode })}</span><span>{selected || selectedLight || original ? m.ui_one_selected_object() : m.ui_room_context()}</span></div>
        <div class="messages" bind:this={messageList} role="log" aria-live="polite" aria-label={m.ui_codex_conversation()}>
          {#if messages.length === 0}<div class="assistant-intro"><div class="assistant-symbol"><Sparkle /></div><h3>{m.ui_assistant_intro_title()}</h3><p>{m.ui_assistant_intro_description()}</p><button class="suggestion" disabled={!agentAvailable || busy} onclick={() => draft = m.ui_suggestion_prompt()}>{m.ui_suggestion_label()}<ArrowSquareOut /></button><p class="reversible-note"><ArrowCounterClockwise />{m.ui_ai_undo_note()}</p></div>{/if}
          {#each messages as message}<div class="message" class:user-message={message.role === 'user'}><span class="message-author">{message.role === 'user' ? m.ui_you() : 'Codex'}</span><p>{message.text}</p>{#if message.changes}<span class="change-receipt"><Check />{m.ui_operations_applied({ count: message.changes })}</span>{/if}</div>{/each}
          {#if agentBusy}<div class="agent-working"><span class="working-dot"></span>{m.ui_codex_working()}</div>{/if}
        </div>
        {#if !agentAvailable}<div class="agent-unavailable"><WarningCircle /><div><p>{agentMessage}</p>{#if agentChecked}<button class="text-button" onclick={checkAgent}>{m.ui_check_again()}</button>{/if}</div></div>{/if}
        <form class="chat-form" onsubmit={(event) => { event.preventDefault(); void send(); }}>
          <label class="visually-hidden" for="chat-message">{m.ui_codex_message()}</label><textarea id="chat-message" bind:value={draft} placeholder={agentAvailable ? m.ui_chat_placeholder() : m.ui_chat_offline_placeholder()} disabled={!agentAvailable || busy} rows="2" onkeydown={(event) => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); void send(); } }}></textarea>
          <div class="chat-controls">{#if models.length}<select bind:value={model} disabled={busy} aria-label={m.ui_codex_model()}>{#each models as item}<option value={item.id}>{item.label}</option>{/each}</select>{:else}<span>{m.ui_codex_account()}</span>{/if}<button class="send-button" type="submit" aria-label={m.ui_send_message()} disabled={!agentAvailable || busy || !draft.trim()}><PaperPlaneTilt /></button></div>
        </form>
      </section>
    </aside>
  </div>
</div>
{#if propsOpen}<PropLibrary {source} {project} {assetMeshes} {roomCode} projectError={error} onclose={() => propsOpen = false} onadd={addProp} />{/if}
