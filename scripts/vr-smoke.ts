import { chromium, expect, type BrowserContext, type Page } from '@playwright/test';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { XRDevice } from 'iwer';
import pl from '../messages/pl.json';
import sourceData from '../MIA02_13_00S-3D-model/space-model/scene.json';
import type { Scene } from '../src/lib/model-types.js';
import { createProject, PROJECT_STORAGE_KEY } from '../src/lib/project.js';

const DEMO_URL = process.env.DEMO_URL ?? 'http://127.0.0.1:5173';
const VIEWER_URL = new URL('/vr', DEMO_URL).href;
const REVIEW_DIRECTORY = '.impeccable/review';
const CAPTURE_SCREENSHOTS = process.env.VR_SCREENSHOTS !== '0';
const BROWSER_TIMEOUT = 30_000;
const source = sourceData as unknown as Scene;
const project = createProject(source);
const savedProject = JSON.stringify({
	...project,
	objects: project.objects.map((object, index) => index === 0 ? { ...object, name: 'VR regression fixture' } : object)
});
const storageState = {
	cookies: [],
	origins: [{ origin: new URL(DEMO_URL).origin, localStorage: [{ name: PROJECT_STORAGE_KEY, value: savedProject }] }]
};

interface VrRecorder {
	device: XRDevice;
	session: XRSession | null;
	active: boolean;
	denyNextRequest: boolean;
	requests: { mode: XRSessionMode; requiredFeatures: string[] }[];
	referenceSpaces: XRReferenceSpaceType[];
	frames: number;
	draws: number;
	xrDraws: number;
	eyes: string[];
	viewports: number[][];
	headHeight: number | null;
	selectEvents: number;
}

type VrWindow = Window & typeof globalThis & { __vrSmoke: VrRecorder; __vrStorageWrites: string[] };

// Only the test browser receives an emulator and instrumentation; production exposes neither.
function installRuntime(device: XRDevice): void {
	device.installRuntime({ forceInstall: true, polyfillLayers: false });
	device.position.set(0, 1.65, 0);
	device.stereoEnabled = true;
	const recorder: VrRecorder = {
		device, session: null, active: false, denyNextRequest: false,
		requests: [], referenceSpaces: [], frames: 0, draws: 0, xrDraws: 0,
		eyes: [], viewports: [], headHeight: null, selectEvents: 0
	};
	(window as VrWindow).__vrSmoke = recorder;
	const system = navigator.xr!;
	const requestSession = system.requestSession.bind(system);
	system.requestSession = async (mode, options) => {
		recorder.requests.push({ mode, requiredFeatures: [...options?.requiredFeatures ?? []] });
		if (recorder.denyNextRequest) {
			recorder.denyNextRequest = false;
			throw new DOMException('The user denied immersive access.', 'NotAllowedError');
		}

		const session = await requestSession(mode, options);
		recorder.session = session;
		recorder.active = true;
		session.addEventListener('end', () => { recorder.active = false; });
		session.addEventListener('select', () => { recorder.selectEvents += 1; });
		const requestReferenceSpace = session.requestReferenceSpace.bind(session);
		session.requestReferenceSpace = (type) => {
			recorder.referenceSpaces.push(type);
			return requestReferenceSpace(type);
		};
		return session;
	};

	const getViewerPose = XRFrame.prototype.getViewerPose;
	XRFrame.prototype.getViewerPose = function (space) {
		const pose = getViewerPose.call(this, space);
		if (pose) {
			recorder.frames += 1;
			recorder.headHeight = pose.transform.position.y;
			for (const view of pose.views) {
				if (!recorder.eyes.includes(view.eye)) { recorder.eyes.push(view.eye); }
			}
		}
		return pose;
	};

	for (const prototype of [WebGLRenderingContext.prototype, WebGL2RenderingContext.prototype]) {
		const viewport = prototype.viewport;
		prototype.viewport = function (x, y, width, height) {
			if (recorder.active && !recorder.viewports.some((rect) => rect[0] === x && rect[1] === y && rect[2] === width && rect[3] === height)) {
				recorder.viewports.push([x, y, width, height]);
			}
			viewport.call(this, x, y, width, height);
		};
		const drawElements = prototype.drawElements;
		prototype.drawElements = function (...arguments_) {
			recorder.draws += 1;
			if (recorder.active) { recorder.xrDraws += 1; }
			drawElements.apply(this, arguments_);
		};
		const drawArrays = prototype.drawArrays;
		prototype.drawArrays = function (...arguments_) {
			recorder.draws += 1;
			if (recorder.active) { recorder.xrDraws += 1; }
			drawArrays.apply(this, arguments_);
		};
	}
}

