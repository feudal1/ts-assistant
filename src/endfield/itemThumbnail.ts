import * as THREE from "three";
import {
  loadFeudal3dItemGeometry,
  loadPropGeometry,
  loadPropMap,
  loadWeaponGeometry,
  loadWeaponMap,
  type Feudal3dItem,
} from "./feudal3dItems";

export type ThumbSpec = {
  key: string;
  name: string;
  source?: "weapon" | "prop";
};

type EnsureThumbResult = {
  ok?: boolean;
  message?: string;
  tried?: number;
  needRender?: ThumbSpec[];
};

let renderer: THREE.WebGLRenderer | null = null;
let scene: THREE.Scene | null = null;
let camera: THREE.PerspectiveCamera | null = null;
let keyLight: THREE.DirectionalLight | null = null;
let ensureInflight: Promise<EnsureThumbResult> | null = null;
const renderJobs = new Map<string, Promise<void>>();

function thumbRenderer(): { renderer: THREE.WebGLRenderer; scene: THREE.Scene; camera: THREE.PerspectiveCamera } {
  if (!renderer || !scene || !camera || !keyLight) {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, preserveDrawingBuffer: true });
    renderer.setSize(256, 256, false);
    renderer.setClearColor(0xf4f7fa, 1);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    scene = new THREE.Scene();
    scene.add(new THREE.AmbientLight(0xffffff, 0.7));
    keyLight = new THREE.DirectionalLight(0xffffff, 1.15);
    scene.add(keyLight);
    camera = new THREE.PerspectiveCamera(32, 1, 0.01, 1000);
  }
  return { renderer, scene, camera };
}

/** 把已打开的零件网格渲成一张等轴测小图。 */
export function renderGeometryThumbnail(geometry: THREE.BufferGeometry, map?: THREE.Texture | null): string {
  if (!geometry.getAttribute("normal")) geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  const sphere = geometry.boundingSphere ?? new THREE.Sphere(new THREE.Vector3(), 1);
  const radius = Math.max(sphere.radius, 0.001);
  const { renderer: gl, scene: thumbScene, camera: cam } = thumbRenderer();
  const vertexColors = !map && geometry.hasAttribute("color");
  const material = new THREE.MeshStandardMaterial({
    color: map || vertexColors ? 0xffffff : 0xc5d0dc,
    vertexColors,
    map: map ?? null,
    metalness: 0.12,
    roughness: 0.62,
  });
  const mesh = new THREE.Mesh(geometry, material);
  thumbScene.add(mesh);
  const center = sphere.center;
  const dist = radius * 2.7;
  cam.near = Math.max(dist / 100, 0.01);
  cam.far = dist * 8;
  cam.position.set(center.x + dist * 0.85, center.y + dist * 0.62, center.z + dist);
  cam.lookAt(center);
  cam.updateProjectionMatrix();
  if (keyLight) keyLight.position.copy(cam.position);
  gl.render(thumbScene, cam);
  const url = gl.domElement.toDataURL("image/png");
  thumbScene.remove(mesh);
  material.dispose();
  return url;
}

async function renderAndStore(item: Feudal3dItem): Promise<void> {
  const geometry =
    item.source === "weapon"
      ? await loadWeaponGeometry(item.key)
      : item.source === "prop"
        ? await loadPropGeometry(item.key)
        : await loadFeudal3dItemGeometry(item.key);
  const map =
    item.source === "weapon" ? await loadWeaponMap(item.key) : item.source === "prop" ? await loadPropMap(item.key) : null;
  const dataUrl = renderGeometryThumbnail(geometry, map);
  const pngBase64 = dataUrl.replace(/^data:image\/png;base64,/, "");
  const res = await fetch("/api/endfield/item-thumbnail", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ key: item.key, source: item.source ?? "part", pngBase64 }),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    throw new Error(body.message || "缩略图保存失败");
  }
}

/** 打开零件网格生成缩略图并写入缓存。同一件同时只跑一次。 */
export function renderAndStoreItemThumbnail(item: Feudal3dItem): Promise<void> {
  const existing = renderJobs.get(item.key);
  if (existing) return existing;
  const job = renderAndStore(item).finally(() => {
    renderJobs.delete(item.key);
  });
  renderJobs.set(item.key, job);
  return job;
}

/** 缺图时让服务端打开 SolidWorks 零件生成；仍没有的留给前端渲染。 */
export function ensureItemThumbnails(items: ThumbSpec[]): Promise<EnsureThumbResult> {
  if (ensureInflight) return ensureInflight;
  ensureInflight = (async () => {
    const res = await fetch("/api/endfield/ensure-thumbnails", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ items }),
    });
    const body = (await res.json().catch(() => ({}))) as EnsureThumbResult & { message?: string };
    if (!res.ok) throw new Error(body.message || "缩略图生成接口失败");
    return body;
  })().finally(() => {
    ensureInflight = null;
  });
  return ensureInflight;
}
