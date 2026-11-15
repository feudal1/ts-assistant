/** 公网穿透域名：这些 Host 只放 Feudal3D 相关接口与页面。 */
export function isPublicTunnelHost(hostHeader: string): boolean {
  const host = hostHeader.split(":")[0].toLowerCase();
  return (
    host.endsWith(".trycloudflare.com") ||
    host.endsWith(".tunnelmole.net") ||
    host.endsWith(".tunnelmole.com") ||
    host.endsWith(".free.pinggy.net") ||
    host.endsWith(".run.pinggy-free.link") ||
    host.endsWith(".a.free.pinggy.link") ||
    host.endsWith(".a.pinggy.link") ||
    host.endsWith(".pinggy.io") ||
    host.endsWith(".ngrok-free.app") ||
    host.endsWith(".ngrok-free.dev") ||
    host.endsWith(".ngrok.app") ||
    host.endsWith(".ngrok.io") ||
    host.endsWith(".lhr.life") ||
    host.endsWith(".localhost.run") ||
    host.endsWith(".serveo.net") ||
    host.endsWith(".loclx.io")
  );
}

/** Packed static build for high-latency links: public tunnels and Tailscale mesh. */
export function isPackedBuildHost(hostHeader: string): boolean {
  const host = hostHeader.split(":")[0].toLowerCase();
  return isPublicTunnelHost(host) || host.endsWith(".ts.net") || host.startsWith("100.");
}
