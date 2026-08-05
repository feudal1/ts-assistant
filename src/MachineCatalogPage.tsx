import { useCallback, useEffect, useMemo, useState } from "react";
import { getElectronApi, isElectron } from "./electronApi";
import { getChatProxyOrigin } from "./chatProxyUrl";
import { getAssemblyBomItemThumbnailUrl } from "./assemblyBomApi";
import type {
  PartBomMachineCatalogAggregateRow,
  PartBomMachineCatalogSource,
} from "./bomWorkflowTypes";
import { pathLeafName } from "./orderFolderUtils";

const MACHINE_THUMB_SIZE = 52;

function MachineThumbnail({
  machineName,
  onPreview,
}: {
  machineName: string;
  onPreview?: (url: string, title: string) => void;
}) {
  const [src, setSrc] = useState("");
  useEffect(() => {
    setSrc(getAssemblyBomItemThumbnailUrl(machineName));
  }, [machineName]);
  if (!src) {
    return <span aria-hidden style={{ color: "#bbb" }}>—</span>;
  }
  return (
    <button
      type="button"
      className="btn-link"
      title="点击查看大图"
      onClick={(e) => {
        e.stopPropagation();
        onPreview?.(src, machineName);
      }}
      style={{
        padding: 0,
        border: "none",
        background: "transparent",
        cursor: "zoom-in",
        lineHeight: 0,
      }}
    >
      <img
        src={src}
        alt={`${machineName} 缩略图`}
        loading="lazy"
        onError={() => setSrc("")}
        style={{
          width: MACHINE_THUMB_SIZE,
          height: MACHINE_THUMB_SIZE,
          objectFit: "contain",
          background: "#f4f4f4",
          border: "1px solid #e0e0e0",
          borderRadius: 3,
        }}
      />
    </button>
  );
}

function assemblyFileName(path: string): string {
  return pathLeafName(path) || "—";
}

/** 订单名通常以「月.日」开头；按日期段比较，避免字符串排序把 8.17 排到 8.9 前面。 */
function orderDateParts(orderName: string): [number, number] | null {
  const match = String(orderName ?? "")
    .trim()
    .match(/^(\d{1,2})[.月](\d{1,2})(?=\D|$)/);
  if (!match) return null;
  const month = Number(match[1]);
  const day = Number(match[2]);
  return month >= 1 && month <= 12 && day >= 1 && day <= 31 ? [month, day] : null;
}

function compareOrderNames(a: string, b: string): number {
  const aDate = orderDateParts(a);
  const bDate = orderDateParts(b);
  if (aDate && bDate) {
    return aDate[0] - bDate[0] || aDate[1] - bDate[1];
  }
  return String(a).localeCompare(String(b), "zh-CN");
}

async function aggregateMachineCatalogApi(keyword: string): Promise<{
  success: boolean;
  message: string;
  incompleteExportCount: number;
  rows: PartBomMachineCatalogAggregateRow[];
}> {
  const api = getElectronApi();
  if (api?.aggregateIncompleteMachineCatalog) {
    const res = await api.aggregateIncompleteMachineCatalog({
      machineNameKeyword: keyword || undefined,
    });
    return {
      success: res.success !== false,
      message: res.message || "",
      incompleteExportCount: res.incompleteExportCount ?? 0,
      rows: res.rows ?? [],
    };
  }
  try {
    const u = new URL(`${getChatProxyOrigin()}/api/part-bom-machine-catalog-aggregate`);
    if (keyword) u.searchParams.set("machineNameKeyword", keyword);
    const res = await fetch(u.toString());
    const data = (await res.json()) as {
      success?: boolean;
      message?: string;
      incompleteExportCount?: number;
      rows?: PartBomMachineCatalogAggregateRow[];
    };
    return {
      success: data.success !== false,
      message: data.message || "",
      incompleteExportCount: data.incompleteExportCount ?? 0,
      rows: data.rows ?? [],
    };
  } catch (e) {
    return {
      success: false,
      message: e instanceof Error ? e.message : String(e),
      incompleteExportCount: 0,
      rows: [],
    };
  }
}

