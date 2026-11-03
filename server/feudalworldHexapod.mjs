import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

// Export only evaluated display geometry; never expose arbitrary filesystem paths.
export async function loadHexapod() {
  const source = fileURLToPath(new URL('../../feudal3d/examples/hexapod/hexapod-300mm.f3d.json', import.meta.url));
  const snapshot = JSON.parse(await fs.readFile(source, 'utf8'));
  const byId = new Map(snapshot.components.map(c => [c.id, c]));
  const components = [];
  for (const c of snapshot.components) {
    let parent = c, visible = true;
    const seen = new Set();
    while (parent) {
      if (parent.hidden || parent.suppressed || seen.has(parent.id)) { visible = false; break; }
      seen.add(parent.id); parent = byId.get(parent.parentId);
    }
    if (!visible || c.assembly) continue;
    const bodies = snapshot.parts[`${c.path}|${c.configuration}`]?.nativeBodies || [];
    const meshes = bodies.filter(b => b.evaluated).map(b => ({ color: b.color || '#91a5b4', ...b.evaluated }));
    if (meshes.length) components.push({ name: c.name, parent: c.parentId, transform: c.transformSI, meshes });
  }
  if (!components.length) throw new Error('六足装配没有可显示网格');
  const definition = JSON.parse(await fs.readFile(new URL('../../feudal3d/simulation/hexapod/robot.json', import.meta.url), 'utf8'));
  return { name: snapshot.name, components, definition };
}
export async function handleHexapod(req, res) {
  if (req.method !== 'GET' || String(req.url).split('?')[0] !== '/api/endfield/hexapod') return false;
  try {
    const data = await loadHexapod();
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(data));
  } catch (error) {
    res.writeHead(503, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ message: `六足模型加载失败：${error.message}` }));
  }
  return true;
}
