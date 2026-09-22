import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { persistMediumShortLabel, readAppCache, writeAppCache } from "./appLocalCache";
import { onDocChanged } from "./docBus";
import { mergeWriteIdList, setListBaseline } from "./sharedListWrite";

type Order = {
  id: string;
  title: string;
  body: string;
  createdAt: number;
  updatedAt: number;
};

const ORDERS_STORAGE_KEY = "order_page_orders_v1";

function newId(): string {
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function parseOrdersRaw(raw: string | null): Order[] {
  if (!raw) {
    return [];
  }
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed.filter((item): item is Order => {
      if (!item || typeof item !== "object") {
        return false;
      }
      const o = item as Partial<Order>;
      return (
        typeof o.id === "string" &&
        typeof o.title === "string" &&
        typeof o.body === "string" &&
        typeof o.createdAt === "number" &&
        typeof o.updatedAt === "number"
      );
    });
  } catch {
    return [];
  }
}

async function loadOrders(): Promise<Order[]> {
  const raw = await readAppCache(ORDERS_STORAGE_KEY);
  return parseOrdersRaw(raw);
}

export default function OrderPage() {
  const [orders, setOrders] = useState<Order[]>([]);
  const [cacheHydrated, setCacheHydrated] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);

  const activeOrder = useMemo(
    () => orders.find((o) => o.id === activeId) ?? null,
    [orders, activeId],
  );

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const list = await loadOrders();
      if (cancelled) {
        return;
      }
      setOrders(list);
      setCacheHydrated(true);
      setListBaseline(ORDERS_STORAGE_KEY, list);
      if (list.length > 0) {
        setActiveId((prev) => (prev && list.some((o) => o.id === prev) ? prev : list[0].id));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const skipOrderSave = useRef(false);

  useEffect(() => {
    return onDocChanged((id) => {
      if (id !== ORDERS_STORAGE_KEY) return;
      void readAppCache(ORDERS_STORAGE_KEY).then((raw) => {
        const list = parseOrdersRaw(raw);
        setListBaseline(ORDERS_STORAGE_KEY, list);
        skipOrderSave.current = true;
        setOrders(list);
      });
    });
  }, []);

  useEffect(() => {
    if (!cacheHydrated) {
      return;
    }
    if (skipOrderSave.current) {
      skipOrderSave.current = false;
      return;
    }
    void mergeWriteIdList({
      docId: ORDERS_STORAGE_KEY,
      local: orders,
      read: async () => parseOrdersRaw(await readAppCache(ORDERS_STORAGE_KEY)),
      write: async (merged) => {
        await writeAppCache(ORDERS_STORAGE_KEY, JSON.stringify(merged));
      },
    }).then((merged) => {
      if (JSON.stringify(merged) !== JSON.stringify(orders)) {
        skipOrderSave.current = true;
        setOrders(merged);
      }
    });
  }, [orders, cacheHydrated]);

  useEffect(() => {
    if (!activeId) {
      return;
    }
    if (!orders.some((o) => o.id === activeId)) {
      setActiveId(orders[0]?.id ?? null);
    }
  }, [orders, activeId]);

  const createOrder = useCallback(() => {
    const now = Date.now();
    const order: Order = {
      id: newId(),
      title: `新订单 ${new Date(now).toLocaleString()}`,
      body: "",
      createdAt: now,
      updatedAt: now,
    };
    setOrders((prev) => [order, ...prev]);
    setActiveId(order.id);
  }, []);

  const updateActiveTitle = useCallback(
    (title: string) => {
      if (!activeId) {
        return;
      }
      const t = Date.now();
      setOrders((prev) =>
        prev.map((o) => (o.id === activeId ? { ...o, title, updatedAt: t } : o)),
      );
    },
    [activeId],
  );

  const updateActiveBody = useCallback(
    (body: string) => {
      if (!activeId) {
        return;
      }
      const t = Date.now();
      setOrders((prev) =>
        prev.map((o) => (o.id === activeId ? { ...o, body, updatedAt: t } : o)),
      );
    },
    [activeId],
  );

  const deleteOrder = useCallback((id: string) => {
    setOrders((prev) => prev.filter((o) => o.id !== id));
  }, []);

  return (
    <div className="order-shell">
      <aside className="order-sidebar">
        <h2 className="order-sidebar-title">订单管理</h2>
        <p className="toolbar-muted">数据保存至 {persistMediumShortLabel()}</p>
        <button type="button" className="primary order-new-btn" onClick={createOrder}>
          新建订单
        </button>
        {orders.length === 0 ? (
          <p className="toolbar-muted">暂无订单，点击「新建订单」开始。</p>
        ) : (
          <ul className="order-list" role="list">
            {orders.map((o) => (
              <li key={o.id} className="order-list-item">
                <button
                  type="button"
                  className={
                    o.id === activeId ? "order-list-button order-list-button--active" : "order-list-button"
                  }
                  onClick={() => setActiveId(o.id)}
                >
                  <span className="order-list-button-title">{o.title || "（无标题）"}</span>
                  <span className="order-list-button-meta">
                    {new Date(o.updatedAt).toLocaleString()}
                  </span>
                </button>
                <button
                  type="button"
                  className="order-delete-btn"
                  title="删除订单"
                  onClick={() => {
                    if (window.confirm("确定删除该订单？")) {
                      deleteOrder(o.id);
                    }
                  }}
                >
                  删
                </button>
              </li>
            ))}
          </ul>
        )}
      </aside>

      <section className="order-editor" aria-label="订单内容">
        {!activeOrder ? (
          <div className="order-editor-empty">
            <p>请从左侧选择订单，或点击「新建订单」。</p>
          </div>
        ) : (
          <>
            <div className="order-editor-head">
              <label className="order-title-label" htmlFor="order-title-input">
                订单标题
              </label>
              <input
                id="order-title-input"
                type="text"
                className="order-title-input"
                value={activeOrder.title}
                onChange={(e) => updateActiveTitle(e.target.value)}
                placeholder="订单标题"
              />
            </div>
            <label className="order-body-label" htmlFor="order-body-textarea">
              订单内容
            </label>
            <textarea
              id="order-body-textarea"
              className="order-body-textarea"
              value={activeOrder.body}
              onChange={(e) => updateActiveBody(e.target.value)}
              placeholder="在此输入或粘贴订单说明、规格、备注等…"
              spellCheck={false}
            />
          </>
        )}
      </section>
    </div>
  );
}
