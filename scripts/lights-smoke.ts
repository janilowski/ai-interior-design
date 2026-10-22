import { chromium, expect, type Page } from '@playwright/test';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import pl from '../messages/pl.json';
import { PROJECT_STORAGE_KEY, type Project } from '../src/lib/project.js';
import type { LightKind } from '../src/lib/lights.js';

const DEMO_URL = process.env.DEMO_URL ?? 'http://127.0.0.1:5173';
const REVIEW_DIRECTORY = '.impeccable/review';
const BROWSER_TIMEOUT = 30_000;
const cacheDirectory = join(homedir(), '.cache', 'ms-playwright');
const cachedBrowsers = existsSync(cacheDirectory)
  ? (await readdir(cacheDirectory))
    .filter((name) => /^chromium-\d+$/.test(name))
    .sort((left, right) => right.localeCompare(left, undefined, { numeric: true }))
  : [];
const executablePath = [
  process.env.CHROMIUM_PATH,
  Bun.which('chromium'),
  Bun.which('chromium-browser'),
  Bun.which('google-chrome'),
  chromium.executablePath(),
  ...cachedBrowsers.map((name) => join(cacheDirectory, name, 'chrome-linux64', 'chrome'))
].find((candidate): candidate is string => Boolean(candidate && existsSync(candidate)));

if (!executablePath) {
  throw new Error('Chromium is missing. Set CHROMIUM_PATH or run bunx playwright install chromium.');
}

async function savedProject(page: Page): Promise<Project> {
  return page.evaluate((key) => {
    const saved = localStorage.getItem(key);
    if (!saved) { throw new Error('The project was not saved.'); }
    return JSON.parse(saved) as Project;
  }, PROJECT_STORAGE_KEY);
}

async function canvasHash(page: Page): Promise<string> {
  return createHash('sha256').update(await page.locator('canvas').screenshot()).digest('hex');
}

const browser = await chromium.launch({
  executablePath,
  headless: true,
  args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
});
const pageErrors: string[] = [];
const checks: string[] = [];

