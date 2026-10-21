import { readFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createServer } from 'node:https';
import { checkVrRequest, parseVrServerConfig } from '../src/lib/server/vr-server.js';

const HTTP_STATUS = { notFound: 404, methodNotAllowed: 405, internalError: 500 } as const;
const REQUEST_TIMEOUT_MS = 15_000;
const HEADERS_TIMEOUT_MS = 10_000;
const KEEP_ALIVE_TIMEOUT_MS = 5_000;
const ADAPTER_HEADER_OPTIONS = ['PROTOCOL_HEADER', 'HOST_HEADER', 'PORT_HEADER', 'ADDRESS_HEADER'];

type NodeHandler = (request: IncomingMessage, response: ServerResponse, next?: () => void) => void | Promise<void>;

async function serve(): Promise<void> {
	const config = parseVrServerConfig(process.env);
	let certificate: Buffer;
	let key: Buffer;
	try {
		[certificate, key] = await Promise.all([readFile(config.certificatePath), readFile(config.keyPath)]);
	} catch {
		throw new Error('Cannot read VR_TLS_CERT or VR_TLS_KEY. Check the local certificate files.');
	}

	// Adapter defaults to HTTPS; disable all environment-controlled forwarded header trust.
	let handler: NodeHandler;
	try {
		const adapter = await import(new URL('../build/adapter-node.js', import.meta.url).href) as {
			origin?: string;
			env_prefix: string;
		};
		if (adapter.origin !== undefined && adapter.origin !== config.origin) {
			throw new Error('The built application origin does not match VR_ORIGIN. Rebuild without a fixed origin.');
		}
		for (const option of ADAPTER_HEADER_OPTIONS) {
			process.env[`${adapter.env_prefix}${option}`] = '';
		}
		({ handler } = await import(new URL('../build/handler.js', import.meta.url).href) as { handler: NodeHandler });
	} catch (error) {
		if (error instanceof Error && error.message.startsWith('The built application origin')) {
			throw error;
		}
		throw new Error('Cannot load the built application. Run bun run build before bun run vr:serve.');
	}

	let server: ReturnType<typeof createServer>;
	try {
		server = createServer({ cert: certificate, key }, async (request, response) => {
			response.setHeader('Permissions-Policy', 'xr-spatial-tracking=(self)');
			response.setHeader('X-Content-Type-Options', 'nosniff');
			response.setHeader('X-Frame-Options', 'DENY');
			response.setHeader('Referrer-Policy', 'no-referrer');
			const decision = checkVrRequest(config, { method: request.method, url: request.url, headers: request.headers });
			if (!decision.allowed) {
				response.statusCode = decision.status;
				response.setHeader('Connection', 'close');
				if (decision.status === HTTP_STATUS.methodNotAllowed) {
					response.setHeader('Allow', 'GET, HEAD');
				}
				response.end();
				return;
			}

			try {
				await handler(request, response, () => {
					response.statusCode = HTTP_STATUS.notFound;
					response.end();
				});
			} catch {
				if (!response.headersSent) {
					response.statusCode = HTTP_STATUS.internalError;
				}
				response.end();
			}
		});
	} catch {
		throw new Error('The TLS certificate or key is invalid. Create a matching trusted local certificate pair.');
	}

	server.requestTimeout = REQUEST_TIMEOUT_MS;
	server.headersTimeout = HEADERS_TIMEOUT_MS;
	server.keepAliveTimeout = KEEP_ALIVE_TIMEOUT_MS;
	server.on('error', () => {
		console.error('VR HTTPS server could not listen. Check VR_HOST and the selected port.');
		process.exitCode = 1;
	});
	server.listen(config.port, config.host, () => {
		console.info(`Read-only VR viewer: ${config.origin}/vr (bind ${config.host}:${config.port})`);
	});
}

try {
	await serve();
} catch (error) {
	console.error(error instanceof Error ? error.message : 'VR HTTPS startup failed.');
	process.exitCode = 1;
}
