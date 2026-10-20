import { error } from '@sveltejs/kit';

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);
const FORBIDDEN_STATUS = 403;

// Reject other websites and DNS rebinding before starting a local authenticated process.
export function requireLocalRequest(request: Request, url: URL): void {
	if (!LOOPBACK_HOSTS.has(url.hostname) || request.headers.get('host') !== url.host) {
		error(FORBIDDEN_STATUS, 'Bridge Codex jest dostępny wyłącznie lokalnie.');
	}

	const origin = request.headers.get('origin');
	const fetchSite = request.headers.get('sec-fetch-site');
	if ((origin !== null && origin !== url.origin) || (fetchSite && !['same-origin', 'none'].includes(fetchSite))) {
		error(FORBIDDEN_STATUS, 'Niedozwolone źródło żądania.');
	}

	if (request.method !== 'GET' && origin !== url.origin) {
		error(FORBIDDEN_STATUS, 'Wymagany nagłówek Origin tej aplikacji.');
	}
}
