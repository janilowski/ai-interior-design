<script lang="ts">
  import { onDestroy, onMount, untrack } from 'svelte';
  import UploadSimple from '~icons/ph/upload-simple';
  import Plus from '~icons/ph/plus';
  import X from '~icons/ph/x';
  import type { Scene } from '#lib/model-types.js';
  import type { Project } from '#lib/project.js';
  import type { AssetMeshes } from '#lib/props/types.js';
  import { readPropFiles, type PropPreview as Preview } from '#lib/props/client.js';
  import { m } from '#lib/paraglide/messages.js';
  import { getLocale } from '#lib/paraglide/runtime.js';
  import PropPreview from './PropPreview.svelte';

  interface Props {
    source: Scene;
    project: Project;
    assetMeshes: AssetMeshes;
    roomCode: string;
    projectError?: string;
    onclose: () => void;
    onadd: (assetId: string, preview: Preview | null) => boolean;
  }
  let { source, project, assetMeshes, roomCode, projectError = '', onclose, onadd }: Props = $props();
  let dialog: HTMLDialogElement;
  let fileInput: HTMLInputElement;
  let files = $state.raw<readonly File[]>([]);
  let preview = $state.raw<Preview | null>(null);
  let selectedId = $state(untrack(() => project.assets[0]?.id ?? ''));
  let working = $state(false);
  let error = $state('');
  let unitScale = $state('1');
  let upAxis = $state<'z' | 'y'>('z');
  let request: AbortController | undefined;
  const assets = $derived(preview ? preview.result.props.map((prop) => prop.asset) : project.assets);
  const selected = $derived(assets.find((asset) => asset.id === selectedId));
  const mesh = $derived(selected ? preview?.meshes[selected.id] ?? assetMeshes[selected.id] : undefined);
  const quantity = $derived(preview?.result.props.find((prop) => prop.asset.id === selectedId)?.quantity);

  onMount(() => { dialog.showModal(); });
  onDestroy(() => { request?.abort(); });

  async function readFiles(selectedFiles: readonly File[]) {
    request?.abort();
    const controller = new AbortController();
    request = controller;
    files = selectedFiles;
    working = true;
    error = '';
    preview = null;
    try {
      const result = await readPropFiles(files, { unitScale: Number(unitScale), upAxis }, controller.signal);
      if (controller.signal.aborted) { return; }
      preview = result;
      selectedId = result.result.props[0]?.asset.id ?? '';
    } catch (cause) {
      if (!controller.signal.aborted) { error = m.prop_import_failed({ detail: cause instanceof Error ? cause.message : String(cause) }); }
    } finally {
      if (!controller.signal.aborted) { working = false; }
    }
  }

  function changeOptions() {
    if (files.length) { void readFiles(files); }
  }
</script>

