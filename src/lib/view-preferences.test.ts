import { describe, expect, test } from 'bun:test';
import { DEFAULT_VIEW_PREFERENCES, VIEW_STORAGE_KEY, loadViewPreferences, saveViewPreferences } from './view-preferences';

describe('local view preferences', () => {
  test('keeps desktop panels open and compact navigation closed by default', () => {
    const storage = { getItem: () => null };
    expect(loadViewPreferences(storage, 'desktop').preferences).toEqual(DEFAULT_VIEW_PREFERENCES);
    expect(loadViewPreferences(storage, 'compact').preferences).toEqual({ ...DEFAULT_VIEW_PREFERENCES, navigatorOpen: false });
  });

  test('round-trips panel visibility and quality separately from the project', () => {
    const values = new Map<string, string>();
    const storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } };
    const preferences = { navigatorOpen: false, inspectorOpen: false, renderQuality: 'economy' as const };
    expect(saveViewPreferences(storage, preferences)).toBeUndefined();
    expect([...values.keys()]).toEqual([VIEW_STORAGE_KEY]);
    expect(loadViewPreferences(storage, 'desktop')).toEqual({ preferences });
  });

  test('rejects malformed, unknown and mistyped fields without replacing their storage', () => {
    for (const value of ['{', 'null', '[]', '{}', JSON.stringify({ ...DEFAULT_VIEW_PREFERENCES, renderQuality: 'ultra' }), JSON.stringify({ ...DEFAULT_VIEW_PREFERENCES, renderQuality: ['balanced'] }), JSON.stringify({ ...DEFAULT_VIEW_PREFERENCES, inspectorOpen: 'false' }), JSON.stringify({ ...DEFAULT_VIEW_PREFERENCES, extra: 1 })]) {
      const result = loadViewPreferences({ getItem: () => value }, 'desktop');
      expect(result.preferences).toEqual(DEFAULT_VIEW_PREFERENCES);
      expect(result.error).toBeDefined();
    }
  });

  test('storage failures do not prevent a usable view', () => {
    const storage = { getItem: (): string => { throw new Error('Denied'); }, setItem: () => { throw new Error('Full'); } };
    expect(loadViewPreferences(storage, 'compact').preferences.inspectorOpen).toBe(true);
    expect(saveViewPreferences(storage, DEFAULT_VIEW_PREFERENCES)).toMatch(/osobny zapis/);
  });
});
