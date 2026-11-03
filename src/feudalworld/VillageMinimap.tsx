import { useEffect, useRef } from "react";
import type { Object3D } from "three";
import type { WorldCollision } from "./worldPhysics";
import { WORLD_SCALE } from "./villageWorld";

export const VILLAGE_REGIONS = [
  { x: -6, z: 23, name: "谷底街区" },
  { x: 6, z: 38, name: "双层职业街区" },
  { x: 0, z: 1, name: "喷泉广场" },
  { x: -3, z: -49, name: "北坡住宅区" },
  { x: -30, z: -24, name: "西坡台地" },
  { x: -58, z: 0, name: "山城叠建区" },
  { x: 47, z: 28, name: "东坡住宅区" },
  { x: -12, z: 50, name: "南坡住宅区" },
  { x: 30, z: -20, name: "河畔" },
] as const;

export function VillageMinimap({ stage, player }: { stage: Object3D; player: Object3D | null }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const ctx = canvas.current?.getContext("2d");
    const collision = stage.userData.feudalworldCollision as WorldCollision | undefined;
    if (!ctx || !collision) return;
    const { minX, maxX, minZ, maxZ } = collision.bounds!;
    const scale = Math.min(304 / (maxX - minX), 264 / (maxZ - minZ));
    const x = (v: number) => 164 + (v - (minX + maxX) / 2) * scale;
    const z = (v: number) => 144 + (v - (minZ + maxZ) / 2) * scale;
    const draw = () => {
      const floor = player?.position.y ?? 0;
      ctx.fillStyle = "#789367"; ctx.fillRect(0, 0, 328, 288);
      ctx.fillStyle = "#75a6a8";
      ctx.fillRect(x(23 * WORLD_SCALE), z(-44 * WORLD_SCALE), 8 * WORLD_SCALE * scale, 88 * WORLD_SCALE * scale);
      for (const surface of [...(collision.surfaces ?? [])].sort((a, b) => a.height - b.height)) {
        if (surface.elevated && surface.height > floor + 3) continue;
        ctx.fillStyle = surface.height > 4 * WORLD_SCALE ? "#d4cfaa" : "#afba86";
        ctx.fillRect(x(surface.minX), z(surface.minZ), (surface.maxX - surface.minX) * scale, (surface.maxZ - surface.minZ) * scale);
      }
      ctx.fillStyle = "#d4c5a2";
      ctx.fillRect(x(-2 * WORLD_SCALE), z(-20 * WORLD_SCALE), 4 * WORLD_SCALE * scale, 52 * WORLD_SCALE * scale);
      ctx.fillRect(x(0), z(-2 * WORLD_SCALE), 32 * WORLD_SCALE * scale, 4 * WORLD_SCALE * scale);
      ctx.fillStyle = "#52604c";
      for (const wall of collision.colliders) {
        if ((wall.minY ?? 0) > floor + 20 || (wall.maxY !== undefined && wall.maxY < floor)) continue;
        ctx.fillRect(x(wall.minX), z(wall.minZ), Math.max(1, (wall.maxX - wall.minX) * scale), Math.max(1, (wall.maxZ - wall.minZ) * scale));
      }
      ctx.font = 'bold 12px "Microsoft YaHei", sans-serif'; ctx.textAlign = "left"; ctx.fillStyle = "#243b32";
      ctx.fillText(`当前：${floor >= 6 * WORLD_SCALE ? "高层" : "底层"} · 高度 ${(floor / WORLD_SCALE).toFixed(1)}`, 10, 18);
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
