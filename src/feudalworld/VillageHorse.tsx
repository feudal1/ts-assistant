import { Html } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { animateHorse, createHorse, dismount, mount, mountOf, nearHorse, standable } from "./horse";
import { groundHeight, type WorldCollision } from "./worldPhysics";

/** The town horse in the full viewer: R / gamepad X mounts when close, again to dismount. */
export function VillageHorse({ player, stage }: { player: THREE.Object3D; stage: THREE.Object3D }) {
  const horse = useMemo(() => {
    const item = createHorse();
    const spot = stage.userData.feudalworldHorse as { x: number; z: number; yaw: number };
    const collision = stage.userData.feudalworldCollision as WorldCollision;
    item.root.position.set(spot.x, groundHeight(spot.x, spot.z, collision), spot.z);
    item.root.rotation.y = spot.yaw;
    return item;
  }, [stage]);
  const [hint, setHint] = useState<"" | "mount" | "dismount">("");
  const toggleRef = useRef(false);
  const padRef = useRef(false);
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement | null)?.matches("input, textarea, select, [contenteditable=true]")) return;
      if (e.code === "KeyR" && !e.repeat) toggleRef.current = true;
    };
    window.addEventListener("keydown", down);
    return () => {
      window.removeEventListener("keydown", down);
      // Unmount mid-ride: leave the character standing where it was.
      if (mountOf(player)?.horse === horse) { player.position.y -= mountOf(player)!.lift; delete player.userData.feudalMount; }
      horse.root.traverse((node) => { if (node instanceof THREE.Mesh) { node.geometry.dispose(); (node.material as THREE.Material).dispose(); } });
    };
  }, [horse, player]);
  useFrame(({ clock }, delta) => {
    const pad = Array.from(navigator.getGamepads?.() ?? []).find((item) => item?.connected);
    const padNow = Boolean(pad?.buttons[2]?.pressed);
    const toggle = toggleRef.current || (padNow && !padRef.current);
    toggleRef.current = false; padRef.current = padNow;
    const riding = mountOf(player)?.horse === horse;
    if (toggle && !player.userData.feudalClassroomOpen) {
      const collision = stage.userData.feudalworldCollision as WorldCollision;
      if (riding) dismount(player, (x, z) => standable(collision, x, z, horse.root.position.y));
      else if (nearHorse(player, horse)) mount(player, horse);
    }
    const nowRiding = mountOf(player)?.horse === horse;
    if (!nowRiding) animateHorse(horse, 0, Math.min(delta, 0.05), clock.elapsedTime);
    const next = nowRiding ? "dismount" : nearHorse(player, horse) ? "mount" : "";
    if (next !== hint) setHint(next);
  });
  return <>
    <primitive object={horse.root} dispose={null} />
    {hint ? <Html position={[horse.root.position.x, horse.root.position.y + 30, horse.root.position.z]} center zIndexRange={[80, 80]}>
      <div className="feudalworld-horse-hint" style={{ background: "rgba(31,45,40,.82)", color: "#f6efd8", padding: "4px 10px", borderRadius: 6, whiteSpace: "nowrap", fontSize: 13 }}>
        {hint === "mount" ? "R / 手柄 X：上马" : "R / 手柄 X：下马 · 骑乘加速"}
      </div>
    </Html> : null}
  </>;
}
