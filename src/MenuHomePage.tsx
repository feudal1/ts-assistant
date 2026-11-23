/**
 * 菜单主页（根路径 localhost:5173/）：整页列出全部页面，替代原顶栏「菜单」下拉。
 * 搜索 + 分组展示页面与外链；点页面在当前窗口切换（弹窗页除外），外链新开浏览器标签。
 */
import { useCallback, useState } from "react";
import { useChili3dProjectPath } from "./chili3dSettings";
import { readScopedLocal, writeScopedLocal } from "./instanceScope";
import RootTabLabel from "./RootTabLabel";
import {
  ROOT_NAV_ITEMS,
  ROOT_TAB_LABELS,
  isRootTabOpenAsPopup,
  type RootNavLink,
  type RootNavSection,
  type RootTab,
} from "./rootTabs";
import { openRootTabAsPopup } from "./openRootTabAsPopup";
import { fileAddressToDufsPath, requestFileBrowserJump } from "./fileBrowserAddress";
import { openDshWeb } from "./dshWeb";
import { openStockWeb } from "./stockWeb";
import { openLazy3dWeb } from "./lazy3dWeb";
import { pageIconUrl } from "./pageIcons";

type MenuHomePageProps = {
  /** 当前激活页签：菜单页里高亮已打开的当前页 */
  tab: RootTab;
  selectTab: (id: RootTab) => void;
};

/** 主页内子标签：菜单 / 网页搜索（跳必应） */
type HomeSubTab = "menu" | "webSearch";
const HOME_SUBTAB_KEY = "menu-home-subtab-v1";

function readHomeSubTab(): HomeSubTab {
  return readScopedLocal(HOME_SUBTAB_KEY) === "webSearch" ? "webSearch" : "menu";
}

