import { useCallback, useEffect, useState } from "react";
import { getElectronApi } from "./electronApi";

/**
 * 语音试听 = ptools/tts/gsv.py 每次合成落盘的音频（默认 E:/my_data/tts_audio）。
 * 一条记录 = <时间戳>_<角色>.wav + 同名 .json 元数据（文本/时长/模型）。
 * 音频目录在仓库外（E:\my_data），天然不进 git。
 */

const AUDIO_DIR = "C:/code/my_data/tts_audio";

type TtsAudioApi = {
  readdir: (
    dirPath: string,
    options?: { extension?: string; withFileTypes?: boolean },
  ) => Promise<{
    success: boolean;
    message: string;
    names: string[];
    entries?: Array<{ name: string; isDirectory: boolean }>;
  }>;
  readTextFile: (filePath: string) => Promise<string>;
  readBinaryFile: (filePath: string) => Promise<string>;
  deleteFiles: (filePaths: string[]) => Promise<{ success: boolean; message: string }>;
};

type TtsMeta = {
  text?: string;
  preset?: string;
  duration_s?: number;
  gpt_model?: string;
  sovits_model?: string;
  ts?: string;
};

type Item = { name: string; meta: TtsMeta | null };

function getTtsApi(): TtsAudioApi | undefined {
  return getElectronApi() as unknown as TtsAudioApi | undefined;
}

function formatDuration(meta: TtsMeta | null): string {
  const s = meta?.duration_s;
  if (typeof s !== "number" || !Number.isFinite(s) || s <= 0) return "";
  return `${s.toFixed(1)}s`;
}

function shortModelName(name?: string): string {
  if (!name || name === "pretrained") return "底模";
  return name.replace(/\.(ckpt|pth)$/i, "");
}

export default function TtsAudioPage() {
  const [items, setItems] = useState<Item[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [noDesktop, setNoDesktop] = useState(false);
  const [src, setSrc] = useState<string | null>(null);
  const [current, setCurrent] = useState<string | null>(null);
  const [loadingPlay, setLoadingPlay] = useState<string | null>(null);

  const load = useCallback(async () => {
    const api = getTtsApi();
    if (!api?.readdir || !api?.readBinaryFile) {
      setNoDesktop(true);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      let res: Awaited<ReturnType<typeof api.readdir>>;
      try {
        res = await api.readdir(AUDIO_DIR);
      } catch (e) {
        // 目录还没建（尚未有过合成）时按空列表处理
        const msg = e instanceof Error ? e.message : String(e);
        if (/ENOENT/i.test(msg)) {
          setItems([]);
          return;
        }
        throw e;
      }
      if (!res.success) {
        setError(res.message || "读取音频目录失败");
        setItems([]);
        return;
      }
      const names = (res.names ?? [])
        .filter((n) => /\.(wav|mp3)$/i.test(n))
        .sort()
        .reverse();
      const list: Item[] = await Promise.all(
        names.map(async (name) => {
          let meta: TtsMeta | null = null;
          try {
            const raw = await api.readTextFile(`${AUDIO_DIR}/${name.replace(/\.(wav|mp3)$/i, ".json")}`);
            meta = JSON.parse(raw) as TtsMeta;
          } catch {
            /* 没有 sidecar 也能播放 */
          }
          return { name, meta };
        }),
      );
      setItems(list);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const play = useCallback(
    async (name: string) => {
      const api = getTtsApi();
      if (!api?.readBinaryFile) return;
      setLoadingPlay(name);
      setError(null);
      try {
        const b64 = await api.readBinaryFile(`${AUDIO_DIR}/${name}`);
        const mime = /\.mp3$/i.test(name) ? "audio/mpeg" : "audio/wav";
        setSrc(`data:${mime};base64,${b64}`);
        setCurrent(name);
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        setLoadingPlay(null);
      }
    },
    [],
  );

  const remove = useCallback(
    async (name: string) => {
      const api = getTtsApi();
      if (!api?.deleteFiles) return;
      if (!window.confirm(`删除 ${name} 及其元数据？`)) return;
      const json = `${AUDIO_DIR}/${name.replace(/\.(wav|mp3)$/i, ".json")}`;
      try {
        await api.deleteFiles([`${AUDIO_DIR}/${name}`, json]);
      } catch {
        /* 删不掉就仅从列表隐藏 */
      }
      setItems((prev) => prev.filter((it) => it.name !== name));
      if (current === name) {
        setSrc(null);
        setCurrent(null);
      }
    },
    [current],
  );

  if (noDesktop) {
    return (
      <div style={{ padding: 24 }}>
        <h2>语音试听</h2>
        <p style={{ color: "#b66" }}>该页面需要在桌面版工作助手中使用（需要 Electron 文件接口读取本地音频）。</p>
      </div>
    );
  }

  return (
    <div style={{ padding: "16px 20px", maxWidth: 920, margin: "0 auto" }}>
      <div style={{ display: "flex", alignItems: "baseline", gap: 12 }}>
        <h2 style={{ margin: 0 }}>语音试听</h2>
        <span style={{ color: "#888", fontSize: 13 }}>
          每次合成自动存档于 {AUDIO_DIR}（不入 git）
        </span>
        <span style={{ flex: 1 }} />
        <button type="button" onClick={() => void load()} disabled={loading}>
          {loading ? "读取中…" : "刷新"}
        </button>
      </div>

      {error ? (
        <p style={{ color: "#c44", whiteSpace: "pre-wrap" }}>{error}</p>
      ) : null}

      {src ? (
        <div
          style={{
            position: "sticky",
            top: 8,
            zIndex: 5,
            background: "#fff",
            border: "1px solid #ddd",
            borderRadius: 8,
            padding: "8px 12px",
            margin: "12px 0",
            boxShadow: "0 2px 8px rgba(0,0,0,0.08)",
          }}
        >
          <div style={{ fontSize: 12, color: "#666", marginBottom: 4 }}>正在播放：{current}</div>
          <audio src={src ?? undefined} controls autoPlay style={{ width: "100%" }} />
        </div>
      ) : null}

      {!loading && !error && items.length === 0 ? (
        <p style={{ color: "#888" }}>
          还没有合成记录。用 say.bat / gsv_lite 服务每说一次话，这里就会多一条（可试听、可删除）。
        </p>
      ) : null}

      <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
        {items.map((it) => {
          const m = it.meta;
          return (
            <li
              key={it.name}
              style={{
                border: "1px solid #e3e3e3",
                borderRadius: 8,
                padding: "10px 14px",
                marginBottom: 8,
                background: current === it.name ? "#f4f8ff" : "#fff",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
                    {m?.text || <span style={{ color: "#aaa" }}>（无文本记录）</span>}
                  </div>
                  <div style={{ fontSize: 12, color: "#888", marginTop: 4 }}>
                    {it.name}
                    {m?.ts ? ` · ${m.ts}` : ""}
                    {formatDuration(m) ? ` · ${formatDuration(m)}` : ""}
                    {` · ${m?.preset ?? "?"}`}
                    {` · GPT:${shortModelName(m?.gpt_model)} / SoVITS:${shortModelName(m?.sovits_model)}`}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void play(it.name)}
                  disabled={loadingPlay === it.name}
                >
                  {loadingPlay === it.name ? "载入…" : "▶ 播放"}
                </button>
                <button type="button" onClick={() => void remove(it.name)}>
                  删除
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
