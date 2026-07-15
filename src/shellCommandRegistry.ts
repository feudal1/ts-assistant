/** 与 .vscode/launch.json 中同名调试配置对齐的 Shell 快捷命令 */

export type ShellCommandKind = "oneshot" | "detached";

export type ShellCommandRow = {
  id: string;
  label: string;
  description: string;
  kind: ShellCommandKind;
  /** launch.json configuration name */
  launchConfig: string;
};

export const SHELL_COMMANDS_MRU_CACHE_KEY = "shell-commands-mru-v1";

export const SHELL_COMMAND_ROWS: readonly ShellCommandRow[] = [
  {
    id: "sw-plugin-hot-reload",
    label: "SW插件: 编译并热重载",
    description:
      "dotnet build sw_plugin → deploy core slot → Loader 热重载（不经 VS Code 调试器）",
    kind: "oneshot",
    launchConfig: "SW插件: 编译并热重载",
  },
  {
    id: "sw-plugin-hot-reload-skip-build",
    label: "SW插件: 热重载（deploy staging，不编译）",
    description:
      "从 hotreload_staging 部署 slot 并触发 reload（已有编译产物时使用）",
    kind: "oneshot",
    launchConfig: "SW插件: 热重载（deploy staging，不编译）",
  },
  {
    id: "sw-plugin-bridge-reload",
    label: "SW插件: 桥接触发 reload_plugin",
    description:
      "HTTP 8789 reload_plugin；桥不可达时写 reload.request 由 Loader 拾取",
    kind: "oneshot",
    launchConfig: "SW插件: 桥接触发 reload_plugin",
  },
  {
    id: "launch-solidworks",
    label: "打开 SolidWorks",
    description:
      "启动 SLDWORKS.exe（如已运行则直接返回 PID）",
    kind: "oneshot",
    launchConfig: "打开 SolidWorks",
  },
  {
    id: "launch-autocad",
    label: "打开 AutoCAD",
    description:
      "启动 acad.exe（如已运行则直接返回 PID）",
    kind: "oneshot",
    launchConfig: "打开 AutoCAD",
  },
  {
    id: "launch-caxa",
    label: "打开 CAXA",
    description:
      "启动 CDRAFT_M.exe 并等待命令桥就绪（如已运行则直接返回）",
    kind: "oneshot",
    launchConfig: "打开 CAXA",
  },
  {
    id: "compile-sw-plugin",
    label: "编译 SW 插件",
    description:
      "dotnet build csharp_sw/sw_plugin/sw_plugin.csproj -c Debug（输出到 hotreload_staging，PostBuild 自动部署+热重载）",
    kind: "oneshot",
    launchConfig: "编译 SW 插件",
  },
  {
    id: "compile-cad-plugin",
    label: "编译 CAD 插件",
    description:
      "dotnet build csharp_cad/cad_plugin/cad_plugin.csproj -c Debug",
    kind: "oneshot",
    launchConfig: "编译 CAD 插件",
  },
  {
    id: "compile-caxa-plugin",
    label: "编译 CAXA 插件",
    description:
      "msbuild mycaxa/ObjectCRX_Samples/mycaxa/mycaxa.vcxproj -p:Configuration=Debug-VS2022 -p:Platform=x64",
    kind: "oneshot",
    launchConfig: "编译 CAXA 插件",
  },
  {
    id: "git-commit-push",
    label: "Git: commit a & push",
    description:
      "git add -A → git commit -m a → git push（工作区根目录，与 launch.json 一致）",
    kind: "oneshot",
    launchConfig: "Git: commit a & push",
  },
  {
    id: "lca-jupyter-notebook",
    label: "LCA: Jupyter Notebook",
    description:
      "在 otherpeople_code/langchain-academy-main/lc-academy-env 虚拟环境中启动 python -m notebook",
    kind: "detached",
    launchConfig: "LCA: Jupyter Notebook",
  },
  {
    id: "slot-viz-render",
    label: "渲染: 方管插槽可视化",
    description:
      "python render_slot_viz.py → slot_visualization.png（先用插件桥跑一次 slot 逻辑生成 JSON）",
    kind: "oneshot",
    launchConfig: "渲染: 方管插槽可视化",
  },
] as const;

export function orderShellCommands(
  rows: readonly ShellCommandRow[],
  mruKeys: readonly string[],
): ShellCommandRow[] {
  const rank = new Map(mruKeys.map((k, i) => [k, i]));
  return [...rows].sort((a, b) => {
    const ra = rank.get(a.id);
    const rb = rank.get(b.id);
    if (ra !== undefined && rb !== undefined) return ra - rb;
    if (ra !== undefined) return -1;
    if (rb !== undefined) return 1;
    return 0;
  });
}
