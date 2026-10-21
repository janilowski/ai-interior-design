import { m } from '#lib/paraglide/messages.js';
import { runDesignTurn } from '#lib/server/codex.js';
import { CodexError } from '#lib/server/codex-rpc.js';
import { requireLocalRequest } from '#lib/server/local-request.js';
import { source } from '#lib/server/model.js';
import type { RequestHandler } from '@sveltejs/kit';

const MAX_BODY_BYTES = 300_000;
const BAD_REQUEST_STATUS = 400;
const CONFLICT_STATUS = 409;
const PAYLOAD_TOO_LARGE_STATUS = 413;
const UNSUPPORTED_MEDIA_TYPE_STATUS = 415;
const SERVICE_UNAVAILABLE_STATUS = 503;

export const POST: RequestHandler = async ({ request, url }) => {
	requireLocalRequest(request, url);
	if (!request.headers.get('content-type')?.startsWith('application/json')) {
		return Response.json({ error: m.err_json_required() }, { status: UNSUPPORTED_MEDIA_TYPE_STATUS });
	}
	if (Number(request.headers.get('content-length')) > MAX_BODY_BYTES) {
		return Response.json({ error: m.err_request_too_large() }, { status: PAYLOAD_TOO_LARGE_STATUS });
	}
	const reader = request.body?.getReader();
	if (!reader) {
		return Response.json({ error: m.err_request_body() }, { status: BAD_REQUEST_STATUS });
	}
	const chunks: Uint8Array[] = [];
	let size = 0;
	try {
		while (true) {
			const { done, value } = await reader.read();
			if (done) {
				break;
			}
			size += value.byteLength;
			if (size > MAX_BODY_BYTES) {
				await reader.cancel();
				return Response.json({ error: m.err_request_too_large() }, { status: PAYLOAD_TOO_LARGE_STATUS });
			}
			chunks.push(value);
		}
	} finally {
		reader.releaseLock();
	}
	try {
		const text = Buffer.concat(chunks).toString('utf8');
		return Response.json(await runDesignTurn(source, JSON.parse(text), request.signal), { headers: { 'cache-control': 'no-store' } });
	} catch (reason) {
		const code = reason instanceof CodexError ? reason.code : 'INVALID_INPUT';
		const status = code === 'BUSY' ? CONFLICT_STATUS : ['INVALID_INPUT', 'INVALID_PROJECT'].includes(code) ? BAD_REQUEST_STATUS : SERVICE_UNAVAILABLE_STATUS;
		return Response.json({ error: reason instanceof Error ? reason.message : m.err_message_failed(), code }, { status, headers: { 'cache-control': 'no-store' } });
	}
};
