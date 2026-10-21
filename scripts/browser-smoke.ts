import { chromium, expect, type Page } from '@playwright/test';
import { existsSync } from 'node:fs';
import { mkdir, readdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { PROJECT_STORAGE_KEY, type Project } from '../src/lib/project.js';
import { VIEW_STORAGE_KEY } from '../src/lib/view-preferences.js';
import type { Scene } from '../src/lib/model-types.js';

const DEMO_URL = process.env.DEMO_URL ?? 'http://127.0.0.1:5173';
const REVIEW_DIRECTORY = '.impeccable/review';
const BROWSER_TIMEOUT = 30_000;
const STATUS_TIMEOUT = 60_000;
const AI_TIMEOUT = 180_000;
const source = (await Bun.file(new URL('../MIA02_13_00S-3D-model/space-model/scene.json', import.meta.url)).json()) as Scene;
const roomWalls = source.objects.filter((object) => object.category === 'walls' && object.roomIds.includes('011'));
const wall = roomWalls.find((object) => object.roomIds[0] === '011')!;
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
	throw new Error('Nie znaleziono Chromium. Ustaw CHROMIUM_PATH lub zainstaluj przeglądarkę poleceniem bunx playwright install chromium.');
}

async function readProject(page: Page): Promise<Project> {
	return page.evaluate((key) => {
		const stored = localStorage.getItem(key);
		if (!stored) {
			throw new Error('Brak zapisanego projektu.');
		}
		return JSON.parse(stored) as Project;
	}, PROJECT_STORAGE_KEY);
}

async function canvasHash(page: Page): Promise<string> {
	const pixels = await page.locator('canvas').screenshot();
	return createHash('sha256').update(pixels).digest('hex');
}

const browser = await chromium.launch({
	executablePath,
	headless: true,
	args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
});
const errors: string[] = [];
const checks: string[] = [];

