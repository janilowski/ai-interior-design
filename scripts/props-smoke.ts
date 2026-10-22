import { chromium, expect, type BrowserContext, type Locator, type Page } from '@playwright/test';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { Box3, Mesh, PerspectiveCamera, Raycaster, Vector2, Vector3 } from 'three';
import pl from '../messages/pl.json';
import sourceData from '../MIA02_13_00S-3D-model/space-model/scene.json';
import type { Scene } from '../src/lib/model-types.js';
import { PROJECT_STORAGE_KEY, type DesignObject, type Project } from '../src/lib/project.js';
import { decodeAsset } from '../src/lib/props/codec.js';
import { MAX_PROJECT_FILE_BYTES, type AssetData, type ModelAsset, type PropMesh } from '../src/lib/props/types.js';
import { SceneMaterials } from '../src/lib/scene/materials.js';
import { PropModels } from '../src/lib/scene/prop-models.js';

const DEMO_URL = process.env.DEMO_URL ?? 'http://127.0.0.1:5173';
const PROP_ARCHIVE = resolve(process.env.PROP_ARCHIVE ?? 'Revit files.zip');
const REVIEW_DIRECTORY = '.impeccable/review';
const CAPTURE_SCREENSHOTS = process.env.PROP_SCREENSHOTS !== '0';
const BROWSER_TIMEOUT = 30_000;
const IMPORT_TIMEOUT = 180_000;
const MAX_CHAT_BYTES = 300_000;
const MIN_CANVAS_PNG_BYTES = 1_000;
const CANVAS_INSET_PX = 8;
const BOX_INDEX_COUNT = 36;
const HTTP_OK = 200;
const EXPECTED_IGNORED_GROUPS = 573;
const EXPECTED_SOURCE_INSTANCES = 27;
const source = sourceData as unknown as Scene;
const expectedAssets = [
  { name: 'Table-Conference2 48" x 144"', dimensions: [3.6576, 0.762, 1.2192], triangleCount: 504, partCount: 1 },
  { name: 'Chair-Task', dimensions: [0.67326, 0.889017, 0.640308], triangleCount: 9770, partCount: 2 },
  { name: 'Chair-Task Arms', dimensions: [0.640306, 0.889017, 0.67326], triangleCount: 10810, partCount: 2 },
  { name: 'Table-Conference2 40" x 90"', dimensions: [2.286, 0.762, 1.0668], triangleCount: 628, partCount: 1 },
  { name: 'Chair-Kinder', dimensions: [0.498594, 0.836811, 0.651374], triangleCount: 16572, partCount: 2 },
  { name: 'Cabinet-Storage 48" x 22" x 84"', dimensions: [1.2192, 2.1336, 0.61595], triangleCount: 3200, partCount: 2 },
  { name: 'Cabinet-Storage 1220 x 560 x 2100mm', dimensions: [1.219994, 2.100064, 0.617142], triangleCount: 3200, partCount: 2 }
] as const;

interface StoredProject extends Project {
  readonly assetData?: AssetData;
}

interface BrowserRecorder {
  readonly draws: WeakMap<HTMLCanvasElement, Set<number>>;
  readonly writes: string[];
  workers: number;
}

type PropWindow = Window & typeof globalThis & { __propSmoke: BrowserRecorder };

interface ContextAudit {
  readonly apiRequests: string[];
  readonly chatBodies: string[];
  readonly blockedRequests: string[];
}

const cacheDirectory = join(homedir(), '.cache', 'ms-playwright');
const cachedBrowsers = existsSync(cacheDirectory)
  ? (await readdir(cacheDirectory)).filter((name) => /^chromium-\d+$/.test(name)).sort((left, right) => right.localeCompare(left, undefined, { numeric: true }))
  : [];
const executablePath = [
  process.env.CHROMIUM_PATH, Bun.which('chromium'), Bun.which('chromium-browser'),
  Bun.which('google-chrome'), chromium.executablePath(),
  ...cachedBrowsers.map((name) => join(cacheDirectory, name, 'chrome-linux64', 'chrome'))
].find((candidate): candidate is string => Boolean(candidate && existsSync(candidate)));
if (!executablePath) {
  throw new Error('Chromium is unavailable. Set CHROMIUM_PATH or install Playwright Chromium.');
}
if (!existsSync(PROP_ARCHIVE)) {
  throw new Error(`The supplied Revit archive is missing: ${PROP_ARCHIVE}`);
}

