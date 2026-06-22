import os from "node:os";

/** 本机非回环 IPv4，供局域网访问地址展示 */
export function listLanIpv4Addresses() {
  const nets = os.networkInterfaces();
  const addresses = [];
  const seen = new Set();
  for (const entries of Object.values(nets)) {
    if (!entries) continue;
    for (const net of entries) {
      const family = net.family;
      const isIpv4 = family === "IPv4" || family === 4;
      if (!isIpv4 || net.internal || !net.address) continue;
      if (seen.has(net.address)) continue;
      seen.add(net.address);
      addresses.push(net.address);
    }
  }
  return addresses;
}

export function buildHttpUrls(port, path = "", hostnames) {
  const hosts = hostnames?.length ? hostnames : listLanIpv4Addresses();
  const suffix = path.startsWith("/") ? path : path ? `/${path}` : "";
  return hosts.map((host) => `http://${host}:${port}${suffix}`);
}
