import { useEffect, useRef } from "react";
import type { Object3D } from "three";
import type { WorldCollision } from "./worldPhysics";
import { WORLD_SCALE } from "./villageWorld";

export const VILLAGE_REGIONS = [
  { x: 0, z: 1, name: "喷泉广场" },
  { x: -23, z: 5, name: "西侧楼梯" },
  { x: -23, z: -21, name: "西侧街区" },
  { x: 18, z: -10, name: "东侧街区" },
  { x: 27, z: 0, name: "河畔木桥" },
] as const;

export function VillageMinimap({ stage, player }: { stage: Object3D; player: Object3D | null }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const ctx = canvas.current?.getContext("2d");
    const collision = stage.userData.feudalworldCollision as WorldCollision | undefined;
    if (!ctx || !collision) return;
    const mapBounds = (stage.userData.feudalworldMapBounds ?? collision.bounds) as WorldCollision["bounds"];
    const { minX, maxX, minZ, maxZ } = mapBounds!;
    const scale = Math.min(304 / (maxX - minX), 264 / (maxZ - minZ));
    const x = (v: number) => 164 + (v - (minX + maxX) / 2) * scale;
    const z = (v: number) => 144 + (v - (minZ + maxZ) / 2) * scale;
    const draw = () => {
      const floor = player?.position.y ?? 0;
      ctx.fillStyle = "#789367"; ctx.fillRect(0, 0, 328, 288);
      const mapData = stage.userData.feudalworldMap;
      if (mapData?.river) {
        ctx.fillStyle = "#75a6a8";
        ctx.fillRect(x(mapData.river.minX * WORLD_SCALE), z(mapData.river.minZ * WORLD_SCALE),
          (mapData.river.maxX - mapData.river.minX) * WORLD_SCALE * scale,
          (mapData.river.maxZ - mapData.river.minZ) * WORLD_SCALE * scale);
      }
      for (const surface of [...(collision.surfaces ?? [])].sort((a, b) => a.height - b.height)) {
        if (surface.elevated && surface.height > floor + 3) continue;
        ctx.fillStyle = surface.height > 4 * WORLD_SCALE ? "#d4cfaa" : "#afba86";
        ctx.fillRect(x(surface.minX), z(surface.minZ), (surface.maxX - surface.minX) * scale, (surface.maxZ - surface.minZ) * scale);
      }
      for (const lane of mapData?.lanes ?? []) {
        ctx.beginPath(); ctx.lineWidth = Math.max(1.5, lane.width * WORLD_SCALE * scale); ctx.lineJoin = "round";
        ctx.strokeStyle = lane.height > 0 ? "#8c795f" : "#d4c5a2";
        lane.points.forEach(([px, pz]: number[], i: number) => {
          if (i) ctx.lineTo(x(px * WORLD_SCALE), z(pz * WORLD_SCALE));
          else ctx.moveTo(x(px * WORLD_SCALE), z(pz * WORLD_SCALE));
        });
        ctx.stroke();
      }
      ctx.fillStyle = "#52604c";
      for (const wall of collision.colliders) {
        if ((wall.minY ?? 0) > floor + 20 || (wall.maxY !== undefined && wall.maxY < floor)) continue;
        ctx.fillRect(x(wall.minX), z(wall.minZ), Math.max(1, (wall.maxX - wall.minX) * scale), Math.max(1, (wall.maxZ - wall.minZ) * scale));
      }
      ctx.font = 'bold 12px "Microsoft YaHei", sans-serif'; ctx.textAlign = "left"; ctx.fillStyle = "#243b32";
      ctx.fillText(`当前：第 ${Math.floor(floor / (6.4 * WORLD_SCALE) + 0.01) + 1} 层`, 10, 18);
      for (const home of stage.userData.feudalworldResidentHomes ?? []) {
        ctx.fillStyle = Math.abs(home.height - floor) < 20 ? "#c05a3d" : "#c05a3d44";
        ctx.fillRect(x(home.x) - 3, z(home.z) - 3, 6, 6);
      }
      ctx.font = 'bold 12px "Microsoft YaHei", sans-serif'; ctx.textAlign = "center";
      for (const region of VILLAGE_REGIONS) {
        ctx.lineWidth = 3; ctx.strokeStyle = "#f4f1de"; ctx.fillStyle = "#243b32";
        ctx.strokeText(region.name, x(region.x * WORLD_SCALE), z(region.z * WORLD_SCALE));
        ctx.fillText(region.name, x(region.x * WORLD_SCALE), z(region.z * WORLD_SCALE));
      }
      if (player) {
        ctx.save(); ctx.translate(x(player.position.x), z(player.position.z)); ctx.rotate(-player.rotation.y);
        ctx.beginPath(); ctx.moveTo(0, 8); ctx.lineTo(-6, -6); ctx.lineTo(6, -6); ctx.closePath();
        ctx.fillStyle = "#fff3a1"; ctx.strokeStyle = "#593f22"; ctx.lineWidth = 2; ctx.fill(); ctx.stroke(); ctx.restore();
      }
    };
    draw();
    const timer = window.setInterval(draw, 120);
    return () => window.clearInterval(timer);
  }, [stage, player]);
  return <section className="feudalworld-minimap" aria-label="河湾小镇小地图"><header><strong>河湾小镇</strong><span>北 ↑</span></header><canvas ref={canvas} width={328} height={288} /><footer>▲ 当前位置</footer></section>;
}