/** Observe the browser boundary without adding production test hooks or sending real AI turns. */
async function prepareContext(context: BrowserContext, mode: 'editor' | 'viewer'): Promise<ContextAudit> {
  const audit: ContextAudit = { apiRequests: [], chatBodies: [], blockedRequests: [] };
  await context.addInitScript((projectKey) => {
    const recorder: BrowserRecorder = { draws: new WeakMap(), writes: [], workers: 0 };
    (window as PropWindow).__propSmoke = recorder;
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (this === localStorage && key === projectKey) { recorder.writes.push(key); }
      setItem.call(this, key, value);
    };
    const NativeWorker = Worker;
    window.Worker = class extends NativeWorker {
      constructor(url: string | URL, options?: WorkerOptions) {
        recorder.workers += 1;
        super(url, options);
      }
    };
    for (const prototype of [WebGLRenderingContext.prototype, WebGL2RenderingContext.prototype]) {
      const drawElements = prototype.drawElements;
      prototype.drawElements = function (mode, count, type, offset) {
        const canvas = this.canvas as HTMLCanvasElement;
        let counts = recorder.draws.get(canvas);
        if (!counts) { counts = new Set(); recorder.draws.set(canvas, counts); }
        counts.add(count);
        drawElements.call(this, mode, count, type, offset);
      };
    }
  }, PROJECT_STORAGE_KEY);
  await context.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== new URL(DEMO_URL).origin) {
      audit.blockedRequests.push(`${request.method()} ${url.origin}${url.pathname}`);
      await route.abort();
      return;
    }
    if (!url.pathname.startsWith('/api/')) {
      if (request.method() === 'GET' || request.method() === 'HEAD') { await route.continue(); return; }
      audit.blockedRequests.push(`${request.method()} ${url.pathname}`);
      await route.abort();
      return;
    }
    audit.apiRequests.push(`${request.method()} ${url.pathname}`);
    if (mode === 'editor' && url.pathname === '/api/codex/status' && request.method() === 'GET') {
      await route.fulfill({ status: HTTP_OK, json: { available: true, authenticated: true, models: [{ id: 'props-smoke', displayName: 'Browser regression stub' }] } });
      return;
    }
    if (mode === 'editor' && url.pathname === '/api/codex/chat' && request.method() === 'POST') {
      const body = request.postData() ?? '';
      audit.chatBodies.push(body);
      const input = JSON.parse(body) as { project: Project; selectedObjectId: string };
      const selected = input.project.objects.find((object) => object.id === input.selectedObjectId);
      if (!selected || selected.kind !== 'imported') {
        throw new Error('The browser stub expected a selected imported prop.');
      }
      await route.fulfill({
        status: HTTP_OK,
        json: {
          conversationId: 'props-browser-stub', expectedRevision: input.project.revision,
          operations: [{ type: 'addObject', object: { ...selected, id: 'design-props-ai-smoke', origin: 'ai' } }],
          message: 'Browser regression stub applied one registered prop.'
        }
      });
      return;
    }
    audit.blockedRequests.push(`${request.method()} ${url.pathname}`);
    await route.abort();
  });
  return audit;
}

async function savedProject(page: Page): Promise<string> {
  return page.evaluate((key) => {
    const value = localStorage.getItem(key);
    if (!value) { throw new Error('The editor did not save its project.'); }
    return value;
  }, PROJECT_STORAGE_KEY);
}

async function readProject(page: Page): Promise<StoredProject> {
  return JSON.parse(await savedProject(page)) as StoredProject;
}

async function canvasHash(canvas: Locator): Promise<string> {
  const bounds = await canvas.boundingBox();
  if (!bounds) { throw new Error('The canvas has no visible bounds.'); }
  const pixels = await canvas.page().screenshot({ clip: {
    x: bounds.x + CANVAS_INSET_PX, y: bounds.y + CANVAS_INSET_PX,
    width: bounds.width - CANVAS_INSET_PX * 2, height: bounds.height - CANVAS_INSET_PX * 2
  } });
  return createHash('sha256').update(pixels).digest('hex');
}