const emulator = await Bun.build({
	entrypoints: ['virtual:vr-smoke-runtime'],
	target: 'browser',
	format: 'iife',
	plugins: [{
		name: 'vr-smoke-runtime',
		setup(build) {
			build.onResolve({ filter: /^virtual:vr-smoke-runtime$/ }, () => ({ path: 'runtime', namespace: 'vr-smoke' }));
			build.onLoad({ filter: /.*/, namespace: 'vr-smoke' }, () => ({
				contents: `import { XRDevice, metaQuest3 } from 'iwer'; (${installRuntime.toString()})(new XRDevice(metaQuest3));`,
				loader: 'js',
				resolveDir: process.cwd()
			}));
		}
	}]
});
if (!emulator.success) { throw new AggregateError(emulator.logs, 'The IWER test initializer could not be bundled.'); }
const emulatorScript = await emulator.outputs[0]!.text();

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
if (!executablePath) { throw new Error('Chromium is missing. Set CHROMIUM_PATH or run bunx playwright install chromium.'); }

const browser = await chromium.launch({
	executablePath,
	headless: true,
	args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
});
const pageErrors: string[] = [];
const consoleErrors: string[] = [];
const viewerApiRequests: string[] = [];
const checks: string[] = [];

async function openViewer(context: BrowserContext): Promise<Page> {
	await context.addInitScript((projectKey) => {
		const writes: string[] = [];
		(window as VrWindow).__vrStorageWrites = writes;
		const setItem = Storage.prototype.setItem;
		Storage.prototype.setItem = function (key, value) {
			if (this === localStorage && key === projectKey) { writes.push(key); }
			setItem.call(this, key, value);
		};
	}, PROJECT_STORAGE_KEY);
	const page = await context.newPage();
	page.setDefaultTimeout(BROWSER_TIMEOUT);
	page.on('pageerror', (error) => pageErrors.push(error.message));
	page.on('console', (message) => {
		if (message.type() === 'error') { consoleErrors.push(`${message.location().url}: ${message.text()}`); }
	});
	page.on('request', (request) => {
		if (new URL(request.url()).pathname.startsWith('/api/')) { viewerApiRequests.push(request.url()); }
	});
	expect((await page.goto(VIEWER_URL, { waitUntil: 'domcontentloaded' }))?.ok()).toBe(true);
	await expect(page.locator('canvas').first()).toBeVisible();
	await expect.poll(async () => (await page.locator('canvas').first().screenshot()).byteLength).toBeGreaterThan(15_000);
	await expect(page.locator('vite-error-overlay')).toHaveCount(0);
	return page;
}

async function canvasHash(page: Page, content: 'visible' | 'scene' = 'visible'): Promise<string> {
	// Only atomic import comparisons exclude their separately asserted validation alert.
	const pixels = await page.locator('canvas').first().screenshot(content === 'scene'
		? { style: '[role="alert"] { visibility: hidden !important; }' }
		: {});
	return createHash('sha256').update(pixels).digest('hex');
}