/** 流程大厅 · 整机目录 BOM：未完成表目录页整机汇总（布局对齐备料汇总） */
export default function MachineCatalogPage() {
  const [rows, setRows] = useState<PartBomMachineCatalogAggregateRow[]>([]);
  const [hint, setHint] = useState("");
  const [loading, setLoading] = useState(false);
  const [keyword, setKeyword] = useState("");
  const [incompleteExportCount, setIncompleteExportCount] = useState(0);
  const [thumbPreview, setThumbPreview] = useState<{ url: string; title: string } | null>(
    null,
  );
  const [toast, setToast] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(null), 2600);
  }, []);

  const hydrate = useCallback(
    async (kw = keyword) => {
      setLoading(true);
      try {
        const res = await aggregateMachineCatalogApi(kw.trim());
        setRows(res.rows);
        setIncompleteExportCount(res.incompleteExportCount);
        setHint(res.message || "");
        if (!res.success) showToast(res.message || "整机目录汇总失败");
      } finally {
        setLoading(false);
      }
    },
    [keyword, showToast],
  );

  useEffect(() => {
    void hydrate();
  }, [hydrate]);

  /** 展平为「订单 × 整机 × 来源」行，让同一订单的整机目录连续显示 */
  const flatRows = useMemo(() => {
    const out: Array<{
      machineName: string;
      source: PartBomMachineCatalogSource;
    }> = [];
    for (const row of rows) {
      for (const source of row.sources) {
        out.push({ machineName: row.machineName, source });
      }
    }
    return out.sort((a, b) => {
      const aOrder = String(a.source.orderFolder || a.source.orderFolderName || "").trim();
      const bOrder = String(b.source.orderFolder || b.source.orderFolderName || "").trim();
      const aOrderName = String(a.source.orderFolderName || "").trim();
      const bOrderName = String(b.source.orderFolderName || "").trim();
      return (
        (aOrder ? 0 : 1) - (bOrder ? 0 : 1) ||
        compareOrderNames(aOrderName, bOrderName) ||
        aOrder.localeCompare(bOrder, "zh-CN") ||
        a.machineName.localeCompare(b.machineName, "zh-CN") ||
        String(a.source.assemblyDisplayName || "").localeCompare(
          String(b.source.assemblyDisplayName || ""),
          "zh-CN",
        )
      );
    });
  }, [rows]);

  const alreadyDetached = useMemo(() => {
    try {
      return new URLSearchParams(window.location.search).get("detached") === "1";
    } catch {
      return false;
    }
  }, []);

  const openAsDetachedPopup = useCallback(() => {
    const api = getElectronApi();
    if (api?.openDetachedWindow) {
      void api.openDetachedWindow("workflowHall", {
        mode: "popup",
        hallTab: "catalog",
      });
      return;
    }
    try {
      const url = new URL(window.location.href);
      url.searchParams.set("initialTab", "workflowHall");
      url.searchParams.set("hallTab", "catalog");
      url.searchParams.set("detached", "1");
      url.searchParams.set("windowMode", "popup");
      window.open(url.toString(), "_blank", "noopener,noreferrer");
    } catch {
      showToast("无法打开独立页面");
    }
  }, [showToast]);

  const openOrderPartBom = useCallback(
    (source: PartBomMachineCatalogSource) => {
      const excelPath = String(source.excelPath ?? "").trim();
      if (!excelPath) {
        showToast("该来源缺少零件 BOM 路径");
        return;
      }
      const orderFolderName =
        String(source.orderFolderName ?? "").trim() ||
        assemblyFileName(source.assemblyPath);
      const assemblyPath = String(source.assemblyPath ?? "").trim();
      const api = getElectronApi();
      if (api?.openDetachedWindow) {
        void api.openDetachedWindow("workflowHall", {
          mode: "popup",
          hallTab: "partBom",
          excelPath,
          assemblyPath: assemblyPath || undefined,
          orderFolderName,
        });
        return;
      }
      try {
        const url = new URL(window.location.href);
        url.searchParams.set("initialTab", "workflowHall");
        url.searchParams.set("hallTab", "partBom");
        url.searchParams.set("excelPath", excelPath);
        if (assemblyPath) url.searchParams.set("assemblyPath", assemblyPath);
        if (orderFolderName) {
          url.searchParams.set("orderFolderName", orderFolderName);
        }
        url.searchParams.set("detached", "1");
        url.searchParams.set("windowMode", "popup");
        window.open(url.toString(), "_blank", "noopener,noreferrer");
      } catch {
        showToast("无法打开零件 BOM 页面");
      }
    },
    [showToast],
  );

  return (
    <div className="material-prep-embedded">
      <div className="toolbar-muted material-prep-hint">{hint}</div>

      <div className="material-prep-toolbar">
        <span className="toolbar-muted">
          未完成表 {incompleteExportCount} 张 · 整机 {rows.length} 种 · 来源{" "}
          {flatRows.length} 行
        </span>
        <input
          className="workflow-input"
          style={{ minWidth: 200, flex: "0 1 280px" }}
          placeholder="按整机名称过滤…"
          value={keyword}
          onChange={(e) => setKeyword(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") void hydrate(keyword);
          }}
        />
        <button
          type="button"
          className="btn-secondary"
          disabled={loading}
          onClick={() => void hydrate(keyword)}
        >
          {loading ? "查询中…" : "查询"}
        </button>
        {!alreadyDetached ? (
          <button
            type="button"
            className="btn-secondary"
            title={
              isElectron()
                ? "在独立弹窗中打开整机目录 BOM"
                : "在新浏览器标签中打开整机目录 BOM"
            }
            onClick={openAsDetachedPopup}
          >
            {isElectron() ? "独立弹窗" : "新标签打开"}
          </button>
        ) : null}
      </div>

      {flatRows.length === 0 ? (
        <div className="empty-hint" style={{ padding: 24 }}>
          {loading
            ? "正在汇总未完成表的整机目录…"
            : "没有可汇总的整机。多数未完成表未按整机分段（零件行无整机名）；有目录页的表可在零件 BOM 里点「从 Excel 刷新」。"}
        </div>
      ) : (
        <div className="workflow-table-wrap material-prep-table-wrap">
          <table className="workflow-table material-prep-table">
            <thead>
              <tr>
                <th style={{ width: 64 }}>缩略图</th>
                <th>整机名称</th>
                <th>套数</th>
                <th>订单/项目</th>
                <th>装配体</th>
                <th style={{ width: 88 }}>零件 BOM</th>
              </tr>
            </thead>
            <tbody>
              {flatRows.map(({ machineName, source: s }, idx) => {
                const previous = idx > 0 ? flatRows[idx - 1] : null;
                const orderKey = String(s.orderFolder || s.orderFolderName || "").trim();
                const previousOrderKey = previous
                  ? String(
                      previous.source.orderFolder || previous.source.orderFolderName || "",
                    ).trim()
                  : null;
                const showName =
                  !previous ||
                  previous.machineName !== machineName ||
                  previousOrderKey !== orderKey;
                return (
                  <tr key={`${machineName}-${s.exportId}-${idx}`}>
                    <td>
                      {showName ? (
                        <MachineThumbnail
                          machineName={machineName}
                          onPreview={(url, title) =>
                            setThumbPreview({ url, title })
                          }
                        />
                      ) : (
                        <span aria-hidden style={{ color: "#ddd" }}>
                          ·
                        </span>
                      )}
                    </td>
                    <td style={showName ? undefined : { color: "#94a3b8" }}>
                      {showName ? machineName : ""}
                    </td>
                    <td style={{ fontWeight: 600 }}>{s.quantity}</td>
                    <td title={s.orderFolder ?? undefined}>
                      {s.orderFolderName || "—"}
                    </td>
                    <td title={s.assemblyPath}>
                      {s.assemblyDisplayName || assemblyFileName(s.assemblyPath)}
                    </td>
                    <td>
                      <button
                        type="button"
                        className="btn-secondary material-prep-open-bom-btn"
                        title={
                          isElectron()
                            ? "在独立弹窗中打开该订单零件 BOM"
                            : "在新标签页打开该订单零件 BOM"
                        }
                        disabled={!String(s.excelPath ?? "").trim()}
                        onClick={() => openOrderPartBom(s)}
                      >
                        打开
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {toast ? <div className="toast-banner">{toast}</div> : null}

      {thumbPreview ? (
        <div
          className="graph-image-modal"
          onClick={() => setThumbPreview(null)}
          role="dialog"
          aria-modal="true"
          aria-label="缩略图大图"
        >
          <div
            className="graph-image-modal-inner"
            onClick={(event) => event.stopPropagation()}
          >
            <button
              type="button"
              className="graph-image-close"
              onClick={() => setThumbPreview(null)}
            >
              关闭
            </button>
            <img src={thumbPreview.url} alt={thumbPreview.title} />
            <div className="toolbar-muted">{thumbPreview.title}</div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
