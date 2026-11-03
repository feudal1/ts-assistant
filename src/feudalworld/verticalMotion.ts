/** Ballistic motion preserves height when stepping off a roof; no snap to lower ground. */
export function verticalStep(y: number, velocity: number, ground: number, dt: number, jump: boolean) {
  const grounded = y <= ground + .01 && velocity <= 0;
  if (grounded) { y = ground; velocity = jump ? 45 : 0; }
  const time = Math.min(Math.max(dt, 0), .05);
  if (!grounded || jump) {
    y += velocity * time - 56.25 * time * time;
    velocity -= 112.5 * time;
  }
  if (y <= ground && velocity <= 0) return { y: ground, velocity: 0, airborne: false };
  return { y, velocity, airborne: y > ground + .01 || velocity > 0 };
}
