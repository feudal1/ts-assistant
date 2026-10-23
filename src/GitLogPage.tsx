import { useCallback, useEffect, useMemo, useState } from "react";
import { getGitLogApiUrl } from "./chatProxyUrl";

/**
 * 「Git 记录」页：主仓库（code）+ 各子模块的提交记录 / 分支版本 / 时间。
 * 数据来自 chat-proxy 的 /api/git-log（只读，每仓库默认取 100 条）。
 */

const LIMIT = 100;
const AUTO_REFRESH_MS = 60_000;

type GitCommit = {
  hash: string;
  short: string;
  author: string;
  /** ISO 8601（含时区） */
  date: string;
  subject: string;
  /** git log %D，如 `HEAD -> master, origin/master, tag: v1.0` */
  refs: string;
};

type GitRepoInfo = {
  name: string;
  path: string;
  isMain: boolean;
  branch: string;
  upstream: string;
  ahead: number;
  behind: number;
  dirtyCount: number;
  version: string;
  commits: GitCommit[];
  error: string;
};

type GitLogData = {
  ok: boolean;
  generatedAt: string;
  repos: GitRepoInfo[];
  message?: string;
};

const ALL_REPOS = "__all__";

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function formatTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function relativeTime(iso: string): string {
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return "";
  const min = Math.floor((Date.now() - t) / 60_000);
  if (min < 1) return "刚刚";
  if (min < 60) return `${min} 分钟前`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} 小时前`;
  const d = Math.floor(h / 24);
  if (d < 30) return `${d} 天前`;
  const mo = Math.floor(d / 30);
  if (mo < 12) return `${mo} 个月前`;
  return `${Math.floor(mo / 12)} 年前`;
}

function dayKey(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "未知时间";
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

const WEEKDAYS = ["日", "一", "二", "三", "四", "五", "六"];

function dayLabel(key: string): string {
  const today = dayKey(new Date().toISOString());
  const yesterday = dayKey(new Date(Date.now() - 86_400_000).toISOString());
  if (key === today) return "今天";
  if (key === yesterday) return "昨天";
  const d = new Date(`${key}T00:00:00`);
  if (Number.isNaN(d.getTime())) return key;
  return `${key} 周${WEEKDAYS[d.getDay()]}`;
}

/** refs 串拆成小徽章：`HEAD -> master` 与 `tag: xxx` 高亮 */
function splitRefs(refs: string): { text: string; kind: "head" | "tag" | "other" }[] {
  if (!refs) return [];
  return refs
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((text) => {
      if (text.startsWith("HEAD")) return { text, kind: "head" as const };
      if (text.startsWith("tag:")) return { text: text.slice(4).trim() || text, kind: "tag" as const };
      return { text, kind: "other" as const };
    });
}

function RepoChip({ text, title }: { text: string; title?: string }) {
  return (
    <span
      title={title}
      style={{
        flexShrink: 0,
        fontSize: 11,
        padding: "1px 6px",
        borderRadius: 8,
        background: "#eef1f6",
        border: "1px solid #e5e6eb",
        color: "#4e5969",
      }}
    >
      {text}
    </span>
  );
}

function RefBadge({ text, kind }: { text: string; kind: "head" | "tag" | "other" }) {
  const style =
    kind === "head"
      ? { background: "#e8f3ff", borderColor: "#94bfff", color: "#1d5db8" }
      : kind === "tag"
        ? { background: "#fff7e8", borderColor: "#f3d19e", color: "#8f5f0f" }
        : { background: "#f2f3f5", borderColor: "#e5e6eb", color: "#4e5969" };
  return (
    <span
      style={{
        flexShrink: 0,
        fontSize: 11,
        fontFamily: "Consolas, ui-monospace, monospace",
        padding: "1px 6px",
        borderRadius: 8,
        border: `1px solid ${style.borderColor}`,
        background: style.background,
        color: style.color,
      }}
    >
      {kind === "tag" ? `🏷 ${text}` : text}
    </span>
  );
}

function statusDotBg(repo: GitRepoInfo): string {
  if (repo.error) return "#f56a6a";
  if (repo.dirtyCount > 0) return "#f7ba1e";
  if (repo.ahead > 0) return "#f7ba1e";
  if (repo.behind > 0) return "#f56a6a";
  return "#00b42a";
}

function repoDisplayName(repo: GitRepoInfo): string {
  return repo.isMain ? `${repo.name}（主仓库）` : repo.name;
}

export default function GitLogPage() {
  const [data, setData] = useState<GitLogData | null>(null);
  const [loading, setLoading] = useState(false);
  const [hint, setHint] = useState("");
  const [selected, setSelected] = useState<string>(ALL_REPOS);
  const [searchQuery, setSearchQuery] = useState("");
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [refreshTick, setRefreshTick] = useState(0);
  const [copied, setCopied] = useState("");

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`${getGitLogApiUrl()}?limit=${LIMIT}`, { cache: "no-store" });
      const json = (await res.json()) as GitLogData;
      if (!res.ok || !json.ok) {
        setHint(json.message || `读取失败 HTTP ${res.status}`);
      } else {
        setHint("");
        setData(json);
      }
    } catch (e) {
      setHint(`读取 /api/git-log 失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh, refreshTick]);

  useEffect(() => {
    if (!autoRefresh) return;
    const id = window.setInterval(() => setRefreshTick((v) => v + 1), AUTO_REFRESH_MS);
    return () => window.clearInterval(id);
  }, [autoRefresh]);

  const repos = useMemo(() => data?.repos ?? [], [data]);

  const repoByName = useMemo(() => {
    const map = new Map<string, GitRepoInfo>();
    for (const repo of repos) map.set(repo.name, repo);
    return map;
  }, [repos]);

  /** 当前展示的行：全部仓库时按时间归并排序，单个仓库时按该仓库记录 */
  const rows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const match = (c: GitCommit, repo: GitRepoInfo) =>
      !q ||
      c.subject.toLowerCase().includes(q) ||
      c.hash.toLowerCase().includes(q) ||
      c.short.toLowerCase().includes(q) ||
      c.author.toLowerCase().includes(q) ||
      repo.name.toLowerCase().includes(q);
    if (selected !== ALL_REPOS) {
      const repo = repoByName.get(selected);
      if (!repo) return [];
      const list = repo.commits.filter((c) => match(c, repo));
      return list.map((c) => ({ repo, commit: c }));
    }
    const merged = repos.flatMap((repo) =>
      repo.commits.filter((c) => match(c, repo)).map((commit) => ({ repo, commit })),
    );
    merged.sort((a, b) => new Date(b.commit.date).getTime() - new Date(a.commit.date).getTime());
    return merged;
  }, [repos, repoByName, selected, searchQuery]);

  /** 按日期分组（保持组内时间倒序） */
  const dayGroups = useMemo(() => {
    const groups: { key: string; rows: typeof rows }[] = [];
    const index = new Map<string, number>();
    for (const row of rows) {
      const key = dayKey(row.commit.date);
      const at = index.get(key);
      if (at === undefined) {
        index.set(key, groups.length);
        groups.push({ key, rows: [row] });
      } else {
        groups[at].rows.push(row);
      }
    }
    return groups;
  }, [rows]);

  const copyHash = useCallback(async (hash: string) => {
    try {
      await navigator.clipboard.writeText(hash);
      setCopied(hash.slice(0, 7));
      window.setTimeout(() => setCopied(""), 1500);
    } catch {
      window.prompt("复制该提交完整哈希（Ctrl+C）：", hash);
    }
  }, []);

  const totalCommits = repos.reduce((sum, r) => sum + r.commits.length, 0);

  return (
    <div className="workflow-shell">
      <header className="header-panel workflow-toolbar">
        <div>
          <div style={{ fontWeight: 700, marginBottom: 4 }}>Git 记录（主仓库 + 子模块）</div>
          <div className="toolbar-muted" style={{ fontSize: 12 }}>
            {data
              ? `${repos.length} 个仓库 · 每仓库最近 ${LIMIT} 条 · 更新于 ${formatTime(data.generatedAt)}`
              : "读取中…"}
            {copied ? ` · 已复制 ${copied}` : ""}
          </div>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <button type="button" title="重新读取所有仓库记录" onClick={() => setRefreshTick((v) => v + 1)}>
            {loading ? "刷新中…" : "刷新"}
          </button>
          <label className="toolbar-muted" style={{ display: "flex", gap: 6, alignItems: "center" }}>
            <input
              type="checkbox"
              checked={autoRefresh}
              onChange={(e) => setAutoRefresh(e.target.checked)}
            />
            自动刷新（60 秒）
          </label>
          <label className="toolbar-muted" style={{ display: "flex", gap: 6, alignItems: "center" }}>
            查找
            <input
              type="search"
              value={searchQuery}
              placeholder="提交说明 / 哈希 / 作者 / 仓库…"
              onChange={(e) => setSearchQuery(e.target.value)}
              style={{ width: 200 }}
            />
          </label>
        </div>
      </header>

      {hint ? (
        <div
          className="header-panel"
          style={{ marginBottom: 0, fontSize: 13, borderLeft: "4px solid #f7ba1e" }}
        >
          {hint}
        </div>
      ) : null}

      <div style={{ flex: 1, minHeight: 0, display: "flex", gap: 10, alignItems: "stretch" }}>
        {/* 左侧仓库列表 */}
        <div
          className="detail-panel"
          style={{ width: 230, flexShrink: 0, overflowY: "auto", padding: 6 }}
        >
          <button
            type="button"
            onClick={() => setSelected(ALL_REPOS)}
            style={{
              display: "block",
              width: "100%",
              textAlign: "left",
              padding: "8px 10px",
              borderRadius: 6,
              border: "none",
              cursor: "pointer",
              background: selected === ALL_REPOS ? "#e8f3ff" : "transparent",
              fontWeight: selected === ALL_REPOS ? 700 : 400,
            }}
          >
            全部仓库
            <div className="toolbar-muted" style={{ fontSize: 11 }}>
              {repos.length} 个仓库 · {totalCommits} 条记录
            </div>
          </button>
          {repos.map((repo) => {
            const active = selected === repo.name;
            return (
              <button
                key={repo.path}
                type="button"
                title={`${repoDisplayName(repo)}\n${repo.path}`}
                onClick={() => setSelected(repo.name)}
                style={{
                  display: "block",
                  width: "100%",
                  textAlign: "left",
                  padding: "8px 10px",
                  borderRadius: 6,
                  border: "none",
                  cursor: "pointer",
                  background: active ? "#e8f3ff" : "transparent",
                  fontWeight: active ? 700 : 400,
                }}
              >
                <span style={{ display: "flex", gap: 6, alignItems: "center" }}>
                  <span
                    style={{
                      width: 8,
                      height: 8,
                      borderRadius: "50%",
                      background: statusDotBg(repo),
                      flexShrink: 0,
                    }}
                  />
                  <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {repoDisplayName(repo)}
                  </span>
                </span>
                <span className="toolbar-muted" style={{ fontSize: 11, display: "block" }}>
                  {repo.error ? "读取失败" : `${repo.branch || "无分支"} · ${repo.commits.length} 条`}
                  {repo.dirtyCount > 0 ? ` · 改动 ${repo.dirtyCount}` : ""}
                  {repo.ahead > 0 ? ` · ↑${repo.ahead}` : ""}
                  {repo.behind > 0 ? ` · ↓${repo.behind}` : ""}
                </span>
              </button>
            );
          })}
        </div>

        {/* 右侧提交列表 */}
        <section className="detail-panel" style={{ flex: 1, minWidth: 0 }}>
          {selected !== ALL_REPOS ? (
            <div className="asm-toolbar" style={{ flexWrap: "wrap" }}>
              {(() => {
                const repo = repoByName.get(selected);
                if (!repo) return <span className="toolbar-muted">仓库不存在</span>;
                return (
                  <>
                    <span style={{ fontWeight: 700 }}>{repoDisplayName(repo)}</span>
                    {repo.branch ? <RepoChip text={`分支 ${repo.branch}`} /> : null}
                    {repo.version ? <RefBadge text={repo.version} kind="tag" /> : null}
                    {repo.upstream ? <RepoChip text={`上游 ${repo.upstream}`} /> : null}
                    {repo.ahead > 0 ? <RepoChip text={`本地领先 ${repo.ahead} 个未推送`} /> : null}
                    {repo.behind > 0 ? <RepoChip text={`落后远端 ${repo.behind} 个，建议 git pull`} /> : null}
                    {repo.dirtyCount > 0 ? <RepoChip text={`未提交改动 ${repo.dirtyCount} 个文件`} /> : null}
                    <span
                      className="toolbar-muted"
                      title="点击复制路径"
                      style={{ cursor: "pointer", marginLeft: "auto" }}
                      onClick={() => void navigator.clipboard.writeText(repo.path).catch(() => {})}
                    >
                      {repo.path}
                    </span>
                  </>
                );
              })()}
            </div>
          ) : null}
          <div className="detail-scroll">
            {dayGroups.length === 0 ? (
              <div className="toolbar-muted" style={{ padding: 16 }}>
                {data ? "没有匹配的提交记录" : "正在读取…"}
              </div>
            ) : (
              dayGroups.map((group) => (
                <div key={group.key} style={{ marginBottom: 14 }}>
                  <div
                    className="toolbar-muted"
                    style={{ fontSize: 12, fontWeight: 700, margin: "6px 0 6px" }}
                  >
                    {dayLabel(group.key)}（{group.rows.length} 条）
                  </div>
                  {group.rows.map(({ repo, commit }) => {
                    const refs = splitRefs(commit.refs);
                    return (
                      <div
                        key={`${repo.path}:${commit.hash}:${commit.date}`}
                        style={{
                          display: "flex",
                          gap: 8,
                          alignItems: "baseline",
                          padding: "5px 6px",
                          borderRadius: 6,
                          borderBottom: "1px solid #f2f3f5",
                          flexWrap: "wrap",
                        }}
                      >
                        <button
                          type="button"
                          title={`点击复制完整哈希\n${commit.hash}`}
                          onClick={() => void copyHash(commit.hash)}
                          style={{
                            flexShrink: 0,
                            fontFamily: "Consolas, ui-monospace, monospace",
                            fontSize: 12,
                            padding: "1px 6px",
                            borderRadius: 6,
                            border: "1px solid #e5e6eb",
                            background: "#f2f3f5",
                            cursor: "pointer",
                          }}
                        >
                          {commit.short}
                        </button>
                        {refs.map((r) => (
                          <RefBadge key={r.text} text={r.text} kind={r.kind} />
                        ))}
                        {selected === ALL_REPOS ? <RepoChip text={repo.name} title={repo.path} /> : null}
                        <span style={{ minWidth: 0, flex: "1 1 260px", wordBreak: "break-word" }}>
                          {commit.subject}
                        </span>
                        <span className="toolbar-muted" style={{ flexShrink: 0 }}>
                          {commit.author}
                        </span>
                        <span
                          className="toolbar-muted"
                          style={{ flexShrink: 0, fontVariantNumeric: "tabular-nums" }}
                          title={`${formatTime(commit.date)}（${relativeTime(commit.date)}）`}
                        >
                          {formatTime(commit.date)} · {relativeTime(commit.date)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              ))
            )}
            {repos.some((r) => r.error) ? (
              <div className="toolbar-muted" style={{ padding: 8, color: "#f56a6a" }}>
                {repos
                  .filter((r) => r.error)
                  .map((r) => `${r.name}：${r.error}`)
                  .join("；")}
              </div>
            ) : null}
          </div>
        </section>
      </div>
    </div>
  );
}
