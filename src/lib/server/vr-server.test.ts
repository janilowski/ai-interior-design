import { describe, expect, test } from 'bun:test';
import { checkVrRequest, parseVrServerConfig, type VrRequest } from './vr-server.js';

const METHOD_NOT_ALLOWED = 405;
const environment = {
	VR_ORIGIN: 'https://localhost:8443',
	VR_TLS_CERT: '/tmp/vr-local-cert.pem',
	VR_TLS_KEY: '/tmp/vr-local-key.pem'
};
const config = parseVrServerConfig(environment);
const request: VrRequest = {
	method: 'GET',
	url: '/vr',
	headers: { host: 'localhost:8443', 'sec-fetch-site': 'none' }
};

describe('read-only VR HTTPS configuration', () => {
	test('binds loopback unless a LAN address is explicit', () => {
		expect(config).toEqual({
			host: '127.0.0.1',
			port: 8443,
			origin: environment.VR_ORIGIN,
			certificatePath: environment.VR_TLS_CERT,
			keyPath: environment.VR_TLS_KEY
		});
		expect(parseVrServerConfig({ ...environment, VR_HOST: '192.168.1.20' }).host).toBe('192.168.1.20');
		expect(parseVrServerConfig({ ...environment, VR_HOST: '::1' }).host).toBe('::1');
		expect(parseVrServerConfig({ ...environment, VR_HOST: '0.0.0.0' }).host).toBe('0.0.0.0');
		expect(parseVrServerConfig({ ...environment, VR_ORIGIN: 'https://[::1]:9443' }).port).toBe(9443);
	});

	test('requires an exact HTTPS origin, TLS paths and an explicit IP bind', () => {
		for (const origin of [
			undefined, '', 'http://localhost:8443', 'https://localhost',
			'https://localhost:8443/', 'https://user:secret@localhost:8443',
			'https://localhost:8443/vr', 'https://localhost:8443?x=1',
			'https://localhost:8443#vr', 'https://localhost:65536',
			'https://localhost:0', 'not a URL'
		]) {
			expect(() => parseVrServerConfig({ ...environment, VR_ORIGIN: origin })).toThrow();
		}
		for (const field of ['VR_TLS_CERT', 'VR_TLS_KEY'] as const) {
			expect(() => parseVrServerConfig({ ...environment, [field]: undefined })).toThrow();
			expect(() => parseVrServerConfig({ ...environment, [field]: '' })).toThrow();
		}
		for (const host of ['', 'example.com', '127.0.0.1:8443', ' 127.0.0.1', '[::1]']) {
			expect(() => parseVrServerConfig({ ...environment, VR_HOST: host })).toThrow();
		}
	});
});

describe('read-only VR request boundary', () => {
	test('allows only the viewer, its verified Kit data route and compiled assets', () => {
		for (const url of [
			'/vr', '/vr/__data.json',
			'/vr/__data.json?x-sveltekit-invalidated=01',
			'/_app/version.json',
			'/_app/immutable/entry/start.AbC-123.js',
			'/_app/immutable/chunks/_shared.AbC-123.js',
			'/_app/immutable/assets/inter-latin-wght-normal.AbC-123.woff2',
			'/_app/immutable/assets/3.AbC-123.css'
		]) {
			for (const method of ['GET', 'HEAD']) {
				expect(checkVrRequest(config, { ...request, url, method })).toEqual({ allowed: true });
			}
		}
		expect(checkVrRequest(config, {
			...request,
			headers: { host: 'localhost:8443', origin: config.origin, 'sec-fetch-site': 'same-origin' }
		})).toEqual({ allowed: true });
	});

	test('never exposes editor, Codex, remote functions or arbitrary files', () => {
		for (const url of [
			'/', '/api/codex/status', '/api/codex/chat', '/api/anything',
			'/vr/', '/vr/other', '/__data.json', '/_app/remote/test',
			'/_app/resolve', '/_app/immutable', '/_app/immutable/',
			'/_app/immutable/chunks/', '/build/server/server.js', '/.env',
			'/MIA02_13_00S-3D-model/space-model/scene.json'
		]) {
			expect(checkVrRequest(config, { ...request, url }).allowed).toBe(false);
		}
	});

	test('rejects raw path tricks before URL normalization or decoding', () => {
		for (const url of [
			'/vr/../api/codex/status', '/vr/./', '/vr//',
			'/_app/immutable/../../../api/codex/status',
			'/_app/immutable/.hidden', '/vr%2f..%2fapi/codex/status',
			'/vr/%2e%2e/api/codex/status', '/vr%5c..%5capi/codex/status',
			'/vr\\..\\api/codex/status', '/%76r',
			'//localhost:8443/vr', 'https://localhost:8443/vr',
			'/vr#fragment', '/vr\u0000', '/vr\r\n',
			'/_app/immutable/chunks/%252e%252e/secret.js'
		]) {
			expect(checkVrRequest(config, { ...request, url }).allowed).toBe(false);
		}
		expect(checkVrRequest(config, { ...request, url: undefined }).allowed).toBe(false);
	});

	test('rejects remote URL queries and malformed or duplicate Kit parameters', () => {
		for (const url of [
			'/vr?url=https://evil.example/api', '/vr?x-sveltekit-invalidated=01',
			'/_app/version.json?url=https://evil.example',
			'/_app/immutable/chunks/app.js?url=https://evil.example',
			'/vr/__data.json?url=https://evil.example',
			'/vr/__data.json?x-sveltekit-invalidated=../../api',
			'/vr/__data.json?x-sveltekit-invalidated=1&x-sveltekit-invalidated=0',
			'/vr/__data.json?x-sveltekit-invalidated=',
			'/vr/__data.json?x-sveltekit-trailing-slash=1'
		]) {
			expect(checkVrRequest(config, { ...request, url }).allowed).toBe(false);
		}
	});

	test('rejects every mutating or upgrade method before reaching the handler', () => {
		for (const method of [undefined, 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'CONNECT', 'TRACE', 'get']) {
			expect(checkVrRequest(config, { ...request, method })).toEqual({ allowed: false, status: METHOD_NOT_ALLOWED });
		}
	});

	test('enforces configured Host, Origin and Fetch Metadata without trusting forwarded headers', () => {
		for (const headers of [
			{}, { host: 'evil.example:8443' }, { host: 'localhost' },
			{ host: ['localhost:8443', 'evil.example'] },
			{ host: 'localhost:8443', origin: 'https://evil.example' },
			{ host: 'localhost:8443', origin: 'null' },
			{ host: 'localhost:8443', origin: ['https://localhost:8443'] },
			{ host: 'localhost:8443', 'sec-fetch-site': 'cross-site' },
			{ host: 'localhost:8443', 'sec-fetch-site': 'same-site' },
			{ host: 'evil.example', 'x-forwarded-host': 'localhost:8443' },
			{ host: 'localhost:8443', 'x-sveltekit-pathname': '/api/codex/status' },
			{ host: 'localhost:8443', 'x-sveltekit-search': '?url=https://evil.example' },
			{ host: 'localhost:8443', 'x-sveltekit-rerouted-url': '/api/codex/status' }
		] satisfies VrRequest['headers'][]) {
			expect(checkVrRequest(config, { ...request, headers }).allowed).toBe(false);
		}
		expect(checkVrRequest(config, {
			...request,
			headers: { host: 'localhost:8443', 'x-forwarded-host': 'evil.example', 'x-forwarded-proto': 'http' }
		})).toEqual({ allowed: true });
	});
});
