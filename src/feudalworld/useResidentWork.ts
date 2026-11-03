import { useCallback, useEffect, useRef, useState } from "react";
import { finishWork, loadWorkState, saveWorkState, startWork, type WorkState } from "./residentWork";

export function useResidentWork() {
  const [state, setState] = useState(loadWorkState);
  const [now, setNow] = useState(Date.now);
  const latest = useRef(state);
  const update = useCallback((next: WorkState) => {
    if (next === latest.current) return;
    latest.current = next; setState(next); saveWorkState(next);
  }, []);
  const start = useCallback((resident: string, skill: string) => {
    const result = startWork(latest.current, resident, skill, Date.now());
    update(result.state); return result;
  }, [update]);
  const getState = useCallback(() => latest.current, []);
  const toggleAutomatic = useCallback(() => update({ ...latest.current, automatic: !latest.current.automatic }), [update]);
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (!document.hidden) { const now = Date.now(); setNow(now); update(finishWork(latest.current, now)); }
    }, 500);
    return () => window.clearInterval(timer);
  }, [update]);
  return { state, now, start, getState, toggleAutomatic };
}
export type ResidentWork = ReturnType<typeof useResidentWork>;
