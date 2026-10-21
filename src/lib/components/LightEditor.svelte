<script lang="ts">
  import Copy from '~icons/ph/copy';
  import Trash from '~icons/ph/trash';
  import ArrowsOut from '~icons/ph/arrows-out';
  import { MAX_LIGHT_POWER, MIN_LIGHT_RANGE, MAX_LIGHT_RANGE, MIN_LIGHT_ANGLE, MAX_LIGHT_ANGLE, type DesignLight, type LightPatch } from '#lib/lights.js';
  import { m } from '#lib/paraglide/messages.js';

  let { light, disabled, onapply, onduplicate, onremove, onfocus }: {
    light: DesignLight;
    disabled: boolean;
    onapply: (patch: LightPatch) => void;
    onduplicate: () => void;
    onremove: () => void;
    onfocus: () => void;
  } = $props();

  function move(field: 'position' | 'target', axis: number, value: number) {
    const position = [...light[field]] as [number, number, number];
    position[axis] = value;
    onapply({ [field]: position });
  }
</script>

<fieldset {disabled}>
  <label class="checkbox-field property-group"><input type="checkbox" checked={light.enabled} onchange={(event) => onapply({ enabled: event.currentTarget.checked })} />{m.light_enabled()}</label>
  <label class="field-label property-group">{m.light_name()}<input class="select-field" type="text" maxlength="100" value={light.name} onchange={(event) => onapply({ name: event.currentTarget.value })} /></label>
  <div class="property-group"><h4>{m.ui_position()} <span>m</span></h4><div class="triple-input">{#each ['X', 'Y', 'Z'] as axis, index}<label><span>{axis}</span><input type="number" step="0.1" aria-label={m.light_position_axis({ axis })} value={light.position[index]} onchange={(event) => move('position', index, event.currentTarget.valueAsNumber)} /></label>{/each}</div></div>
  <div class="property-pair property-group">
    <label class="field-label">{m.light_power()}<div class="unit-input"><input type="number" aria-label={m.light_power()} min="0" max={MAX_LIGHT_POWER} step="100" value={light.power} onchange={(event) => onapply({ power: event.currentTarget.valueAsNumber })} /><span>lm</span></div></label>
    <label class="field-label">{m.light_range()}<div class="unit-input"><input type="number" aria-label={m.light_range()} min={MIN_LIGHT_RANGE} max={MAX_LIGHT_RANGE} step="0.5" value={light.range} onchange={(event) => onapply({ range: event.currentTarget.valueAsNumber })} /><span>m</span></div></label>
  </div>
  <div class="property-pair property-group">
    <label class="field-label">{m.ui_color()}<div class="color-input"><input type="color" aria-label={m.light_color()} value={light.color} onchange={(event) => onapply({ color: event.currentTarget.value })} /><span>{light.color.toUpperCase()}</span></div></label>
    {#if light.kind !== 'point'}<label class="field-label">{m.light_beam_angle()}<div class="unit-input"><input type="number" aria-label={m.light_beam_angle()} min={Math.ceil(MIN_LIGHT_ANGLE * 360 / Math.PI)} max={MAX_LIGHT_ANGLE * 360 / Math.PI} step="5" value={Math.round(light.angle * 360 / Math.PI)} onchange={(event) => onapply({ angle: event.currentTarget.valueAsNumber * Math.PI / 360 })} /><span>°</span></div></label>{/if}
  </div>
  {#if light.kind !== 'point'}
    <div class="property-group"><h4>{m.light_target()} <span>m</span></h4><div class="triple-input">{#each ['X', 'Y', 'Z'] as axis, index}<label><span>{axis}</span><input type="number" step="0.1" aria-label={m.light_target_axis({ axis })} value={light.target[index]} onchange={(event) => move('target', index, event.currentTarget.valueAsNumber)} /></label>{/each}</div></div>
  {/if}
  <div class="object-actions"><button class="button quiet" onclick={onduplicate}><Copy />{m.ui_duplicate()}</button><button class="icon-button danger" aria-label={m.light_remove()} onclick={onremove}><Trash /></button><button class="icon-button" aria-label={m.ui_focus_object()} onclick={onfocus}><ArrowsOut /></button></div>
</fieldset>
<p class="inspector-hint">{light.kind === 'point' ? m.light_point_note() : m.light_shadow_note()}</p>