<dialog bind:this={dialog} class="prop-dialog" aria-labelledby="prop-library-title" onclose={onclose}>
  <div class="prop-dialog-heading"><h2 id="prop-library-title">{m.prop_library()}</h2><button class="icon-button" aria-label={m.prop_close()} onclick={() => dialog.close()}><X /></button></div>
  <div class="prop-import-controls">
    <button class="button" disabled={working} onclick={() => fileInput.click()}><UploadSimple />{m.prop_choose_files()}</button>
    <input bind:this={fileInput} class="visually-hidden" type="file" multiple accept=".zip,.obj,.mtl" aria-label={m.prop_choose_files()} onchange={(event) => { const selected = [...(event.currentTarget.files ?? [])]; if (selected.length) { void readFiles(selected); } event.currentTarget.value = ''; }} />
    <label class="field-label">{m.prop_units()}<select class="select-field" bind:value={unitScale} disabled={working} onchange={changeOptions}><option value="1">{m.prop_metres()}</option><option value="0.001">{m.prop_millimetres()}</option><option value="0.3048">{m.prop_feet()}</option></select></label>
    <label class="field-label">{m.prop_axis()}<select class="select-field" bind:value={upAxis} disabled={working} onchange={changeOptions}><option value="z">Z-up</option><option value="y">Y-up</option></select></label>
  </div>
  <p class="prop-help">{m.prop_file_help()}</p>
  {#if working}<p class="prop-help" role="status">{m.prop_importing()}</p>{/if}
  {#if error || projectError}<p class="prop-error" role="alert">{error || projectError}</p>{/if}
  {#if preview}<p class="prop-help" role="status">{m.prop_summary({ count: preview.result.props.length, ignored: preview.result.ignoredGroups })} {m.prop_source({ name: preview.result.sourceName })}</p>{/if}
  {#if assets.length}
    <div class="prop-browser">
      <div class="prop-list" role="group" aria-label={m.prop_models()}>
        {#each assets as asset (asset.id)}
          <button class="prop-item" class:active={selectedId === asset.id} data-asset-id={asset.id} aria-pressed={selectedId === asset.id} disabled={working} onclick={() => selectedId = asset.id}>
            <span>{asset.name}</span>
            <small>{asset.dimensions.map((value) => value.toLocaleString(getLocale(), { maximumFractionDigits: 3 })).join(' × ')} m</small>
          </button>
        {/each}
      </div>
      {#if selected && mesh}
        <div class="prop-detail">
          <PropPreview {source} asset={selected} {mesh} />
          <p>{selected.name}</p>
          <p class="prop-help">{m.prop_source({ name: selected.sourceName })}{quantity ? ` · ${m.prop_instances({ count: quantity })}` : ''}</p>
          <p class="prop-help">{m.prop_preserve()}</p>
          <button class="button" disabled={working} onclick={() => { if (onadd(selected!.id, preview)) { dialog.close(); } }}><Plus />{m.prop_add({ code: roomCode })}</button>
        </div>
      {/if}
    </div>
  {:else if !working}<p class="prop-empty">{m.prop_empty()}</p>{/if}
</dialog>

<style>
  .prop-dialog { width: min(var(--prop-dialog-width), calc(100vw - var(--space-8))); max-height: calc(100dvh - var(--space-8)); padding: var(--space-5); border: 1px solid var(--line-strong); border-radius: var(--radius); background: var(--surface); color: var(--ink); font-size: var(--text-base); overflow: auto; }
  .prop-dialog::backdrop { background: var(--dialog-backdrop); }
  .prop-dialog-heading { display: flex; align-items: center; justify-content: space-between; gap: var(--space-4); margin-bottom: var(--space-4); }
  .prop-import-controls { display: flex; align-items: end; flex-wrap: wrap; gap: var(--space-3); }
  .prop-import-controls > button { margin-bottom: 0; }
  .prop-help { color: var(--muted); font-size: var(--text-sm); margin-top: var(--space-2); }
  .prop-error { color: var(--danger); margin-top: var(--space-3); }
  .prop-browser { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 2fr); gap: var(--space-5); margin-top: var(--space-4); }
  .prop-list { display: flex; flex-direction: column; gap: var(--space-1); max-height: var(--prop-list-height); overflow-y: auto; }
  .prop-item { display: flex; flex-direction: column; align-items: start; gap: var(--space-1); padding: var(--space-3); border-radius: var(--radius-sm); text-align: left; }
  .prop-item small { color: var(--muted); font-size: var(--text-sm); font-variant-numeric: tabular-nums; }
  .prop-item.active { background: var(--accent-soft); color: var(--accent); }
  .prop-item.active small { color: var(--selected-muted); }
  .prop-detail { min-width: 0; }
  .prop-detail > p:first-of-type { margin-top: var(--space-3); font-weight: 600; }
  .prop-detail > button { margin-top: var(--space-4); }
  .prop-empty { padding: var(--space-8) 0; color: var(--muted); }
  @media (max-width: 700px) {
    .prop-dialog { width: calc(100vw - var(--space-4)); max-height: calc(100dvh - var(--space-4)); padding: var(--space-4); }
    .prop-browser { grid-template-columns: minmax(0, 1fr); }
    .prop-list { max-height: var(--prop-mobile-list-height); }
  }
</style>
