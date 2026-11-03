export type WorldCollider = { minX: number; maxX: number; minZ: number; maxZ: number };
export type WorldBounds = { minX: number; maxX: number; minZ: number; maxZ: number };
export type WorldCollision = { colliders: WorldCollider[]; bounds: WorldBounds };

/** Sweep each axis separately so walls stop movement without snagging a player moving along them. */
export function moveInWorld(
  x: number, z: number, dx: number, dz: number, radius: number, world: WorldCollision,
): { x: number; z: number } {
  let nextX = Math.max(world.bounds.minX + radius, Math.min(world.bounds.maxX - radius, x + dx));
  for (const wall of world.colliders) {
    if (z + radius <= wall.minZ || z - radius >= wall.maxZ) continue;
    if (dx > 0 && x + radius <= wall.minX && nextX + radius > wall.minX) nextX = Math.min(nextX, wall.minX - radius);
    if (dx < 0 && x - radius >= wall.maxX && nextX - radius < wall.maxX) nextX = Math.max(nextX, wall.maxX + radius);
  }
  let nextZ = Math.max(world.bounds.minZ + radius, Math.min(world.bounds.maxZ - radius, z + dz));
  for (const wall of world.colliders) {
    if (nextX + radius <= wall.minX || nextX - radius >= wall.maxX) continue;
    if (dz > 0 && z + radius <= wall.minZ && nextZ + radius > wall.minZ) nextZ = Math.min(nextZ, wall.minZ - radius);
    if (dz < 0 && z - radius >= wall.maxZ && nextZ - radius < wall.maxZ) nextZ = Math.max(nextZ, wall.maxZ + radius);
  }
  return { x: nextX, z: nextZ };
}
