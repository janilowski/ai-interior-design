import { chromium, expect, type Page } from '@playwright/test';
import { existsSync } from 'node:fs';
import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { DEFAULT_VIEW_PREFERENCES, VIEW_STORAGE_KEY } from '../src/lib/view-preferences.js';
import sourceData from '../MIA02_13_00S-3D-model/space-model/scene.json';
import type { Scene } from '../src/lib/model-types.js';
import { MAX_LIGHTS, type LightKind } from '../src/lib/lights.js';
import { applyOperations, createLight, createProject, pointInRoom, PROJECT_STORAGE_KEY } from '../src/lib/project.js';

const DEMO_URL = process.env.DEMO_URL ?? 'http://127.0.0.1:5173';
const REVIEW_DIRECTORY = '.impeccable/review';
const SAMPLE_DURATION_MS = 1_000;
const VIEWPORT = { width: 1440, height: 1000 };
const RENDER_QUALITY = process.env.RENDER_QUALITY;
const BENCHMARK_LABEL = process.env.BENCHMARK_LABEL ?? 'current';
const LIGHT_COUNT = Number(process.env.LIGHT_COUNT ?? 0);

if (!Number.isInteger(LIGHT_COUNT) || LIGHT_COUNT < 0 || LIGHT_COUNT > MAX_LIGHTS) {
	throw new Error(`LIGHT_COUNT must be an integer from 0 to ${MAX_LIGHTS}.`);
}

if (RENDER_QUALITY && RENDER_QUALITY !== 'balanced' && RENDER_QUALITY !== 'economy') {
	throw new Error('RENDER_QUALITY musi mieć wartość balanced lub economy.');
}

if (!/^[a-z0-9_-]+$/i.test(BENCHMARK_LABEL)) {
	throw new Error('BENCHMARK_LABEL może zawierać tylko litery, cyfry, podkreślenia i łączniki.');
}

interface Frame {
	phase: string;
	durationMs: number;
	drawCalls: number;
	triangles: number;
	onscreenDrawCalls: number;
	offscreenDrawCalls: number;
	onscreenTriangles: number;
	offscreenTriangles: number;
}

interface Recorder {
	phase: string;
	frames: Frame[];
	animationCallbacks: { phase: string; durationMs: number }[];
	pendingFrame: (Frame & { startedAt: number }) | null;
	drawCalls: number;
	triangles: number;
	firstWebGLDrawMs: number | null;
	startedAt: number;
	textureCounts: Record<string, { created: number; deleted: number }>;
	texturesCreated: number;
	texturesDeleted: number;
}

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
	throw new Error('Nie znaleziono Chromium. Ustaw CHROMIUM_PATH lub uruchom bunx playwright install chromium.');
}

async function beginPhase(page: Page, phase: string): Promise<void> {
	await page.evaluate((name) => {
		(window as unknown as { __renderBenchmark: Recorder }).__renderBenchmark.phase = name;
	}, phase);
}

const browser = await chromium.launch({
	executablePath,
	headless: true,
	args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
});

