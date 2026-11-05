import { useFrame, useThree } from "@react-three/fiber";
import { useLayoutEffect, useRef } from "react";
import { createWorldVisuals } from "./worldVisuals";
import { type WorldLook } from "./worldMaterials";

export function WorldVisuals({ village, look }: { village: boolean; look: WorldLook }) {
  const { gl, scene, camera, size } = useThree();
  const pipeline = useRef<ReturnType<typeof createWorldVisuals>>();
  useLayoutEffect(() => {
    const visuals = createWorldVisuals(gl, scene, camera, village);
    pipeline.current = visuals;
    return () => { pipeline.current = undefined; visuals.dispose(); };
  }, [gl, scene, camera, village]);
  useLayoutEffect(() => { pipeline.current?.setLook(look); }, [look, village]);
  useLayoutEffect(() => { pipeline.current?.resize(size.width, size.height); }, [size.width, size.height, village]);
  useFrame(({ clock }, delta) => pipeline.current?.render(clock.elapsedTime, delta), 1);
  return null;
}
