import { useEffect, useState } from "react";
import {
  SW_BRIDGE_USER_MESSAGES_EVENT,
  formatSwBridgeUserMessages,
} from "./swBridgeUserNotify";

const TOAST_MS = 8000;

export default function SwBridgeToast() {
  const [text, setText] = useState<string | null>(null);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onMessages = (event: Event) => {
      const detail = (event as CustomEvent<string[]>).detail;
      if (!Array.isArray(detail) || detail.length === 0) return;
      const formatted = formatSwBridgeUserMessages(detail);
      if (!formatted) return;
      setText(formatted);
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => setText(null), TOAST_MS);
    };
    window.addEventListener(SW_BRIDGE_USER_MESSAGES_EVENT, onMessages);
    return () => {
      window.removeEventListener(SW_BRIDGE_USER_MESSAGES_EVENT, onMessages);
      if (timer) clearTimeout(timer);
    };
  }, []);

  if (!text) return null;

  return (
    <div className="part-drawing-toast sw-bridge-user-toast" role="status">
      {text}
    </div>
  );
}
