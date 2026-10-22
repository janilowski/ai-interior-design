import { chromium, expect, type BrowserContext, type Page } from '@playwright/test';
import { Box3, Mesh, PerspectiveCamera, Vector3 } from 'three';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import pl from '../messages/pl.json';
import sourceData from '../MIA02_13_00S-3D-model/space-model/scene.json';
import type { Scene } from '../src/lib/model-types.js';
import { createObject, createProject, parseProject, PROJECT_STORAGE_KEY, type DesignObject, type Project } from '../src/lib/project.js';
import { designGroup, disposeGroup, sourceGeometry } from '../src/lib/scene/geometry.js';
import { VIEW_STORAGE_KEY } from '../src/lib/view-preferences.js';

const DEMO_URL = process.env.DEMO_URL ?? 'http://127.0.0.1:5173';
const REVIEW_DIRECTORY = '.impeccable/review';
const CAPTURE_SCREENSHOTS = process.env.DRAG_SCREENSHOTS !== '0';
const BROWSER_TIMEOUT = 30_000;
const IDLE_SAMPLE_MS = 250;
const CANVAS_FOCUS_INSET_PX = 8;
const source = sourceData as unknown as Scene;
const fixture: DesignObject = {
	...createObject(source, '011', 'pedestal'),
	id: 'design-drag-regression', name: 'Przeciąganie · test', position: [-14.5, 1.5, -2]
};
const project = parseProject(source, { ...createProject(source), objects: [fixture], revision: 0 });
const storageState = {
	cookies: [],
	origins: [{
		origin: new URL(DEMO_URL).origin,
		localStorage: [
			{ name: PROJECT_STORAGE_KEY, value: JSON.stringify(project) },
			{ name: VIEW_STORAGE_KEY, value: JSON.stringify({ navigatorOpen: false, inspectorOpen: true, renderQuality: 'economy' }) }
		]
	}]
};
const cacheDirectory = join(homedir(), '.cache', 'ms-playwright');
const cachedBrowsers = existsSync(cacheDirectory)
	? (await readdir(cacheDirectory)).filter((name) => /^chromium-\d+$/.test(name)).sort((left, right) => right.localeCompare(left, undefined, { numeric: true }))
	: [];
const executablePath = [
	process.env.CHROMIUM_PATH, Bun.which('chromium'), Bun.which('chromium-browser'), Bun.which('google-chrome'),
	chromium.executablePath(), ...cachedBrowsers.map((name) => join(cacheDirectory, name, 'chrome-linux64', 'chrome'))
].find((candidate): candidate is string => Boolean(candidate && existsSync(candidate)));

if (!executablePath) {
	throw new Error('Chromium is missing. Set CHROMIUM_PATH or run bunx playwright install chromium.');
}

interface DragRecorder {
	projectWrites: number;
	buffers: number;
	shaders: number;
	draws: number;
}

type DragWindow = Window & typeof globalThis & { __dragSmoke: DragRecorder };

async function prepareContext(context: BrowserContext): Promise<void> {
	await context.route('**/api/codex/status', (route) => route.fulfill({ json: { available: false, authenticated: false, models: [] } }));
	// Instrument only this browser, not the application or its project model.
	await context.addInitScript((projectKey) => {
		const recorder: DragRecorder = { projectWrites: 0, buffers: 0, shaders: 0, draws: 0 };
		(window as DragWindow).__dragSmoke = recorder;
		const setItem = Storage.prototype.setItem;
		Storage.prototype.setItem = function (key, value) {
			if (key === projectKey) { recorder.projectWrites += 1; }
			setItem.call(this, key, value);
		};
		for (const prototype of [WebGLRenderingContext.prototype, WebGL2RenderingContext.prototype]) {
			const createBuffer = prototype.createBuffer;
			prototype.createBuffer = function () { recorder.buffers += 1; return createBuffer.call(this); };
			const createShader = prototype.createShader;
			prototype.createShader = function (type) { recorder.shaders += 1; return createShader.call(this, type); };
			const drawElements = prototype.drawElements;
			prototype.drawElements = function (mode, count, type, offset) { recorder.draws += 1; drawElements.call(this, mode, count, type, offset); };
			const drawArrays = prototype.drawArrays;
			prototype.drawArrays = function (mode, first, count) { recorder.draws += 1; drawArrays.call(this, mode, first, count); };
		}
	}, PROJECT_STORAGE_KEY);
}

