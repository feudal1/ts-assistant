export type WorldCollider = { minX: number; maxX: number; minZ: number; maxZ: number; minY?: number; maxY?: number };
export type WorldBounds = { minX: number; maxX: number; minZ: number; maxZ: number };
export type WorldCollision = { colliders: WorldCollider[]; bounds: WorldBounds; groundBounds?: WorldBounds; scale?: number; surfaces?: (WorldBounds & { height: number; elevated?: boolean; /** 悬空踏板：物理地形只给 ~25mm 薄板，下面留空（训练楼梯的开放式踢面） */ plate?: boolean })[];
  /** Decorative landscape height outside the walkable area; cameras stay above it. */
  sceneryHeight?: (x: number, z: number) => number;
  /** Walkable terrain outside `area` (world units); inside `area` the built-up floor (surfaces/0) still applies. */
  groundTerrain?: { area: WorldBounds; height: (x: number, z: number) => number } };

/** Sweep each axis separately so walls stop movement without snagging a player moving along them. */
export function moveInWorld(
  x: number, z: number, dx: number, dz: number, radius: number, world: WorldCollision, footHeight?: number,
): { x: number; z: number } {
  const unit = world.scale ?? 12.5;
  const base = world.groundBounds;
  const startsOnBase = base && x >= base.minX && x <= base.maxX && z >= base.minZ && z <= base.maxZ;
  const bounds = base && startsOnBase && footHeight !== undefined && footHeight <= 0.08 * unit ? base : world.bounds;
  let nextX = Math.max(bounds.minX + radius, Math.min(bounds.maxX - radius, x + dx));
  for (const wall of world.colliders) {
    if ((wall.minY ?? 0) > (footHeight ?? 0) + 1.6 * unit) continue;
    if (footHeight !== undefined && wall.maxY !== undefined && footHeight >= wall.maxY) continue;
    if (z + radius <= wall.minZ || z - radius >= wall.maxZ) continue;
    if (dx > 0 && x + radius <= wall.minX && nextX + radius > wall.minX) nextX = Math.min(nextX, wall.minX - radius);
    if (dx < 0 && x - radius >= wall.maxX && nextX - radius < wall.maxX) nextX = Math.max(nextX, wall.maxX + radius);
  }
  let nextZ = Math.max(bounds.minZ + radius, Math.min(bounds.maxZ - radius, z + dz));
  for (const wall of world.colliders) {
    if ((wall.minY ?? 0) > (footHeight ?? 0) + 1.6 * unit) continue;
    if (footHeight !== undefined && wall.maxY !== undefined && footHeight >= wall.maxY) continue;
    if (nextX + radius <= wall.minX || nextX - radius >= wall.maxX) continue;
    if (dz > 0 && z + radius <= wall.minZ && nextZ + radius > wall.minZ) nextZ = Math.min(nextZ, wall.minZ - radius);
    if (dz < 0 && z - radius >= wall.maxZ && nextZ - radius < wall.maxZ) nextZ = Math.max(nextZ, wall.maxZ + radius);
  }
  // Subdivide terrain checks so fast movement cannot skip a retaining wall.
  const steps = Math.max(1, Math.ceil(Math.hypot(nextX - x, nextZ - z) / (0.06 * unit)));
  let px = x, pz = z;
  let support = footHeight;
  for (let i = 1; i <= steps; i++) {
    const tx = x + (nextX - x) * i / steps, tz = z + (nextZ - z) * i / steps;
    const height = groundHeight(px, pz, world, support);
    if (groundHeight(tx, pz, world, height) - height <= 0.24 * unit) px = tx;
    if (groundHeight(px, tz, world, height) - groundHeight(px, pz, world, height) <= 0.24 * unit) pz = tz;
    support = groundHeight(px, pz, world, height);
  }
  return { x: px, z: pz };
}

/** Highest supporting terrace or stair tread beneath the feet. */
export function groundHeight(x: number, z: number, world: WorldCollision, footHeight?: number): number {
  const unit = world.scale ?? 12.5;
  const terrain = world.groundTerrain;
  if (terrain && (x < terrain.area.minX || x > terrain.area.maxX || z < terrain.area.minZ || z > terrain.area.maxZ)) {
    return terrain.height(x, z);
  }
  const step = 0.24 * unit;
  const epsilon = 1e-6 * unit;
  let height = 0;
  for (const surface of world.surfaces ?? []) {
    if (surface.elevated && (footHeight === undefined || surface.height > footHeight + step)) continue;
    if (x >= surface.minX - epsilon && x <= surface.maxX + epsilon
      && z >= surface.minZ - epsilon && z <= surface.maxZ + epsilon) height = Math.max(height, surface.height);
  }
  return height;
}
