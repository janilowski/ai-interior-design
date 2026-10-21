import { strict as assert } from 'node:assert';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { chmod, mkdtemp, readdir, rm } from 'node:fs/promises';
import type { IncomingHttpHeaders } from 'node:http';
import { request } from 'node:https';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const HTTP_STATUS = { ok: 200, badRequest: 400, forbidden: 403, notFound: 404, methodNotAllowed: 405 } as const;
const STARTUP_TIMEOUT_MS = 15_000;
const REQUEST_TIMEOUT_MS = 5_000;
const STOP_TIMEOUT_MS = 2_000;
const MAX_STARTUP_OUTPUT = 4_096;
const LOOPBACK_HOST = '127.0.0.1';
const projectDirectory = fileURLToPath(new URL('../', import.meta.url));
const temporaryDirectory = await mkdtemp(join(tmpdir(), 'atelier-vr-https-'));
const checks: string[] = [];
let serverProcess: ChildProcess | undefined;

interface ProbeResponse {
	status: number | undefined;
	headers: IncomingHttpHeaders;
	body: string;
}

async function requestViewer(port: number, path: string, options: {
	method?: string;
	headers?: Record<string, string>;
} = {}): Promise<ProbeResponse> {
	return new Promise((resolve, reject) => {
		// This probe accepts only its temporary self-signed loopback certificate.
		const probe = request({
			hostname: LOOPBACK_HOST, port, path,
			method: options.method ?? 'GET',
			headers: { host: `${LOOPBACK_HOST}:${port}`, ...options.headers },
			rejectUnauthorized: false
		}, (response) => {
			const chunks: Buffer[] = [];
			response.on('data', (chunk: Buffer) => chunks.push(chunk));
			response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks).toString() }));
			response.on('error', reject);
		});
		probe.setTimeout(REQUEST_TIMEOUT_MS, () => probe.destroy(new Error('VR HTTPS probe timed out.')));
		probe.on('error', reject);
		probe.end();
	});
}

