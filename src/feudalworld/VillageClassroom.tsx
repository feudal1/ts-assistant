import { useEffect } from "react";
import type * as THREE from "three";
import { attachClassroomFurniture } from "./classroomFurniture";

/** Megascans desks and chairs inside the schoolhouse; mounts nothing when the local GLBs are absent. */
export function VillageClassroom({ stage }: { stage: THREE.Object3D }) {
  useEffect(() => {
    let dead = false, dispose: (() => void) | undefined;
    attachClassroomFurniture(stage).then(fn => { if (dead) fn(); else dispose = fn; }).catch(() => { /* Optional prop set: the classroom keeps its block furniture. */ });
    return () => { dead = true; dispose?.(); };
  }, [stage]);
  return null;
}
