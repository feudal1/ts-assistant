import { useCallback, useEffect, useState } from "react";
import { getElectronApi, isElectron } from "./electronApi";
import type { DetachedWindowStatus } from "./electronApiTypes";
import { isRootTabOpenAsPopup, ROOT_TAB_LABELS, type RootTab } from "./rootTabs";
import { openRootTabAsPopup } from "./openRootTabAsPopup";

const CLOSED: DetachedWindowStatus = { open: false };

export function useDetachedWindowControl(tab: RootTab) {
  const [status, setStatus] = useState<DetachedWindowStatus>(CLOSED);
  const enabled = isElectron();

  const refresh = useCallback(async () => {
    const api = getElectronApi();
    if (!api?.getDetachedWindowStatus) {
      setStatus(CLOSED);
      return;
    }
    try {
      const next = await api.getDetachedWindowStatus(tab);
      setStatus(next?.open ? next : CLOSED);
    } catch {
      setStatus(CLOSED);
    }
  }, [tab]);

  useEffect(() => {
    if (!enabled) {
      setStatus(CLOSED);
      return;
    }
    void refresh();
    const api = getElectronApi();
    const unsubscribe = api?.onDetachedWindowStatusChanged?.((event) => {
      if (event.tab !== tab) {
        return;
      }
      setStatus(event.open ? event : CLOSED);
    });
    return unsubscribe;
  }, [enabled, refresh, tab]);

  const openOrFocus = useCallback(async () => {
    if (isRootTabOpenAsPopup(tab)) {
      openRootTabAsPopup(tab);
      await refresh();
      return;
    }
    await getElectronApi()?.openDetachedWindow(tab);
    await refresh();
  }, [refresh, tab]);

  const close = useCallback(async () => {
    await getElectronApi()?.closeDetachedWindow(tab);
    await refresh();
  }, [refresh, tab]);

  const toggle = useCallback(async () => {
    if (status.open) {
      await close();
    } else {
      await openOrFocus();
    }
  }, [close, openOrFocus, status.open]);

  const label = ROOT_TAB_LABELS[tab];

  return {
    enabled,
    status,
    openOrFocus,
    close,
    toggle,
    label,
  };
}