async function renderedIndexCounts(canvas: Locator): Promise<number[]> {
  return canvas.evaluate((element) => [...(window as PropWindow).__propSmoke.draws.get(element as HTMLCanvasElement) ?? []]);
}

async function focusObject(page: Page, id: string): Promise<void> {
  const showSpaces = page.getByRole('button', { name: pl.ui_show_spaces, exact: true });
  if (await showSpaces.isVisible()) { await showSpaces.click(); }
  await page.getByRole('tab', { name: pl.ui_objects, exact: true }).click();
  await page.locator(`[data-object-id="${id}"]`).click();
  const closeList = page.getByRole('button', { name: pl.ui_close_list, exact: true });
  if (await closeList.isVisible()) { await closeList.click(); }
  else { await page.getByRole('button', { name: pl.ui_hide_spaces, exact: true }).click(); }
  const showInspector = page.getByRole('button', { name: pl.ui_show_inspector, exact: true });
  if (await showInspector.isVisible()) { await showInspector.click(); }
  await page.getByRole('button', { name: pl.ui_focus_object, exact: true }).click();
}

async function assertRenderedMesh(canvas: Locator, mesh: PropMesh): Promise<void> {
  await expect(canvas).toBeVisible();
  for (const part of mesh.parts) {
    expect(part.indices.length).toBeGreaterThan(BOX_INDEX_COUNT);
    await expect.poll(() => renderedIndexCounts(canvas), { message: 'The actual imported part must reach indexed WebGL rendering.' }).toContain(part.indices.length);
  }
  expect((await canvas.screenshot()).byteLength).toBeGreaterThan(MIN_CANVAS_PNG_BYTES);
}

/** Project a visible opaque seat triangle through Scene.frame's real focus camera. */
async function chairSeatPoint(page: Page, object: DesignObject, asset: ModelAsset, mesh: PropMesh): Promise<{ x: number; y: number }> {
  const canvas = await page.locator('canvas').first().boundingBox();
  if (!canvas) { throw new Error('The chair canvas has no visible bounds.'); }
  const surfaces = new SceneMaterials(source);
  const models = new PropModels(surfaces);
  try {
    const group = models.create(object, asset, mesh);
    group.updateMatrixWorld(true);
    const bounds = new Box3().setFromObject(group);
    const center = bounds.getCenter(new Vector3());
    const size = bounds.getSize(new Vector3());
    const camera = new PerspectiveCamera(40, canvas.width / canvas.height, 0.05, 500);
    const span = Math.max(size.z, size.x / Math.max(camera.aspect, 0.4), 4);
    const distance = span / (2 * Math.tan(camera.fov * Math.PI / 360));
    camera.position.set(center.x + distance * 0.55, distance * 0.78 + 3, center.z + distance * 0.72);
    camera.lookAt(center.x, Math.min(center.y, 1), center.z);
    camera.updateMatrixWorld();

    const candidates: { point: Vector3; score: number }[] = [];
    const a = new Vector3();
    const b = new Vector3();
    const c = new Vector3();
    const normal = new Vector3();
    for (const part of mesh.parts) {
      if (part.material.opacity < 1) { continue; }
      for (let index = 0; index < part.indices.length; index += 3) {
        a.fromArray(part.positions, part.indices[index]! * 3);
        b.fromArray(part.positions, part.indices[index + 1]! * 3);
        c.fromArray(part.positions, part.indices[index + 2]! * 3);
        normal.subVectors(b, a).cross(c.clone().sub(a)).normalize();
        if (normal.y < 0.6) { continue; }
        const point = a.clone().add(b).add(c).divideScalar(3);
        const height = point.y / asset.dimensions[1];
        if (height < 0.3 || height > 0.7) { continue; }
        const score = Math.abs(height - 0.5) + Math.hypot(point.x / asset.dimensions[0], point.z / asset.dimensions[2]);
        candidates.push({ point: point.applyMatrix4(group.matrixWorld), score });
      }
    }
    candidates.sort((left, right) => left.score - right.score);
    const raycaster = new Raycaster();
    for (const candidate of candidates.slice(0, 100)) {
      const projected = candidate.point.clone().project(camera);
      if (Math.abs(projected.x) >= 1 || Math.abs(projected.y) >= 1) { continue; }
      raycaster.setFromCamera(new Vector2(projected.x, projected.y), camera);
      const hit = raycaster.intersectObject(group, true)[0];
      if (!(hit?.object instanceof Mesh) || Array.isArray(hit.object.material) || hit.object.material.opacity < 1 || hit.point.distanceTo(candidate.point) > 0.015) { continue; }
      return { x: canvas.x + (projected.x + 1) * canvas.width / 2, y: canvas.y + (1 - projected.y) * canvas.height / 2 };
    }
    throw new Error('No visible opaque triangle was found on the actual chair seat.');
  } finally {
    models.dispose();
    surfaces.dispose();
  }
}

