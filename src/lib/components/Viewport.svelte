<script lang="ts">
  import { onMount } from 'svelte';
  import { Canvas } from '@threlte/core';
  import { AgXToneMapping, PCFShadowMap } from 'three';
  import type { Scene } from '#lib/model-types.js';
  import type { OperationBatch, Project } from '#lib/project.js';
  import type { AssetMeshes } from '#lib/props/types.js';
  import type { RenderQuality } from '#lib/scene/lighting.js';
  import { m } from '#lib/paraglide/messages.js';
  import SceneView from './Scene.svelte';
  import type { VrActions, VrStatus } from '#lib/scene/vr.js';

  interface Props {
    source: Scene;
    project: Project;
    selectedId: string | null;
    roomCode: string;
    onselect: (id: string) => void;
    onroom?: (code: string) => void;
    showCeilings: boolean;
    renderQuality?: RenderQuality;
    command: { type: 'top' | 'home' | 'room' | 'walk' | 'orbit' | 'focus'; serial: number };
    onerror?: (message: string) => void;
    onmodechange?: (walking: boolean) => void;
    onvrready?: (actions: VrActions | null) => void;
    onvrstatus?: (status: VrStatus) => void;
    canEdit?: boolean;
    onedit?: (batch: OperationBatch) => boolean;
    ondragchange?: (active: boolean) => void;
    assetMeshes?: AssetMeshes;
  }

  let props: Props = $props();
  let mounted = $state(false);
  let failure = $state('');
  let immersive = $state(false);

  onMount(() => { mounted = true; });

  function reportFailure(error: unknown): void {
    failure = m.cmp_viewport_start_failed({ reason: error instanceof Error ? error.message : String(error) });
    props.onerror?.(failure);
  }
</script>

<div class="viewport">
  {#if mounted}
    <svelte:boundary onerror={reportFailure}>
      <Canvas renderMode="on-demand" dpr={props.renderQuality === 'economy' ? 1 : [1, 1.5]} shadows={immersive || props.renderQuality === 'economy' ? false : PCFShadowMap} toneMapping={AgXToneMapping}>
        <SceneView {...props} onvrstatus={(status) => { immersive = status === 'active' || status === 'entering'; props.onvrstatus?.(status); }} />
      </Canvas>
      {#snippet failed()}
        <div class="viewport-message" role="alert">
          <strong>{m.cmp_viewport_unavailable()}</strong>
          <p>{failure || m.cmp_webgl_help()}</p>
        </div>
      {/snippet}
    </svelte:boundary>
  {:else}
    <div class="viewport-message" role="status">{m.cmp_model_loading()}</div>
  {/if}
</div>

<style>
  .viewport { position: relative; width: 100%; height: 100%; }
  .viewport-message { position: absolute; inset: 0; display: grid; align-content: center; justify-items: center; gap: var(--space-3); padding: var(--space-6); text-align: center; color: var(--muted); }
  .viewport-message p { max-width: var(--inspector-width); margin: 0; }
</style>