try {
	await mkdir(REVIEW_DIRECTORY, { recursive: true });
	const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 });
	const page = await context.newPage();
	page.setDefaultTimeout(BROWSER_TIMEOUT);
	page.on('pageerror', (error) => errors.push(error.message));
	const response = await page.goto(DEMO_URL, { waitUntil: 'domcontentloaded' });
	expect(response?.ok()).toBe(true);
	await expect(page.getByRole('button', { name: 'Gablota', exact: true })).toBeEnabled();
	await expect(page.locator('canvas')).toBeVisible();
	await expect(page.locator('canvas')).toHaveAttribute('aria-label', /Interaktywny model 3D/);
	await expect.poll(async () => (await readProject(page)).objects.length).toBe(4);
	expect((await page.locator('canvas').screenshot()).byteLength).toBeGreaterThan(20_000);
	await expect(page.locator('vite-error-overlay')).toHaveCount(0);
	expect(await page.getByRole('alert').count()).toBe(0);
	checks.push('Client WebGL canvas renders the supplied model without a page error.');

	await page.getByRole('button', { name: 'Gablota', exact: true }).click();
	await expect.poll(async () => (await readProject(page)).objects.length).toBe(5);
	const added = (await readProject(page)).objects.at(-1)!;
	expect(added.kind).toBe('showcase');
	expect(added.origin).toBe('user');
	expect(added.roomCode).toBe('011');
	await page.getByLabel('Położenie X', { exact: true }).fill('-12');
	await page.getByLabel('Położenie X', { exact: true }).press('Tab');
	await expect.poll(async () => (await readProject(page)).objects.find((object) => object.id === added.id)?.position[0]).toBe(-12);
	await page.getByRole('button', { name: 'Przybliż obiekt', exact: true }).click();
	const beforeGeometry = await canvasHash(page);
	await page.getByLabel('Wymiar Szer.', { exact: true }).fill('2.4');
	await page.getByLabel('Wymiar Szer.', { exact: true }).press('Tab');
	await expect.poll(async () => (await readProject(page)).objects.find((object) => object.id === added.id)?.dimensions[0]).toBe(2.4);
	await expect.poll(() => canvasHash(page)).not.toBe(beforeGeometry);
	await page.getByLabel('Obrót w stopniach', { exact: true }).fill('45');
	await page.getByLabel('Obrót w stopniach', { exact: true }).press('Tab');
	await expect.poll(async () => (await readProject(page)).objects.find((object) => object.id === added.id)?.rotationY).toBeCloseTo(Math.PI / 4);
	const beforeColor = await canvasHash(page);
	await page.getByLabel('Kolor obiektu', { exact: true }).fill('#e25437');
	await expect.poll(async () => (await readProject(page)).objects.find((object) => object.id === added.id)?.color).toBe('#e25437');
	await expect.poll(() => canvasHash(page)).not.toBe(beforeColor);
	await page.getByRole('button', { name: 'Przybliż obiekt', exact: true }).click();
	await page.keyboard.press('Escape');
	await expect(page.getByLabel('Położenie X', { exact: true })).toHaveCount(0);
	const canvasBox = await page.locator('canvas').boundingBox();
	if (!canvasBox) {
		throw new Error('Canvas nie ma widocznego obszaru.');
	}
	await page.locator('canvas').click({ position: { x: canvasBox.width / 2, y: canvasBox.height / 2 } });
	await expect(page.getByLabel('Wymiar Szer.', { exact: true })).toHaveValue('2.4');
	checks.push('Adding, moving, rotating, resizing and recoloring persist actual object data; geometry and color change rendered pixels.');
	checks.push('Clicking the focused 3D object selects its edited properties through raycasting.');

	await page.getByRole('button', { name: 'Cofnij', exact: true }).click();
	await expect.poll(async () => (await readProject(page)).objects.find((object) => object.id === added.id)?.color).toBe(added.color);
	await page.getByRole('button', { name: 'Ponów', exact: true }).click();
	await expect.poll(async () => (await readProject(page)).objects.find((object) => object.id === added.id)?.color).toBe('#e25437');
	await page.getByRole('button', { name: 'Duplikuj', exact: true }).click();
	await expect.poll(async () => (await readProject(page)).objects.length).toBe(6);
	const copy = (await readProject(page)).objects.at(-1)!;
	expect(copy.id).not.toBe(added.id);
	expect(copy.position[0]).toBe(-11);
	await page.getByRole('button', { name: 'Usuń obiekt', exact: true }).click();
	await expect.poll(async () => (await readProject(page)).objects.length).toBe(5);
	expect((await readProject(page)).objects.some((object) => object.id === copy.id)).toBe(false);
	checks.push('Undo/redo, duplication and deletion change project state with distinct object identities.');

	const beforeRefresh = await readProject(page);
	const downloadPromise = page.waitForEvent('download');
	await page.getByRole('button', { name: 'Eksportuj', exact: true }).click();
	const download = await downloadPromise;
	expect(download.suggestedFilename()).toMatch(/^mia02-13-aranzacja-r\d+\.json$/);
	const downloadPath = await download.path();
	if (!downloadPath) {
		throw new Error('Eksport nie udostępnił pliku JSON.');
	}
	const exported = await Bun.file(downloadPath).text();
	expect(JSON.parse(exported)).toEqual(beforeRefresh);
	await page.reload({ waitUntil: 'domcontentloaded' });
	await expect(page.getByRole('button', { name: 'Gablota', exact: true })).toBeEnabled();
	await expect.poll(() => readProject(page)).toEqual(beforeRefresh);
	await page.getByRole('tab', { name: 'Obiekty', exact: true }).click();
	await page.getByRole('button', { name: /^Gablota\s*Aranżacja$/ }).click();
	await expect(page.getByLabel('Położenie X', { exact: true })).toHaveValue('-12');
	await expect(page.getByLabel('Wymiar Szer.', { exact: true })).toHaveValue('2.4');
	await expect(page.getByLabel('Kolor obiektu', { exact: true })).toHaveValue('#e25437');
	checks.push('Export downloads the exact project JSON; a full page refresh restores edited properties and object count.');

	await page.getByRole('button', { name: 'Usuń obiekt', exact: true }).click();
	await expect.poll(async () => (await readProject(page)).objects.length).toBe(4);
	await page.getByLabel('Importuj projekt JSON', { exact: true }).setInputFiles({
		name: 'project.json', mimeType: 'application/json', buffer: Buffer.from(exported)
	});
	await expect.poll(async () => (await readProject(page)).objects).toEqual(beforeRefresh.objects);
	const beforeInvalidImport = await readProject(page);
	await page.getByLabel('Importuj projekt JSON', { exact: true }).setInputFiles({
		name: 'invalid.json', mimeType: 'application/json', buffer: Buffer.from('{')
	});
	await expect(page.getByRole('alert')).toBeVisible();
	expect(await readProject(page)).toEqual(beforeInvalidImport);
	await page.getByRole('button', { name: 'Zamknij komunikat', exact: true }).click();
	checks.push('Valid JSON import restores exported objects; malformed JSON shows an error without changing the saved project.');

	await page.getByRole('tab', { name: 'Obiekty', exact: true }).click();
	await page.locator(`[data-object-id="${wall.id}"]`).click();
	await expect(page.getByText('Geometria chroniona · wykończenie edytowalne', { exact: true })).toBeVisible();
	await expect(page.getByLabel('Położenie X', { exact: true })).toHaveCount(0);
	await expect(page.getByLabel('Wymiar Szer.', { exact: true })).toHaveCount(0);
	await expect(page.getByLabel('Obrót w stopniach', { exact: true })).toHaveCount(0);
	await expect(page.getByRole('button', { name: 'Usuń obiekt', exact: true })).toHaveCount(0);
	const protectedObjects = (await readProject(page)).objects;
	await page.getByRole('button', { name: 'Przybliż zaznaczenie', exact: true }).click();
	await page.getByLabel('Kolor powierzchni', { exact: true }).fill('#b8aea0');
	await page.getByLabel('Szorstkość powierzchni', { exact: true }).fill('0.95');
	await page.getByLabel('Szorstkość powierzchni', { exact: true }).press('Tab');
	await expect.poll(async () => (await readProject(page)).materialOverrides[wall.id]?.roughness).toBe(0.95);
	await page.waitForTimeout(500);
	const beforeTexture = await canvasHash(page);
	await page.getByLabel('Wykończenie powierzchni', { exact: true }).selectOption('stone');
	await expect(page.getByText('Obejmuje też ściany współdzielone z innymi przestrzeniami.', { exact: true })).toBeVisible();
	await expect.poll(async () => (await readProject(page)).materialOverrides[wall.id]?.finish).toBe('stone');
	await expect.poll(() => canvasHash(page)).not.toBe(beforeTexture);
	await page.getByLabel('Kolor powierzchni', { exact: true }).fill('#a89680');
	await page.getByLabel('Szorstkość powierzchni', { exact: true }).fill('0.8');
	await page.getByLabel('Szorstkość powierzchni', { exact: true }).press('Tab');
	await page.getByLabel('Rozmiar wzoru w metrach', { exact: true }).fill('2');
	await page.getByLabel('Rozmiar wzoru w metrach', { exact: true }).press('Tab');
	await page.getByLabel('Siła wypukłości', { exact: true }).fill('0');
	await page.getByLabel('Siła wypukłości', { exact: true }).press('Tab');
	await expect.poll(async () => (await readProject(page)).materialOverrides[wall.id]?.bumpStrength).toBe(0);
	const flatWall = await canvasHash(page);
	await page.getByLabel('Siła wypukłości', { exact: true }).fill('1.6');
	await page.getByLabel('Siła wypukłości', { exact: true }).press('Tab');
	await expect.poll(() => canvasHash(page)).not.toBe(flatWall);
	const editedMaterial = { finish: 'stone', color: '#a89680', roughness: 0.8, textureScale: 2, bumpStrength: 1.6 };
	await expect.poll(async () => (await readProject(page)).materialOverrides[wall.id]).toEqual(editedMaterial);
	const beforeBulk = await readProject(page);
	await page.getByRole('button', { name: 'Zastosuj do ścian w tym pomieszczeniu', exact: true }).click();
	await expect.poll(async () => Object.keys((await readProject(page)).materialOverrides).length).toBe(roomWalls.length);
	const afterBulk = await readProject(page);
	expect(afterBulk.revision).toBe(beforeBulk.revision + 1);
	expect(afterBulk.objects).toEqual(protectedObjects);
	for (const roomWall of roomWalls) {
		expect(afterBulk.materialOverrides[roomWall.id]).toEqual(editedMaterial);
	}
	await page.screenshot({ path: join(REVIEW_DIRECTORY, 'manual-stone.png'), fullPage: true });
	await page.getByRole('button', { name: 'Cofnij', exact: true }).click();
	await expect.poll(async () => (await readProject(page)).materialOverrides).toEqual(beforeBulk.materialOverrides);
	await page.getByRole('button', { name: 'Ponów', exact: true }).click();
	await expect.poll(async () => (await readProject(page)).materialOverrides).toEqual(afterBulk.materialOverrides);
	const materialDownloadPromise = page.waitForEvent('download');
	await page.getByRole('button', { name: 'Eksportuj', exact: true }).click();
	const materialDownloadPath = await (await materialDownloadPromise).path();
	if (!materialDownloadPath) {
		throw new Error('Eksport wykończeń nie udostępnił pliku JSON.');
	}
	const exportedMaterials = await Bun.file(materialDownloadPath).text();
	expect(JSON.parse(exportedMaterials).materialOverrides).toEqual(afterBulk.materialOverrides);
	await page.reload({ waitUntil: 'domcontentloaded' });
	await expect(page.getByRole('button', { name: 'Gablota', exact: true })).toBeEnabled();
	await expect.poll(async () => (await readProject(page)).materialOverrides).toEqual(afterBulk.materialOverrides);
	await page.getByRole('tab', { name: 'Obiekty', exact: true }).click();
	await page.locator(`[data-object-id="${wall.id}"]`).click();
	await expect(page.getByLabel('Wykończenie powierzchni', { exact: true })).toHaveValue('stone');
	await expect(page.getByLabel('Rozmiar wzoru w metrach', { exact: true })).toHaveValue('2');
	await expect(page.getByLabel('Siła wypukłości', { exact: true })).toHaveValue('1.6');
	await page.getByRole('button', { name: 'Przywróć materiał źródłowy', exact: true }).click();
	await expect.poll(async () => (await readProject(page)).materialOverrides[wall.id]).toBeUndefined();
	await expect(page.getByLabel('Wykończenie powierzchni', { exact: true })).toHaveValue('paint');
	await page.getByLabel('Importuj projekt JSON', { exact: true }).setInputFiles({
		name: 'materials.json', mimeType: 'application/json', buffer: Buffer.from(exportedMaterials)
	});
	await expect.poll(async () => (await readProject(page)).materialOverrides).toEqual(afterBulk.materialOverrides);
	expect((await readProject(page)).objects).toEqual(protectedObjects);
	checks.push(`Source surface finish changes rendered pixels with the same color and roughness; color, roughness and texture scale persist. All ${roomWalls.length} walls in 011 update in one undoable revision; export, import, reload and source reset preserve protected furniture and architecture.`);

	const pedestal = (await readProject(page)).objects.find((object) => object.kind === 'pedestal')!;
	await page.locator(`[data-object-id="${pedestal.id}"]`).click();
	await page.getByRole('button', { name: 'Przybliż obiekt', exact: true }).click();
	await page.locator('summary').filter({ hasText: /^Materiał i faktura$/ }).click();
	await page.getByLabel('Wykończenie powierzchni', { exact: true }).selectOption('wood');
	await page.getByLabel('Siła wypukłości', { exact: true }).fill('0');
	await page.getByLabel('Siła wypukłości', { exact: true }).press('Tab');
	await expect.poll(async () => (await readProject(page)).materialOverrides[pedestal.id]?.bumpStrength).toBe(0);
	const flatFurniture = await canvasHash(page);
	await page.getByLabel('Siła wypukłości', { exact: true }).fill('2');
	await page.getByLabel('Siła wypukłości', { exact: true }).press('Tab');
	await expect.poll(() => canvasHash(page)).not.toBe(flatFurniture);
	const texturedFurniture = await readProject(page);
	expect(texturedFurniture.objects.find((object) => object.id === pedestal.id)).toEqual(pedestal);
	await page.getByRole('button', { name: 'Duplikuj', exact: true }).click();
	const texturedCopy = (await readProject(page)).objects.at(-1)!;
	expect((await readProject(page)).materialOverrides[texturedCopy.id]).toEqual(texturedFurniture.materialOverrides[pedestal.id]);
	await page.getByRole('button', { name: 'Cofnij', exact: true }).click();
	expect((await readProject(page)).materialOverrides[texturedCopy.id]).toBeUndefined();
	await page.locator(`[data-object-id="${pedestal.id}"]`).click();
	await page.getByRole('button', { name: 'Usuń obiekt', exact: true }).click();
	expect((await readProject(page)).materialOverrides[pedestal.id]).toBeUndefined();
	await page.getByRole('button', { name: 'Cofnij', exact: true }).click();
	expect((await readProject(page)).materialOverrides[pedestal.id]).toEqual(texturedFurniture.materialOverrides[pedestal.id]);
	checks.push('Wall and furniture bump strength changes rendered pixels without geometry changes. Furniture duplication copies its finish in one undo step; delete cleans its override and undo restores it.');

	const beforeTop = await canvasHash(page);
	await page.getByRole('button', { name: 'Widok z góry', exact: true }).click();
	await expect.poll(() => canvasHash(page)).not.toBe(beforeTop);
	const beforeCeilings = await canvasHash(page);
	await page.getByRole('button', { name: 'Pokaż sufity', exact: true }).click();
	await expect(page.getByRole('button', { name: 'Pokaż sufity', exact: true })).toHaveAttribute('aria-pressed', 'true');
	await expect.poll(() => canvasHash(page)).not.toBe(beforeCeilings);
	await page.getByRole('button', { name: 'Pokaż sufity', exact: true }).click();
	await page.getByRole('button', { name: 'Przywróć widok', exact: true }).click();
	await page.getByRole('button', { name: 'Rozpocznij spacer', exact: true }).click();
	await expect(page.getByRole('button', { name: 'Zakończ spacer', exact: true })).toHaveAttribute('aria-pressed', 'true');
	const beforeWalking = await canvasHash(page);
	await page.keyboard.down('w');
	await page.waitForTimeout(300);
	await page.keyboard.up('w');
	await expect.poll(() => canvasHash(page)).not.toBe(beforeWalking);
	await page.keyboard.press('Escape');
	await expect(page.getByRole('button', { name: 'Rozpocznij spacer', exact: true })).toHaveAttribute('aria-pressed', 'false');
	expect(await page.getByRole('alert').count()).toBe(0);
	checks.push('Source architecture exposes appearance controls while position, rotation, dimensions and deletion remain unavailable; top/home, ceiling visibility and walking visibly affect the viewport.');

	await page.getByRole('button', { name: 'Przywróć aranżację demo', exact: true }).click();
	await page.getByRole('button', { name: 'Przywróć', exact: true }).click();
	await expect.poll(async () => (await readProject(page)).objects.length).toBe(4);

	if (process.env.CODEX_SMOKE === '1' || process.env.APPEARANCE_SMOKE === '1') {
		const statusResponse = await page.request.get(`${DEMO_URL}/api/codex/status`);
		const status = await statusResponse.json();
		const exhausted = status.exhausted === true || [status.rateLimits?.primary, status.rateLimits?.secondary]
			.some((window) => window && window.usedPercent >= 100);
		if (!status.available || !status.authenticated || exhausted) {
			throw new Error(`Live Codex smoke: ${status.message ?? status.error ?? 'Codex jest niedostępny.'}`);
		}
		await expect(page.getByLabel('Wiadomość do Codexa')).toBeEnabled({ timeout: AI_TIMEOUT });
		const beforeAgent = await readProject(page);
		const appearanceSmoke = process.env.APPEARANCE_SMOKE === '1';
		await page.getByLabel('Wiadomość do Codexa').fill(appearanceSmoke
			? 'Zmień ściany w przestrzeni 011 na kamienne mury zamku. Zmień tylko wykończenie; zachowaj geometrię i wyposażenie. Wykonaj teraz.'
			: 'Dodaj dokładnie trzy nowe gabloty w przestrzeni 011. Ustaw je w równych odstępach w jednej linii. Nie zmieniaj istniejących obiektów. Wykonaj zmianę narzędziem sceny teraz.');
		const agentResponse = page.waitForResponse((item) => item.url().endsWith('/api/codex/chat') && item.request().method() === 'POST', { timeout: AI_TIMEOUT });
		await page.getByRole('button', { name: 'Wyślij wiadomość', exact: true }).click();
		const answer = await agentResponse;
		expect(answer.ok(), JSON.stringify(await answer.json())).toBe(true);
		if (appearanceSmoke) {
			await expect.poll(async () => {
				const current = await readProject(page);
				return roomWalls.every((item) => current.materialOverrides[item.id]?.finish === 'stone');
			}, { timeout: AI_TIMEOUT }).toBe(true);
			const afterAgent = await readProject(page);
			expect(afterAgent.objects).toEqual(beforeAgent.objects);
			expect(afterAgent.revision).toBe(beforeAgent.revision + 1);
			expect(Object.keys(afterAgent.materialOverrides).sort()).toEqual(roomWalls.map((item) => item.id).sort());
			await page.getByRole('button', { name: 'Przywróć widok', exact: true }).click();
			await page.screenshot({ path: join(REVIEW_DIRECTORY, 'material-stone.png'), fullPage: true });
			checks.push(`Live Codex conversation applies stone to all ${roomWalls.length} walls in 011 without adding panels or changing furniture; one revision and one undo cover the complete material transaction.`);
		} else {
			await expect.poll(async () => (await readProject(page)).objects.length, { timeout: AI_TIMEOUT }).toBe(beforeAgent.objects.length + 3);
			const agentObjects = (await readProject(page)).objects.filter((object) => !beforeAgent.objects.some((item) => item.id === object.id));
			expect(agentObjects.every((object) => object.origin === 'ai' && object.kind === 'showcase' && object.roomCode === '011')).toBe(true);
			const sorted = [...agentObjects].sort((left, right) => left.position[0] - right.position[0] || left.position[2] - right.position[2]);
			const firstGap = Math.hypot(sorted[1]!.position[0] - sorted[0]!.position[0], sorted[1]!.position[2] - sorted[0]!.position[2]);
			const secondGap = Math.hypot(sorted[2]!.position[0] - sorted[1]!.position[0], sorted[2]!.position[2] - sorted[1]!.position[2]);
			expect(firstGap).toBeGreaterThan(0);
			expect(firstGap).toBeCloseTo(secondGap, 2);
			checks.push('Live Codex conversation creates exactly three equally spaced AI showcases; one undo removes the entire batch.');
		}
		await page.getByRole('button', { name: 'Cofnij', exact: true }).click();
		await expect.poll(async () => (await readProject(page)).objects).toEqual(beforeAgent.objects);
		await expect.poll(async () => (await readProject(page)).materialOverrides).toEqual(beforeAgent.materialOverrides);
	} else {
		checks.push('Live account inference skipped; set APPEARANCE_SMOKE=1 for one real stone-wall turn or CODEX_SMOKE=1 for showcase placement.');
	}

	await page.getByRole('button', { name: 'Przywróć widok', exact: true }).click();
	await expect(page.getByText('Sprawdzanie lokalnego Codexa…', { exact: true })).toHaveCount(0, { timeout: STATUS_TIMEOUT });
	const beforeViewChanges = await readProject(page);
	const viewportWidth = (await page.locator('canvas').boundingBox())!.width;
	const canvasElement = await page.locator('canvas').elementHandle();
	await page.getByRole('button', { name: 'Ukryj przestrzenie', exact: true }).click();
	await expect(page.getByRole('complementary', { name: 'Przestrzenie i obiekty', exact: true })).toBeHidden();
	await page.getByRole('button', { name: 'Ukryj panel właściwości i AI', exact: true }).click();
	await expect(page.getByRole('complementary', { name: 'Właściwości i asystent', exact: true })).toBeHidden();
	await expect.poll(async () => (await page.locator('canvas').boundingBox())!.width).toBeGreaterThan(viewportWidth);
	expect(await canvasElement!.evaluate((element) => element === document.querySelector('canvas'))).toBe(true);
	await page.getByRole('button', { name: 'Tryb skupienia', exact: true }).click();
	await expect(page.getByRole('button', { name: 'Pokaż narzędzia', exact: true })).toBeFocused();
	await expect(page.locator('.app-header')).toBeHidden();
	await expect.poll(() => page.locator('canvas').evaluate((canvas: HTMLCanvasElement) => [canvas.width, canvas.height])).toEqual([1440, 1000]);
	await page.screenshot({ path: join(REVIEW_DIRECTORY, 'focus.png'), fullPage: true });
	await page.keyboard.press('Escape');
	await expect(page.getByRole('button', { name: 'Tryb skupienia', exact: true })).toBeFocused();
	await page.reload({ waitUntil: 'domcontentloaded' });
	await expect(page.getByRole('button', { name: 'Pokaż przestrzenie', exact: true })).toHaveAttribute('aria-expanded', 'false');
	await expect(page.getByRole('button', { name: 'Pokaż panel właściwości i AI', exact: true })).toHaveAttribute('aria-expanded', 'false');
	await page.getByRole('button', { name: 'Pokaż przestrzenie', exact: true }).click();
	await page.getByRole('button', { name: 'Pokaż panel właściwości i AI', exact: true }).click();
	await page.getByLabel('Szukaj pomieszczenia', { exact: true }).fill('v');
	await page.getByLabel('Szukaj pomieszczenia', { exact: true }).press('v');
	await expect(page.getByRole('button', { name: 'Pokaż narzędzia', exact: true })).toHaveCount(0);
	await page.getByLabel('Szukaj pomieszczenia', { exact: true }).fill('');
	await page.getByLabel('Szukaj pomieszczenia', { exact: true }).press('Tab');
	await page.keyboard.press('v');
	await expect(page.getByRole('button', { name: 'Pokaż narzędzia', exact: true })).toBeVisible();
	await page.keyboard.press('v');
	await page.locator('summary').filter({ hasText: 'Ustawienia wizualizacji' }).click();
	await page.getByLabel('Jakość wizualizacji', { exact: true }).selectOption('economy');
	await page.reload({ waitUntil: 'domcontentloaded' });
	await page.locator('summary').filter({ hasText: 'Ustawienia wizualizacji' }).click();
	await expect(page.getByLabel('Jakość wizualizacji', { exact: true })).toHaveValue('economy');
	expect(await readProject(page)).toEqual(beforeViewChanges);
	expect(await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!).renderQuality, VIEW_STORAGE_KEY)).toBe('economy');
	await page.getByLabel('Jakość wizualizacji', { exact: true }).selectOption('balanced');
	await page.locator('summary').filter({ hasText: 'Ustawienia wizualizacji' }).click();
	await expect(page.getByText('Sprawdzanie lokalnego Codexa…', { exact: true })).toHaveCount(0, { timeout: STATUS_TIMEOUT });
	checks.push('Desktop panels collapse independently and retain preferences after refresh; focus mode expands the same canvas, restores focus, preserves project state and does not intercept typing. Quality profiles persist separately from the project.');
	await page.screenshot({ path: join(REVIEW_DIRECTORY, 'desktop.png'), fullPage: true });
	expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
	await context.close();

	const mobileContext = await browser.newContext({
		viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true
	});
	const mobile = await mobileContext.newPage();
	mobile.setDefaultTimeout(BROWSER_TIMEOUT);
	mobile.on('pageerror', (error) => errors.push(error.message));
	await mobile.goto(DEMO_URL, { waitUntil: 'domcontentloaded' });
	await expect(mobile.locator('canvas')).toBeVisible();
	await expect(mobile.getByRole('button', { name: 'Gablota', exact: true })).toBeEnabled();
	await expect(mobile.getByRole('button', { name: 'Importuj', exact: true })).toBeVisible();
	await expect(mobile.getByRole('button', { name: 'Importuj', exact: true })).toBeEnabled();
	await expect(mobile.getByRole('button', { name: 'Eksportuj', exact: true })).toBeVisible();
	await expect(mobile.getByRole('button', { name: 'Eksportuj', exact: true })).toBeEnabled();
	expect(await mobile.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
	await mobile.getByRole('button', { name: 'Pokaż przestrzenie', exact: true }).click();
	await expect(mobile.getByRole('button', { name: 'Zamknij listę', exact: true })).toBeVisible();
	await mobile.getByRole('tab', { name: 'Obiekty', exact: true }).click();
	await mobile.locator(`[data-object-id="${wall.id}"]`).click();
	await mobile.getByRole('button', { name: 'Zamknij listę', exact: true }).click();
	await expect(mobile.getByLabel('Wykończenie powierzchni', { exact: true })).toBeVisible();
	await expect(mobile.getByLabel('Położenie X', { exact: true })).toHaveCount(0);
	await mobile.getByRole('button', { name: 'Ukryj panel właściwości i AI', exact: true }).click();
	await expect(mobile.getByRole('complementary', { name: 'Właściwości i asystent', exact: true })).toBeHidden();
	await mobile.getByRole('button', { name: 'Tryb skupienia', exact: true }).click();
	await expect(mobile.getByRole('button', { name: 'Pokaż narzędzia', exact: true })).toBeVisible();
	await expect.poll(async () => (await mobile.locator('canvas').boundingBox())!.height).toBeGreaterThan(700);
	await mobile.getByRole('button', { name: 'Pokaż narzędzia', exact: true }).click();
	await mobile.getByRole('button', { name: 'Pokaż panel właściwości i AI', exact: true }).click();
	expect(await mobile.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
	await expect(mobile.getByText('Sprawdzanie lokalnego Codexa…', { exact: true })).toHaveCount(0, { timeout: STATUS_TIMEOUT });
	await mobile.screenshot({ path: join(REVIEW_DIRECTORY, 'mobile.png'), fullPage: true });
	await mobileContext.close();
	checks.push('Desktop 1440×1000 and mobile 390×844 screenshots saved; no horizontal overflow, and mobile import/export controls have visible accessible names.');

	// Isolated response simulations verify fallback UI, not the real Codex integration.
	for (const scenario of [
		{
			name: 'missing ChatGPT login',
			instruction: 'Uruchom bunx --bun @openai/codex login.',
			status: {
				available: true,
				authenticated: false,
				models: [],
				message: 'Codex wymaga logowania przez ChatGPT.',
				instruction: 'Uruchom bunx --bun @openai/codex login.'
			}
		},
		{
			name: 'exhausted account quota',
			instruction: 'Poczekaj na odnowienie limitu konta ChatGPT.',
			status: {
				available: true,
				authenticated: true,
				models: [],
				rateLimits: { primary: { usedPercent: 100 }, secondary: null },
				message: 'Wykorzystano limit Codex.',
				instruction: 'Poczekaj na odnowienie limitu konta ChatGPT.'
			}
		}
	]) {
		const fallbackContext = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
		await fallbackContext.route('**/api/codex/status', async (route) => {
			if (route.request().method() !== 'GET') {
				await route.continue();
				return;
			}

			await route.fulfill({ json: scenario.status });
		});
		const fallback = await fallbackContext.newPage();
		fallback.setDefaultTimeout(BROWSER_TIMEOUT);
		fallback.on('pageerror', (error) => errors.push(error.message));
		await fallback.goto(DEMO_URL, { waitUntil: 'domcontentloaded' });
		await expect(fallback.getByText(scenario.instruction, { exact: false })).toBeVisible();
		await expect(fallback.getByLabel('Wiadomość do Codexa')).toBeDisabled();
		await expect(fallback.getByRole('button', { name: 'Wyślij wiadomość', exact: true })).toBeDisabled();
		await expect.poll(async () => (await readProject(fallback)).objects.length).toBe(4);
		await fallback.getByRole('button', { name: 'Gablota', exact: true }).click();
		await expect.poll(async () => (await readProject(fallback)).objects.length).toBe(5);
		expect((await readProject(fallback)).objects.at(-1)?.origin).toBe('user');
		await fallbackContext.close();
		checks.push(`Simulated ${scenario.name}: concrete recovery instruction visible, chat disabled, manual addition still persists. No live integration proof claimed.`);
	}

	expect(errors).toEqual([]);
	console.log(JSON.stringify({ ok: true, url: DEMO_URL, browser: executablePath, checks, pageErrors: errors }, null, 2));
} finally {
	await browser.close();
}