const browser = await chromium.launch({ executablePath, headless: true, args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const pageErrors: string[] = [];
const checks: string[] = [];
const audits: ContextAudit[] = [];

try {
  const desktop = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 });
  const audit = await prepareContext(desktop, 'editor');
  audits.push(audit);
  const page = await desktop.newPage();
  page.setDefaultTimeout(BROWSER_TIMEOUT);
  page.on('pageerror', (error) => pageErrors.push(error.message));
  expect((await page.goto(DEMO_URL, { waitUntil: 'domcontentloaded' }))?.ok()).toBe(true);
  await expect(page.getByRole('button', { name: pl.prop_library, exact: true })).toBeEnabled();
  const beforeImport = await savedProject(page);
  const baseline = await readProject(page);
  await page.getByRole('button', { name: pl.prop_library, exact: true }).click();
  const dialog = page.getByRole('dialog', { name: pl.prop_library, exact: true });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('combobox', { name: pl.prop_units, exact: true })).toHaveValue('1');
  await expect(dialog.getByRole('combobox', { name: pl.prop_axis, exact: true })).toHaveValue('z');
  const unexpectedNavigation = page.waitForEvent('framenavigated', { predicate: (frame) => frame === page.mainFrame(), timeout: IMPORT_TIMEOUT }).then(() => {
    throw new Error('The editor navigated during prop import; check for a Vite dependency warm-up reload.');
  });
  const importFailure = dialog.getByRole('alert').waitFor({ state: 'visible', timeout: IMPORT_TIMEOUT }).then(async () => {
    throw new Error(`The prop importer reported: ${await dialog.getByRole('alert').textContent()}`);
  });
  const importStarted = performance.now();
  await dialog.locator('input[type="file"]').setInputFiles(PROP_ARCHIVE);
  const choices = dialog.locator('button[data-asset-id]');
  await Promise.race([expect(choices).toHaveCount(expectedAssets.length, { timeout: IMPORT_TIMEOUT }), importFailure, unexpectedNavigation]);
  const importMilliseconds = Math.round(performance.now() - importStarted);
  await expect(dialog.getByRole('status')).toContainText(String(EXPECTED_IGNORED_GROUPS));
  expect(await savedProject(page)).toBe(beforeImport);
  expect(await page.evaluate(() => (window as PropWindow).__propSmoke.workers)).toBeGreaterThan(0);
  expect(audit.chatBodies).toEqual([]);
  const previewIds: string[] = [];
  for (let index = 0; index < expectedAssets.length; index += 1) {
    const choice = choices.nth(index);
    previewIds.push((await choice.getAttribute('data-asset-id'))!);
    await expect(choice).toContainText(expectedAssets[index]!.name);
    if (index > 0) {
      await dialog.getByLabel(pl.prop_preview, { exact: true }).evaluate((canvas) => (window as PropWindow).__propSmoke.draws.delete(canvas as HTMLCanvasElement));
    }
    await choice.click();
    const preview = dialog.getByLabel(pl.prop_preview, { exact: true });
    await expect.poll(async () => Math.max(0, ...await renderedIndexCounts(preview))).toBeGreaterThan(BOX_INDEX_COUNT);
    expect((await preview.screenshot()).byteLength).toBeGreaterThan(MIN_CANVAS_PNG_BYTES);
    expect(await savedProject(page)).toBe(beforeImport);
  }
  await choices.nth(1).click();
  await expect(dialog.getByText(pl.prop_instances.replace('{count}', '16'), { exact: false })).toBeVisible();
  await dialog.getByRole('button', { name: pl.prop_add.replace('{code}', '011'), exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await expect.poll(async () => (await readProject(page)).objects.length).toBe(baseline.objects.length + 1);
  const imported = await readProject(page);
  expect(imported.version).toBe(4);
  expect(imported.revision).toBe(baseline.revision + 1);
  expect(imported.assets).toHaveLength(expectedAssets.length);
  expect(imported.assets.map((asset) => asset.id)).toEqual(previewIds);
  expect(Object.keys(imported.assetData ?? {}).sort()).toEqual([...previewIds].sort());
  for (const expected of expectedAssets) {
    const actual = imported.assets.find((asset) => asset.name === expected.name)!;
    expect(actual).toBeDefined();
    expect(Object.keys(actual).sort()).toEqual(['id', 'name', 'sourceName', 'dimensions', 'triangleCount', 'partCount'].sort());
    expect(actual.triangleCount).toBe(expected.triangleCount);
    expect(actual.partCount).toBe(expected.partCount);
    for (let axis = 0; axis < expected.dimensions.length; axis += 1) {
      expect(actual.dimensions[axis]).toBeCloseTo(expected.dimensions[axis]!, 6);
    }
  }
  const original = imported.objects.at(-1)!;
  if (original.kind !== 'imported') {
    throw new Error('Adding a library asset must create an imported object.');
  }
  expect(original.roomCode).toBe('011');
  expect(original.assetId).toBe(previewIds[1]);
  const chairAsset = imported.assets.find((asset) => asset.id === original.assetId)!;
  expect(original.dimensions).toEqual(chairAsset.dimensions);
  const meshes = new Map<string, PropMesh>(await Promise.all(imported.assets.map(async (asset) => [asset.id, await decodeAsset(asset, imported.assetData![asset.id]!)] as const)));
  const chairMesh = meshes.get(chairAsset.id)!;
  const mainCanvas = page.locator('canvas').first();
  await page.getByRole('button', { name: pl.ui_focus_object, exact: true }).click();
  await assertRenderedMesh(mainCanvas, chairMesh);
  checks.push(`The supplied archive runs in a worker and exposes ${expectedAssets.length} complete prop types from ${EXPECTED_SOURCE_INSTANCES} source instances, with ${EXPECTED_IGNORED_GROUPS} excluded architecture groups. Previews draw detailed indexed geometry without changing the project or uploading files.`);

  await page.getByRole('button', { name: pl.ui_undo, exact: true }).click();
  await expect.poll(async () => (await readProject(page)).objects).toEqual(baseline.objects);
  expect((await readProject(page)).assets).toEqual(baseline.assets);
  expect((await readProject(page)).assetData ?? {}).toEqual({});
  await expect(page.getByRole('button', { name: pl.ui_undo, exact: true })).toBeDisabled();
  await page.getByRole('button', { name: pl.ui_redo, exact: true }).click();
  await expect.poll(async () => (await readProject(page)).objects).toEqual(imported.objects);
  expect((await readProject(page)).assets).toEqual(imported.assets);
  expect((await readProject(page)).assetData).toEqual(imported.assetData);
  const afterRedo = await savedProject(page);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('button', { name: pl.prop_library, exact: true })).toBeEnabled();
  expect(await savedProject(page)).toBe(afterRedo);
  await focusObject(page, original.id);
  await assertRenderedMesh(mainCanvas, chairMesh);
  checks.push('One add registers all seven assets and places one prop in a single revision. One undo removes the whole addition; redo and reload restore its deduplicated mesh library.');

  const beforeDrag = await readProject(page);
  const seat = await chairSeatPoint(page, original, chairAsset, chairMesh);
  await page.mouse.move(seat.x, seat.y);
  await page.mouse.down();
  await page.mouse.move(seat.x + 18, seat.y + 8, { steps: 4 });
  expect((await readProject(page)).revision).toBe(beforeDrag.revision);
  await page.mouse.up();
  await expect.poll(async () => (await readProject(page)).revision).toBe(beforeDrag.revision + 1);
  const afterDrag = await readProject(page);
  const dragged = afterDrag.objects.find((object) => object.id === original.id)!;
  expect(dragged.position[1]).toBe(0);
  expect(Math.hypot(dragged.position[0] - original.position[0], dragged.position[2] - original.position[2])).toBeGreaterThan(0.05);
  expect(afterDrag.assetData).toEqual(beforeDrag.assetData);
  await page.getByRole('button', { name: pl.ui_undo, exact: true }).click();
  await expect.poll(async () => (await readProject(page)).objects).toEqual(beforeDrag.objects);
  expect((await readProject(page)).assetData).toEqual(beforeDrag.assetData);
  await assertRenderedMesh(mainCanvas, chairMesh);
  checks.push('A native mouse drag starts on a visible opaque triangle of the actual imported chair seat. Release commits one floor-level revision without changing asset data; one undo restores every object.');

  await page.getByRole('button', { name: pl.ui_duplicate, exact: true }).click();
  await expect.poll(async () => (await readProject(page)).objects.length).toBe(imported.objects.length + 1);
  const copy = (await readProject(page)).objects.at(-1)!;
  if (copy.kind !== 'imported') {
    throw new Error('Duplicating an imported object must retain its asset reference.');
  }
  expect(copy.id).not.toBe(original.id);
  expect(copy.assetId).toBe(original.assetId);
  expect((await readProject(page)).assetData).toEqual(imported.assetData);
  await focusObject(page, original.id);
  await page.getByRole('button', { name: pl.ui_delete_object, exact: true }).click();
  await expect.poll(async () => (await readProject(page)).objects.some((object) => object.id === original.id)).toBe(false);
  await focusObject(page, copy.id);
  await assertRenderedMesh(mainCanvas, chairMesh);
  const widthInput = page.getByLabel(pl.ui_dimension_axis.replace('{axis}', pl.ui_width_short), { exact: true });
  const beforeResize = await canvasHash(mainCanvas);
  const resizedWidth = 1.1;
  await widthInput.fill(String(resizedWidth));
  await widthInput.press('Tab');
  await expect.poll(async () => (await readProject(page)).objects.find((object) => object.id === copy.id)?.dimensions[0]).toBe(resizedWidth);
  await expect.poll(() => canvasHash(mainCanvas)).not.toBe(beforeResize);
  const beforeColor = await canvasHash(mainCanvas);
  await page.getByLabel(pl.ui_object_color, { exact: true }).fill('#d1643d');
  await expect.poll(async () => (await readProject(page)).materialOverrides[copy.id]?.color).toBe('#d1643d');
  await expect.poll(() => canvasHash(mainCanvas)).not.toBe(beforeColor);
  const details = page.locator('details.object-materials');
  if (await details.getAttribute('open') === null) { await details.locator('summary').click(); }
  await page.getByLabel(pl.cmp_surface_finish, { exact: true }).selectOption('wood');
  await expect.poll(async () => (await readProject(page)).materialOverrides[copy.id]?.finish).toBe('wood');
  await page.getByRole('button', { name: pl.ui_reset_base_material, exact: true }).click();
  await expect.poll(async () => (await readProject(page)).materialOverrides[copy.id]).toBeUndefined();
  await expect.poll(() => canvasHash(mainCanvas)).toBe(beforeColor);
  await assertRenderedMesh(mainCanvas, chairMesh);
  checks.push('A duplicated prop keeps the shared mesh after the original is removed. Resizing and paint alter rendered pixels; a textured finish resets to the imported palette.');

  await page.getByLabel(pl.ui_codex_message, { exact: true }).fill('Browser regression: duplicate the selected registered prop.');
  await page.getByRole('button', { name: pl.ui_send_message, exact: true }).click();
  await expect.poll(() => audit.chatBodies.length).toBe(1);
  const chatBody = audit.chatBodies[0]!;
  expect(new TextEncoder().encode(chatBody).byteLength).toBeLessThan(MAX_CHAT_BYTES);
  expect(chatBody).not.toContain('"assetData"');
  expect(chatBody).not.toContain('"positions"');
  expect(chatBody).not.toContain('"parts"');
  const aiSnapshot = JSON.parse(chatBody).project as Project;
  expect(aiSnapshot.assets).toEqual(imported.assets);
  await expect.poll(async () => (await readProject(page)).objects.some((object) => object.id === 'design-props-ai-smoke')).toBe(true);
  expect((await readProject(page)).assetData).toEqual(imported.assetData);
  await page.getByRole('button', { name: pl.ui_undo, exact: true }).click();
  await expect.poll(async () => (await readProject(page)).objects.some((object) => object.id === 'design-props-ai-smoke')).toBe(false);
  await focusObject(page, copy.id);
  checks.push(`A simulated AI response places a registered imported prop and supports undo. Its complete chat request is ${new TextEncoder().encode(chatBody).byteLength} bytes, below 300 KB, with metadata only. This is a transport/UI stub, not live inference.`);

  const beforeInvalid = await savedProject(page);
  await page.getByRole('button', { name: pl.prop_library, exact: true }).click();
  await dialog.locator('input[type="file"]').setInputFiles({ name: 'broken.obj', mimeType: 'text/plain', buffer: Buffer.from('o Broken\nv NaN 0 0\nf 1 2 3\n') });
  await expect(dialog.getByRole('alert')).toBeVisible();
  expect(await savedProject(page)).toBe(beforeInvalid);
  await dialog.getByRole('button', { name: pl.prop_close, exact: true }).click();
  await expect(page.getByRole('button', { name: pl.ui_import, exact: true })).toBeEnabled();
  await page.getByLabel(pl.ui_import_json, { exact: true }).setInputFiles({ name: 'broken.json', mimeType: 'application/json', buffer: Buffer.from('{') });
  await expect(page.getByRole('alert')).toBeVisible();
  expect(await savedProject(page)).toBe(beforeInvalid);
  await page.getByRole('button', { name: pl.ui_close_message, exact: true }).click();
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: pl.ui_export, exact: true }).click();
  const downloadPath = await (await downloadPromise).path();
  if (!downloadPath) { throw new Error('The portable JSON download is missing.'); }
  const exported = await Bun.file(downloadPath).text();
  const portable = JSON.parse(exported) as StoredProject;
  expect(portable).toEqual(await readProject(page));
  expect(new TextEncoder().encode(exported).byteLength).toBeLessThan(MAX_PROJECT_FILE_BYTES);
  expect(Object.keys(portable.assetData ?? {}).length).toBe(expectedAssets.length);
  expect(portable.objects.filter((object) => object.kind === 'imported')).toHaveLength(1);
  await desktop.close();
  checks.push('Invalid OBJ and JSON imports leave the saved project intact. Export embeds each compressed asset exactly once and remains within the portable-file budget.');

  for (const layout of ['desktop', 'mobile'] as const) {
    const context = await browser.newContext(layout === 'desktop'
      ? { viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 }
      : { viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
    audits.push(await prepareContext(context, 'editor'));
    const restored = await context.newPage();
    restored.setDefaultTimeout(BROWSER_TIMEOUT);
    restored.on('pageerror', (error) => pageErrors.push(error.message));
    await restored.goto(DEMO_URL, { waitUntil: 'domcontentloaded' });
    await expect(restored.getByRole('button', { name: pl.prop_library, exact: true })).toBeEnabled();
    await restored.getByLabel(pl.ui_import_json, { exact: true }).setInputFiles({ name: 'props-portable.json', mimeType: 'application/json', buffer: Buffer.from(exported) });
    await expect.poll(async () => (await readProject(restored)).objects).toEqual(portable.objects);
    expect((await readProject(restored)).assets).toEqual(portable.assets);
    expect((await readProject(restored)).assetData).toEqual(portable.assetData);
    await focusObject(restored, copy.id);
    await assertRenderedMesh(restored.locator('canvas').first(), chairMesh);
    expect(await restored.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    if (CAPTURE_SCREENSHOTS) {
      await mkdir(REVIEW_DIRECTORY, { recursive: true });
      await restored.screenshot({ path: join(REVIEW_DIRECTORY, `props-${layout}.png`), fullPage: true });
    }
    const beforeLibraryAdd = await readProject(restored);
    await restored.getByRole('button', { name: pl.prop_library, exact: true }).click();
    const library = restored.getByRole('dialog', { name: pl.prop_library, exact: true });
    await library.locator(`[data-asset-id="${chairAsset.id}"]`).click();
    await assertRenderedMesh(library.getByLabel(pl.prop_preview, { exact: true }), chairMesh);
    const addRegistered = library.getByRole('button', { name: pl.prop_add.replace('{code}', '011'), exact: true });
    await addRegistered.scrollIntoViewIfNeeded();
    await expect(addRegistered).toBeInViewport({ ratio: 1 });
    if (CAPTURE_SCREENSHOTS) {
      await restored.screenshot({ path: join(REVIEW_DIRECTORY, `props-library-${layout}.png`), fullPage: true });
    }
    await addRegistered.click();
    await expect(library).not.toBeVisible();
    await expect.poll(async () => (await readProject(restored)).objects.length).toBe(beforeLibraryAdd.objects.length + 1);
    const afterLibraryAdd = await readProject(restored);
    expect(afterLibraryAdd.revision).toBe(beforeLibraryAdd.revision + 1);
    expect(afterLibraryAdd.assets).toEqual(beforeLibraryAdd.assets);
    expect(afterLibraryAdd.assetData).toEqual(beforeLibraryAdd.assetData);
    await expect(restored.getByRole('button', { name: pl.ui_undo, exact: true })).toBeEnabled();
    await restored.getByRole('button', { name: pl.ui_undo, exact: true }).click();
    await expect.poll(async () => (await readProject(restored)).objects).toEqual(beforeLibraryAdd.objects);
    expect((await readProject(restored)).assetData).toEqual(beforeLibraryAdd.assetData);
    await context.close();
  }
  checks.push('Fresh desktop/mobile contexts import the portable file and render its detailed prop without the original ZIP. Each library Add action scrolls fully into view, adds one registered model in one revision and undoes once; no horizontal overflow.');

  const viewerContext = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 });
  const viewerAudit = await prepareContext(viewerContext, 'viewer');
  audits.push(viewerAudit);
  const viewer = await viewerContext.newPage();
  viewer.setDefaultTimeout(BROWSER_TIMEOUT);
  viewer.on('pageerror', (error) => pageErrors.push(error.message));
  await viewer.goto(new URL('/vr', DEMO_URL).href, { waitUntil: 'domcontentloaded' });
  await expect(viewer.getByRole('button', { name: pl.vr_import, exact: true })).toBeEnabled();
  await viewer.getByLabel(pl.ui_import_json, { exact: true }).setInputFiles({ name: 'props-portable.json', mimeType: 'application/json', buffer: Buffer.from(exported) });
  await expect(viewer.getByText('props-portable.json', { exact: false })).toBeVisible();
  await assertRenderedMesh(viewer.locator('canvas'), chairMesh);
  expect(await viewer.evaluate((key) => localStorage.getItem(key), PROJECT_STORAGE_KEY)).toBeNull();
  expect(await viewer.evaluate(() => (window as PropWindow).__propSmoke.writes)).toEqual([]);
  expect(viewerAudit.apiRequests).toEqual([]);
  await viewerContext.close();
  checks.push('The read-only VR route imports and renders embedded props without project-storage writes or API calls. This verifies the flat viewer, not headset performance.');

  expect(pageErrors).toEqual([]);
  expect(audits.flatMap((item) => item.blockedRequests)).toEqual([]);
  console.info(JSON.stringify({ passed: checks.length, screenshots: CAPTURE_SCREENSHOTS, importMilliseconds, checks }, null, 2));
} catch (error) {
  const pages = await Promise.all(browser.contexts().flatMap((context) => context.pages()).map(async (page) => ({
    url: page.url(), alerts: await page.getByRole('alert').allTextContents(),
    dialogs: await page.locator('dialog').allTextContents()
  })));
  console.error(JSON.stringify({ completedChecks: checks, pageErrors, pages, blockedRequests: audits.flatMap((item) => item.blockedRequests) }, null, 2));
  throw error;
} finally {
  await browser.close();
}
