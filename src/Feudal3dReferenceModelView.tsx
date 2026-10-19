import { useEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";
import type { Feudal3dGamepadSample } from "./feudal3dGamepad";
import { registerFeudal3dReferenceSession } from "./feudal3dGamepad";
import {
  applyReferenceOrbit,
  fitReferenceOrbit,
  panReferenceOrbit,
  stepReferenceOrbit,
  type ReferenceOrbit,
} from "./feudal3dReferenceModel";
import * as THREE from "three";

type ReferenceMeasure = { a: THREE.Vector3; b: THREE.Vector3; dist: number };

type ReferenceViewApi = {
  setMeasuring: (on: boolean) => void;
  clearMeasures: () => void;
};

/** 打开后的参考模型。左摇杆旋转，右摇杆平移，LB/RB 缩放；鼠标拖动旋转，画面左上角「测量」点两点量距离。 */
export default function Feudal3dReferenceModelView({ object }: { object: THREE.Object3D }) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [measuring, setMeasuring] = useState(false);
  const [hasMeasures, setHasMeasures] = useState(false);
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
      orbit = { yaw: 0.7, pitch: 0.4, dist: 200, target: new THREE.Vector3(), radius: 40 };
    }
    scene.add(object);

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
    resize();

    // —— 测量：点模型上两点，连线并标出距离；数值是模型坐标单位（STEP 一般是 mm）——
    const labelLayer = document.createElement("div");
    labelLayer.style.position = "absolute";
    labelLayer.style.inset = "0";
    labelLayer.style.overflow = "hidden";
    labelLayer.style.pointerEvents = "none";
    labelLayer.style.zIndex = "2";
    host.appendChild(labelLayer);
    const measureGroup = new THREE.Group();
    scene.add(measureGroup);
    const measures: ReferenceMeasure[] = [];
    let pending: THREE.Vector3 | null = null;
    let measuringNow = false;
    const markerGeo = new THREE.SphereGeometry(1, 12, 8);
    const markerMat = new THREE.MeshBasicMaterial({ color: "#f59e0b", depthTest: false });
    const pendingMat = new THREE.MeshBasicMaterial({ color: "#0284c7", depthTest: false });
    const lineMat = new THREE.LineBasicMaterial({ color: "#f59e0b", depthTest: false });
    const labelEls: HTMLDivElement[] = [];
    const labelPoint = new THREE.Vector3();
    const raycaster = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2();

    const syncLabels = () => {
      measures.forEach((m, i) => {
        const el = labelEls[i];
        if (!el) return;
        labelPoint.addVectors(m.a, m.b).multiplyScalar(0.5).project(camera);
        if (labelPoint.z > 1 || labelPoint.z < -1) {
          el.style.display = "none";
          return;
        }
        el.style.display = "block";
        el.style.left = `${(labelPoint.x * 0.5 + 0.5) * host.clientWidth}px`;
        el.style.top = `${(-labelPoint.y * 0.5 + 0.5) * host.clientHeight}px`;
      });
    };

    const disposeMeasureGroup = () => {
      measureGroup.traverse((node) => {
        const line = node as THREE.Line;
        if (line.isLine) line.geometry.dispose();
      });
      measureGroup.clear();
    };

    const addMarker = (point: THREE.Vector3, pendingPoint: boolean) => {
      const marker = new THREE.Mesh(markerGeo, pendingPoint ? pendingMat : markerMat);
      marker.position.copy(point);
      marker.scale.setScalar(Math.max(orbit.radius * 0.008, 1e-4));
      marker.renderOrder = 9;
      marker.raycast = () => {};
      measureGroup.add(marker);
    };

    const addLabel = (text: string) => {
      const el = document.createElement("div");
      el.textContent = text;
      el.style.position = "absolute";
      el.style.transform = "translate(-50%, -50%)";
      el.style.padding = "1px 7px";
      el.style.borderRadius = "999px";
      el.style.background = "#0f172ad9";
      el.style.color = "#fff";
      el.style.font = "12px/1.6 system-ui,sans-serif";
      el.style.whiteSpace = "nowrap";
      el.style.display = "none";
      labelLayer.appendChild(el);
      labelEls.push(el);
    };

    const rebuild = () => {
      disposeMeasureGroup();
      labelLayer.replaceChildren();
      labelEls.length = 0;
      measures.forEach((m) => {
        const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([m.a, m.b]), lineMat);
        line.renderOrder = 8;
        line.raycast = () => {};
        measureGroup.add(line);
        addMarker(m.a, false);
        addMarker(m.b, false);
        addLabel(m.dist.toFixed(2));
      });
      if (pending) addMarker(pending, true);
      setHasMeasures(measures.length > 0);
      paint();
    };

    const pickMeasurePoint = (clientX: number, clientY: number) => {
      const rect = canvas.getBoundingClientRect();
      pointerNdc.set(
        ((clientX - rect.left) / rect.width) * 2 - 1,
        -((clientY - rect.top) / rect.height) * 2 + 1,
      );
      raycaster.setFromCamera(pointerNdc, camera);
      const hit = raycaster.intersectObject(object, true).find((entry) => (entry.object as THREE.Mesh).isMesh);
      if (!hit) return;
      const point = hit.point.clone();
      if (!pending) {
        pending = point;
        rebuild();
        return;
      }
      const dist = pending.distanceTo(point);
      if (dist < orbit.radius * 1e-4) return;
      measures.push({ a: pending, b: point, dist });
      pending = null;
      rebuild();
    };

    apiRef.current = {
      setMeasuring: (on: boolean) => {
        measuringNow = on;
        pending = null;
        canvas.style.cursor = on ? "crosshair" : "";
        rebuild();
        setMeasuring(on);
      },
      clearMeasures: () => {
        measures.length = 0;
        pending = null;
        rebuild();
      },
    };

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
      canvas.setPointerCapture(event.pointerId);
    };
    const onMove = (event: PointerEvent) => {
      if (!dragging) return;
      const dx = event.clientX - lastX;
      const dy = event.clientY - lastY;
      lastX = event.clientX;
      lastY = event.clientY;
      stepReferenceOrbit(orbit, dx / 80, -dy / 90, 0, 1);
      paint();
    };
    const onUp = (event: PointerEvent) => {
      if (dragging && measuringNow && Math.hypot(event.clientX - pressX, event.clientY - pressY) < 5) {
        pickMeasurePoint(event.clientX, event.clientY);
      }
      dragging = false;
    };
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      stepReferenceOrbit(orbit, 0, 0, event.deltaY > 0 ? -1.1 : 1.1, 0.16);
      paint();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && measuringNow) apiRef.current?.setMeasuring(false);
    };
    canvas.addEventListener("pointerdown", onDown);
    canvas.addEventListener("pointermove", onMove);
    canvas.addEventListener("pointerup", onUp);
    canvas.addEventListener("pointercancel", onUp);
    canvas.addEventListener("wheel", onWheel, { passive: false });
    window.addEventListener("keydown", onKey);

    return () => {
      release();
      observer.disconnect();
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerup", onUp);
      canvas.removeEventListener("pointercancel", onUp);
      canvas.removeEventListener("wheel", onWheel);
      window.removeEventListener("keydown", onKey);
      apiRef.current = null;
      disposeMeasureGroup();
      markerGeo.dispose();
      markerMat.dispose();
      pendingMat.dispose();
      lineMat.dispose();
      labelLayer.remove();
      scene.remove(object);
      renderer.dispose();
      canvas.remove();
    };
  }, [object]);

  return (
    <div ref={hostRef} style={{ flex: "1 1 auto", minHeight: 360, background: "#f8fafc", position: "relative" }}>
      <div style={measureToolbarStyle}>
        <button
          type="button"
          style={measuring ? measureBtnActiveStyle : measureBtnStyle}
          title="在模型上点两点量距离，拖动仍可旋转"
          onClick={() => apiRef.current?.setMeasuring(!measuring)}
        >
          {measuring ? "退出测量" : "测量"}
        </button>
        {hasMeasures ? (
          <button type="button" style={measureBtnStyle} title="清掉所有测量线和数值" onClick={() => apiRef.current?.clearMeasures()}>
            清空测量
          </button>
        ) : null}
      </div>
      {measuring ? <div style={measureHintStyle}>在模型上点两点量距离；数值为模型单位（STEP 一般是 mm）。Esc 退出</div> : null}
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

const measureBtnStyle: CSSProperties = {
  border: "1px solid #d9dfe8",
  background: "#ffffffee",
  borderRadius: 8,
  padding: "4px 12px",
  font: "12px system-ui,sans-serif",
  color: "#1d2129",
  cursor: "pointer",
  boxShadow: "0 4px 14px #0f172a22",
};

const measureBtnActiveStyle: CSSProperties = {
  border: "1px solid #1d2129",
  background: "#1d2129",
  borderRadius: 8,
  padding: "4px 12px",
  font: "12px system-ui,sans-serif",
  color: "#fff",
  cursor: "pointer",
  boxShadow: "0 4px 14px #0f172a22",
};

const measureHintStyle: CSSProperties = {
  position: "absolute",
  top: 40,
  left: 10,
  zIndex: 3,
  maxWidth: 340,
  padding: "4px 10px",
  borderRadius: 8,
  background: "#ffffffee",
  color: "#4e5969",
  font: "12px system-ui,sans-serif",
  boxShadow: "0 4px 14px #0f172a22",
  pointerEvents: "none",
};
