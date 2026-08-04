import { useCallback, useEffect, useMemo, useState, Fragment } from "react";
import { getElectronApi, isElectron } from "./electronApi";
import { getChatProxyOrigin } from "./chatProxyUrl";
import { getAssemblyBomItemThumbnailUrl } from "./assemblyBomApi";
import {
  compareSpecDimension,
  productionCategoryRank,
  type PartBomMaterialAggregateRow,
  type PartBomMaterialSource,
} from "./bomWorkflowTypes";
import { pathLeafName } from "./orderFolderUtils";

const MATERIAL_THUMB_SIZE = 52;

/** 备料汇总：按零件名经 chat-proxy 拉缩略图（出图尺寸库 / part_thumbnails） */
function MaterialPartThumbnail({
  partName,
  onPreview,
}: {
  partName: string;
  onPreview?: (url: string, title: string) => void;
}) {
  const [src, setSrc] = useState("");
  useEffect(() => {
    setSrc(getAssemblyBomItemThumbnailUrl(partName));
  }, [partName]);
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
        onPreview?.(src, partName);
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
        alt={`${partName} 缩略图`}
        loading="lazy"
        onError={() => setSrc("")}
        style={{
          width: MATERIAL_THUMB_SIZE,
          height: MATERIAL_THUMB_SIZE,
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

async function aggregateMaterialApi(keyword: string): Promise<{
  success: boolean;
  message: string;
  incompleteExportCount: number;
  rows: PartBomMaterialAggregateRow[];
}> {
  const api = getElectronApi();
  if (api?.aggregateIncompletePartBom) {
    const res = await api.aggregateIncompletePartBom({
      partNameKeyword: keyword || undefined,
    });
    return {
      success: res.success !== false,
      message: res.message || "",
      incompleteExportCount: res.incompleteExportCount ?? 0,
      rows: res.rows ?? [],
    };
  }
  try {
    const u = new URL(`${getChatProxyOrigin()}/api/part-bom-material-aggregate`);
    if (keyword) u.searchParams.set("partNameKeyword", keyword);
    const res = await fetch(u.toString());
    const data = (await res.json()) as {
      success?: boolean;
      message?: string;
      incompleteExportCount?: number;
      rows?: PartBomMaterialAggregateRow[];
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

export default function MaterialPrepPage() {
  const [materialRows, setMaterialRows] = useState<PartBomMaterialAggregateRow[]>([]);
  const [materialHint, setMaterialHint] = useState("");
  const [materialLoading, setMaterialLoading] = useState(false);
  const [materialKeyword, setMaterialKeyword] = useState("");
  /** 空字符串 = 全部类别 */
  const [materialCategory, setMaterialCategory] = useState("");
  const [expandedPartKey, setExpandedPartKey] = useState<string | null>(null);
  const [incompleteExportCount, setIncompleteExportCount] = useState(0);
  const [thumbPreview, setThumbPreview] = useState<{ url: string; title: string } | null>(
    null,
  );
  const [toast, setToast] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(null), 2600);
  }, []);

  const hydrateMaterial = useCallback(
    async (keyword = materialKeyword) => {
      setMaterialLoading(true);
      try {
        const res = await aggregateMaterialApi(keyword.trim());
        setMaterialRows(res.rows);
        setIncompleteExportCount(res.incompleteExportCount);
        setMaterialHint(res.message || "");
        if (!res.success) showToast(res.message || "备料汇总失败");
      } finally {
        setMaterialLoading(false);
      }
    },
    [materialKeyword, showToast],
  );

  useEffect(() => {
    void hydrateMaterial();
  }, [hydrateMaterial]);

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
        hallTab: "material",
      });
      return;
    }
    try {
      const url = new URL(window.location.href);
      url.searchParams.set("initialTab", "workflowHall");
      url.searchParams.set("hallTab", "material");
      // 无主导航的附属页，只显示备料汇总
      url.searchParams.set("detached", "1");
      url.searchParams.set("windowMode", "popup");
      window.open(url.toString(), "_blank", "noopener,noreferrer");
    } catch {
      showToast("无法打开独立页面");
    }
  }, [showToast]);

  const openOrderPartBom = useCallback(
    (source: PartBomMaterialSource) => {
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

  const materialCategoryOptions = useMemo(() => {
    const set = new Set<string>();
    for (const row of materialRows) {
      const c = (row.categoryGroup ?? "").trim();
      if (c) set.add(c);
    }
    return [...set].sort(
      (a, b) =>
        productionCategoryRank(a) - productionCategoryRank(b) ||
        a.localeCompare(b, "zh-CN"),
    );
  }, [materialRows]);

  useEffect(() => {
    if (
      materialCategory &&
      !materialCategoryOptions.includes(materialCategory)
    ) {
      setMaterialCategory("");
    }
  }, [materialCategory, materialCategoryOptions]);

  const filteredMaterialRows = useMemo(() => {
    const cat = materialCategory.trim();
    const rows = cat
      ? materialRows.filter((row) => (row.categoryGroup ?? "").trim() === cat)
      : materialRows;
    return [...rows].sort(
      (a, b) =>
        productionCategoryRank(a.categoryGroup) -
          productionCategoryRank(b.categoryGroup) ||
        compareSpecDimension(a.dimension, b.dimension) ||
        a.partName.localeCompare(b.partName, "zh-CN"),
    );
  }, [materialRows, materialCategory]);

  return (
    <div className="material-prep-embedded">
      <div className="toolbar-muted material-prep-hint">{materialHint}</div>

      <div className="material-prep-toolbar">
        <span className="toolbar-muted">
          未完成表 {incompleteExportCount} 张 · 零件{" "}
          {materialCategory
            ? `${filteredMaterialRows.length}/${materialRows.length}`
            : materialRows.length}{" "}
          种
        </span>
        <select
          className="workflow-input"
          style={{ minWidth: 120 }}
          value={materialCategory}
          onChange={(e) => {
            setMaterialCategory(e.target.value);
            setExpandedPartKey(null);
          }}
          aria-label="按类别筛选"
        >
          <option value="">全部类别</option>
          {materialCategoryOptions.map((cat) => (
            <option key={cat} value={cat}>
              {cat}
            </option>
          ))}
        </select>
        <input
          className="workflow-input"
          style={{ minWidth: 200, flex: "0 1 280px" }}
          placeholder="按零件号过滤…"
          value={materialKeyword}
          onChange={(e) => setMaterialKeyword(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") void hydrateMaterial(materialKeyword);
          }}
        />
        <button
          type="button"
          className="btn-secondary"
          disabled={materialLoading}
          onClick={() => void hydrateMaterial(materialKeyword)}
        >
          {materialLoading ? "查询中…" : "查询"}
        </button>
        {!alreadyDetached ? (
          <button
            type="button"
            className="btn-secondary"
            title={
              isElectron()
                ? "在独立弹窗中打开备料汇总（流程大厅）"
                : "在新浏览器标签中打开备料汇总"
            }
            onClick={openAsDetachedPopup}
          >
            {isElectron() ? "独立弹窗" : "新标签打开"}
          </button>
        ) : null}
      </div>

      {materialRows.length === 0 ? (
        <div className="empty-hint" style={{ padding: 24 }}>
          {materialLoading
            ? "正在汇总未完成表的零件需求…"
            : "没有可汇总的零件。请先在「零件 BOM 表」确认有未完成表，且已有明细。"}
        </div>
      ) : filteredMaterialRows.length === 0 ? (
        <div className="empty-hint" style={{ padding: 24 }}>
          当前类别「{materialCategory}」下没有零件，可切换为「全部类别」或其他类别。
        </div>
      ) : (
        <div className="workflow-table-wrap material-prep-table-wrap">
          <table className="workflow-table material-prep-table">
            <thead>
              <tr>
                <th style={{ width: 64 }}>缩略图</th>
                <th>零件号</th>
                <th>类别</th>
                <th>总需求</th>
                <th>规格尺寸</th>
                <th>整机来源</th>
              </tr>
            </thead>
            <tbody>
              {filteredMaterialRows.map((row) => {
                const key = `${row.partName}\0${row.categoryGroup}`;
                const open = expandedPartKey === key;
                return (
                  <Fragment key={key}>
                    <tr>
                      <td>
                        <MaterialPartThumbnail
                          partName={row.partName}
                          onPreview={(url, title) => setThumbPreview({ url, title })}
                        />
                      </td>
                      <td>{row.partName}</td>
                      <td>{row.categoryGroup || "—"}</td>
                      <td style={{ fontWeight: 600 }}>{row.totalQuantity}</td>
                      <td>{row.dimension || "—"}</td>
                      <td>
                        <button
                          type="button"
                          className="btn-secondary"
                          onClick={() => setExpandedPartKey(open ? null : key)}
                        >
                          {open ? "收起" : `查看来源（${row.sources.length}）`}
                        </button>
                      </td>
                    </tr>
                    {open ? (
                      <tr className="material-prep-source-row">
                        <td colSpan={6}>
                          <table className="workflow-table material-prep-source-table">
                            <thead>
                              <tr>
                                <th>订单/项目</th>
                                <th>装配体</th>
                                <th>整机</th>
                                <th>数量</th>
                                <th style={{ width: 88 }}>零件 BOM</th>
                              </tr>
                            </thead>
                            <tbody>
                              {row.sources.map((s, idx) => (
                                <tr key={`${s.exportId}-${s.sectionName}-${idx}`}>
                                  <td title={s.orderFolder ?? undefined}>
                                    {s.orderFolderName || "—"}
                                  </td>
                                  <td title={s.assemblyPath}>
                                    {s.assemblyDisplayName ||
                                      assemblyFileName(s.assemblyPath)}
                                  </td>
                                  <td>{s.sectionName || "全部"}</td>
                                  <td>{s.quantity}</td>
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
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        openOrderPartBom(s);
                                      }}
                                    >
                                      打开
                                    </button>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </td>
                      </tr>
                    ) : null}
                  </Fragment>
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
