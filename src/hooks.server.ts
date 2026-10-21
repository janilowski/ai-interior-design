import type { Handle } from '@sveltejs/kit/hooks';
import { paraglideMiddleware } from '#lib/paraglide/server.js';

// The middleware isolates locale per request, including errors from the local bridge.
export const handle: Handle = ({ event, resolve }) =>
  paraglideMiddleware(event.request, ({ request, locale }) =>
    resolve({ ...event, request }, {
      transformPageChunk: ({ html }) => html.replace('%lang%', locale)
    })
  );
