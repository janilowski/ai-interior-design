import { describe, expect, test } from 'bun:test';
import { requireLocalRequest } from './local-request.js';

const url = new URL('http://127.0.0.1:5173/api/codex/chat');

describe('loopback bridge boundary', () => {
	test('accepts same-origin loopback requests', () => {
		const request = new Request(url, { method: 'POST', headers: { host: url.host, origin: url.origin, 'sec-fetch-site': 'same-origin' } });
		expect(() => requireLocalRequest(request, url)).not.toThrow();
	});

	test('rejects cross-origin, missing origin and DNS rebinding', () => {
		const cases: Record<string, string>[] = [
			{ host: url.host, origin: 'https://evil.example' },
			{ host: url.host },
			{ host: 'evil.example', origin: url.origin },
			{ host: url.host, origin: url.origin, 'sec-fetch-site': 'cross-site' }
		];
		for (const headers of cases) {
			expect(() => requireLocalRequest(new Request(url, { method: 'POST', headers }), url)).toThrow();
		}
		const remote = new URL('http://192.168.1.20:5173/api/codex/status');
		expect(() => requireLocalRequest(new Request(remote, { headers: { host: remote.host } }), remote)).toThrow();
	});
});
