import { useEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";
import type { Feudal3dGamepadSample } from "./feudal3dGamepad";
import { registerFeudal3dReferenceSession } from "./feudal3dGamepad";
import {
  applyReferenceOrbit,
  fallbackReferenceOrbit,
  fitReferenceOrbit,
  panReferenceOrbit,
  panReferenceOrbitPixels,
  stepReferenceOrbit,
  type ReferenceOrbit,
} from "./feudal3dReferenceModel";
import {
  refFacesOf,
  referencePairMeasure,
  worldRefSurface,
  type RefFace,
} from "./feudal3dReferenceMeasure";
import {
  loadReferenceModelMeasures,
  saveReferenceModelMeasures,
  type StoredReferenceMeasure,
} from "./feudal3dReference";
import * as THREE from "three";

type ReferenceFacePick = { mesh: THREE.Mesh; face: RefFace };
/** 一条测量：dia = 单个圆柱面的直径；pair = 两个面的测量结果。确认前是草稿，确认后留在模型上。 */
type ReferenceMeasure =
  | { kind: "dia"; mesh: THREE.Mesh; faceId: number; text: string; anchor: THREE.Vector3 }
  | {
      kind: "pair";
      text: string;
      anchor: THREE.Vector3;
      line: [THREE.Vector3, THREE.Vector3] | null;
      /** 参与测量的面，引线端点要吸附到这些面的表面上 */
      faces?: { mesh: THREE.Mesh; faceId: number }[];
    };

type ReferenceViewApi = {
  confirmDraft: () => void;
  deleteSelected: () => void;
};

/** 打开后的参考模型。左摇杆旋转，右摇杆平移，LB/RB 缩放；鼠标拖动旋转，Ctrl 上下拖缩放，Shift 拖平移，滚轮缩放；点面直接出测量，点「确认保留」留在模型上。 */
export default function Feudal3dReferenceModelView({ object, modelName }: { object: THREE.Object3D; modelName?: string }) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [hasDraft, setHasDraft] = useState(false);
  const [hasSelection, setHasSelection] = useState(false);
  const apiRef = useRef<ReferenceViewApi | null>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    const scene = new THREE.Scene();
    scene.background = new THREE.Color("#f8fafc");
    scene.add(new THREE.HemisphereLight("#ffffff", "#cbd5e1", 1.45));
    const key = new THREE.DirectionalLight("#ffffff", 2.2);
    key.position.set(1, 1.6, 1.1);
    scene.add(key);
    const camera = new THREE.PerspectiveCamera(38, 1, 0.01, 100000);
    let orbit: ReferenceOrbit;
    try {
      orbit = fitReferenceOrbit(object, 38);
    } catch {
      orbit = fallbackReferenceOrbit();
    }
    scene.add(object);

    // —— 测量：点面选面，圆柱面显示直径；两个圆柱面量中心距，两平面量面距/夹角，平面+圆柱量轴面距。
    // 测量结果先以蓝色草稿显示，点「确认保留」后才留在模型上（转为可删除的标注）。
    // 数值是模型坐标单位（STEP 一般是 mm）。须先于 paint 定义：首帧 resize() 就会带着标签同步一起画。
    const labelLayer = document.createElement("div");
    labelLayer.style.position = "absolute";
    labelLayer.style.inset = "0";
    labelLayer.style.overflow = "hidden";
    labelLayer.style.pointerEvents = "none";
    labelLayer.style.zIndex = "2";
    host.appendChild(labelLayer);
    const measureGroup = new THREE.Group();
    scene.add(measureGroup);
    let picks: ReferenceFacePick[] = [];
    let draft: ReferenceMeasure[] = [];
    const notes: ReferenceMeasure[] = [];
    /** 当前选中的已保留测量（点标签选中，按钮删除）；只跟踪下标，rebuild 里做越界复位 */
    let selectedIndex: number | null = null;
    const highlightMat = new THREE.MeshBasicMaterial({
      color: "#0284c7",
      transparent: true,
      opacity: 0.45,
      depthWrite: false,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    // 选中已保留测量时的面高亮（红色 = 待删除）
    const selectMat = new THREE.MeshBasicMaterial({
      color: "#dc2626",
      transparent: true,
      opacity: 0.45,
      depthWrite: false,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    const markerGeo = new THREE.SphereGeometry(1, 12, 8);
    const markerMat = new THREE.MeshBasicMaterial({ color: "#f59e0b", depthTest: false });
    const lineMat = new THREE.LineBasicMaterial({ color: "#f59e0b", depthTest: false });
    const draftMarkerMat = new THREE.MeshBasicMaterial({ color: "#0284c7", depthTest: false });
    const draftLineMat = new THREE.LineBasicMaterial({ color: "#0284c7", depthTest: false });
    // chip.slot 记住上一次的避让档位（0=锚点高度，正=向上几档，负=向下），转动视角时位置尽量不跳
    const chips: {
      el: HTMLDivElement;
      anchor: THREE.Vector3;
      /** 测量面上的采样点：引线端点吸附其中离标签最近的一个 */
      samples: THREE.Vector3[];
      slot: number;
      leader: SVGLineElement;
      dot: SVGCircleElement;
    }[] = [];
    // 引线与锚点圆点垫在最底层；标签一律摆到零件轮廓外，用引线指回测量面
    const leaderSvg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    leaderSvg.setAttribute("width", "100%");
    leaderSvg.setAttribute("height", "100%");
    leaderSvg.style.position = "absolute";
    leaderSvg.style.left = "0";
    leaderSvg.style.top = "0";
    leaderSvg.style.pointerEvents = "none";
    const chipPoint = new THREE.Vector3();
    const raycaster = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2();

    const syncLabels = () => {
      const viewW = host.clientWidth;
      const viewH = host.clientHeight;
      type PlacedRect = { x0: number; y0: number; x1: number; y1: number };
      const placed: PlacedRect[] = [];
      const GAP = 4;
      const hits = (r: PlacedRect) =>
        placed.some((p) => r.x0 < p.x1 + GAP && r.x1 > p.x0 - GAP && r.y0 < p.y1 + GAP && r.y1 > p.y0 - GAP);
      // 零件包围球在屏幕上的投影半径：标签一律推到这条轮廓线外，不压在零件上
      chipPoint.copy(orbit.target).project(camera);
      const centerX = (chipPoint.x * 0.5 + 0.5) * viewW;
      const fovScale = Math.tan((camera.fov * Math.PI) / 360);
      const distToTarget = Math.max(camera.position.distanceTo(orbit.target), 1e-4);
      const screenR = Math.max(48, (orbit.radius / (distToTarget * fovScale)) * (viewH / 2) + 8);
      // 先统一投影并量尺寸（写 display 后再读 offset，避免逐个标签读写交错触发整排重排）
      type Visible = { chip: (typeof chips)[number]; sx: number; sy: number; cw: number; ch: number };
      const visible: Visible[] = [];
      for (const chip of chips) {
        chipPoint.copy(chip.anchor).project(camera);
        if (chipPoint.z > 1 || chipPoint.z < -1) {
          chip.el.style.display = "none";
          chip.leader.style.display = "none";
          chip.dot.style.display = "none";
          continue;
        }
        chip.el.style.display = "block";
        visible.push({
          chip,
          sx: (chipPoint.x * 0.5 + 0.5) * viewW,
          sy: (-chipPoint.y * 0.5 + 0.5) * viewH,
          cw: chip.el.offsetWidth,
          ch: chip.el.offsetHeight,
        });
      }
      // 摆放位：锚点在轮廓外且完整可见就原地避让；否则放左右两根轮廓柱（x/y 都夹进视口），上下逐档错开
      const clampX = (x: number, cw: number) => Math.min(Math.max(x, cw / 2), Math.max(cw / 2, viewW - cw / 2));
      for (const item of visible) {
        const { chip, sx, sy, cw, ch } = item;
        const step = ch + 6;
        const side = sx >= centerX ? 1 : -1;
        const colNear = clampX(centerX + side * (screenR + cw / 2 + 6), cw);
        const colFar = clampX(centerX - side * (screenR + cw / 2 + 6), cw);
        const anchorClear =
          sx - cw / 2 >= 0 &&
          sx + cw / 2 <= viewW &&
          Math.abs(sx - centerX) >= screenR + cw / 2 + 6;
        const xs = anchorClear ? [sx, colNear, colFar] : [colNear, colFar];
        const clampY = (y: number) => Math.min(Math.max(y, ch / 2), Math.max(ch / 2, viewH - ch / 2));
        const slots = [chip.slot, 0];
        for (let i = 1; i <= 8; i++) slots.push(i, -i);
        const rectAt = (x: number, y: number): PlacedRect => ({
          x0: x - cw / 2,
          y0: y - ch / 2,
          x1: x + cw / 2,
          y1: y + ch / 2,
        });
        let pickX = NaN;
        let pickY = 0;
        let pickSlot = 0;
        outer: for (const x of xs) {
          for (const n of slots) {
            const y = clampY(sy - n * step);
            if (!hits(rectAt(x, y))) {
              pickX = x;
              pickY = y;
              pickSlot = n;
              break outer;
            }
          }
        }
        if (Number.isNaN(pickX)) {
          // 全都放不下（零件占满视口）：选压到已放标签最少的位次，尽量散开
          let bestHits = Number.POSITIVE_INFINITY;
          pickX = colNear;
          pickY = clampY(sy);
          for (const x of xs) {
            for (const n of slots) {
              const y = clampY(sy - n * step);
              const rect = rectAt(x, y);
              const count = placed.reduce(
                (acc, p) =>
                  acc +
                  (rect.x0 < p.x1 + GAP && rect.x1 > p.x0 - GAP && rect.y0 < p.y1 + GAP && rect.y1 > p.y0 - GAP ? 1 : 0),
                0,
              );
              if (count < bestHits || (count === bestHits && Math.abs(n) < Math.abs(pickSlot))) {
                bestHits = count;
                pickX = x;
                pickY = y;
                pickSlot = n;
              }
            }
          }
        }
        chip.slot = pickSlot;
        chip.el.style.left = `${pickX}px`;
        chip.el.style.top = `${pickY}px`;
        placed.push({ x0: pickX - cw / 2, y0: pickY - ch / 2, x1: pickX + cw / 2, y1: pickY + ch / 2 });
        // 引线端点吸附到测量面的表面采样点里离标签最近的一个（face.center 在圆柱轴线上，不贴面）
        let endX = sx;
        let endY = sy;
        let bestD = Number.POSITIVE_INFINITY;
        for (const p of chip.samples) {
          chipPoint.copy(p).project(camera);
          if (chipPoint.z > 1 || chipPoint.z < -1) continue;
          const px = (chipPoint.x * 0.5 + 0.5) * viewW;
          const py = (-chipPoint.y * 0.5 + 0.5) * viewH;
          const d = (px - pickX) * (px - pickX) + (py - pickY) * (py - pickY);
          if (d < bestD) {
            bestD = d;
            endX = px;
            endY = py;
          }
        }
        chip.dot.style.display = "block";
        chip.dot.setAttribute("cx", String(endX));
        chip.dot.setAttribute("cy", String(endY));
        if (Math.hypot(pickX - endX, pickY - endY) < 6) {
          chip.leader.style.display = "none";
        } else {
          chip.leader.style.display = "block";
          chip.leader.setAttribute("x1", String(endX));
          chip.leader.setAttribute("y1", String(endY));
          chip.leader.setAttribute("x2", String(pickX));
          chip.leader.setAttribute("y2", String(pickY));
        }
      }
    };

    const disposeMeasureGroup = () => {
      measureGroup.traverse((node) => {
        if (node instanceof THREE.Line) node.geometry.dispose();
        else if (node instanceof THREE.Mesh && node.geometry !== markerGeo) node.geometry.dispose();
      });
      measureGroup.clear();
    };

    const addHighlight = (pick: ReferenceFacePick, mat: THREE.MeshBasicMaterial = highlightMat) => {
      // applyMatrix4 会改写位置数据，复制一份再烘焙到世界坐标
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.BufferAttribute(pick.face.tris.slice(), 3));
      geo.applyMatrix4(pick.mesh.matrixWorld);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.renderOrder = 6;
      mesh.raycast = () => {};
      measureGroup.add(mesh);
    };

    /** 按面引用高亮（选中已保留测量用）：蓝色=正在量，红色=选中待删 */
    const highlightFaceRefs = (refs: { mesh: THREE.Mesh; faceId: number }[], mat: THREE.MeshBasicMaterial) => {
      for (const ref of refs) {
        const face = refFacesOf(ref.mesh.geometry).faces.get(ref.faceId);
        if (face) addHighlight({ mesh: ref.mesh, face }, mat);
      }
    };

    const addLine = (line: [THREE.Vector3, THREE.Vector3], mat: THREE.LineBasicMaterial) => {
      const lineObj = new THREE.Line(new THREE.BufferGeometry().setFromPoints(line), mat);
      lineObj.renderOrder = 8;
      lineObj.raycast = () => {};
      measureGroup.add(lineObj);
    };

    const addMarker = (point: THREE.Vector3, mat: THREE.MeshBasicMaterial) => {
      const marker = new THREE.Mesh(markerGeo, mat);
      marker.position.copy(point);
      marker.scale.setScalar(Math.max(orbit.radius * 0.008, 1e-4));
      marker.renderOrder = 9;
      marker.raycast = () => {};
      measureGroup.add(marker);
    };

    const addChip = (
      text: string,
      anchor: THREE.Vector3,
      options?: { draft?: boolean; note?: ReferenceMeasure; selected?: boolean; samples?: THREE.Vector3[] },
    ) => {
      const el = document.createElement("div");
      el.textContent = text;
      el.style.position = "absolute";
      el.style.transform = "translate(-50%, -50%)";
      el.style.padding = "1px 7px";
      el.style.borderRadius = "999px";
      el.style.background = options?.draft ? "#0284c7e6" : options?.selected ? "#dc2626e6" : "#0f172ad9";
      el.style.color = "#fff";
      el.style.font = "12px/1.6 system-ui,sans-serif";
      el.style.whiteSpace = "nowrap";
      el.style.display = "none";
      if (options?.draft) {
        el.title = "未确认的测量；点「确认保留」存到模型上";
      } else if (options?.note) {
        // 已保留的标注：点击 = 选中/取消选中（高亮对应面），删除走「清除选中测量」按钮
        el.style.pointerEvents = "auto";
        el.style.cursor = "pointer";
        el.title = options.selected
          ? "已选中（红色高亮）；再点一下取消，或点「清除选中测量」删除"
          : "点击选中：高亮对应面，之后可点「清除选中测量」删除";
        el.addEventListener("mouseenter", () => {
          if (selectedIndex !== notes.indexOf(options.note!)) el.style.background = "#3b4a5ae6";
        });
        el.addEventListener("mouseleave", () => {
          el.style.background = selectedIndex === notes.indexOf(options.note!) ? "#dc2626e6" : "#0f172ad9";
        });
        el.addEventListener("click", (event) => {
          event.stopPropagation();
          const index = notes.indexOf(options.note!);
          if (index < 0) return;
          selectedIndex = selectedIndex === index ? null : index;
          rebuild();
        });
      }
      labelLayer.appendChild(el);
      const leader = document.createElementNS("http://www.w3.org/2000/svg", "line");
      leader.style.display = "none";
      leader.setAttribute("stroke", options?.draft ? "#0284c7" : "#f59e0b");
      leader.setAttribute("stroke-width", "1");
      leader.setAttribute("stroke-dasharray", "3 3");
      leaderSvg.appendChild(leader);
      const dot = document.createElementNS("http://www.w3.org/2000/svg", "circle");
      dot.setAttribute("r", "2.2");
      dot.setAttribute("fill", options?.draft ? "#0284c7" : "#f59e0b");
      leaderSvg.appendChild(dot);
      chips.push({ el, anchor, samples: options?.samples?.length ? options.samples : [anchor], slot: 0, leader, dot });
    };

    /** 由当前已点选的面算出草稿测量（未确认）。 */
    const buildDraft = (): ReferenceMeasure[] => {
      if (picks.length === 1) {
        const [a] = picks;
        if (a.face.surface.kind !== "cylinder") return [];
        return [{
          kind: "dia",
          mesh: a.mesh,
          faceId: a.face.id,
          text: `⌀ ${(a.face.surface.radius * 2).toFixed(2)}`,
          anchor: a.face.center.clone().applyMatrix4(a.mesh.matrixWorld),
        }];
      }
      if (picks.length === 2) {
        // 两面：只出一条距离/夹角测量，不带各自的直径（要直径就单点一个面单独量）
        const [a, b] = picks;
        const centerA = a.face.center.clone().applyMatrix4(a.mesh.matrixWorld);
        const centerB = b.face.center.clone().applyMatrix4(b.mesh.matrixWorld);
        const measure = referencePairMeasure(
          { surface: worldRefSurface(a.mesh, a.face.surface), center: centerA },
          { surface: worldRefSurface(b.mesh, b.face.surface), center: centerB },
        );
        const anchor = measure.line
          ? measure.line[0].clone().add(measure.line[1]).multiplyScalar(0.5)
          : centerA.add(centerB).multiplyScalar(0.5);
        return [{
          kind: "pair",
          text: measure.text,
          anchor,
          line: measure.line,
          faces: [
            { mesh: a.mesh, faceId: a.face.id },
            { mesh: b.mesh, faceId: b.face.id },
          ],
        }];
      }
      return [];
    };

    const rebuild = () => {
      disposeMeasureGroup();
      labelLayer.replaceChildren();
      // 引线层垫底（旧引线随标签一起重建），标签叠在上面
      leaderSvg.replaceChildren();
      labelLayer.appendChild(leaderSvg);
      chips.length = 0;
      if (selectedIndex != null && (selectedIndex < 0 || selectedIndex >= notes.length)) selectedIndex = null;
      for (const pick of picks) addHighlight(pick);
      for (const item of draft) {
        if (item.kind === "pair" && item.line) {
          addLine(item.line, draftLineMat);
          addMarker(item.line[0], draftMarkerMat);
          addMarker(item.line[1], draftMarkerMat);
        }
        addChip(item.text, item.anchor, { draft: true, samples: measureSamplePoints(item) });
      }
      notes.forEach((note, i) => {
        if (note.kind === "pair" && note.line) {
          addLine(note.line, lineMat);
          addMarker(note.line[0], markerMat);
          addMarker(note.line[1], markerMat);
        }
        addChip(note.text, note.anchor, { note, selected: i === selectedIndex, samples: measureSamplePoints(note) });
      });
      // 选中测量：对应面红色高亮
      if (selectedIndex != null) {
        const sel = notes[selectedIndex];
        highlightFaceRefs(
          sel.kind === "dia" ? [{ mesh: sel.mesh, faceId: sel.faceId }] : sel.faces ?? [],
          selectMat,
        );
      }
      setHasDraft(draft.length > 0);
      setHasSelection(selectedIndex != null);
      paint();
    };

    // —— 测量值随参考模型存档 ——
    const meshListOf = (): THREE.Mesh[] => {
      const list: THREE.Mesh[] = [];
      object.traverse((node) => {
        if ((node as THREE.Mesh).isMesh) list.push(node as THREE.Mesh);
      });
      return list;
    };
    /** 面上取一圈采样点（世界坐标）：引线端点每帧吸附到离标签最近的点，保证扎在面表面。 */
    const faceSamplePoints = (mesh: THREE.Mesh, faceId: number, cap = 24): THREE.Vector3[] => {
      const face = refFacesOf(mesh.geometry).faces.get(faceId);
      if (!face) return [];
      const tris = face.tris;
      const total = tris.length / 3;
      const stride = Math.max(1, Math.ceil(total / cap));
      const out: THREE.Vector3[] = [];
      for (let v = 0; v < total; v += stride) {
        out.push(new THREE.Vector3(tris[v * 3], tris[v * 3 + 1], tris[v * 3 + 2]).applyMatrix4(mesh.matrixWorld));
      }
      return out;
    };
    const measureSamplePoints = (item: ReferenceMeasure): THREE.Vector3[] => {
      const faces = item.kind === "dia"
        ? [{ mesh: item.mesh, faceId: item.faceId }]
        : item.faces ?? [];
      const out: THREE.Vector3[] = [];
      for (const f of faces) out.push(...faceSamplePoints(f.mesh, f.faceId));
      return out;
    };
    const persistMeasures = () => {
      if (!modelName) return;
      const meshes = meshListOf();
      const stored: StoredReferenceMeasure[] = notes.map((item) => {
        if (item.kind === "dia") {
          return {
            kind: "dia",
            meshIndex: Math.max(0, meshes.indexOf(item.mesh)),
            faceId: item.faceId,
            text: item.text,
            anchor: item.anchor.toArray(),
          };
        }
        return {
          kind: "pair",
          text: item.text,
          anchor: item.anchor.toArray(),
          line: item.line ? [item.line[0].toArray(), item.line[1].toArray()] : null,
          faceRefs: (item.faces ?? []).map((f) => ({
            meshIndex: Math.max(0, meshes.indexOf(f.mesh)),
            faceId: f.faceId,
          })),
        };
      });
      void saveReferenceModelMeasures(modelName, stored).catch(() => undefined);
    };

    const pickMeasureFace = (clientX: number, clientY: number) => {
      const rect = canvas.getBoundingClientRect();
      pointerNdc.set(
        ((clientX - rect.left) / rect.width) * 2 - 1,
        -((clientY - rect.top) / rect.height) * 2 + 1,
      );
      raycaster.setFromCamera(pointerNdc, camera);
      const hit = raycaster.intersectObject(object, true).find((entry) => (entry.object as THREE.Mesh).isMesh && entry.faceIndex != null);
      if (!hit) {
        // 点空白处 = 放弃当前草稿
        if (picks.length || draft.length) {
          picks = [];
          draft = [];
          rebuild();
        }
        return;
      }
      const mesh = hit.object as THREE.Mesh;
      const faces = refFacesOf(mesh.geometry);
      const faceId = faces.triFace[hit.faceIndex!];
      const face = faces.faces.get(faceId);
      if (!face) return;
      if (picks.some((p) => p.mesh === mesh && p.face.id === faceId)) {
        // 再点已选面 = 取消这个选择
        picks = picks.filter((p) => !(p.mesh === mesh && p.face.id === faceId));
        draft = buildDraft();
        rebuild();
        return;
      }
      if (picks.length >= 2) picks = [];
      picks.push({ mesh, face });
      draft = buildDraft();
      rebuild();
    };

    apiRef.current = {
      confirmDraft: () => {
        for (const item of draft) {
          if (item.kind === "dia") {
            // 同一个圆柱面重新量过：替换旧的直径标注，避免重复
            const existing = notes.findIndex((n) => n.kind === "dia" && n.mesh === item.mesh && n.faceId === item.faceId);
            if (existing >= 0) notes.splice(existing, 1);
          }
          notes.push(item);
        }
        draft = [];
        picks = [];
        persistMeasures();
        rebuild();
      },
      deleteSelected: () => {
        if (selectedIndex == null) return;
        notes.splice(selectedIndex, 1);
        selectedIndex = null;
        persistMeasures();
        rebuild();
      },
    };

    const paint = () => {
      applyReferenceOrbit(camera, orbit);
      renderer.render(scene, camera);
      syncLabels();
    };
    const resize = () => {
      const width = Math.max(1, host.clientWidth);
      const height = Math.max(1, host.clientHeight);
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      paint();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(host);
    host.appendChild(renderer.domElement);
    const canvas = renderer.domElement;
    canvas.style.width = "100%";
    canvas.style.height = "100%";
    canvas.style.display = "block";
    canvas.style.touchAction = "none";
    canvas.style.cursor = "crosshair"; // 随时可点面测量
    resize();

    // 恢复该模型上保存过的测量（确认/删除/清空都会即时回存）
    let measuresRestored = false;
    if (modelName) {
      void loadReferenceModelMeasures(modelName)
        .then((stored) => {
          if (measuresRestored || notes.length || !stored?.length) return;
          measuresRestored = true;
          const meshes = meshListOf();
          for (const item of stored) {
            if (item.kind === "dia") {
              const mesh = meshes[item.meshIndex];
              if (!mesh) continue; // 模型对不上就丢掉这条，避免错标
              notes.push({
                kind: "dia",
                mesh,
                faceId: item.faceId,
                text: item.text,
                anchor: new THREE.Vector3().fromArray(item.anchor),
              });
            } else {
              const faces = (item.faceRefs ?? [])
                .map((ref) => {
                  const mesh = meshes[ref.meshIndex];
                  return mesh ? { mesh, faceId: ref.faceId } : null;
                })
                .filter((f): f is { mesh: THREE.Mesh; faceId: number } => f != null);
              notes.push({
                kind: "pair",
                text: item.text,
                anchor: new THREE.Vector3().fromArray(item.anchor),
                line: item.line
                  ? [new THREE.Vector3().fromArray(item.line[0]), new THREE.Vector3().fromArray(item.line[1])]
                  : null,
                faces: faces.length ? faces : undefined,
              });
            }
          }
          if (notes.length) rebuild();
        })
        .catch(() => undefined);
    }

    let last = performance.now();
    const release = registerFeudal3dReferenceSession((pad: Feudal3dGamepadSample) => {
      const now = performance.now();
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (!dt) return;
      stepReferenceOrbit(orbit, pad.lookX, pad.lookY, pad.zoom, dt);
      panReferenceOrbit(camera, orbit, pad.panX, pad.panY, dt);
      paint();
    });

    let dragging = false;
    let lastX = 0;
    let lastY = 0;
    let pressX = 0;
    let pressY = 0;
    const onDown = (event: PointerEvent) => {
      dragging = true;
      lastX = event.clientX;
      lastY = event.clientY;
      pressX = event.clientX;
      pressY = event.clientY;
      canvas.style.cursor = event.shiftKey ? "move" : event.ctrlKey || event.metaKey ? "ns-resize" : "grabbing";
      try {
        canvas.setPointerCapture(event.pointerId);
      } catch {
        // 指针可能已释放（如快速连点），不捕获也不影响旋转/选面
      }
    };
    const onMove = (event: PointerEvent) => {
      if (!dragging) return;
      const dx = event.clientX - lastX;
      const dy = event.clientY - lastY;
      lastX = event.clientX;
      lastY = event.clientY;
      if (event.shiftKey) {
        canvas.style.cursor = "move";
        panReferenceOrbitPixels(camera, orbit, dx, dy, canvas.clientHeight);
      } else if (event.ctrlKey || event.metaKey) {
        canvas.style.cursor = "ns-resize";
        // 向上拉拉近（放大），向下拉拉远（缩小）
        stepReferenceOrbit(orbit, 0, 0, -dy / 420, 1);
      } else {
        canvas.style.cursor = "grabbing";
        stepReferenceOrbit(orbit, dx / 80, -dy / 90, 0, 1);
      }
      paint();
    };
    const onUp = (event: PointerEvent) => {
      if (dragging && Math.hypot(event.clientX - pressX, event.clientY - pressY) < 5) {
        pickMeasureFace(event.clientX, event.clientY);
      }
      dragging = false;
      canvas.style.cursor = "crosshair";
    };
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      if (event.shiftKey) {
        panReferenceOrbitPixels(camera, orbit, event.deltaX, event.deltaY, canvas.clientHeight);
      } else {
        // 滚轮与 Ctrl+滚轮都缩放；preventDefault 拦住 Ctrl 时的浏览器整页缩放
        stepReferenceOrbit(orbit, 0, 0, event.deltaY > 0 ? -1.1 : 1.1, 0.16);
      }
      paint();
    };
    canvas.addEventListener("pointerdown", onDown);
    canvas.addEventListener("pointermove", onMove);
    canvas.addEventListener("pointerup", onUp);
    canvas.addEventListener("pointercancel", onUp);
    canvas.addEventListener("wheel", onWheel, { passive: false });

    return () => {
      release();
      observer.disconnect();
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerup", onUp);
      canvas.removeEventListener("pointercancel", onUp);
      canvas.removeEventListener("wheel", onWheel);
      apiRef.current = null;
      disposeMeasureGroup();
      highlightMat.dispose();
      selectMat.dispose();
      markerGeo.dispose();
      markerMat.dispose();
      lineMat.dispose();
      draftMarkerMat.dispose();
      draftLineMat.dispose();
      labelLayer.remove();
      scene.remove(object);
      renderer.dispose();
      canvas.remove();
    };
  }, [object, modelName]);

  return (
    <div ref={hostRef} style={{ flex: "1 1 auto", minHeight: 360, background: "#f8fafc", position: "relative" }}>
      {hasDraft || hasSelection ? (
        <div style={measureToolbarStyle}>
          {hasDraft ? (
            <button
              type="button"
              style={measureConfirmStyle}
              title="把当前测量结果留在模型上；点错的面再点一下取消，点空白处全部放弃"
              onClick={() => apiRef.current?.confirmDraft()}
            >
              ✓ 确认保留
            </button>
          ) : null}
          {hasSelection ? (
            <button
              type="button"
              style={measureDeleteStyle}
              title="删除选中的这条测量（红色高亮的面）"
              onClick={() => apiRef.current?.deleteSelected()}
            >
              ✕ 清除选中测量
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

const measureToolbarStyle: CSSProperties = {
  position: "absolute",
  top: 10,
  left: 10,
  zIndex: 3,
  display: "flex",
  gap: 8,
};

const measureConfirmStyle: CSSProperties = {
  border: "1px solid #0284c7",
  background: "#0284c7",
  borderRadius: 8,
  padding: "4px 12px",
  font: "12px system-ui,sans-serif",
  color: "#fff",
  cursor: "pointer",
  boxShadow: "0 4px 14px #0f172a22",
};

const measureDeleteStyle: CSSProperties = {
  border: "1px solid #dc2626",
  background: "#dc2626",
  borderRadius: 8,
  padding: "4px 12px",
  font: "12px system-ui,sans-serif",
  color: "#fff",
  cursor: "pointer",
  boxShadow: "0 4px 14px #0f172a22",
};
