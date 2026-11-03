export type WorldCollider = { minX: number; maxX: number; minZ: number; maxZ: number; minY?: number; maxY?: number };
export type WorldBounds = { minX: number; maxX: number; minZ: number; maxZ: number };
export type WorldCollision = { colliders: WorldCollider[]; bounds: WorldBounds; surfaces?: (WorldBounds & { height: number; elevated?: boolean })[] };

/** Sweep each axis separately so walls stop movement without snagging a player moving along them. */
export function moveInWorld(
  x: number, z: number, dx: number, dz: number, radius: number, world: WorldCollision, footHeight?: number,
): { x: number; z: number } {
  let nextX = Math.max(world.bounds.minX + radius, Math.min(world.bounds.maxX - radius, x + dx));
  for (const wall of world.colliders) {
    if ((wall.minY ?? 0) > (footHeight ?? 0) + 20) continue;
    if (footHeight !== undefined && wall.maxY !== undefined && footHeight >= wall.maxY) continue;
    if (z + radius <= wall.minZ || z - radius >= wall.maxZ) continue;
    if (dx > 0 && x + radius <= wall.minX && nextX + radius > wall.minX) nextX = Math.min(nextX, wall.minX - radius);
    if (dx < 0 && x - radius >= wall.maxX && nextX - radius < wall.maxX) nextX = Math.max(nextX, wall.maxX + radius);
  }
  let nextZ = Math.max(world.bounds.minZ + radius, Math.min(world.bounds.maxZ - radius, z + dz));
  for (const wall of world.colliders) {
    if ((wall.minY ?? 0) > (footHeight ?? 0) + 20) continue;
    if (footHeight !== undefined && wall.maxY !== undefined && footHeight >= wall.maxY) continue;
    if (nextX + radius <= wall.minX || nextX - radius >= wall.maxX) continue;
    if (dz > 0 && z + radius <= wall.minZ && nextZ + radius > wall.minZ) nextZ = Math.min(nextZ, wall.minZ - radius);
    if (dz < 0 && z - radius >= wall.maxZ && nextZ - radius < wall.maxZ) nextZ = Math.max(nextZ, wall.maxZ + radius);
  }
  // Subdivide terrain checks so fast movement cannot skip a retaining wall.
  const steps = Math.max(1, Math.ceil(Math.hypot(nextX - x, nextZ - z) / 0.75));
  let px = x, pz = z;
  let support = footHeight;
  for (let i = 1; i <= steps; i++) {
    const tx = x + (nextX - x) * i / steps, tz = z + (nextZ - z) * i / steps;
    const height = groundHeight(px, pz, world, support);
    if (groundHeight(tx, pz, world, height) - height <= 3) px = tx;
    if (groundHeight(px, tz, world, height) - groundHeight(px, pz, world, height) <= 3) pz = tz;
    support = groundHeight(px, pz, world, height);
  }
  return { x: px, z: pz };
}

/** Highest supporting terrace or stair tread beneath the feet. */
export function groundHeight(x: number, z: number, world: WorldCollision, footHeight?: number): number {
  let height = 0;
  for (const surface of world.surfaces ?? []) {
    if (surface.elevated && (footHeight === undefined || surface.height > footHeight + 3)) continue;
    if (x >= surface.minX && x <= surface.maxX && z >= surface.minZ && z <= surface.maxZ) height = Math.max(height, surface.height);
  }
  return height;
}
