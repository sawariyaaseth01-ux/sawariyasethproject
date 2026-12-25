/**
 * When a failed API call is worth trying again, and what to tell the client.
 *
 * The backend sits behind a rewrite: the browser calls /api/... on sstt.live,
 * and Vercel's router forwards that to the service on Render. When the router
 * cannot reach it, the reply never comes from our code at all -- it is the
 * router's own error page, and the portal showed its text verbatim:
 *
 *     ROUTER_EXTERNAL_TARGET_ERROR bom1::6qzmk-1798203296531-2e591bc27e01
 *
 * Two separate faults there. The call was not retried, so a blip of a few
 * seconds became a hard failure; and the client was shown a line that means
 * nothing to them and reads like the app has broken.
 *
 * The usual cause is the free Render plan, which stops the service after
 * fifteen minutes without traffic and takes around a minute to start it
 * again. The first call after a quiet spell waits on that, and the router
 * gives up before the service is ready. Retrying across that gap turns it
 * into a slow load instead of an error.
 *
 * Kept apart from api.js so the rules can be checked on their own.
 */

// Gateway statuses: the request did not reach the application, so sending it
// again cannot repeat any work. 504 is the exception and is handled below.
export const GATEWAY_STATUSES = new Set([502, 503]);

// A timeout. The service may have received the request and still be working
// on it, so this is only safe to repeat for reads.
export const TIMEOUT_STATUS = 504;

// Roughly a minute and a half in total, which covers a cold start on Render
// with room to spare. Each wait is before the attempt that follows it.
export const RETRY_DELAYS_MS = [1500, 4000, 10000, 20000, 30000];

const SAFE_TO_REPEAT = new Set(['GET', 'HEAD', 'OPTIONS']);

export function isReadOnly(method) {
  return SAFE_TO_REPEAT.has(String(method || 'GET').toUpperCase());
}

/**
 * Whether a failed attempt should be tried again.
 *
 * `status` is null for a network-level failure, where fetch itself rejected
 * and nothing was delivered. Those are always safe to repeat.
 */
export function shouldRetry({ status, method, attempt }) {
  if (attempt >= RETRY_DELAYS_MS.length) return false;
  if (status === null || status === undefined) return true;
  if (GATEWAY_STATUSES.has(status)) return true;
  // A write that timed out may have gone through. Sending an order twice is
  // worse than showing one error, so only reads are repeated here.
  if (status === TIMEOUT_STATUS) return isReadOnly(method);
  return false;
}

export function retryDelayMs(attempt) {
  return RETRY_DELAYS_MS[attempt] ?? RETRY_DELAYS_MS[RETRY_DELAYS_MS.length - 1];
}

// Markers that say the reply came from the edge or a proxy rather than from
// the portal's own API. Matched case-insensitively against the body.
const INFRASTRUCTURE_MARKERS = [
  'ROUTER_EXTERNAL_TARGET_ERROR',
  'FUNCTION_INVOCATION_TIMEOUT',
  'FUNCTION_INVOCATION_FAILED',
  'DEPLOYMENT_NOT_FOUND',
  'NO_RESPONSE_FROM_FUNCTION',
  'BAD_GATEWAY',
  '<!DOCTYPE',
  '<html',
];

export function isInfrastructureMessage(text) {
  const body = String(text || '');
  if (!body) return false;
  const upper = body.toUpperCase();
  return INFRASTRUCTURE_MARKERS.some((m) => upper.includes(m.toUpperCase()));
}

/**
 * What to put in front of the client when a call could not be completed.
 *
 * Anything that came from our own API is passed through untouched -- those
 * messages are written for the client and say something useful. Only the
 * infrastructure ones, and the bare status codes behind them, are replaced.
 */
export function friendlyErrorMessage(rawDetail, status) {
  if (rawDetail && !isInfrastructureMessage(rawDetail) && !GATEWAY_STATUSES.has(status) && status !== TIMEOUT_STATUS) {
    return rawDetail;
  }
  if (status === TIMEOUT_STATUS) {
    return 'The server took too long to answer. It may be starting up — please wait a moment and try again.';
  }
  if (status === null || status === undefined) {
    return 'Could not reach the server. Please check your internet connection and try again.';
  }
  return 'The server is not responding yet. It may be starting up — please wait a moment and try again.';
}
