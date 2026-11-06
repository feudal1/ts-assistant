import { Html } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { carOf, enterCar, exitCar, nearCar, syncCarCollider, type RaceCar } from "./car";
import { loadRaceCar } from "./carModel";
import { standable } from "./horse";
import { groundHeight, type WorldCollision, type WorldCollider } from "./worldPhysics";

type CarSpot = { x: number; z: number; yaw: number; collider?: WorldCollider };

/** The imported race car on the south country road: R / gamepad X drives when close, again to get out. */
export function VillageCar({ player, stage }: { player: THREE.Object3D; stage: THREE.Object3D }) {
  const spot = stage.userData.feudalworldCar as CarSpot;
  const [car, setCar] = useState<RaceCar | null>(null);
  const hintRef = useRef<THREE.Group>(null);
  const [hint, setHint] = useState<"" | "drive" | "dismount">("");
  const toggleRef = useRef(false);
  const padRef = useRef(false);
  useEffect(() => {
    let dead = false;
    loadRaceCar().then((item) => {
      if (dead) return;
      const collision = stage.userData.feudalworldCollision as WorldCollision;
      item.root.position.set(spot.x, groundHeight(spot.x, spot.z, collision), spot.z);
      item.root.rotation.y = spot.yaw; item.heading = spot.yaw;
      stage.userData.feudalworldCarModel = item.root;
      setCar(item);
    }).catch(() => { /* Optional prop: the village runs fine without the car. */ });
    return () => { dead = true; };
  }, [stage, spot]);
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement | null)?.matches("input, textarea, select, [contenteditable=true]")) return;
      if (e.code === "KeyR" && !e.repeat) toggleRef.current = true;
    };
    window.addEventListener("keydown", down);
    return () => {
      window.removeEventListener("keydown", down);
      // Unmount mid-drive: step out beside the car and re-arm its blocker.
      const state = carOf(player);
      if (state?.car === car && car) {
        exitCar(player);
        player.visible = true;
        syncCarCollider(car, spot.collider, false);
      }
      car?.root.traverse((node) => { if (node instanceof THREE.Mesh) { node.geometry.dispose(); (node.material as THREE.Material).dispose(); } });
    };
  }, [car, player, spot]);
  useFrame(() => {
    if (!car) return;
    const driving = carOf(player)?.car === car;
    syncCarCollider(car, spot.collider, driving);
    if (hintRef.current) hintRef.current.position.copy(car.root.position);
    const pad = Array.from(navigator.getGamepads?.() ?? []).find((item) => item?.connected);
    const padNow = Boolean(pad?.buttons[2]?.pressed);
    const toggle = toggleRef.current || (padNow && !padRef.current);
    toggleRef.current = false; padRef.current = padNow;
    if (toggle && !player.userData.feudalClassroomOpen) {
      const collision = stage.userData.feudalworldCollision as WorldCollision;
      if (carOf(player)?.car === car) {
        const carY = car.root.position.y;
        const others = { ...collision, colliders: collision.colliders.filter((c) => c !== spot.collider) };
        exitCar(player, (x, z) => standable(others, x, z, carY));
      } else if (nearCar(player, car)) enterCar(player, car, spot.collider);
    }
    const next = carOf(player)?.car === car ? "dismount" : nearCar(player, car) ? "drive" : "";
    if (next !== hint) setHint(next);
  });
  return <>
    {car ? <primitive object={car.root} dispose={null} /> : null}
    {hint && car ? <group ref={hintRef} position={[car.root.position.x, car.root.position.y, car.root.position.z]}>
      <Html center zIndexRange={[80, 80]} position={[0, 20, 0]}>
        <div className="feudalworld-horse-hint" style={{ background: "rgba(31,45,40,.82)", color: "#f6efd8", padding: "4px 10px", borderRadius: 6, whiteSpace: "nowrap", fontSize: 13 }}>
          {hint === "drive" ? "R / 手柄 X：开赛车" : "R / 手柄 X：下车 · WASD 驾驶"}
        </div>
      </Html>
    </group> : null}
  </>;
}