export default function MenuHomePage({ tab, selectTab }: MenuHomePageProps) {
  const [subTab, setSubTab] = useState<HomeSubTab>(readHomeSubTab);
  const [webQuery, setWebQuery] = useState("");
  const [search, setSearch] = useState("");
  // 窄屏/触摸设备不自动聚焦搜索框，避免一进主页就弹键盘
  const [autoFocusSearch] = useState(() => {
    try {
      return !window.matchMedia("(max-width: 767px), ((pointer: coarse) and (hover: none))").matches;
    } catch {
      return false;
    }
  });
  const [dshBusy, setDshBusy] = useState(false);
  const [dshError, setDshError] = useState("");
  const [dshUrl, setDshUrl] = useState("");
  const [stockBusy, setStockBusy] = useState(false);
  const [stockError, setStockError] = useState("");
  const [stockUrl, setStockUrl] = useState("");
  const [lazy3dBusy, setLazy3dBusy] = useState(false);
  const [lazy3dError, setLazy3dError] = useState("");
  const [lazy3dUrl, setLazy3dUrl] = useState("");
  const chili3dProjectPath = useChili3dProjectPath();

  // 未配置 Chili3D 本地项目地址时不显示对应页（配置入口在通用设置）
  const isTabVisible = useCallback(
    (id: RootTab) => chili3dProjectPath !== "" || id !== "chili3d",
    [chili3dProjectPath],
  );

  const openTab = useCallback(
    (id: RootTab) => {
      // 少数页（如神楽大戦）以独立弹窗打开，不切换主窗口页签
      if (isRootTabOpenAsPopup(id)) {
        openRootTabAsPopup(id);
        return;
      }
      selectTab(id);
    },
    [selectTab],
  );

  const openDsh = useCallback(async () => {
    if (dshBusy) return;
    setDshBusy(true);
    setDshError("");
    setDshUrl("");
    try {
      const result = await openDshWeb();
      if (!result.ok) {
        setDshError(result.message);
        return;
      }
      if (result.opened === false) {
        setDshError(result.message || "浏览器拦截了自动打开，请点下面的链接：");
        setDshUrl(result.url || "");
      }
    } finally {
      setDshBusy(false);
    }
  }, [dshBusy]);

  const openStock = useCallback(async () => {
    if (stockBusy) return;
    setStockBusy(true);
    setStockError("");
    setStockUrl("");
    try {
      const result = await openStockWeb();
      if (!result.ok) {
        setStockError(result.message);
        return;
      }
      if (result.opened === false) {
        setStockError(result.message || "浏览器拦截了自动打开，请点下面的链接：");
        setStockUrl(result.url || "");
      }
    } finally {
      setStockBusy(false);
    }
  }, [stockBusy]);

  const openLazy3d = useCallback(async () => {
    if (lazy3dBusy) return;
    setLazy3dBusy(true);
    setLazy3dError("");
    setLazy3dUrl("");
    try {
      const result = await openLazy3dWeb();
      if (!result.ok) {
        setLazy3dError(result.message);
        return;
      }
      if (result.opened === false) {
        setLazy3dError(result.message || "浏览器拦截了自动打开，请点下面的链接：");
        setLazy3dUrl(result.url || "");
      }
    } finally {
      setLazy3dBusy(false);
    }
  }, [lazy3dBusy]);

  const kw = search.trim().toLowerCase();
  const tabHit = (id: RootTab) => ROOT_TAB_LABELS[id].toLowerCase().includes(kw);

  // 搜索框里粘的是文件地址（E:\…、search-ms:…、file://…）→ 给「在文件浏览器打开」直跳
  const addrJump = kw ? fileAddressToDufsPath(search) : null;
  const jumpToFileBrowser = useCallback(() => {
    requestFileBrowserJump(search);
    openTab("fileBrowser");
  }, [search, openTab]);

  const switchSubTab = useCallback((next: HomeSubTab) => {
    setSubTab(next);
    writeScopedLocal(HOME_SUBTAB_KEY, next);
  }, []);

  // 网页搜索：回车/按钮直接跳必应搜索结果（新标签页，主页留着）
  const jumpBing = useCallback(() => {
    const q = webQuery.trim();
    if (!q) return;
    window.open(`https://www.bing.com/search?q=${encodeURIComponent(q)}`, "_blank", "noopener");
  }, [webQuery]);

  const renderLink = (link: RootNavLink) => {
    if (link.url) {
      return (
        <a
          key={link.id}
          className="menu-home-item"
          title={link.title}
          href={link.url}
          target="_blank"
          rel="noreferrer"
        >
          {link.label}
        </a>
      );
    }
    if (link.id === "dsh-web") {
      return (
        <button
          key={link.id}
          type="button"
          className="menu-home-item"
          title={dshError || link.title}
          disabled={dshBusy}
          onClick={() => void openDsh()}
        >
          {dshBusy ? "正在启动…" : link.label}
        </button>
      );
    }
    if (link.id === "lazy3d-web") {
      return (
        <button
          key={link.id}
          type="button"
          className="menu-home-item"
          title={lazy3dError || link.title}
          disabled={lazy3dBusy}
          onClick={() => void openLazy3d()}
        >
          {lazy3dBusy ? "正在启动…" : link.label}
        </button>
      );
    }
    if (link.id === "stock-web") {
      return (
        <button
          key={link.id}
          type="button"
          className="menu-home-item"
          title={stockError || link.title}
          disabled={stockBusy}
          onClick={() => void openStock()}
        >
          {stockBusy ? "正在启动…" : link.label}
        </button>
      );
    }
    return null;
  };

  const rawSections: readonly RootNavSection[] = ROOT_NAV_ITEMS.flatMap((group) =>
    group.kind === "group" ? (group.sections ?? [{ label: group.label, tabs: group.tabs }]) : [],
  );
  const sections = rawSections
    .map((sec) => ({
      label: sec.label,
      // 分节名命中 → 整节保留；否则只留页面名命中的项
      tabs: sec.label.toLowerCase().includes(kw)
        ? sec.tabs.filter(isTabVisible)
        : sec.tabs.filter((id) => isTabVisible(id) && tabHit(id)),
      links: (sec.links ?? []).filter((link) => link.label.toLowerCase().includes(kw)),
    }))
    .filter((sec) => sec.tabs.length > 0 || sec.links.length > 0);

  const pageUrlHint =
    typeof window !== "undefined" && window.location.protocol.startsWith("http")
      ? `${window.location.origin}/kaoyan-math`
      : "";

  return (
    <div className="menu-home">
      <div className="menu-home-subtabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={subTab === "menu"}
          className={subTab === "menu" ? "menu-home-subtab menu-home-subtab--active" : "menu-home-subtab"}
          onClick={() => switchSubTab("menu")}
        >
          菜单
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subTab === "webSearch"}
          className={
            subTab === "webSearch" ? "menu-home-subtab menu-home-subtab--active" : "menu-home-subtab"
          }
          onClick={() => switchSubTab("webSearch")}
        >
          网页搜索
        </button>
      </div>
      {subTab === "webSearch" ? (
        <div className="menu-home-websearch">
          <div className="menu-home-websearch-bar">
            <input
              type="search"
              className="menu-home-search"
              placeholder="必应搜索…"
              value={webQuery}
              onChange={(event) => setWebQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") jumpBing();
              }}
              autoFocus={autoFocusSearch}
            />
            <button
              type="button"
              className="menu-home-websearch-go"
              disabled={!webQuery.trim()}
              onClick={jumpBing}
            >
              必应搜索
            </button>
          </div>
          <p className="menu-home-hint">回车直接跳必应搜索结果，新标签页打开</p>
        </div>
      ) : (
        <>
      <input
        type="search"
        className="menu-home-search"
        placeholder="搜索页面…（粘文件地址 E:\… 可直接跳文件浏览器）"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && addrJump && "path" in addrJump) {
            jumpToFileBrowser();
          }
        }}
        autoFocus={autoFocusSearch}
      />
      {addrJump && "path" in addrJump ? (
        <button
          type="button"
          className="menu-home-addr-jump"
          title={`在文件浏览器打开 ${addrJump.path}`}
          onClick={jumpToFileBrowser}
        >
          在文件浏览器打开：{addrJump.path}
        </button>
      ) : null}
      {pageUrlHint ? (
        <p className="menu-home-hint">
          每个页面都有独立地址，浏览器直接输入即可打开，如 {pageUrlHint}
        </p>
      ) : null}
      {sections.length === 0 ? (
        <div className="menu-home-empty">没有匹配的页面</div>
      ) : (
        <div className="menu-home-sections">
          {sections.map((sec) => (
            <section className="menu-home-section" key={sec.label}>
              <h2 className="menu-home-head">{sec.label}</h2>
              <div className="menu-home-items">
                {sec.tabs.map((id) => (
                  <button
                    key={id}
                    type="button"
                    className={
                      tab === id ? "menu-home-item menu-home-item--active" : "menu-home-item"
                    }
                    title={ROOT_TAB_LABELS[id]}
                    onClick={() => openTab(id)}
                  >
                    <img
                      className="menu-home-item-icon"
                      src={pageIconUrl(id)}
                      alt=""
                      loading="lazy"
                    />
                    <RootTabLabel tab={id} />
                  </button>
                ))}
                {sec.links.map(renderLink)}
              </div>
              {sec.links.some((link) => link.id === "dsh-web") && dshError ? (
                <div className="menu-home-link-error">
                  {dshError}
                  {dshUrl ? (
                    <a href={dshUrl} target="dsh_web" rel="noreferrer">
                      打开 DeepSeek Harness
                    </a>
                  ) : null}
                </div>
              ) : null}
              {sec.links.some((link) => link.id === "lazy3d-web") && lazy3dError ? (
                <div className="menu-home-link-error">
                  {lazy3dError}
                  {lazy3dUrl ? (
                    <a href={lazy3dUrl} target="lazy3d_web" rel="noreferrer">
                      打开 懒石3D
                    </a>
                  ) : null}
                </div>
              ) : null}
              {sec.links.some((link) => link.id === "stock-web") && stockError ? (
                <div className="menu-home-link-error">
                  {stockError}
                  {stockUrl ? (
                    <a href={stockUrl} target="stock_web" rel="noreferrer">
                      打开 股票模拟
                    </a>
                  ) : null}
                </div>
              ) : null}
            </section>
          ))}
        </div>
      )}
        </>
      )}
    </div>
  );
}
