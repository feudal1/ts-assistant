export type RunToggle = { running: boolean; pressed: boolean };

/** L3 toggles only on a new press; menu input consumes the edge without changing gait. */
export function updateRunToggle(state: RunToggle, pressed: boolean, enabled = true): boolean {
  if (enabled && pressed && !state.pressed) state.running = !state.running;
  state.pressed = pressed;
  return state.running;
}
