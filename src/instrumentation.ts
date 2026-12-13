/**
 * Next.js server hook for errors that no route caught (route handlers, server components,
 * middleware). Routes that catch their own errors already report through createErrorResponse.
 * Both use the same PII-scrubbing reporter (src/lib/sentry.ts), which does nothing unless
 * SENTRY_DSN is set. Only the route path is sent, never the query string, headers or body.
 */
export async function register() {
  // Nothing to start: the reporter is a plain HTTPS call made per error.
}

export async function onRequestError(
  err: unknown,
  request: { path?: string; method?: string },
  context: { routerKind?: string; routeType?: string; routePath?: string }
) {
  if (!process.env.SENTRY_DSN) return;
  const { captureExceptionToSentry } = await import("./lib/sentry");
  await captureExceptionToSentry(err, {
    source: "unhandled",
    method: request?.method,
    path: String(request?.path || "").split("?")[0],
    routeType: context?.routeType,
    routePath: context?.routePath,
  }).catch(() => {});
}
