<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import Cube from '~icons/ph/cube';
  import VirtualReality from '~icons/ph/virtual-reality';
  import UploadSimple from '~icons/ph/upload-simple';
  import House from '~icons/ph/house';
  import Stack from '~icons/ph/stack';
  import SquaresFour from '~icons/ph/squares-four';
  import PersonSimpleWalk from '~icons/ph/person-simple-walk';
  import WarningCircle from '~icons/ph/warning-circle';
  import Viewport from '#lib/components/Viewport.svelte';
  import LanguageSwitcher from '#lib/components/LanguageSwitcher.svelte';
  import { createProject, type Project } from '#lib/project.js';
  import { loadProjectFile, parseProjectFile } from '#lib/project-file.js';
  import { MAX_PROJECT_FILE_BYTES, type AssetMeshes } from '#lib/props/types.js';
  import { vrStatusLabel } from '#lib/labels.js';
  import { m } from '#lib/paraglide/messages.js';
  import type { VrActions, VrStatus } from '#lib/scene/vr.js';
  import type { PageData } from './$types';

  let { data }: { data: PageData } = $props();
  const source = untrack(() => data.source);
  let project = $state.raw<Project>(createProject(source));
  let assetMeshes = $state.raw<AssetMeshes>({});
  let importing = $state(false);
  let ready = $state(false);
  let error = $state('');
  let openedFile = $state('');
  let roomCode = $state('011');
  let actions = $state.raw<VrActions | null>(null);
  let status = $state<VrStatus>('checking');
  let showCeilings = $state(false);
  let walking = $state(false);
  let fileInput: HTMLInputElement;
  let command = $state<{ type: 'top' | 'home' | 'room' | 'walk' | 'orbit' | 'focus'; serial: number }>({ type: 'room', serial: 0 });
  const active = $derived(status === 'active' || status === 'entering');

  onMount(() => {
    let disposed = false;
    // Read the same-origin arrangement without rewriting it or its undo history.
    void loadProjectFile(source, localStorage).then((loaded) => {
      if (disposed) { return; }
      project = loaded.project;
      assetMeshes = loaded.meshes;
      error = loaded.error ?? '';
      ready = true;
    });
    return () => { disposed = true; };
  });

  function view(type: typeof command.type) {
    if (active) { return; }
    command = { type, serial: command.serial + 1 };
  }

  async function importProject(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (!file || active || importing) { return; }
    importing = true;
    try {
      if (file.size > MAX_PROJECT_FILE_BYTES) { throw new Error(m.ui_import_too_large()); }
      const imported = await parseProjectFile(source, JSON.parse(await file.text()));
      if (active) { return; }
      assetMeshes = imported.meshes;
      project = imported.project;
      openedFile = file.name;
      error = '';
      view('room');
    } catch (reason) {
      error = reason instanceof Error ? reason.message : m.ui_import_invalid();
    } finally {
      importing = false;
      input.value = '';
    }
  }
</script>

<svelte:head><title>{m.vr_page_title()}</title><meta name="description" content={m.vr_readonly()} /></svelte:head>