try {
	const certificatePath = join(temporaryDirectory, 'certificate.pem');
	const keyPath = join(temporaryDirectory, 'private-key.pem');
	execFileSync('openssl', [
		'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
		'-subj', '/CN=localhost', '-addext', 'subjectAltName=IP:127.0.0.1,DNS:localhost',
		'-keyout', keyPath, '-out', certificatePath
	], { stdio: 'ignore' });
	await chmod(keyPath, 0o600);

	const portProbe = createServer();
	portProbe.listen(0, LOOPBACK_HOST);
	await once(portProbe, 'listening');
	const address = portProbe.address();
	assert(address && typeof address !== 'string');
	const port = address.port;
	portProbe.close();
	await once(portProbe, 'close');
	const origin = `https://${LOOPBACK_HOST}:${port}`;

	serverProcess = spawn(process.execPath, ['scripts/serve-vr.ts'], {
		cwd: projectDirectory,
		env: {
			...process.env, VR_HOST: LOOPBACK_HOST, VR_ORIGIN: origin,
			VR_TLS_CERT: certificatePath, VR_TLS_KEY: keyPath,
			// A hostile inherited proxy setting must not alter adapter request origins.
			HOST_HEADER: 'x-forwarded-host', PROTOCOL_HEADER: 'x-forwarded-proto'
		},
		stdio: ['ignore', 'pipe', 'pipe']
	});
	const runningServer = serverProcess;
	await new Promise<void>((resolve, reject) => {
		let output = '';
		const timeout = setTimeout(() => reject(new Error(`VR HTTPS startup timed out: ${output}`)), STARTUP_TIMEOUT_MS);
		runningServer.stdout?.on('data', (chunk: Buffer) => {
			output = (output + chunk.toString()).slice(-MAX_STARTUP_OUTPUT);
			if (output.includes('Read-only VR viewer:')) {
				clearTimeout(timeout);
				resolve();
			}
		});
		runningServer.stderr?.on('data', (chunk: Buffer) => {
			output = (output + chunk.toString()).slice(-MAX_STARTUP_OUTPUT);
		});
		runningServer.once('error', (error) => {
			clearTimeout(timeout);
			reject(error);
		});
		runningServer.once('exit', (code) => {
			clearTimeout(timeout);
			reject(new Error(`VR HTTPS server exited with ${code}: ${output}`));
		});
	});

	const viewer = await requestViewer(port, '/vr');
	assert.equal(viewer.status, HTTP_STATUS.ok);
	assert.match(viewer.body, /<!doctype html>/i);
	assert.equal(viewer.headers['permissions-policy'], 'xr-spatial-tracking=(self)');
	assert.equal(viewer.headers['x-content-type-options'], 'nosniff');
	checks.push('HTTPS viewer returns rendered HTML and XR/security headers.');

	const entries = await readdir(join(projectDirectory, 'build/client/_app/immutable/entry'));
	const startEntry = entries.find((name) => name.startsWith('start.') && name.endsWith('.js'));
	assert(startEntry, 'The built viewer entry asset is missing.');
	const asset = await requestViewer(port, `/_app/immutable/entry/${startEntry}`);
	assert.equal(asset.status, HTTP_STATUS.ok);
	assert.match(String(asset.headers['content-type']), /javascript/);
	assert.equal((await requestViewer(port, '/_app/version.json')).status, HTTP_STATUS.ok);
	assert.equal((await requestViewer(port, '/vr/__data.json?x-sveltekit-invalidated=01')).status, HTTP_STATUS.ok);
	const head = await requestViewer(port, '/vr', { method: 'HEAD' });
	assert.equal(head.status, HTTP_STATUS.ok);
	assert.equal(head.body, '');
	checks.push('Compiled assets, version metadata, Kit viewer data and HEAD remain available.');

	for (const path of ['/', '/api/codex/status', '/api/codex/chat', '/_app/remote/test']) {
		assert.equal((await requestViewer(port, path)).status, HTTP_STATUS.notFound, path);
	}
	const mutation = await requestViewer(port, '/vr', { method: 'POST', headers: { origin } });
	assert.equal(mutation.status, HTTP_STATUS.methodNotAllowed);
	assert.equal(mutation.headers.allow, 'GET, HEAD');
	checks.push('Editor, Codex API, remote functions and POST are inaccessible.');

	const hostileHeaders: Record<string, string>[] = [
		{ host: 'evil.example' }, { origin: 'https://evil.example' },
		{ host: 'evil.example', 'x-forwarded-host': `${LOOPBACK_HOST}:${port}` },
		{ 'sec-fetch-site': 'cross-site' }
	];
	for (const headers of hostileHeaders) {
		assert.equal((await requestViewer(port, '/vr', { headers })).status, HTTP_STATUS.forbidden);
	}
	assert.equal((await requestViewer(port, '/vr', {
		headers: { 'x-forwarded-host': 'evil.example', 'x-forwarded-proto': 'http' }
	})).status, HTTP_STATUS.ok);
	checks.push('Host, Origin and Fetch Metadata guards reject hostile requests; forwarded headers are ignored.');

	for (const path of [
		'/vr/../api/codex/status', '/vr%2f..%2fapi/codex/status',
		'/vr\\..\\api/codex/status', '/vr?url=https://evil.example',
		'/vr/__data.json?x-sveltekit-invalidated=1&x-sveltekit-invalidated=0'
	]) {
		assert.equal((await requestViewer(port, path)).status, HTTP_STATUS.badRequest, path);
	}
	assert.equal((await requestViewer(port, '/vr', {
		headers: { 'x-sveltekit-pathname': '/api/codex/status' }
	})).status, HTTP_STATUS.badRequest);
	checks.push('Raw traversal, encoded paths, remote query parameters and Kit header overrides are rejected.');

	console.info(JSON.stringify({ passed: checks.length, checks }, null, 2));
} finally {
	if (serverProcess && serverProcess.exitCode === null && serverProcess.signalCode === null) {
		const exited = once(serverProcess, 'exit');
		serverProcess.kill('SIGTERM');
		await Promise.race([exited, delay(STOP_TIMEOUT_MS)]);
		if (serverProcess.exitCode === null && serverProcess.signalCode === null) {
			serverProcess.kill('SIGKILL');
			await exited;
		}
	}
	await rm(temporaryDirectory, { recursive: true, force: true });
}
