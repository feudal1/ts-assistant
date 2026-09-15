import { DRACOLoader } from "three/examples/jsm/loaders/DRACOLoader.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import * as THREE from "three";
import { getElectronApi } from "./electronApi";

function fileUrl(path: string): string {
  return `file:///${encodeURI(path.trim().replace(/\\/g, "/"))}`;
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function urlPathToFileSystemPath(u: URL): string {
  let p = decodeURIComponent(u.pathname);
  if (/^\/[A-Za-z]:/.test(p)) p = p.slice(1);
  return p;
}

let dracoLoaderPromise: Promise<DRACOLoader> | null = null;

/** SolidWorks 2025 XR 导出默认带 Draco；解码器随应用打包，不能依赖外网。 */
export function getDracoLoader(): Promise<DRACOLoader> {
  dracoLoaderPromise ??= (async () => {
    const base = new URL("draco/", window.location.href).href;
    if (window.location.protocol !== "file:") {
      const loader = new DRACOLoader();
      loader.setDecoderPath(base);
      return loader;
    }
    // file:// 下 fetch 无法读取本地解码器文件，改经 IPC 读盘后用 blob: URL。
    const api = getElectronApi();
    if (!api?.readBinaryFile) throw new Error("打包模式缺少 readBinaryFile，无法加载 Draco 解码器");
    const [wrapper, wasm] = await Promise.all([
      api.readBinaryFile(urlPathToFileSystemPath(new URL("draco_wasm_wrapper.js", base))),
      api.readBinaryFile(urlPathToFileSystemPath(new URL("draco_decoder.wasm", base))),
    ]);
    const manager = new THREE.LoadingManager();
    manager.setURLModifier((url) => {
      if (url.endsWith("draco_wasm_wrapper.js")) {
        return URL.createObjectURL(new Blob([base64ToBytes(wrapper)], { type: "text/javascript" }));
      }
      if (url.endsWith("draco_decoder.wasm")) {
        return URL.createObjectURL(new Blob([base64ToBytes(wasm)], { type: "application/wasm" }));
      }
      return url;
    });
    const loader = new DRACOLoader(manager);
    loader.setDecoderPath("");
    return loader;
  })();
  return dracoLoaderPromise;
}

/** 读本地 GLB（SolidWorks 导出，Draco 压缩）并解析成 three.js 场景。 */
export async function loadGlbScene(glbPath: string): Promise<THREE.Group> {
  const api = getElectronApi();
  const src: string = api?.readBinaryFile
    ? await api.readBinaryFile(glbPath).then((base64) => `data:model/gltf-binary;base64,${base64}`)
    : fileUrl(glbPath);
  const loader = new GLTFLoader();
  loader.setDRACOLoader(await getDracoLoader());
  return await new Promise<THREE.Group>((resolve, reject) => {
    loader.load(
      src,
      (gltf) => resolve(gltf.scene),
      undefined,
      (err: unknown) => {
        reject(err instanceof Error ? err : new Error(typeof err === "string" ? err : "GLB 解析失败"));
      },
    );
  });
}