try {
	const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 1 });
	if (LIGHT_COUNT > 0) {
		const source = sourceData as unknown as Scene;
		const project = createProject(source);
		const kinds: LightKind[] = ['ceiling', 'spot', 'point'];
		const lights = Array.from({ length: LIGHT_COUNT }, (_, index) => {
			const light = createLight(source, '011', kinds[index % kinds.length]!);
			const x = light.position[0] + (index % 4 - 1.5) * 2;
			const z = light.position[2] + (Math.floor(index / 4) - 0.5) * 2;
			if (!pointInRoom(source, light.roomCode, x, z)) { return light; }
			return { ...light, position: [x, light.position[1], z] as const, target: [x, 0, z] as const };
		});
		const litProject = applyOperations(source, project, { expectedRevision: project.revision, operations: lights.map((light) => ({ type: 'addLight', light })) });
		await context.addInitScript(({ key, project }) => { localStorage.setItem(key, JSON.stringify(project)); }, { key: PROJECT_STORAGE_KEY, project: litProject });
	}
	if (RENDER_QUALITY) {
		await context.addInitScript(({ key, preferences }) => {
			localStorage.setItem(key, JSON.stringify(preferences));
		}, { key: VIEW_STORAGE_KEY, preferences: { ...DEFAULT_VIEW_PREFERENCES, renderQuality: RENDER_QUALITY } });
	}
	// Instrument only the test browser; the application has no benchmark/debug globals.
	await context.addInitScript(() => {
		const recorder: Recorder = {
			phase: 'initial', frames: [], animationCallbacks: [], pendingFrame: null,
			drawCalls: 0, triangles: 0,
			firstWebGLDrawMs: null, startedAt: performance.now(),
			textureCounts: {}, texturesCreated: 0, texturesDeleted: 0
		};
		(window as unknown as { __renderBenchmark: Recorder }).__renderBenchmark = recorder;
		const framebufferTargets = new WeakMap<object, boolean>();
		const liveTextures = new WeakSet<WebGLTexture>();
		for (const prototype of [WebGLRenderingContext.prototype, WebGL2RenderingContext.prototype]) {
			const bindFramebuffer = prototype.bindFramebuffer;
			prototype.bindFramebuffer = function (target, buffer): void {
				// READ_FRAMEBUFFER changes do not change the target of draw calls.
				if (target === WebGLRenderingContext.FRAMEBUFFER || target === WebGL2RenderingContext.DRAW_FRAMEBUFFER) {
					framebufferTargets.set(this, buffer !== null);
				}
				bindFramebuffer.call(this, target, buffer);
			};
			const createTexture = prototype.createTexture;
			prototype.createTexture = function (): WebGLTexture {
				const texture = createTexture.call(this);
				if (texture) {
					liveTextures.add(texture);
					recorder.texturesCreated += 1;
					const counts = recorder.textureCounts[recorder.phase] ??= { created: 0, deleted: 0 };
					counts.created += 1;
				}
				return texture;
			};
			const deleteTexture = prototype.deleteTexture;
			prototype.deleteTexture = function (texture): void {
				if (texture && liveTextures.has(texture)) {
					liveTextures.delete(texture);
					recorder.texturesDeleted += 1;
					const counts = recorder.textureCounts[recorder.phase] ??= { created: 0, deleted: 0 };
					counts.deleted += 1;
				}
				deleteTexture.call(this, texture);
			};
			for (const name of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced']) {
				const methods = prototype as unknown as Record<string, (...args: number[]) => void>;
				const original = methods[name];
				if (!original) {
					continue;
				}
				methods[name] = function (...args: number[]): void {
					const mode = args[0]!;
					const count = args[name.startsWith('drawElements') ? 1 : 2]!;
					const instances = name.endsWith('Instanced') ? args[name.startsWith('drawElements') ? 4 : 3]! : 1;
					if (!recorder.pendingFrame) {
						recorder.pendingFrame = {
							phase: recorder.phase, startedAt: performance.now(), durationMs: 0,
							drawCalls: 0, triangles: 0, onscreenDrawCalls: 0, offscreenDrawCalls: 0,
							onscreenTriangles: 0, offscreenTriangles: 0
						};
						queueMicrotask(() => {
							const frame = recorder.pendingFrame;
							if (frame) {
								recorder.frames.push(frame);
							}
							recorder.pendingFrame = null;
						});
					}
					const triangles = (mode === WebGLRenderingContext.TRIANGLES
						? count / 3
						: mode === WebGLRenderingContext.TRIANGLE_STRIP || mode === WebGLRenderingContext.TRIANGLE_FAN
							? Math.max(0, count - 2) : 0) * instances;
					recorder.drawCalls += 1;
					recorder.triangles += triangles;
					recorder.pendingFrame.drawCalls += 1;
					recorder.pendingFrame.triangles += triangles;
					if (framebufferTargets.get(this)) {
						recorder.pendingFrame.offscreenDrawCalls += 1;
						recorder.pendingFrame.offscreenTriangles += triangles;
					} else {
						recorder.pendingFrame.onscreenDrawCalls += 1;
						recorder.pendingFrame.onscreenTriangles += triangles;
					}
					recorder.firstWebGLDrawMs ??= performance.now() - recorder.startedAt;
					original.apply(this, args);
					recorder.pendingFrame.durationMs = performance.now() - recorder.pendingFrame.startedAt;
				};
			}
		}
		const requestFrame = window.requestAnimationFrame.bind(window);
		window.requestAnimationFrame = (callback): number => requestFrame((timestamp) => {
			const startedAt = performance.now();
			const phase = recorder.phase;
			try {
				callback(timestamp);
			} finally {
				recorder.animationCallbacks.push({ phase, durationMs: performance.now() - startedAt });
			}
		});
	});
	const page = await context.newPage();
	const errors: string[] = [];
	page.on('pageerror', (error) => errors.push(error.message));
	page.setDefaultTimeout(30_000);
	const response = await page.goto(DEMO_URL, { waitUntil: 'domcontentloaded' });
	expect(response?.ok()).toBe(true);
	await expect(page.getByRole('button', { name: 'Gablota', exact: true })).toBeEnabled();
	await expect(page.locator('canvas')).toBeVisible();
	if (RENDER_QUALITY) {
		const settings = page.locator('summary').filter({ hasText: 'Ustawienia wizualizacji' });
		await settings.click();
		await expect(page.getByLabel('Jakość wizualizacji', { exact: true })).toHaveValue(RENDER_QUALITY);
		await page.getByLabel('Jakość wizualizacji', { exact: true }).selectOption(RENDER_QUALITY);
		await settings.click();
	}
	await expect.poll(() => page.evaluate(() => (window as unknown as { __renderBenchmark: Recorder }).__renderBenchmark.drawCalls)).toBeGreaterThan(0);
	await page.waitForTimeout(700);
	await beginPhase(page, 'idle');
	await page.waitForTimeout(SAMPLE_DURATION_MS);
	await beginPhase(page, 'orbit');
	const canvas = await page.locator('canvas').boundingBox();
	if (!canvas) {
		throw new Error('Brak widocznego viewportu.');
	}
	await page.mouse.move(canvas.x + canvas.width * 0.4, canvas.y + canvas.height * 0.5);
	await page.mouse.down();
	await page.mouse.move(canvas.x + canvas.width * 0.65, canvas.y + canvas.height * 0.55, { steps: 24 });
	await page.mouse.up();
	await page.waitForTimeout(SAMPLE_DURATION_MS);
	await beginPhase(page, 'walking');
	await page.getByRole('button', { name: 'Rozpocznij spacer', exact: true }).click();
	await page.keyboard.down('w');
	await page.waitForTimeout(SAMPLE_DURATION_MS);
	await page.keyboard.up('w');
	await page.keyboard.press('Escape');
	await beginPhase(page, 'complete');
	await mkdir(REVIEW_DIRECTORY, { recursive: true });
	await page.screenshot({ path: join(REVIEW_DIRECTORY, `render-${BENCHMARK_LABEL}.png`) });
	const result = await page.evaluate(() => {
		const recorder = (window as unknown as { __renderBenchmark: Recorder }).__renderBenchmark;
		const canvas = document.querySelector('canvas');
		const gl = canvas?.getContext('webgl2');
		const debugInfo = gl?.getExtension('WEBGL_debug_renderer_info');
		const phases = ['initial', 'idle', 'orbit', 'walking'].map((phase) => {
			const callbacks = recorder.animationCallbacks.filter((frame) => frame.phase === phase);
			const renders = recorder.frames.filter((frame) => frame.phase === phase);
			const durations = renders.map((frame) => frame.durationMs).sort((left, right) => left - right);
			return {
				phase,
				animationCallbacks: callbacks.length,
				renderedFrames: renders.length,
				drawCalls: renders.reduce((sum, frame) => sum + frame.drawCalls, 0),
				triangles: renders.reduce((sum, frame) => sum + frame.triangles, 0),
				onscreenDrawCalls: renders.reduce((sum, frame) => sum + frame.onscreenDrawCalls, 0),
				offscreenDrawCalls: renders.reduce((sum, frame) => sum + frame.offscreenDrawCalls, 0),
				onscreenTriangles: renders.reduce((sum, frame) => sum + frame.onscreenTriangles, 0),
				offscreenTriangles: renders.reduce((sum, frame) => sum + frame.offscreenTriangles, 0),
				textures: recorder.textureCounts[phase] ?? { created: 0, deleted: 0 },
				meanDrawCallsPerRender: renders.length ? renders.reduce((sum, frame) => sum + frame.drawCalls, 0) / renders.length : 0,
				meanTrianglesPerRender: renders.length ? renders.reduce((sum, frame) => sum + frame.triangles, 0) / renders.length : 0,
				meanDrawSubmissionMs: renders.length ? durations.reduce((sum, value) => sum + value, 0) / renders.length : 0,
				p95DrawSubmissionMs: durations[Math.max(0, Math.ceil(durations.length * 0.95) - 1)] ?? 0
			};
		});
		return {
			firstWebGLDrawMs: recorder.firstWebGLDrawMs,
			textures: {
				created: recorder.texturesCreated, deleted: recorder.texturesDeleted,
				live: recorder.texturesCreated - recorder.texturesDeleted
			},
			canvas: { width: canvas?.width, height: canvas?.height },
			renderer: debugInfo && gl ? gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL) as string : 'unavailable',
			phases
		};
	});
	expect(errors).toEqual([]);
	expect(result.phases.find((phase) => phase.phase === 'idle')?.renderedFrames).toBe(0);
	for (const phase of result.phases.filter((phase) => phase.phase === 'orbit' || phase.phase === 'walking')) {
		expect(phase.renderedFrames, `${phase.phase} produces visible renders`).toBeGreaterThan(0);
		expect(phase.offscreenDrawCalls, `${phase.phase} reuses cached offscreen lighting`).toBe(0);
	}
	expect(result.phases.find((phase) => phase.phase === 'orbit')?.textures).toEqual({ created: 0, deleted: 0 });
	const report = {
		label: BENCHMARK_LABEL, renderQuality: RENDER_QUALITY ?? 'default', lightCount: LIGHT_COUNT,
		url: DEMO_URL, viewport: VIEWPORT, deviceScaleFactor: 1, sampleDurationMs: SAMPLE_DURATION_MS,
		backend: 'Forced Chromium ANGLE SwiftShader software renderer; CPU submission timings, not hardware GPU FPS.',
		method: 'A submission batch groups synchronous WebGL draw calls until the next microtask; duration spans first to last draw call, excluding CPU setup before the first draw. RAF callbacks are counted separately. Onscreen means the default framebuffer; offscreen includes shadows and environment-map generation. FirstWebGLDraw is not visual readiness. Texture counts measure WebGL allocations, not bytes. No GPU timing or real-device FPS is claimed.',
		...result, pageErrors: errors
	};
	const serialized = JSON.stringify(report, null, 2);
	await writeFile(join(REVIEW_DIRECTORY, `render-${BENCHMARK_LABEL}.json`), `${serialized}\n`);
	console.log(serialized);
} finally {
	await browser.close();
}
