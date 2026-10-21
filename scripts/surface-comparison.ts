import { chromium, expect } from '@playwright/test';
import { existsSync } from 'node:fs';
import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import sourceData from '../MIA02_13_00S-3D-model/space-model/scene.json';
import type { Scene } from '../src/lib/model-types.js';

const DEMO_URL = process.env.DEMO_URL ?? 'http://127.0.0.1:5173';
const REVIEW_DIRECTORY = '.impeccable/review';
const CELL_WIDTH = 480;
const CELL_HEIGHT = 320;
const source = sourceData as unknown as Scene;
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

const browser = await chromium.launch({
	executablePath,
	headless: true,
	args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
});

try {
	await mkdir(REVIEW_DIRECTORY, { recursive: true });
	const page = await browser.newPage({
		viewport: { width: CELL_WIDTH * 3, height: (CELL_HEIGHT + 40) * 3 },
		deviceScaleFactor: 1
	});
	const errors: string[] = [];
	page.on('pageerror', (error) => errors.push(error.message));
	// A blank same-origin document isolates the actual material renderer from the editor UI.
	await page.route('**/__surface-review', (route) => route.fulfill({
		contentType: 'text/html',
		body: '<!doctype html><html lang="en"><head><title>Surface comparison</title></head><body></body></html>'
	}));
	await page.goto(`${DEMO_URL}/__surface-review`);
	const report = await page.evaluate(async ({ source, width, height }) => {
		const origin = location.origin;
		const Three = await import(`${origin}/node_modules/three/build/three.module.js`) as typeof import('three');
		const { SceneMaterials } = await import(`${origin}/src/lib/scene/materials.ts`) as typeof import('../src/lib/scene/materials.js');
		const { sourceGeometry } = await import(`${origin}/src/lib/scene/geometry.ts`) as typeof import('../src/lib/scene/geometry.js');
		const { MATERIAL_FINISHES } = await import(`${origin}/src/lib/materials.ts`) as typeof import('../src/lib/materials.js');
		const wall = source.objects.find((object) => object.category === 'walls');
		if (!wall) {
			throw new Error('The source model has no wall.');
		}

		const surfaces = new SceneMaterials(source);
		const material = surfaces.create(wall);
		const geometry = sourceGeometry({
			...wall,
			geometry: { ...wall.geometry, outer: [[-1.5, -0.12], [1.5, -0.12], [1.5, 0], [-1.5, 0]], holes: [], height: 2, baseY: 0 }
		});
		const mesh = new Three.Mesh(geometry, material);
		const scene = new Three.Scene();
		scene.background = new Three.Color('#202521');
		scene.add(mesh);
		scene.add(new Three.AmbientLight('#d6e1ef', 0.35));
		const light = new Three.DirectionalLight('#fff1d5', 3.2);
		light.position.set(-3, 2.5, 1.4);
		light.target.position.set(0, 1, 0);
		scene.add(light, light.target);
		const camera = new Three.PerspectiveCamera(42, width / height, 0.1, 20);
		camera.position.set(0.45, 1.05, 3.3);
		camera.lookAt(0, 1, 0);
		const renderer = new Three.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
		renderer.setPixelRatio(1);
		renderer.setSize(width, height);
		renderer.toneMapping = Three.AgXToneMapping;
		renderer.outputColorSpace = Three.SRGBColorSpace;
		const gl = renderer.getContext();
		document.body.style.cssText = 'margin:0;background:#202521;color:#faf9f3;font:15px sans-serif;display:grid;grid-template-columns:repeat(3,1fr)';
		const comparisons = [];

		for (const finish of ['stone', 'brick', 'concrete'] as const) {
			const preset = MATERIAL_FINISHES.find((candidate) => candidate.value === finish)!;
			let flatPixels: Uint8Array | undefined;
			let map: typeof material.map = null;
			let bumpMap: typeof material.bumpMap = null;
			let version = 0;
			const samples = [];

			for (const strength of [0, 1, 2]) {
				surfaces.apply(material, wall, { ...preset, finish, bumpStrength: strength });
				renderer.render(scene, camera);
				const pixels = new Uint8Array(width * height * 4);
				gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
				if (strength === 0) {
					flatPixels = pixels;
					map = material.map;
					bumpMap = material.bumpMap;
					version = material.version;
				}

				// Ignore the background and border; this measures only the same wall face.
				let difference = 0;
				let channels = 0;
				for (let y = Math.floor(height * 0.15); y < height * 0.85; y += 1) {
					for (let x = Math.floor(width * 0.15); x < width * 0.85; x += 1) {
						for (let channel = 0; channel < 3; channel += 1) {
							const index = (y * width + x) * 4 + channel;
							difference += Math.abs(pixels[index]! - flatPixels![index]!);
							channels += 1;
						}
					}
				}

				const figure = document.createElement('figure');
				figure.style.cssText = 'margin:0';
				const image = document.createElement('img');
				image.src = renderer.domElement.toDataURL();
				image.width = width;
				image.height = height;
				image.style.cssText = 'display:block';
				image.dataset.finish = finish;
				image.dataset.strength = String(strength);
				const caption = document.createElement('figcaption');
				caption.textContent = `${finish} · relief ${strength}`;
				caption.style.cssText = 'height:40px;display:flex;align-items:center;justify-content:center';
				figure.append(image, caption);
				document.body.append(figure);
				samples.push({
					strength, meanAbsoluteRgbDifference: difference / channels,
					triangles: renderer.info.render.triangles,
					textures: renderer.info.memory.textures,
					geometries: renderer.info.memory.geometries,
					programs: renderer.info.programs?.length ?? 0,
					materialVersion: material.version,
					sameTextureObjects: material.map === map && material.bumpMap === bumpMap,
					unchangedShaderDefines: material.version === version
				});
			}
			comparisons.push({ finish, samples });
		}

		const rendererInfo = gl.getExtension('WEBGL_debug_renderer_info');
		const graphicsRenderer = gl.getParameter(rendererInfo?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER) as string;
		geometry.dispose();
		material.dispose();
		surfaces.dispose();
		renderer.dispose();
		return { comparisons, renderer: graphicsRenderer };
	}, { source, width: CELL_WIDTH, height: CELL_HEIGHT });

	for (const { finish, samples } of report.comparisons) {
		const first = samples[0]!;
		for (const sample of samples) {
			expect(sample.triangles).toBe(first.triangles);
			expect(sample.textures).toBe(first.textures);
			expect(sample.geometries).toBe(first.geometries);
			expect(sample.programs).toBe(first.programs);
			expect(sample.sameTextureObjects).toBe(true);
			expect(sample.unchangedShaderDefines).toBe(true);
			if (sample.strength > 0) {
				expect(sample.meanAbsoluteRgbDifference).toBeGreaterThan(2);
			}
		}
		await page.locator(`img[data-finish="${finish}"][data-strength="0"]`).screenshot({ path: join(REVIEW_DIRECTORY, `surface-${finish}-flat.png`) });
		await page.locator(`img[data-finish="${finish}"][data-strength="1"]`).screenshot({ path: join(REVIEW_DIRECTORY, `surface-${finish}-relief.png`) });
	}
	await page.screenshot({ path: join(REVIEW_DIRECTORY, 'surface-comparison.png'), fullPage: true });
	expect(errors).toEqual([]);
	const result = { ...report, pageErrors: errors, fixture: 'Actual SceneMaterials, sourceGeometry metre UVs and application finish presets; fixed close-up camera and grazing directional light. Software WebGL, not a hardware frame-rate benchmark.' };
	await writeFile(join(REVIEW_DIRECTORY, 'surface-comparison.json'), JSON.stringify(result, null, 2));
	console.log(JSON.stringify(result, null, 2));
} finally {
	await browser.close();
}