async function savedProject(page: Page): Promise<string> {
	return page.evaluate((key) => {
		const saved = localStorage.getItem(key);
		if (!saved) { throw new Error('The project was not saved.'); }
		return saved;
	}, PROJECT_STORAGE_KEY);
}

async function readProject(page: Page): Promise<Project> {
	return JSON.parse(await savedProject(page)) as Project;
}

async function canvasHash(page: Page): Promise<string> {
	const bounds = await page.locator('canvas').boundingBox();
	if (!bounds) { throw new Error('The canvas has no visible bounds.'); }
	// Keep the browser's keyboard focus ring outside geometry/camera comparisons.
	const pixels = await page.screenshot({ clip: {
		x: bounds.x + CANVAS_FOCUS_INSET_PX, y: bounds.y + CANVAS_FOCUS_INSET_PX,
		width: bounds.width - CANVAS_FOCUS_INSET_PX * 2, height: bounds.height - CANVAS_FOCUS_INSET_PX * 2
	} });
	return createHash('sha256').update(pixels).digest('hex');
}

// Reproduce the actual focus camera from Scene.frame, not a fixed screen coordinate.
function focusCamera(bounds: Box3, aspect: number): PerspectiveCamera {
	const center = bounds.getCenter(new Vector3());
	const size = bounds.getSize(new Vector3());
	const camera = new PerspectiveCamera(40, aspect, 0.05, 500);
	const span = Math.max(size.z, size.x / Math.max(aspect, 0.4), 4);
	const distance = span / (2 * Math.tan(camera.fov * Math.PI / 360));
	camera.position.set(center.x + distance * 0.55, distance * 0.78 + 3, center.z + distance * 0.72);
	camera.lookAt(center.x, Math.min(center.y, 1), center.z);
	camera.updateMatrixWorld();
	return camera;
}

async function objectPoint(page: Page, object: DesignObject, cameraBounds?: Box3): Promise<{ x: number; y: number }> {
	const canvas = await page.locator('canvas').boundingBox();
	if (!canvas) { throw new Error('The canvas has no visible bounds.'); }
	const group = designGroup(object);
	const bounds = new Box3().setFromObject(group);
	const projected = bounds.getCenter(new Vector3()).project(focusCamera(cameraBounds ?? bounds, canvas.width / canvas.height));
	disposeGroup(group);
	expect(Math.abs(projected.x)).toBeLessThan(1);
	expect(Math.abs(projected.y)).toBeLessThan(1);
	return { x: canvas.x + (projected.x + 1) * canvas.width / 2, y: canvas.y + (1 - projected.y) * canvas.height / 2 };
}

async function focusObject(page: Page): Promise<{ x: number; y: number }> {
	if (await page.getByRole('button', { name: pl.ui_focus_object, exact: true }).count() === 0) {
		await page.getByRole('button', { name: pl.ui_show_spaces, exact: true }).click();
		await page.getByRole('tab', { name: pl.ui_objects, exact: true }).click();
		await page.locator(`[data-object-id="${fixture.id}"]`).click();
		const closeList = page.getByRole('button', { name: pl.ui_close_list, exact: true });
		if (await closeList.isVisible()) { await closeList.click(); }
		else { await page.getByRole('button', { name: pl.ui_hide_spaces, exact: true }).click(); }
	}
	await page.getByRole('button', { name: pl.ui_focus_object, exact: true }).click();
	await page.locator('canvas').scrollIntoViewIfNeeded();
	await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
	return objectPoint(page, (await readProject(page)).objects[0]!);
}

const browser = await chromium.launch({
	executablePath, headless: true, args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
});
const errors: string[] = [];
const checks: string[] = [];