try {
	await mkdir(REVIEW_DIRECTORY, { recursive: true });
	const fallback = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1, storageState });
	await fallback.addInitScript(() => Object.defineProperty(navigator, 'xr', { value: undefined, configurable: true }));
	const fallbackPage = await openViewer(fallback);
	await expect(fallbackPage.getByRole('button', { name: pl.vr_enter, exact: true })).toBeDisabled();
	await expect(fallbackPage.getByRole('status')).toContainText(pl.vr_unsupported);
	expect(await fallbackPage.evaluate((key) => localStorage.getItem(key), PROJECT_STORAGE_KEY)).toBe(savedProject);
	expect(await fallbackPage.evaluate(() => (window as VrWindow).__vrStorageWrites)).toEqual([]);
	expect(await fallbackPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
	if (CAPTURE_SCREENSHOTS) { await fallbackPage.screenshot({ path: join(REVIEW_DIRECTORY, 'vr-fallback-desktop.png'), fullPage: true }); }
	await fallback.close();
	checks.push('A browser without WebXR keeps its model preview and saved editor project, with immersive entry disabled.');

	const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true, storageState });
	await mobile.addInitScript(() => Object.defineProperty(navigator, 'xr', { value: undefined, configurable: true }));
	const mobilePage = await openViewer(mobile);
	await expect(mobilePage.getByRole('button', { name: pl.vr_enter, exact: true })).toBeDisabled();
	await expect(mobilePage.getByRole('status')).toContainText(pl.vr_unsupported);
	expect(await mobilePage.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
	if (CAPTURE_SCREENSHOTS) { await mobilePage.screenshot({ path: join(REVIEW_DIRECTORY, 'vr-fallback-mobile.png'), fullPage: true }); }
	await mobile.close();
	checks.push('The fallback viewer fits a 390×844 mobile viewport without horizontal overflow.');

	const immersive = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1, storageState });
	await immersive.addInitScript({ content: emulatorScript });
	const page = await openViewer(immersive);
	const enter = page.getByRole('button', { name: pl.vr_enter, exact: true });
	await expect(enter).toBeEnabled();
	await page.getByLabel(pl.ui_spaces, { exact: true }).selectOption('004');
	await enter.click();
	await expect(page.getByRole('alert')).toContainText(pl.vr_room);
	expect(await page.evaluate(() => (window as VrWindow).__vrSmoke.requests)).toEqual([]);
	await page.getByLabel(pl.ui_spaces, { exact: true }).selectOption('011');
	checks.push('An excluded stair room refuses immersive entry before requesting any native XR session.');

	const beforeImport = await canvasHash(page, 'scene');
	await page.getByLabel(pl.ui_import_json, { exact: true }).setInputFiles({
		name: 'viewer-empty.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ ...project, objects: [] }))
	});
	await expect(page.getByText(pl.vr_imported.replace('{name}', 'viewer-empty.json'), { exact: false })).toBeVisible();
	await expect.poll(() => canvasHash(page, 'scene'), { message: 'Transient import must change the rendered furnishings.', timeout: BROWSER_TIMEOUT }).not.toBe(beforeImport);
	const importedPixels = await canvasHash(page, 'scene');
	await page.getByLabel(pl.ui_import_json, { exact: true }).setInputFiles({
		name: 'viewer-invalid.json', mimeType: 'application/json', buffer: Buffer.from('{"version":3}')
	});
	await expect(page.getByRole('alert')).toBeVisible();
	expect(await canvasHash(page, 'scene')).toBe(importedPixels);
	expect(await page.evaluate((key) => localStorage.getItem(key), PROJECT_STORAGE_KEY)).toBe(savedProject);
	expect(await page.evaluate(() => (window as VrWindow).__vrStorageWrites)).toEqual([]);
	await page.getByLabel(pl.ui_import_json, { exact: true }).setInputFiles({
		name: 'viewer-restored.json', mimeType: 'application/json', buffer: Buffer.from(savedProject)
	});
	await expect(page.getByText(pl.vr_imported.replace('{name}', 'viewer-restored.json'), { exact: false })).toBeVisible();
	await expect(page.getByRole('alert')).toHaveCount(0);
	await expect(page.getByRole('button', { name: pl.ui_export, exact: true })).toHaveCount(0);
	checks.push('Transient JSON import changes rendered furnishings without saving; invalid import preserves that scene, and restoring the valid fixture clears the error.');

	await page.evaluate(() => { (window as VrWindow).__vrSmoke.denyNextRequest = true; });
	await enter.click();
	await expect(enter).toBeEnabled();
	await expect(page.getByRole('alert')).toBeVisible();
	expect(await page.evaluate(() => (window as VrWindow).__vrSmoke.active)).toBe(false);
	expect(await page.evaluate((key) => localStorage.getItem(key), PROJECT_STORAGE_KEY)).toBe(savedProject);
	expect(await page.evaluate(() => (window as VrWindow).__vrStorageWrites)).toEqual([]);
	const deniedPreview = await canvasHash(page);
	await page.getByRole('button', { name: pl.ui_top_view, exact: true }).click();
	await expect.poll(() => canvasHash(page), { message: 'The manual top view must work after immersive permission denial.', timeout: BROWSER_TIMEOUT }).not.toBe(deniedPreview);
	checks.push('Denying the native immersive permission preserves the project, leaves immersive entry retryable and keeps manual preview camera controls usable.');

	await enter.click();
	await expect.poll(() => page.evaluate(() => (window as VrWindow).__vrSmoke.active)).toBe(true);
	await expect(page.getByRole('alert'), 'A successful immersive retry must clear the permission error.').toHaveCount(0);
	await expect.poll(() => page.evaluate(() => (window as VrWindow).__vrSmoke.xrDraws)).toBeGreaterThan(0);
	await expect.poll(() => page.evaluate(() => (window as VrWindow).__vrSmoke.frames)).toBeGreaterThan(2);
	const stereo = await page.evaluate(() => {
		const state = (window as VrWindow).__vrSmoke;
		return { requests: state.requests, referenceSpaces: state.referenceSpaces, eyes: state.eyes, viewports: state.viewports, headHeight: state.headHeight, frames: state.frames, draws: state.xrDraws };
	});
	expect(stereo.requests.at(-1)).toEqual({ mode: 'immersive-vr', requiredFeatures: ['local-floor'] });
	expect(stereo.referenceSpaces).toContain('local-floor');
	expect(stereo.eyes.sort()).toEqual(['left', 'right']);
	expect(stereo.viewports.some(([x]) => x! > 0)).toBe(true);
	expect(stereo.headHeight).toBeCloseTo(1.65);
	checks.push('IWER 2.5.0 exercises native immersive-vr, required local-floor, both eyes, a tracked 1.65 m pose and actual WebGL draw calls.');

	await page.evaluate(() => {
		const controller = (window as VrWindow).__vrSmoke.device.controllers.right!;
		controller.position.set(0, 1.2, 0);
		controller.quaternion.set(-Math.sin(Math.PI / 8), 0, 0, Math.cos(Math.PI / 8));
	});
	const beforeTeleport = await canvasHash(page);
	const beforeTriggerFrames = await page.evaluate(() => (window as VrWindow).__vrSmoke.frames);
	await page.evaluate(() => (window as VrWindow).__vrSmoke.device.controllers.right!.updateButtonValue('trigger', 1));
	await expect.poll(() => page.evaluate(() => (window as VrWindow).__vrSmoke.frames)).toBeGreaterThan(beforeTriggerFrames + 2);
	await page.evaluate(() => (window as VrWindow).__vrSmoke.device.controllers.right!.updateButtonValue('trigger', 0));
	await expect.poll(() => page.evaluate(() => (window as VrWindow).__vrSmoke.selectEvents)).toBeGreaterThan(0);
	await expect.poll(() => canvasHash(page), { message: 'Trigger release must teleport after the aiming marker disappears.', timeout: BROWSER_TIMEOUT }).not.toBe(beforeTeleport);
	checks.push('A downward emulated controller ray and real trigger select event teleport to the checked floor, visibly changing the rendered scene after the aiming marker disappears.');

	const beforeTurn = await canvasHash(page);
	await page.evaluate(() => (window as VrWindow).__vrSmoke.device.controllers.right!.updateAxis('thumbstick', 'x-axis', 1));
	await expect.poll(() => canvasHash(page), { message: 'The right thumbstick must produce a visible snap turn.', timeout: BROWSER_TIMEOUT }).not.toBe(beforeTurn);
	await page.evaluate(() => (window as VrWindow).__vrSmoke.device.controllers.right!.updateAxis('thumbstick', 'x-axis', 0));
	if (CAPTURE_SCREENSHOTS) { await page.screenshot({ path: join(REVIEW_DIRECTORY, 'vr-stereo-desktop.png'), fullPage: true }); }
	checks.push('An emulated right-controller thumbstick produces a visible snap turn in the rendered scene.');

	await page.evaluate(async () => { await (window as VrWindow).__vrSmoke.session!.end(); });
	await expect(enter).toBeEnabled();
	await expect.poll(() => page.evaluate(() => (window as VrWindow).__vrSmoke.active)).toBe(false);
	await page.waitForTimeout(500);
	const idleDraws = await page.evaluate(() => (window as VrWindow).__vrSmoke.draws);
	await page.waitForTimeout(350);
	expect(await page.evaluate(() => (window as VrWindow).__vrSmoke.draws)).toBe(idleDraws);
	expect(await page.evaluate((key) => localStorage.getItem(key), PROJECT_STORAGE_KEY)).toBe(savedProject);
	expect(await page.evaluate(() => (window as VrWindow).__vrStorageWrites)).toEqual([]);
	await expect(page.locator('canvas')).toHaveCount(1);
	await immersive.close();
	checks.push('Ending the session restores the preview and on-demand rendering with no idle WebGL draws or editor-project writes.');

	expect(viewerApiRequests).toEqual([]);
	expect(pageErrors).toEqual([]);
	expect(consoleErrors).toEqual([]);
	console.log(JSON.stringify({ ok: true, url: VIEWER_URL, browser: executablePath, checks, stereo, pageErrors, consoleErrors, viewerApiRequests, hardware: 'IWER emulation in Chromium/SwiftShader, not a physical headset or hardware performance measurement.' }, null, 2));
} catch (error) {
	console.error(JSON.stringify({ ok: false, checks, pageErrors, consoleErrors, viewerApiRequests }, null, 2));
	throw error;
} finally {
	await browser.close();
}
