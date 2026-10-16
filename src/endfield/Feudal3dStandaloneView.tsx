import { OrbitControls } from "@react-three/drei";
import { Canvas, useThree } from "@react-three/fiber";
import { useEffect, useLayoutEffect, useMemo } from "react";
import * as THREE from "three";
import type { Feudal3dMeshHandoff } from "./showInFeudal3d";

function loadMap(url: string, colorSpace: THREE.ColorSpace) {
  const texture = new THREE.TextureLoader().load(url);
  texture.colorSpace = colorSpace;
  texture.flipY = true;
  return texture;
}

function StandaloneMesh({ handoff }: { handoff: Feudal3dMeshHandoff }) {
  const group = useMemo(() => {
    const root = new THREE.Group();
    for (const part of handoff.parts) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.Float32BufferAttribute(part.positions, 3));
      if (part.uvs && part.uvs.length === (part.positions.length / 3) * 2) {
        geometry.setAttribute("uv", new THREE.Float32BufferAttribute(part.uvs, 2));
      }
      geometry.setIndex(part.indices);
      geometry.computeVertexNormals();
      const material = new THREE.MeshStandardMaterial({
        color: part.albedoUrl ? "#ffffff" : "#d5dbe3",
        metalness: 0.02,
        roughness: 0.55,
        side: THREE.DoubleSide,
      });
      if (part.albedoUrl) material.map = loadMap(part.albedoUrl, THREE.SRGBColorSpace);
      if (part.normalUrl && geometry.getAttribute("uv")) {
        material.normalMap = loadMap(part.normalUrl, THREE.NoColorSpace);
        material.normalScale = new THREE.Vector2(1, -1);
        try {
          geometry.computeTangents();
        } catch {
          material.normalMap = null;
        }
      }
      root.add(new THREE.Mesh(geometry, material));
    }
    return root;
  }, [handoff]);

  useEffect(() => {
    return () => {
      group.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (!mesh.isMesh) return;
        mesh.geometry.dispose();
        const material = mesh.material as THREE.MeshStandardMaterial;
        material.map?.dispose();
        material.normalMap?.dispose();
        material.dispose();
      });
    };
  }, [group]);

  return (
    <>
      <primitive object={group} />
      <FitCamera object={group} />
    </>
  );
}

function FitCamera({ object }: { object: THREE.Object3D }) {
  const camera = useThree((s) => s.camera);
  const controls = useThree((s) => s.controls) as { target: THREE.Vector3; update: () => void } | null;
  useLayoutEffect(() => {
    object.updateWorldMatrix(true, true);
    const box = new THREE.Box3().setFromObject(object);
    if (box.isEmpty()) return;
    const center = box.getCenter(new THREE.Vector3());
    const radius = Math.max(box.getSize(new THREE.Vector3()).length() / 2, 10);
    camera.up.set(0, 0, 1);
    camera.near = radius / 1000;
    camera.far = radius * 100;
    camera.position.copy(center).add(new THREE.Vector3(radius * 1.4, -radius * 1.6, radius * 0.85));
    camera.lookAt(center);
    camera.updateProjectionMatrix();
    if (controls) {
      controls.target.copy(center);
      controls.update();
    }
  }, [object, camera, controls]);
  return null;
}

export function Feudal3dStandaloneView({ handoff, onClose }: { handoff: Feudal3dMeshHandoff; onClose: () => void }) {
  const span = useMemo(() => {
    let max = 100;
    for (const part of handoff.parts) {
      for (let i = 0; i < part.positions.length; i++) max = Math.max(max, Math.abs(part.positions[i]));
    }
    return max * 2.4;
  }, [handoff]);
  const textured = handoff.parts.some((part) => part.albedoUrl);

  return (
    <div style={{ position: "absolute", inset: 0, zIndex: 40, background: "#f2f4f8" }}>
      <Canvas camera={{ fov: 42, position: [400, -500, 300], near: 1, far: 100000 }} onCreated={({ camera }) => camera.up.set(0, 0, 1)}>
        <color attach="background" args={["#f2f4f8"]} />
        <hemisphereLight args={["#ffffff", "#d5dbe3", 0.85]} />
        <directionalLight position={[400, -200, 800]} intensity={1.4} />
        <ambientLight intensity={0.45} />
        <gridHelper args={[span, 20, "#6b7785", "#c5ced8"]} rotation-x={-Math.PI / 2} />
        <StandaloneMesh handoff={handoff} />
        <OrbitControls makeDefault />
      </Canvas>
      <div
        style={{
          position: "absolute",
          top: 12,
          left: 12,
          display: "flex",
          alignItems: "center",
          gap: 10,
          padding: "8px 10px",
          borderRadius: 8,
          background: "rgba(26, 31, 38, 0.9)",
          color: "#fff",
          fontSize: 13,
        }}
      >
        <strong>{handoff.name}</strong>
        <span style={{ color: "#d5dbe3" }}>{textured ? "单独查看 · 已带贴图 · 未写入项目" : "单独查看 · 未写入项目"}</span>
        <button type="button" onClick={onClose} style={{ padding: "2px 8px", borderRadius: 5, border: "1px solid #4b5563", background: "#374151", color: "#fff", cursor: "pointer" }}>
          关闭
        </button>
      </div>
    </div>
  );
}