<main class="vr-page">
  <header class="vr-header">
    <a href="/vr" class="brand" aria-label={m.vr_viewer()}><Cube /><span>atelier<span class="brand-dot">.</span></span></a>
    <h1>{m.vr_viewer()}</h1>
    <label class="vr-room"><span class="visually-hidden">{m.ui_spaces()}</span><select class="select-field" aria-label={m.ui_spaces()} value={roomCode} disabled={active} onchange={(event) => { roomCode = event.currentTarget.value; view('room'); }}>{#each source.rooms as room}<option value={room.sourceCode}>{room.sourceCode} · {room.sourceCode === '011' ? m.ui_main_hall() : m.ui_room_name({ code: room.sourceCode })}{room.flatStairPlaceholder ? m.ui_stairs_excluded() : ''}</option>{/each}</select></label>
    <LanguageSwitcher disabled={active || importing} />
    <button class="button" disabled={!ready || active || importing} onclick={() => fileInput.click()}><UploadSimple /><span>{m.vr_import()}</span></button>
    <input bind:this={fileInput} class="visually-hidden" type="file" accept="application/json,.json" aria-label={m.ui_import_json()} onchange={importProject} />
    <button class="button vr-enter" aria-label={status === 'active' ? m.vr_exit() : m.vr_enter()} title={vrStatusLabel(status)} disabled={!ready || importing || !actions || (status !== 'ready' && status !== 'active')} onclick={() => { if (status === 'active') { void actions?.exit(); } else { error = ''; void actions?.enter(); } }}><VirtualReality />{status === 'active' ? m.vr_exit() : m.vr_enter()}</button>
  </header>
  <section class="vr-canvas" aria-label={m.vr_viewer()}>
    <Viewport {source} {project} {assetMeshes} selectedId={null} {roomCode} {showCeilings} {command} renderQuality="economy" onselect={() => {}} onvrready={(value) => actions = value} onvrstatus={(value) => status = value} onerror={(message) => error = message} onmodechange={(value) => walking = value} />
    <div class="view-tools" aria-label={m.ui_camera()}>
      <button class="icon-button" disabled={active} aria-label={m.ui_home_view()} title={m.ui_home_view()} onclick={() => view('home')}><House /></button>
      <button class="icon-button" disabled={active} aria-label={m.ui_top_view()} title={m.ui_top_view()} onclick={() => view('top')}><SquaresFour /></button>
      <button class="icon-button" disabled={active} aria-label={m.ui_show_ceilings()} title={m.ui_show_ceilings()} aria-pressed={showCeilings} onclick={() => showCeilings = !showCeilings}><Stack /></button>
      <button class="icon-button" disabled={active} aria-label={walking ? m.ui_walk_end() : m.ui_walk_start()} title={m.ui_walk_shortcut()} aria-pressed={walking} onclick={() => view(walking ? 'orbit' : 'walk')}><PersonSimpleWalk /></button>
    </div>
    {#if error}<div class="error-bar" role="alert"><WarningCircle /><span>{error}</span></div>{/if}
  </section>
  <footer class="vr-guide">
    <p class="vr-status" role="status"><VirtualReality />{vrStatusLabel(status)}</p>
    <p>{status === 'active' ? m.vr_safety() : m.vr_help()}</p>
    <p>{m.vr_readonly()}{openedFile ? ` ${m.vr_imported({ name: openedFile })}` : ''}</p>
    {#if status !== 'active'}<p>{m.vr_safety()}</p>{/if}
  </footer>
</main>

<style>
  .vr-page { height: 100dvh; display: grid; grid-template-rows: auto minmax(0, 1fr) auto; background: var(--canvas); }
  .vr-header { display: flex; align-items: center; flex-wrap: wrap; gap: var(--space-3); padding: var(--space-3) var(--space-5); background: var(--surface); border-bottom: 1px solid var(--line); }
  .vr-header h1 { margin-right: auto; }
  .vr-room { max-width: var(--sidebar-width); }
  .vr-enter { color: var(--accent); }
  .vr-canvas { position: relative; min-height: 0; }
  .vr-guide { padding: var(--space-3) var(--space-5); background: var(--surface); border-top: 1px solid var(--line); font-size: var(--text-sm); color: var(--muted); }
  .vr-guide p + p { margin-top: var(--space-1); }
  .vr-status { display: flex; align-items: center; gap: var(--space-2); color: var(--ink); }
  @media (max-width: 700px) {
    .vr-page { min-height: 100dvh; height: auto; grid-template-rows: auto minmax(50dvh, 1fr) auto; }
    .vr-header { padding: var(--space-3); gap: var(--space-2); }
    .vr-room { max-width: 100%; }
    .vr-guide { padding: var(--space-3); }
  }
</style>