try {
	const desktop = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1, storageState });
	await prepareContext(desktop);
	const page = await desktop.newPage();
	page.setDefaultTimeout(BROWSER_TIMEOUT);
	page.on('pageerror', (error) => errors.push(error.message));
	expect((await page.goto(DEMO_URL, { waitUntil: 'domcontentloaded' }))?.ok()).toBe(true);
	await expect(page.getByRole('button', { name: pl.ui_focus_object, exact: true })).toBeEnabled();
	await expect(page.locator('canvas')).toHaveAttribute('aria-label', /.+/);
	await expect.poll(async () => (await readProject(page)).objects[0]?.position).toEqual(fixture.position);
	let point = await focusObject(page);
	const before = await savedProject(page);
	const beforePixels = await canvasHash(page);
	await page.mouse.move(point.x, point.y);
	await page.mouse.down();
	await page.mouse.move(point.x + 18, point.y + 8, { steps: 4 });
	await expect.poll(() => canvasHash(page), { message: 'A held drag must update the visible object before release.' }).not.toBe(beforePixels);
	expect(await savedProject(page)).toBe(before);
	const resources = await page.evaluate(() => ({ ...(window as DragWindow).__dragSmoke }));
	for (let step = 0; step < 20; step += 1) {
		await page.mouse.move(point.x + 18 + step, point.y + 8 + step / 3);
	}
	expect(await savedProject(page)).toBe(before);
	const previewResources = await page.evaluate(() => ({ ...(window as DragWindow).__dragSmoke }));
	expect(previewResources.buffers).toBe(resources.buffers);
	expect(previewResources.shaders).toBe(resources.shaders);
	expect(previewResources.projectWrites).toBe(resources.projectWrites);
	await page.mouse.up();
	await expect.poll(async () => (await readProject(page)).revision, { message: 'Mouse release must commit exactly one move revision.' }).toBe(project.revision + 1);
	const dragged = await readProject(page);
	expect(dragged.objects[0]!.position[1]).toBe(0);
	expect(Math.hypot(dragged.objects[0]!.position[0] - fixture.position[0], dragged.objects[0]!.position[2] - fixture.position[2])).toBeGreaterThan(0.1);
	expect(dragged.objects[0]!.dimensions).toEqual(fixture.dimensions);
	expect(dragged.objects[0]!.rotationY).toBe(fixture.rotationY);
	await page.getByRole('button', { name: pl.ui_undo, exact: true }).click();
	await expect.poll(async () => (await readProject(page)).objects[0]?.position).toEqual(fixture.position);
	await expect(page.getByRole('button', { name: pl.ui_undo, exact: true })).toBeDisabled();
	await page.getByRole('button', { name: pl.ui_redo, exact: true }).click();
	await expect.poll(async () => (await readProject(page)).objects).toEqual(dragged.objects);
	const afterRedo = await savedProject(page);
	await page.reload({ waitUntil: 'domcontentloaded' });
	await expect(page.getByRole('button', { name: pl.ui_focus_object, exact: true })).toBeEnabled();
	expect(await savedProject(page)).toBe(afterRedo);
	checks.push('Native mouse drag updates rendered geometry before release without writing JSON or allocating GPU buffers/shaders; release snaps its base to Y=0 in one revision. One undo restores the original elevated XYZ, redo and refresh retain the move.');

	for (const reason of ['escape', 'capture', 'blur'] as const) {
		point = await focusObject(page);
		const unchanged = await savedProject(page);
		// Match focus/keyboard modality so browser outlines do not resemble scene changes.
		await page.mouse.move(point.x, point.y);
		await page.locator('canvas').focus();
		await page.keyboard.press('Shift');
		const pixels = await canvasHash(page);
		await page.mouse.down();
		await page.mouse.move(point.x + 25, point.y + 12, { steps: 4 });
		await expect.poll(() => canvasHash(page)).not.toBe(pixels);
		if (reason === 'escape') { await page.keyboard.press('Escape'); }
		if (reason === 'capture') {
			await page.locator('canvas').evaluate((canvas) => {
				if (!canvas.hasPointerCapture(1)) { throw new Error('The drag did not capture the pointer.'); }
				canvas.releasePointerCapture(1);
			});
		}
		if (reason === 'blur') { await page.evaluate(() => window.dispatchEvent(new Event('blur'))); }
		await page.mouse.up();
		await page.keyboard.press('Shift');
		expect(await savedProject(page)).toBe(unchanged);
		await expect(page.getByRole('button', { name: pl.ui_focus_object, exact: true })).toBeVisible();
		await expect.poll(() => canvasHash(page), { message: `${reason} must restore the preview and retain selection.` }).toBe(pixels);
	}
	point = await focusObject(page);
	const beforeClick = await savedProject(page);
	await page.mouse.move(point.x, point.y);
	await page.mouse.down();
	await page.mouse.move(point.x + 2, point.y + 1);
	await page.mouse.up();
	expect(await savedProject(page)).toBe(beforeClick);
	checks.push('Escape, lost pointer capture and window blur cancel live previews without a saved revision. Subthreshold movement is selection, not a move.');

	const wall = source.objects.find((object) => object.category === 'walls' && object.roomIds.includes('011'))!;
	await page.getByRole('button', { name: pl.ui_show_spaces, exact: true }).click();
	await page.getByRole('tab', { name: pl.ui_objects, exact: true }).click();
	await page.locator(`[data-object-id="${wall.id}"]`).click();
	await page.getByRole('button', { name: pl.ui_hide_spaces, exact: true }).click();
	await page.getByRole('button', { name: pl.ui_focus_selection, exact: true }).click();
	const wallMesh = new Mesh(sourceGeometry(wall));
	wallMesh.position.set(...wall.transform.position);
	wallMesh.rotation.y = wall.transform.rotationY;
	wallMesh.scale.set(...wall.transform.scale);
	const wallBounds = new Box3().setFromObject(wallMesh);
	const canvas = (await page.locator('canvas').boundingBox())!;
	const wallCenter = wallBounds.getCenter(new Vector3()).project(focusCamera(wallBounds, canvas.width / canvas.height));
	disposeGroup(wallMesh);
	const wallPoint = { x: canvas.x + (wallCenter.x + 1) * canvas.width / 2, y: canvas.y + (1 - wallCenter.y) * canvas.height / 2 };
	const protectedProject = await savedProject(page);
	await page.mouse.move(wallPoint.x, wallPoint.y);
	await page.mouse.down();
	await page.mouse.move(wallPoint.x + 40, wallPoint.y + 20, { steps: 5 });
	await page.mouse.up();
	expect(await savedProject(page)).toBe(protectedProject);
	checks.push('Dragging protected architecture cannot mutate the project.');
	await page.reload({ waitUntil: 'domcontentloaded' });
	await expect(page.getByRole('button', { name: pl.ui_focus_object, exact: true })).toBeEnabled();
	await focusObject(page);
	if (CAPTURE_SCREENSHOTS) {
		await mkdir(REVIEW_DIRECTORY, { recursive: true });
		await page.screenshot({ path: join(REVIEW_DIRECTORY, 'drag-desktop.png'), fullPage: true });
	}
	await page.waitForTimeout(IDLE_SAMPLE_MS);
	const idleDraws = await page.evaluate(() => (window as DragWindow).__dragSmoke.draws);
	await page.waitForTimeout(IDLE_SAMPLE_MS);
	expect(await page.evaluate(() => (window as DragWindow).__dragSmoke.draws)).toBe(idleDraws);
	checks.push('The editor returns to zero WebGL draws while idle after dragging.');
	await desktop.close();

	const mobileContext = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true, storageState });
	await prepareContext(mobileContext);
	const mobile = await mobileContext.newPage();
	mobile.setDefaultTimeout(BROWSER_TIMEOUT);
	mobile.on('pageerror', (error) => errors.push(error.message));
	await mobile.goto(DEMO_URL, { waitUntil: 'domcontentloaded' });
	await expect(mobile.getByRole('button', { name: pl.ui_focus_object, exact: true })).toBeEnabled();
	const cdp = await mobileContext.newCDPSession(mobile);
	point = await focusObject(mobile);
	const beforeTouch = await savedProject(mobile);
	await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ ...point, id: 1 }] });
	await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: point.x + 25, y: point.y + 12, id: 1 }] });
	expect(await savedProject(mobile)).toBe(beforeTouch);
	await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
	await expect.poll(async () => (await readProject(mobile)).revision, { message: 'Native touch release must commit exactly one move revision.' }).toBe(1);
	expect((await readProject(mobile)).objects[0]!.position[1]).toBe(0);
	await mobile.getByRole('button', { name: pl.ui_undo, exact: true }).click();
	await expect.poll(async () => (await readProject(mobile)).objects[0]?.position).toEqual(fixture.position);
	await expect(mobile.getByRole('button', { name: pl.ui_undo, exact: true })).toBeDisabled();

	for (const reason of ['cancel', 'multitouch'] as const) {
		point = await focusObject(mobile);
		const unchanged = await savedProject(mobile);
		const pixels = await canvasHash(mobile);
		await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ ...point, id: 1 }] });
		await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: point.x + 18, y: point.y + 8, id: 1 }] });
		await expect.poll(() => canvasHash(mobile)).not.toBe(pixels);
		if (reason === 'cancel') {
			await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
			await expect.poll(() => canvasHash(mobile)).toBe(pixels);
			expect(await savedProject(mobile)).toBe(unchanged);
			continue;
		}

		const primary = { x: point.x + 18, y: point.y + 8, id: 1 };
		const secondary = { x: point.x - 35, y: point.y + 35, id: 2 };
		await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [primary, secondary] });
		await expect.poll(() => canvasHash(mobile), { message: 'A second touch must restore the preview without moving the camera.' }).toBe(pixels);
		const touchMoves = [
			{ name: 'primary move', points: [{ ...primary, x: primary.x + 30 }, secondary] },
			{ name: 'secondary move', points: [{ ...primary, x: primary.x + 30 }, { ...secondary, y: secondary.y + 20 }] },
			// CDP releases omitted active points, then moves the remaining point.
			{ name: 'primary release', points: [{ ...secondary, y: secondary.y + 20 }] },
			{ name: 'remaining secondary move', points: [{ ...secondary, x: secondary.x + 20, y: secondary.y + 20 }] }
		];
		for (const move of touchMoves) {
			await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: move.points });
			await expect.poll(() => canvasHash(mobile), { message: `Cancelled multitouch must not move the camera during ${move.name}.` }).toBe(pixels);
			expect(await savedProject(mobile)).toBe(unchanged);
		}
		await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
		await expect.poll(() => canvasHash(mobile), { message: 'Releasing the last cancelled touch must leave the camera unchanged.' }).toBe(pixels);
		expect(await savedProject(mobile)).toBe(unchanged);
	}
	expect(await mobile.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
	await expect(mobile.getByRole('alert')).toHaveCount(0);
	if (CAPTURE_SCREENSHOTS) { await mobile.screenshot({ path: join(REVIEW_DIRECTORY, 'drag-mobile.png'), fullPage: true }); }
	await mobileContext.close();
	checks.push('Native touch drag snaps to the floor and undoes once. Pointercancel restores the preview; a second touch cancels without camera jumps during either finger movement or release. Mobile controls have no horizontal overflow.');

	const viewerContext = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1, storageState });
	await prepareContext(viewerContext);
	const viewer = await viewerContext.newPage();
	viewer.setDefaultTimeout(BROWSER_TIMEOUT);
	viewer.on('pageerror', (error) => errors.push(error.message));
	const apiRequests: string[] = [];
	viewer.on('request', (request) => { if (new URL(request.url()).pathname.startsWith('/api/')) { apiRequests.push(request.url()); } });
	await viewer.goto(new URL('/vr', DEMO_URL).href, { waitUntil: 'domcontentloaded' });
	await expect(viewer.locator('canvas')).toHaveAttribute('aria-label', pl.cmp_canvas_help);
	await expect(viewer.getByRole('status')).toBeVisible();
	const room = source.rooms.find((room) => room.sourceCode === fixture.roomCode)!;
	const floor = source.objects.find((object) => object.id === room.floorObjectId)!;
	const floorMesh = new Mesh(sourceGeometry(floor));
	floorMesh.position.set(...floor.transform.position);
	floorMesh.rotation.y = floor.transform.rotationY;
	floorMesh.scale.set(...floor.transform.scale);
	point = await objectPoint(viewer, fixture, new Box3().setFromObject(floorMesh));
	disposeGroup(floorMesh);
	const readonlyProject = await savedProject(viewer);
	await viewer.mouse.move(point.x, point.y);
	await viewer.mouse.down();
	await viewer.mouse.move(point.x + 40, point.y + 15, { steps: 5 });
	await viewer.mouse.up();
	expect(await savedProject(viewer)).toBe(readonlyProject);
	expect(await viewer.evaluate(() => (window as DragWindow).__dragSmoke.projectWrites)).toBe(0);
	expect(apiRequests).toEqual([]);
	await expect(viewer.getByRole('alert')).toHaveCount(0);
	await viewerContext.close();
	checks.push('The read-only /vr view does not enable object drag, write project storage or request an AI endpoint.');
	expect(errors).toEqual([]);
	console.log(JSON.stringify({ ok: true, url: DEMO_URL, browser: executablePath, checks, pageErrors: errors, codex: 'Status mocked; no account inference performed.' }, null, 2));
} finally {
	await browser.close();
}