try {
  await mkdir(REVIEW_DIRECTORY, { recursive: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 });
  // Manual editor coverage deliberately does not invoke account inference.
  await context.route('**/api/codex/status', (route) => route.fulfill({
    json: { available: false, authenticated: false, models: [], message: pl.err_login_required, instruction: pl.err_login_instruction }
  }));
  const page = await context.newPage();
  page.setDefaultTimeout(BROWSER_TIMEOUT);
  page.on('pageerror', (error) => pageErrors.push(error.message));
  expect((await page.goto(DEMO_URL, { waitUntil: 'domcontentloaded' }))?.ok()).toBe(true);
  await expect(page.getByLabel(pl.light_add, { exact: true })).toBeEnabled();
  await expect(page.locator('canvas')).toHaveAttribute('aria-label', `${pl.cmp_canvas_help} ${pl.cmp_drag_help}`);
  await expect.poll(async () => (await savedProject(page)).lights.length).toBe(0);
  const originalObjects = (await savedProject(page)).objects;
  const addedIds: string[] = [];

  for (const kind of ['ceiling', 'spot', 'point'] satisfies LightKind[]) {
    const before = await savedProject(page);
    await page.getByLabel(pl.light_add, { exact: true }).selectOption(kind);
    await expect.poll(async () => (await savedProject(page)).lights.length).toBe(before.lights.length + 1);
    const added = (await savedProject(page)).lights.at(-1)!;
    addedIds.push(added.id);
    expect(added.id).toMatch(/^light-/);
    expect(added.kind).toBe(kind);
    expect(added.origin).toBe('user');
    expect(added.roomCode).toBe('011');
    await expect(page.getByLabel(pl.light_add, { exact: true })).toHaveValue('');
    await expect(page.getByLabel(pl.light_enabled, { exact: true })).toBeChecked();
    await expect(page.getByLabel(pl.light_position_axis.replace('{axis}', 'Y'), { exact: true })).toHaveValue(String(added.position[1]));
    if (kind === 'point') {
      await expect(page.getByLabel(pl.light_target_axis.replace('{axis}', 'X'), { exact: true })).toHaveCount(0);
      await expect(page.getByText(pl.light_point_note, { exact: true })).toBeVisible();
    } else {
      await expect(page.getByLabel(pl.light_target_axis.replace('{axis}', 'X'), { exact: true })).toBeVisible();
    }
    await page.getByLabel(pl.light_enabled, { exact: true }).uncheck();
    await expect.poll(async () => (await savedProject(page)).lights.find((light) => light.id === added.id)?.enabled).toBe(false);
  }
  expect((await savedProject(page)).objects).toEqual(originalObjects);
  checks.push('Ceiling, spot and point fixtures are added with stable light IDs, actual emitter coordinates and separate editable properties; furniture is unchanged.');

  await page.getByRole('tab', { name: pl.ui_objects, exact: true }).click();
  const lightId = addedIds[0]!;
  await page.locator(`[data-object-id="${lightId}"]`).click();
  await page.getByLabel(pl.light_enabled, { exact: true }).check();
  await page.getByLabel(pl.light_name, { exact: true }).fill('Warm gallery light');
  await page.getByLabel(pl.light_name, { exact: true }).press('Tab');
  await page.getByLabel(pl.light_position_axis.replace('{axis}', 'Y'), { exact: true }).fill('2.5');
  await page.getByLabel(pl.light_position_axis.replace('{axis}', 'Y'), { exact: true }).press('Tab');
  await page.getByLabel(pl.light_target_axis.replace('{axis}', 'Y'), { exact: true }).fill('0.2');
  await page.getByLabel(pl.light_target_axis.replace('{axis}', 'Y'), { exact: true }).press('Tab');
  await page.getByLabel(pl.light_color, { exact: true }).fill('#ffd18b');
  await page.getByLabel(pl.light_range).fill('9');
  await page.getByLabel(pl.light_range).press('Tab');
  await page.getByLabel(pl.light_beam_angle).fill('100');
  await page.getByLabel(pl.light_beam_angle).press('Tab');
  await page.getByLabel(pl.light_power).fill('600');
  await page.getByLabel(pl.light_power).press('Tab');
  await expect.poll(async () => (await savedProject(page)).lights.find((light) => light.id === lightId)).toMatchObject({
    name: 'Warm gallery light', color: '#ffd18b', power: 600, range: 9, enabled: true,
    position: [expect.any(Number), 2.5, expect.any(Number)], target: [expect.any(Number), 0.2, expect.any(Number)]
  });
  expect((await savedProject(page)).lights.find((light) => light.id === lightId)!.angle).toBeCloseTo(100 * Math.PI / 360);
  checks.push('Fixture list selection edits name, emitter position, target, power, color, range and beam angle through the shared project state.');

  await page.locator('details.view-settings > summary').click();
  const daytime = await canvasHash(page);
  await page.getByLabel(pl.light_daylight, { exact: true }).fill('0');
  await page.getByLabel(pl.light_daylight, { exact: true }).press('Tab');
  await expect.poll(async () => (await savedProject(page)).lighting.daylight).toBe(0);
  await expect.poll(() => canvasHash(page)).not.toBe(daytime);
  await page.locator('details.view-settings > summary').click();
  const beforePower = await canvasHash(page);
  await page.getByLabel(pl.light_power).fill('4000');
  await page.getByLabel(pl.light_power).press('Tab');
  await expect.poll(async () => (await savedProject(page)).lights.find((light) => light.id === lightId)?.power).toBe(4000);
  await expect.poll(() => canvasHash(page)).not.toBe(beforePower);
  await page.getByRole('button', { name: pl.ui_undo, exact: true }).click();
  await expect.poll(async () => (await savedProject(page)).lights.find((light) => light.id === lightId)?.power).toBe(600);
  await expect.poll(() => canvasHash(page)).toBe(beforePower);
  await page.getByRole('button', { name: pl.ui_redo, exact: true }).click();
  await expect.poll(async () => (await savedProject(page)).lights.find((light) => light.id === lightId)?.power).toBe(4000);
  await expect.poll(() => canvasHash(page)).not.toBe(beforePower);
  checks.push('Daylight 1→0 changes canvas pixels; changing only nonzero lamp power changes actual illumination, and undo restores the exact previous canvas image.');

  await page.getByLabel(pl.light_enabled, { exact: true }).uncheck();
  await expect.poll(async () => (await savedProject(page)).lights.find((light) => light.id === lightId)?.enabled).toBe(false);
  await page.getByRole('button', { name: pl.ui_undo, exact: true }).click();
  await expect.poll(async () => (await savedProject(page)).lights.find((light) => light.id === lightId)?.enabled).toBe(true);
  const beforeDuplicate = await savedProject(page);
  await page.getByRole('button', { name: pl.ui_duplicate, exact: true }).click();
  await expect.poll(async () => (await savedProject(page)).lights.length).toBe(beforeDuplicate.lights.length + 1);
  const copy = (await savedProject(page)).lights.at(-1)!;
  expect(copy.id).not.toBe(lightId);
  expect(copy.power).toBe(4000);
  expect(copy.color).toBe('#ffd18b');
  await page.getByRole('button', { name: pl.light_remove, exact: true }).click();
  await expect.poll(async () => (await savedProject(page)).lights).toEqual(beforeDuplicate.lights);
  await page.getByRole('button', { name: pl.ui_undo, exact: true }).click();
  await expect.poll(async () => (await savedProject(page)).lights.at(-1)?.id).toBe(copy.id);
  await page.getByRole('button', { name: pl.ui_redo, exact: true }).click();
  await expect.poll(async () => (await savedProject(page)).lights).toEqual(beforeDuplicate.lights);
  checks.push('Enabled state, duplication and deletion use undo/redo; duplicated fixtures have distinct IDs and retain edited appearance.');

  await page.locator('details.view-settings > summary').click();
  await page.getByLabel(pl.light_daylight, { exact: true }).fill('20');
  await page.getByLabel(pl.light_daylight, { exact: true }).press('Tab');
  await expect.poll(async () => (await savedProject(page)).lighting.daylight).toBe(0.2);
  await page.locator('details.view-settings > summary').click();
  const beforeReload = await savedProject(page);
  const downloadEvent = page.waitForEvent('download');
  await page.getByRole('button', { name: pl.ui_export, exact: true }).click();
  const downloadPath = await (await downloadEvent).path();
  if (!downloadPath) { throw new Error('The exported JSON download has no path.'); }
  const exported = await Bun.file(downloadPath).text();
  expect(JSON.parse(exported)).toEqual(beforeReload);
  expect(JSON.parse(exported).version).toBe(4);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByLabel(pl.light_add, { exact: true })).toBeEnabled();
  await expect.poll(() => savedProject(page)).toEqual(beforeReload);
  await page.getByRole('tab', { name: pl.ui_objects, exact: true }).click();
  await page.locator(`[data-object-id="${lightId}"]`).click();
  await expect(page.getByLabel(pl.light_power)).toHaveValue('4000');
  await expect(page.getByLabel(pl.light_color, { exact: true })).toHaveValue('#ffd18b');
  await page.getByRole('button', { name: pl.light_remove, exact: true }).click();
  await expect.poll(async () => (await savedProject(page)).lights.length).toBe(2);
  await page.getByLabel(pl.ui_import_json, { exact: true }).setInputFiles({
    name: 'lighting.json', mimeType: 'application/json', buffer: Buffer.from(exported)
  });
  await expect.poll(async () => (await savedProject(page)).lights).toEqual(beforeReload.lights);
  await expect.poll(async () => (await savedProject(page)).lighting).toEqual(beforeReload.lighting);
  expect((await savedProject(page)).objects).toEqual(originalObjects);
  await page.locator(`[data-object-id="${lightId}"]`).click();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.locator('vite-error-overlay')).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  await page.screenshot({ path: join(REVIEW_DIRECTORY, 'lights-desktop.png'), fullPage: true });
  checks.push('Version 3 export/reload/import preserve fixtures, daylight and unchanged furniture; desktop 1440×1000 has no overflow or page error.');
  await context.close();

  const mobileContext = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  await mobileContext.route('**/api/codex/status', (route) => route.fulfill({
    json: { available: false, authenticated: false, models: [] }
  }));
  await mobileContext.addInitScript(({ key, value }) => localStorage.setItem(key, value), { key: PROJECT_STORAGE_KEY, value: exported });
  const mobile = await mobileContext.newPage();
  mobile.setDefaultTimeout(BROWSER_TIMEOUT);
  mobile.on('pageerror', (error) => pageErrors.push(error.message));
  await mobile.goto(DEMO_URL, { waitUntil: 'domcontentloaded' });
  await expect(mobile.locator('canvas')).toBeVisible();
  await expect(mobile.getByLabel(pl.light_add, { exact: true })).toBeEnabled();
  await mobile.getByRole('button', { name: pl.ui_show_spaces, exact: true }).click();
  await mobile.getByRole('tab', { name: pl.ui_objects, exact: true }).click();
  await mobile.locator(`[data-object-id="${lightId}"]`).click();
  await mobile.getByRole('button', { name: pl.ui_close_list, exact: true }).click();
  await expect(mobile.getByLabel(pl.light_power)).toBeVisible();
  await mobile.getByLabel(pl.light_enabled, { exact: true }).uncheck();
  await expect.poll(async () => (await savedProject(mobile)).lights.find((light) => light.id === lightId)?.enabled).toBe(false);
  await mobile.getByRole('button', { name: pl.ui_undo, exact: true }).click();
  await expect(mobile.getByLabel(pl.light_enabled, { exact: true })).toBeChecked();
  expect(await mobile.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  await expect(mobile.getByRole('alert')).toHaveCount(0);
  await mobile.screenshot({ path: join(REVIEW_DIRECTORY, 'lights-mobile.png'), fullPage: true });
  await mobileContext.close();
  checks.push('Mobile 390×844 selects a fixture from the navigator, edits enabled state and undoes it without horizontal overflow.');

  expect(pageErrors).toEqual([]);
  console.log(JSON.stringify({ ok: true, url: DEMO_URL, browser: executablePath, checks, pageErrors, codex: 'Status mocked; no account inference performed.' }, null, 2));
} finally {
  await browser.close();
}
