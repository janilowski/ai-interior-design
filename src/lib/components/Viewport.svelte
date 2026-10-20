<script lang="ts">
  import { onMount } from 'svelte';
  import { Canvas } from '@threlte/core';
  import type { Scene } from '#lib/model-types.js';
  import type { Project } from '#lib/project.js';
  import SceneView from './Scene.svelte';

  interface Props {
    source: Scene;
    project: Project;
    selectedId: string | null;
    roomCode: string;
    onselect: (id: string) => void;
    onroom?: (code: string) => void;
    showCeilings: boolean;
    command: { type: 'top' | 'home' | 'room' | 'walk' | 'orbit' | 'focus'; serial: number };
    onerror?: (message: string) => void;
    onmodechange?: (walking: boolean) => void;
  }

  let props: Props = $props();
  let mounted = $state(false);
  let failure = $state('');

  onMount(() => { mounted = true; });

  function reportFailure(error: unknown): void {
    failure = `Nie udało się uruchomić widoku 3D. ${error instanceof Error ? error.message : String(error)}`;
    props.onerror?.(failure);
  }
</script>

<div class="viewport">
  {#if mounted}
    <svelte:boundary onerror={reportFailure}>
      <Canvas renderMode="on-demand" dpr={[1, 1.5]} shadows={false}>
        <SceneView {...props} />
      </Canvas>
      {#snippet failed()}
        <div class="viewport-message" role="alert">
          <strong>Widok 3D jest niedostępny</strong>
          <p>{failure || 'Włącz WebGL w przeglądarce i odśwież stronę. Edytor projektu pozostaje dostępny.'}</p>
        </div>
      {/snippet}
    </svelte:boundary>
  {:else}
    <div class="viewport-message" role="status">Przygotowywanie modelu…</div>
  {/if}
</div>

<style>
  .viewport { position: relative; width: 100%; height: 100%; }
  .viewport-message { position: absolute; inset: 0; display: grid; align-content: center; justify-items: center; gap: var(--space-3); padding: var(--space-6); text-align: center; color: var(--muted); }
  .viewport-message p { max-width: var(--inspector-width); margin: 0; }
</style>
