<script lang="ts">
  import Translate from '~icons/ph/translate';
  import { m } from '#lib/paraglide/messages.js';
  import { getLocale, isLocale, setLocale } from '#lib/paraglide/runtime.js';

  let { disabled = false, unsaved = false }: { disabled?: boolean; unsaved?: boolean } = $props();
</script>

<label class="language-switcher" title={unsaved ? m.language_switch_unsaved() : m.language_switch_hint()}>
  <Translate />
  <span class="visually-hidden">{m.language_label()}</span>
  <select disabled={disabled || unsaved} value={getLocale()} onchange={(event) => {
    if (isLocale(event.currentTarget.value)) { setLocale(event.currentTarget.value); }
  }}>
    <option value="pl" lang="pl">Polski</option>
    <option value="en" lang="en">English</option>
    <option value="it" lang="it">Italiano</option>
  </select>
</label>

<style>
  .language-switcher { display: inline-flex; align-items: center; gap: var(--space-2); min-width: 0; }
  select { min-height: var(--control-height); max-width: var(--language-control-width); padding: var(--space-2); border: 1px solid var(--line-strong); border-radius: var(--radius-sm); background: var(--surface); font-size: var(--text-sm); }
  @media (max-width: 700px) { .language-switcher > :global(svg) { display: none; } }
</style>
