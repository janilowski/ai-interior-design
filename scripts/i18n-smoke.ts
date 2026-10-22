import { chromium, expect, type Page } from '@playwright/test';
import { existsSync } from 'node:fs';
import { mkdir, readdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import pl from '../messages/pl.json';
import en from '../messages/en.json';
import it from '../messages/it.json';
import { PROJECT_STORAGE_KEY, type Project } from '../src/lib/project.js';
import { cookieName } from '../src/lib/paraglide/runtime.js';

const DEMO_URL = process.env.DEMO_URL ?? 'http://127.0.0.1:5173';
const REVIEW_DIRECTORY = '.impeccable/review';
const BROWSER_TIMEOUT = 30_000;
const BAD_REQUEST_STATUS = 400;
const FORBIDDEN_STATUS = 403;
const catalogs = { pl, en, it };
type Locale = keyof typeof catalogs;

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

async function savedProject(page: Page): Promise<string> {
	return page.evaluate((key) => {
		const saved = localStorage.getItem(key);
		if (!saved) { throw new Error('The project was not saved.'); }
		return saved;
	}, PROJECT_STORAGE_KEY);
}

async function expectInterface(page: Page, locale: Locale): Promise<void> {
	const messages = catalogs[locale];
	await expect(page.locator('html')).toHaveAttribute('lang', locale);
	await expect(page.locator('.language-switcher select')).toHaveValue(locale);
	await expect(page.getByRole('button', { name: messages.label_showcase, exact: true })).toBeEnabled();
	await expect(page.locator('canvas')).toHaveAttribute('aria-label', `${messages.cmp_canvas_help} ${messages.cmp_drag_help}`);
	await expect(page.locator('canvas')).toBeVisible();
	await expect(page.getByRole('alert')).toHaveCount(0);
	await expect(page.locator('vite-error-overlay')).toHaveCount(0);
	expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
	expect(await page.locator('.app-header').evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
	expect(await page.locator('.scene-toolbar').evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
}

async function switchLanguage(page: Page, locale: Locale): Promise<void> {
	const before = await savedProject(page);
	await page.locator('html').evaluate((element) => { element.dataset.reloadCheck = 'pending'; });
	await Promise.all([
		page.waitForEvent('domcontentloaded'),
		page.locator('.language-switcher select').selectOption(locale)
	]);
	await expectInterface(page, locale);
	await expect(page.locator('html')).not.toHaveAttribute('data-reload-check', 'pending');
	expect(await savedProject(page)).toBe(before);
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
	await Promise.all((['en', 'it'] as const).map(async (locale) => {
		const messages = catalogs[locale];
		const headers = { cookie: `${cookieName}=${locale}` };
		const document = await fetch(DEMO_URL, { headers });
		expect(document.ok).toBe(true);
		const html = await document.text();
		expect(html).toContain(`lang="${locale}"`);
		expect(html).toContain(messages.ui_project_title);
		const invalid = await fetch(`${DEMO_URL}/api/codex/chat`, {
			method: 'POST',
			headers: { ...headers, origin: new URL(DEMO_URL).origin, 'content-type': 'application/json' },
			body: '{}'
		});
		expect(invalid.status).toBe(BAD_REQUEST_STATUS);
		expect((await invalid.json()).error).toBe(messages.err_message_length);
		const forbidden = await fetch(`${DEMO_URL}/api/codex/chat`, {
			method: 'POST',
			headers: { ...headers, origin: 'https://example.org', 'content-type': 'application/json' },
			body: '{}'
		});
		expect(forbidden.status).toBe(FORBIDDEN_STATUS);
	}));
	checks.push('Parallel English/Italian SSR and real invalid-message API errors use request cookies; foreign origins stay forbidden.');
	const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 });
	await context.route('**/api/codex/status', (route) => route.fulfill({
		json: { available: false, authenticated: false, models: [] }
	}));
	const page = await context.newPage();
	page.setDefaultTimeout(BROWSER_TIMEOUT);
	page.on('pageerror', (error) => errors.push(error.message));
	expect((await page.goto(DEMO_URL, { waitUntil: 'domcontentloaded' }))?.ok()).toBe(true);
	await expectInterface(page, 'pl');
	await expect.poll(async () => JSON.parse(await savedProject(page)).objects.length).toBe(4);
	checks.push('Polish is the default; the client renders WebGL with translated accessible controls.');

	for (const locale of ['en', 'it'] as const) {
		await switchLanguage(page, locale);
		const messages = catalogs[locale];
		const before = JSON.parse(await savedProject(page)) as Project;
		await page.getByRole('button', { name: messages.label_showcase, exact: true }).click();
		await expect.poll(async () => JSON.parse(await savedProject(page)).objects.length).toBe(before.objects.length + 1);
		const added = (JSON.parse(await savedProject(page)) as Project).objects.at(-1)!;
		expect(added.kind).toBe('showcase');
		expect(added.origin).toBe('user');
		await page.getByLabel(messages.ui_position_axis.replace('{axis}', 'X'), { exact: true }).fill('-12');
		await page.getByLabel(messages.ui_position_axis.replace('{axis}', 'X'), { exact: true }).press('Tab');
		await expect.poll(async () => (JSON.parse(await savedProject(page)) as Project).objects.find((object) => object.id === added.id)?.position[0]).toBe(-12);
		await page.getByRole('button', { name: messages.ui_undo, exact: true }).click();
		await expect.poll(async () => (JSON.parse(await savedProject(page)) as Project).objects.at(-1)?.position).toEqual(added.position);
		await page.getByRole('button', { name: messages.ui_undo, exact: true }).click();
		await expect.poll(async () => (JSON.parse(await savedProject(page)) as Project).objects).toEqual(before.objects);
		const saved = await savedProject(page);
		await page.reload({ waitUntil: 'domcontentloaded' });
		await expectInterface(page, locale);
		expect(await savedProject(page)).toBe(saved);
		checks.push(`${locale}: standard document reload, persisted language/project, translated add/move and undo work.`);
		if (locale === 'en') {
			await page.screenshot({ path: join(REVIEW_DIRECTORY, 'i18n-en-desktop.png'), fullPage: true });
		}
	}

	await page.setViewportSize({ width: 390, height: 844 });
	await expectInterface(page, 'it');
	await page.getByRole('button', { name: it.ui_hide_inspector, exact: true }).click();
	await page.getByRole('button', { name: it.ui_close_list, exact: true }).click();
	await expectInterface(page, 'it');
	await page.getByRole('button', { name: it.ui_show_inspector, exact: true }).click();
	await expectInterface(page, 'it');
	await page.screenshot({ path: join(REVIEW_DIRECTORY, 'i18n-it-mobile.png'), fullPage: true });
	checks.push('Italian desktop/mobile controls fit without document, header or toolbar overflow; panels remain collapsible.');
	await switchLanguage(page, 'en');
	await switchLanguage(page, 'pl');
	checks.push('All three language choices reload normally without changing the serialized project.');
	await page.setViewportSize({ width: 1440, height: 1000 });
	await switchLanguage(page, 'en');
	const beforeQuotaFailure = await savedProject(page);
	const originalSetItem = await page.evaluateHandle(() => Storage.prototype.setItem);
	await page.evaluate((projectKey) => {
		const original = Storage.prototype.setItem;
		Storage.prototype.setItem = function (key, value) {
			if (key === projectKey) { throw new DOMException('Test quota exceeded', 'QuotaExceededError'); }
			original.call(this, key, value);
		};
	}, PROJECT_STORAGE_KEY);
	await page.getByRole('button', { name: en.label_showcase, exact: true }).click();
	await expect(page.getByRole('alert')).toBeVisible();
	await expect(page.getByRole('button', { name: en.ui_undo, exact: true })).toBeEnabled();
	expect(await savedProject(page)).toBe(beforeQuotaFailure);
	await expect(page.locator('.language-switcher select')).toBeDisabled();
	await page.evaluate((original) => { Storage.prototype.setItem = original; }, originalSetItem);
	await originalSetItem.dispose();
	await page.getByRole('button', { name: en.ui_undo, exact: true }).click();
	await expect(page.locator('.language-switcher select')).toBeEnabled();
	await expect.poll(async () => (JSON.parse(await savedProject(page)) as Project).objects).toEqual(JSON.parse(beforeQuotaFailure).objects);
	checks.push('A failed local save disables language reload without losing the edit; restoring storage and undoing re-enables switching.');
	expect(errors).toEqual([]);
	console.log(JSON.stringify({ checks, pageErrors: errors, mocked: ['Codex status; no authentication or inference attempted'] }, null, 2));
	await context.close();
} finally {
	await browser.close();
}
