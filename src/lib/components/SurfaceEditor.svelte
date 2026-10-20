<script lang="ts">
  import ArrowCounterClockwise from '~icons/ph/arrow-counter-clockwise';
  import { MATERIAL_FINISHES, type SurfaceMaterial } from '#lib/materials.js';

  let { material, disabled, hasOverride, hasSharedWalls = false, onapply, onapplyToWalls }: {
    material: SurfaceMaterial;
    disabled: boolean;
    hasOverride: boolean;
    hasSharedWalls?: boolean;
    onapply: (material: SurfaceMaterial | null) => void;
    onapplyToWalls?: (material: SurfaceMaterial) => void;
  } = $props();

  function chooseFinish(value: string) {
    const preset = MATERIAL_FINISHES.find((item) => item.value === value);
    if (!preset) { return; }
    onapply({ finish: preset.value, color: preset.color, roughness: preset.roughness, textureScale: preset.textureScale });
  }
</script>

<fieldset {disabled} class="surface-editor">
  <label class="field-label property-group">
    Wykończenie powierzchni
    <select class="select-field" aria-label="Wykończenie powierzchni" value={material.finish} onchange={(event) => chooseFinish(event.currentTarget.value)}>
      {#each MATERIAL_FINISHES as preset}<option value={preset.value}>{preset.label}</option>{/each}
    </select>
  </label>
  <div class="property-pair property-group">
    <label class="field-label">Kolor powierzchni
      <div class="color-input"><input type="color" aria-label="Kolor powierzchni" value={material.color} onchange={(event) => onapply({ ...material, color: event.currentTarget.value })} /><span>{material.color.toUpperCase()}</span></div>
    </label>
    <label class="field-label">Szorstkość
      <div class="unit-input"><input type="number" aria-label="Szorstkość powierzchni" title="0 — gładka, 1 — matowa" min="0" max="1" step="0.1" value={material.roughness} onchange={(event) => onapply({ ...material, roughness: event.currentTarget.valueAsNumber })} /></div>
    </label>
  </div>
  {#if material.finish !== 'paint'}
    <label class="field-label property-group">Rozmiar wzoru
      <div class="unit-input"><input type="number" aria-label="Rozmiar wzoru w metrach" min="0.1" max="5" step="0.1" value={material.textureScale} onchange={(event) => onapply({ ...material, textureScale: event.currentTarget.valueAsNumber })} /><span>m</span></div>
    </label>
  {/if}
  {#if onapplyToWalls}
    <button class="button surface-room-action" onclick={() => onapplyToWalls?.(material)}>Zastosuj do ścian w tym pomieszczeniu</button>
    {#if hasSharedWalls}<p class="inspector-hint">Obejmuje też ściany współdzielone z innymi przestrzeniami.</p>{/if}
  {/if}
  {#if hasOverride}<button class="text-button surface-reset" onclick={() => onapply(null)}><ArrowCounterClockwise />Przywróć materiał źródłowy</button>{/if}
</fieldset>
