import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getElectronApi, isElectron } from "./electronApi";
import { fileToDataUrl } from "./clipboardImage";

type VectorItem = {
  fileName: string;
  dim: number;
  createdAt: number;
};

function getImageVectorApiBase(): string {
  const chat = import.meta.env.VITE_CHAT_API_URL?.trim() ?? "";
  if (chat) {
    return chat.replace(/\/api\/chat$/i, "");
  }
  return "";
}

function dataUrlToBase64(dataUrl: string): string {
  const idx = dataUrl.indexOf(",");
  return idx >= 0 ? dataUrl.slice(idx + 1) : dataUrl;
}

export default function ImageVectorPage() {
  const apiBase = useMemo(() => getImageVectorApiBase(), []);
  const [items, setItems] = useState<VectorItem[]>([]);
  const [status, setStatus] = useState("就绪");
  const [busy, setBusy] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const refreshList = useCallback(async () => {
    if (!apiBase) {
      setStatus("未配置 VITE_CHAT_API_URL，无法访问向量库 API");
      return;
    }
    try {
      const res = await fetch(`${apiBase}/api/image-vector`);
      const data = (await res.json()) as { items?: VectorItem[]; ok?: boolean };
      if (!res.ok) {
        throw new Error(JSON.stringify(data));
      }
      setItems(Array.isArray(data.items) ? data.items : []);
      setStatus(`共 ${Array.isArray(data.items) ? data.items.length : 0} 条`);
    } catch (e) {
      setStatus(`加载失败：${e instanceof Error ? e.message : String(e)}`);
    }
  }, [apiBase]);

  useEffect(() => {
    void refreshList();
  }, [refreshList]);

  const ingestFiles = useCallback(
    async (files: { fileName: string; imageBase64: string }[]) => {
      if (!apiBase || !files.length) return;
      setBusy(true);
      let ok = 0;
      const errors: string[] = [];
      for (const f of files) {
        try {
          const res = await fetch(`${apiBase}/api/image-vector/ingest`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ fileName: f.fileName, imageBase64: f.imageBase64 }),
          });
          const data = (await res.json()) as { ok?: boolean; error?: string };
          if (!res.ok || !data.ok) {
            throw new Error(data.error || `HTTP ${res.status}`);
          }
          ok += 1;
        } catch (e) {
          errors.push(`${f.fileName}: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
      await refreshList();
      setBusy(false);
      if (errors.length) {
        setStatus(`成功 ${ok}，失败 ${errors.length}：${errors.slice(0, 3).join("；")}`);
      } else {
        setStatus(`已入库 ${ok} 张（仅存文件名，不含绝对路径）`);
      }
    },
    [apiBase, refreshList],
  );

  const pickImagesViaDialog = useCallback(async () => {
    const electronApi = getElectronApi();
    if (isElectron() && electronApi?.openFiles) {
      const paths = await electronApi.openFiles({
        title: "选择图片（CLIP 向量化）",
        filters: [
          { name: "图片", extensions: ["png", "jpg", "jpeg", "webp", "bmp", "gif"] },
        ],
      });
      if (!paths.length) return;
      setBusy(true);
      setStatus("读取图片并计算 CLIP 向量…");
      let ok = 0;
      const errors: string[] = [];
      for (const abs of paths) {
        const fileName = abs.replace(/^.*[/\\]/, "");
        try {
          const res = await fetch(`${apiBase}/api/image-vector/ingest`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ fileName, imagePath: abs }),
          });
          const data = (await res.json()) as { ok?: boolean; error?: string };
          if (!res.ok || !data.ok) {
            throw new Error(data.error || `HTTP ${res.status}`);
          }
          ok += 1;
        } catch (e) {
          errors.push(`${fileName}: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
      await refreshList();
      setBusy(false);
      if (errors.length) {
        setStatus(`成功 ${ok}，失败 ${errors.length}：${errors.slice(0, 3).join("；")}`);
      } else {
        setStatus(`已入库 ${ok} 张（仅存文件名，不含绝对路径）`);
      }
      return;
    }
    fileInputRef.current?.click();
  }, [apiBase, refreshList]);

  const onFileInputChange = useCallback(
    async (ev: React.ChangeEvent<HTMLInputElement>) => {
      const list = ev.target.files;
      if (!list?.length) return;
      setBusy(true);
      setStatus("计算 CLIP 向量…");
      const batch: { fileName: string; imageBase64: string }[] = [];
      for (const file of Array.from(list)) {
        const dataUrl = await fileToDataUrl(file);
        batch.push({ fileName: file.name, imageBase64: dataUrlToBase64(dataUrl) });
      }
      ev.target.value = "";
      await ingestFiles(batch);
    },
    [ingestFiles],
  );

  const deleteItem = useCallback(
    async (fileName: string) => {
      if (!apiBase) return;
      if (!window.confirm(`从向量库删除「${fileName}」？`)) return;
      setBusy(true);
      try {
        const res = await fetch(
          `${apiBase}/api/image-vector/${encodeURIComponent(fileName)}`,
          { method: "DELETE" },
        );
        const data = (await res.json()) as { ok?: boolean; error?: string };
        if (!res.ok || !data.ok) {
          throw new Error(data.error || `HTTP ${res.status}`);
        }
        await refreshList();
        setStatus(`已删除 ${fileName}`);
      } catch (e) {
        setStatus(`删除失败：${e instanceof Error ? e.message : String(e)}`);
      } finally {
        setBusy(false);
      }
    },
    [apiBase, refreshList],
  );

  return (
    <div className="workflow-page" style={{ padding: 16 }}>
      <h2 style={{ marginTop: 0 }}>图片向量库（CLIP）</h2>
      <p className="toolbar-muted">
        弹窗选择图片，经 CLIP（ViT-B/32）生成向量，与<strong>文件名</strong>（非绝对路径）一并写入本地向量库。
        首次使用需本机 Python：`pip install -r my_python/requirements-clip.txt`（open-clip + torch）。
      </p>
      <div className="workflow-toolbar" style={{ marginBottom: 12 }}>
        <button type="button" disabled={busy || !apiBase} onClick={() => void pickImagesViaDialog()}>
          {busy ? "处理中…" : "弹窗选择图片并入库"}
        </button>
        <button type="button" disabled={busy || !apiBase} onClick={() => void refreshList()}>
          刷新列表
        </button>
        <span className="toolbar-muted">{status}</span>
      </div>
      <input
        ref={fileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/bmp,image/gif"
        multiple
        hidden
        onChange={(e) => void onFileInputChange(e)}
      />
      {!apiBase ? (
        <p className="toolbar-muted">请在 .env.local 配置 VITE_CHAT_API_URL（指向 chat-proxy）。</p>
      ) : items.length === 0 ? (
        <p className="toolbar-muted">暂无记录。</p>
      ) : (
        <table className="part-drawn-table" style={{ width: "100%", maxWidth: 720 }}>
          <thead>
            <tr>
              <th>文件名</th>
              <th>向量维度</th>
              <th>入库时间</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {items.map((it) => (
              <tr key={it.fileName}>
                <td>{it.fileName}</td>
                <td>{it.dim}</td>
                <td>{new Date(it.createdAt).toLocaleString("zh-CN")}</td>
                <td>
                  <button type="button" disabled={busy} onClick={() => void deleteItem(it.fileName)}>
                    删除
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
