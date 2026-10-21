import { isIP } from 'node:net';

const HTTP_STATUS = { badRequest: 400, forbidden: 403, notFound: 404, methodNotAllowed: 405 } as const;
const LOOPBACK_HOST = '127.0.0.1';
const MAX_REQUEST_TARGET_LENGTH = 4096;
const MAX_DATA_NODES = 64;
const VIEWER_PATH = '/vr';
const VIEWER_DATA_PATH = '/vr/__data.json';
const VERSION_PATH = '/_app/version.json';
const INVALIDATED_QUERY_PREFIX = 'x-sveltekit-invalidated=';
const COMPILED_ASSET_PATH = /^\/_app\/immutable\/(?:[A-Za-z0-9_-][A-Za-z0-9._-]*\/)*[A-Za-z0-9_-][A-Za-z0-9._-]*$/;

export interface VrServerConfig {
	host: string;
	port: number;
	origin: string;
	certificatePath: string;
	keyPath: string;
}

export interface VrRequest {
	method: string | undefined;
	url: string | undefined;
	headers: Readonly<Record<string, string | string[] | undefined>>;
}

export type VrRequestDecision =
	| { allowed: true }
	| { allowed: false; status: typeof HTTP_STATUS[keyof typeof HTTP_STATUS] };

// Explicit TLS and origin configuration prevents accidentally exposing the editor over LAN.
export function parseVrServerConfig(environment: Readonly<Record<string, string | undefined>>): VrServerConfig {
	const origin = environment.VR_ORIGIN;
	let url: URL;
	try {
		url = new URL(origin ?? '');
	} catch {
		throw new Error('Set VR_ORIGIN to an exact HTTPS origin with a port, for example https://localhost:8443.');
	}

	const port = Number(url.port);
	if (url.protocol !== 'https:' || origin !== url.origin || !url.port || port < 1) {
		throw new Error('VR_ORIGIN must be an exact HTTPS origin with a non-default port, without a path, credentials or query.');
	}

	const host = environment.VR_HOST ?? LOOPBACK_HOST;
	if (!isIP(host)) {
		throw new Error('VR_HOST must be an IP address. Omit it to bind only 127.0.0.1.');
	}

	const certificatePath = environment.VR_TLS_CERT;
	const keyPath = environment.VR_TLS_KEY;
	if (!certificatePath?.trim() || !keyPath?.trim()) {
		throw new Error('Set VR_TLS_CERT and VR_TLS_KEY to trusted local TLS certificate files.');
	}

	return { host, port, origin, certificatePath, keyPath };
}

// Inspect the raw target before WHATWG URL parsing can normalize traversal attempts.
export function checkVrRequest(config: VrServerConfig, request: VrRequest): VrRequestDecision {
	if (request.method !== 'GET' && request.method !== 'HEAD') {
		return { allowed: false, status: HTTP_STATUS.methodNotAllowed };
	}

	const expectedHost = config.origin.slice('https://'.length);
	if (request.headers.host !== expectedHost) {
		return { allowed: false, status: HTTP_STATUS.forbidden };
	}

	const origin = request.headers.origin;
	const fetchSite = request.headers['sec-fetch-site'];
	if ((origin !== undefined && origin !== config.origin) ||
		(fetchSite !== undefined && fetchSite !== 'same-origin' && fetchSite !== 'none')) {
		return { allowed: false, status: HTTP_STATUS.forbidden };
	}

	if (Object.keys(request.headers).some((name) => name.toLowerCase().startsWith('x-sveltekit-'))) {
		return { allowed: false, status: HTTP_STATUS.badRequest };
	}

	const target = request.url;
	if (!target || target.length > MAX_REQUEST_TARGET_LENGTH || !target.startsWith('/') ||
		target.startsWith('//') || /[\\%#\u0000-\u0020\u007f]/.test(target)) {
		return { allowed: false, status: HTTP_STATUS.badRequest };
	}

	const separator = target.indexOf('?');
	const pathname = separator < 0 ? target : target.slice(0, separator);
	const query = separator < 0 ? undefined : target.slice(separator + 1);
	if (pathname.includes('//') || pathname.split('/').some((part) => part === '.' || part === '..')) {
		return { allowed: false, status: HTTP_STATUS.badRequest };
	}

	if (query !== undefined && (pathname !== VIEWER_DATA_PATH ||
		!query.startsWith(INVALIDATED_QUERY_PREFIX) ||
		!/^[01]+$/.test(query.slice(INVALIDATED_QUERY_PREFIX.length)) ||
		query.slice(INVALIDATED_QUERY_PREFIX.length).length > MAX_DATA_NODES)) {
		return { allowed: false, status: HTTP_STATUS.badRequest };
	}

	if (pathname !== VIEWER_PATH && pathname !== VIEWER_DATA_PATH &&
		pathname !== VERSION_PATH && !COMPILED_ASSET_PATH.test(pathname)) {
		return { allowed: false, status: HTTP_STATUS.notFound };
	}

	return { allowed: true };
}
