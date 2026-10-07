/**
 * ngrok free serves an HTML "browser warning" page instead of the real response
 * to browser requests unless they carry `ngrok-skip-browser-warning`. Add it to
 * every same-origin fetch (never cross-origin: it would force a CORS preflight).
 */
const NGROK_HEADER = "ngrok-skip-browser-warning";

function isSameOrigin(url: string): boolean {
  try {
    return new URL(url, window.location.href).origin === window.location.origin;
  } catch {
    return false;
  }
}

function installNgrokFetchPatch(): void {
  if (typeof window === "undefined" || typeof window.fetch !== "function") return;
  const w = window as Window & { __ngrokFetchPatched?: boolean };
  if (w.__ngrokFetchPatched) return;
  w.__ngrokFetchPatched = true;
  const orig = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    try {
      const url =
        typeof input === "string" ? input : input instanceof URL ? input.href : (input as Request).url;
      if (!isSameOrigin(url)) return orig(input, init);
      if (input instanceof Request && !init?.headers) {
        // Clone the Request with the extra header; Headers(Request.headers) keeps the rest.
        const headers = new Headers(input.headers);
        if (!headers.has(NGROK_HEADER)) headers.set(NGROK_HEADER, "1");
        return orig(new Request(input, { headers }), init);
      }
      // init.headers may be Headers, [k,v][] or a plain object; Headers() normalizes all three.
      const base = init?.headers ?? (input instanceof Request ? input.headers : undefined);
      const headers = new Headers(base);
      if (!headers.has(NGROK_HEADER)) headers.set(NGROK_HEADER, "1");
      return orig(input, { ...(init || {}), headers });
    } catch {
      return orig(input, init);
    }
  };
}

installNgrokFetchPatch();

export {};
