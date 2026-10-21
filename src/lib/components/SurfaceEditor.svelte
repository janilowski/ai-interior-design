<script lang="ts">
  import ArrowCounterClockwise from '~icons/ph/arrow-counter-clockwise';
  import { MATERIAL_FINISHES, MAX_BUMP_STRENGTH, type SurfaceMaterial } from '#lib/materials.js';
  import { finishLabel } from '#lib/labels.js';
  import { m } from '#lib/paraglide/messages.js';

  let { material, disabled, hasOverride, hasSharedWalls = false, resetLabel, onapply, onapplyToWalls }: {
    material: SurfaceMaterial;
    disabled: boolean;
    hasOverride: boolean;
    hasSharedWalls?: boolean;
    resetLabel?: string;
    onapply: (material: SurfaceMaterial | null) => void;
    onapplyToWalls?: (material: SurfaceMaterial) => void;
  } = $props();

  function chooseFinish(value: string) {
    const preset = MATERIAL_FINISHES.find((item) => item.value === value);
    if (!preset) { return; }
    onapply({ finish: preset.value, color: preset.color, roughness: preset.roughness, textureScale: preset.textureScale, bumpStrength: preset.bumpStrength });
  }
</script>

<fieldset {disabled} class="surface-editor">
  <label class="field-label property-group">
    {m.cmp_surface_finish()}
    <select class="select-field" aria-label={m.cmp_surface_finish()} value={material.finish} onchange={(event) => chooseFinish(event.currentTarget.value)}>
      {#each MATERIAL_FINISHES as preset}<option value={preset.value}>{finishLabel(preset.value)}</option>{/each}
    </select>
  </label>
  <div class="property-pair property-group">
    <label class="field-label">{m.cmp_surface_color()}
      <div class="color-input"><input type="color" aria-label={m.cmp_surface_color()} value={material.color} onchange={(event) => onapply({ ...material, color: event.currentTarget.value })} /><span>{material.color.toUpperCase()}</span></div>
    </label>
    <label class="field-label">{m.cmp_roughness()}
      <div class="unit-input"><input type="number" aria-label={m.cmp_surface_roughness()} title={m.cmp_roughness_help()} min="0" max="1" step="0.1" value={material.roughness} onchange={(event) => onapply({ ...material, roughness: event.currentTarget.valueAsNumber })} /></div>
    </label>
  </div>
  {#if material.finish !== 'paint'}
    <div class="property-pair property-group">
      <label class="field-label">{m.cmp_pattern_size()}
        <div class="unit-input"><input type="number" aria-label={m.cmp_pattern_size_metres()} min="0.1" max="5" step="0.1" value={material.textureScale} onchange={(event) => onapply({ ...material, textureScale: event.currentTarget.valueAsNumber })} /><span>m</span></div>
      </label>
      <label class="field-label">{m.cmp_bump()}
        <div class="unit-input"><input type="number" aria-label={m.cmp_bump_strength()} title={m.cmp_bump_help()} min="0" max={MAX_BUMP_STRENGTH} step="0.1" value={material.bumpStrength} onchange={(event) => onapply({ ...material, bumpStrength: event.currentTarget.valueAsNumber })} /></div>
      </label>
    </div>
    <p class="inspector-hint">{m.cmp_bump_help()}</p>
  {/if}
  {#if onapplyToWalls}
    <button class="button surface-room-action" onclick={() => onapplyToWalls?.(material)}>{m.cmp_apply_room_walls()}</button>
    {#if hasSharedWalls}<p class="inspector-hint">{m.cmp_shared_walls_notice()}</p>{/if}
  {/if}
  {#if hasOverride}<button class="text-button surface-reset" onclick={() => onapply(null)}><ArrowCounterClockwise />{resetLabel ?? m.cmp_restore_source_material()}</button>{/if}
</fieldset>
