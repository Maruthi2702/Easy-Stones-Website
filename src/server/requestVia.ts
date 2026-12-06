/**
 * Which front door a request on Lambda came through (src/lambda/README.md, "Front door").
 *
 *   render  Render's forwarder: Render has already run the cross-site-write check and the first rate limit,
 *           and its view of the client address rides in x-forwarded-for.
 *   edge    CloudFront, straight to API Gateway: nobody ran them before the app, so the app does.
 *
 * A request carries this only in memory (a WeakMap keyed by the request), never in a header a browser could send.
 */
export type Via = 'render' | 'edge';

const marks = new WeakMap<object, Via>();

export function markVia(req: object, via: Via): void {
  marks.set(req, via);
}

export function viaOf(req: object): Via | undefined {
  return marks.get(req);
}
