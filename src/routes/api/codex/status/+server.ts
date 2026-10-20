import { getCodexStatus } from '#lib/server/codex.js';
import { requireLocalRequest } from '#lib/server/local-request.js';
import type { RequestHandler } from '@sveltejs/kit';

export const GET: RequestHandler = async ({ request, url }) => {
	requireLocalRequest(request, url);
	return Response.json(await getCodexStatus(), { headers: { 'cache-control': 'no-store' } });
};
