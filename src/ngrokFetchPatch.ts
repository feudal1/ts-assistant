/**
 * Public tunnel free tiers often serve an HTML interstitial instead of the real
 * response unless the request carries a skip header. Add both ngrok and zrok
 * headers to every same-origin fetch (never cross-origin: that would force a
 * CORS preflight).
 */
const TUNNEL_SKIP_HEADERS: Array<[string, string]> = [
  ["ngrok-skip-browser-warning", "1"],
  ["skip_zrok_interstitial", "true"],
];

function isSameOrigin(url: string): boolean {
  try {
    return new URL(url, window.location.href).origin === window.location.origin;
  } catch {
    return false;
  }
}

function applyTunnelSkipHeaders(headers: Headers): void {
  for (const [name, value] of TUNNEL_SKIP_HEADERS) {
    if (!headers.has(name)) headers.set(name, value);
  }
}

function installTunnelFetchPatch(): void {
  if (typeof window === "undefined" || typeof window.fetch !== "function") return;
  const w = window as Window & { __tunnelFetchPatched?: boolean; __ngrokFetchPatched?: boolean };
  if (w.__tunnelFetchPatched || w.__ngrokFetchPatched) return;
  w.__tunnelFetchPatched = true;
  w.__ngrokFetchPatched = true;
  const orig = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    try {
      const url =
        typeof input === "string" ? input : input instanceof URL ? input.href : (input as Request).url;
      if (!isSameOrigin(url)) return orig(input, init);
      if (input instanceof Request && !init?.headers) {
        const headers = new Headers(input.headers);
        applyTunnelSkipHeaders(headers);
        return orig(new Request(input, { headers }), init);
      }
      const base = init?.headers ?? (input instanceof Request ? input.headers : undefined);
      const headers = new Headers(base);
      applyTunnelSkipHeaders(headers);
      return orig(input, { ...(init || {}), headers });
    } catch {
      return orig(input, init);
    }
  };
}

installTunnelFetchPatch();

export {};
