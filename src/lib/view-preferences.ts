import { m } from '#lib/paraglide/messages.js';
import type { RenderQuality } from './scene/lighting.js';

export interface ViewPreferences {
  readonly navigatorOpen: boolean;
  readonly inspectorOpen: boolean;
  readonly renderQuality: RenderQuality;
}

export const VIEW_STORAGE_KEY = 'atelier-view:v1';
export const DEFAULT_VIEW_PREFERENCES: ViewPreferences = {
  navigatorOpen: true,
  inspectorOpen: true,
  renderQuality: 'balanced'
};

/** Keep device-specific controls out of the portable arrangement and its history. */
export function loadViewPreferences(storage: Pick<Storage, 'getItem'>, layout: 'desktop' | 'compact'): { preferences: ViewPreferences; error?: string } {
  const defaults = { ...DEFAULT_VIEW_PREFERENCES, navigatorOpen: layout === 'desktop' };
  try {
    const stored = storage.getItem(VIEW_STORAGE_KEY);
    if (!stored) {
      return { preferences: defaults };
    }
    const value: unknown = JSON.parse(stored);
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      throw new Error('Invalid preferences');
    }
    const preferences = value as Record<string, unknown>;
    if (
      Object.keys(preferences).length !== 3 ||
      typeof preferences.navigatorOpen !== 'boolean' ||
      typeof preferences.inspectorOpen !== 'boolean' ||
      (preferences.renderQuality !== 'balanced' && preferences.renderQuality !== 'economy')
    ) {
      throw new Error('Invalid preferences');
    }
    return { preferences: { navigatorOpen: preferences.navigatorOpen, inspectorOpen: preferences.inspectorOpen, renderQuality: preferences.renderQuality } };
  } catch {
    return { preferences: defaults, error: m.err_view_load() };
  }
}

export function saveViewPreferences(storage: Pick<Storage, 'setItem'>, preferences: ViewPreferences): string | undefined {
  try {
    storage.setItem(VIEW_STORAGE_KEY, JSON.stringify(preferences));
  } catch {
    return m.err_view_save();
  }
}
