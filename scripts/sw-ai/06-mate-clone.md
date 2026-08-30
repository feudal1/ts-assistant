# AI 工作流程 6 · 滚筒-链条配合复制（拟用面→AI 核对→补配合）

> 触发场景：新插入一条同型号链条（如 11齿26节-22）只配了同心+相切，要把源链条（如 11齿26节-21）的同款配合补上；撤销误加的配合用 `delete_mate` 传新配合名（如 重合161）。
> 执行方式：用户在 ZCode 会话里说「执行 AI 工作流程 6」即按本手册做；tool 步骤走 SolidWorks 命令桥（执行入口见 AGENTS.md / swBridgeSkill.md），「AI 核对拟用面」由你（Agent）看图自行裁决，不需要外部确认。

<!-- hand-maintained: 本文件人工维护；Electron「AI 工作流程」页的「同步流程到 ZCode」会跳过本文件 -->

## 调用日志打点（每次执行必做）

执行过程自动/手动落到调用日志（Electron「AI 工作流程」页·调用日志面板回看，含图片）：

1. **开始**：
   ```bash
   cd my_typescript && npx tsx --input-type=module -e "import {logWorkflowEvent} from './scripts/sw-ai/runLog.js'; logWorkflowEvent({event:'start', num:6, note:'<用户指令摘录>'})"
   ```
2. **每个 tool 步骤**：pipeRequest 参数带 `_wf` 标注（只进日志，插件收不到）：
   `{action:'visualize_planned_mate_faces', …, _wf:{num:6, step:'st-visualize', note:'补到 11齿26节-22'}}`。
   第三步渲染出的四宫格对照 PNG，把磁盘路径放进下一步的 `_wf.images` 数组入档。
3. **AI 核对结论**：
   ```bash
   cd my_typescript && npx tsx --input-type=module -e "import {logWorkflowEvent} from './scripts/sw-ai/runLog.js'; logWorkflowEvent({event:'ai', num:6, step:'st-judge', pass:true, note:'层位/贴合面核对理由'})"
   ```
4. **结束**：`logWorkflowEvent({event:'end', num:6, note:'结果摘要（建立/撤销了哪些配合、验收情况）'})`

## 配合复制作战手册（给 Agent 的经验，举一反三用）

适用场景：**已配好一个零件，要把同款配合复制到相邻/新插入的同型号零件**（链条-双塔链轮、滚筒线等）。用户只会说「给 XX 补一条和 YY 一样的配合」，以下五步全由 Agent 自己完成，不需要用户提供映射。

## 固定流程（五步）

1. **摸底** — `list_assembly_mates`
   - 找源配合：名称、类型、对齐、两侧零件与实体类型。
   - 看目标件**已有哪几条**：目标件通常 = 最近插入的最新实例（`latestInserted=true` 看 latestInsertedMateGroups）。
   - 规律：链轮-链条场景目标件一般已有 同心+相切，缺的是固定轴向的 **重合**；缺哪条补哪条。
2. **算映射**（Agent 自己算，不问用户）
   - `replacements = { 源组件短名: 目标组件短名 }`，目标件名 = 源零件名-新序号（如 11齿26节-21 → 11齿26节-22）。
   - C# 侧自动 GetCorresponding 拓扑映射；配合类型/对齐/反转自动沿用源配合。
   - 面不对时在目标组件名后加旗标：`@同向`=双塔同向最远端面；`@同向近`=双塔同向最近端面（第二层朝向第一塔那张）；`@就近`=贴同配合另一面的就近平行面。
3. **预览（必做）** — `visualize_planned_mate_faces`（同一套参数，不落任何配合），拿响应里的 historyId 渲染四宫格对照图给用户看：
   ```
   npx electron scripts/render-mate-face-visual.mjs --combine out.png \
     --title "XX配合·现有对照 vs 拟用新建" --labels "对照·现有<源配合>","新建·拟用" \
     "<对照历史.json>|源滚筒名,源链名|源配合名" "<拟用历史.json>"
   ```
   上排=现有配合两格，下排=拟用两格；以图为准，面不对换旗标重来。
4. **建配合** — `add_planned_mate`（与预览完全同一套参数）：自动 AddMate5 + 重建 + 保存装配体，并自动存配合面历史（source=add_planned_mate）。撤销：`delete_mate` 传新配合名。
5. **验收** — `list_assembly_mates` 看目标件配合条数齐没齐 + `capture_active_view` 截图确认实际位置。

## 关键经验（踩过的坑）

- **拓扑一致 ≠ 位置正确**。GetCorresponding 给的是"同一张面"；目标件在另一层/另一侧时往往要换面（双塔配第二层 → 端面用与源面同向、面积相近的另一张）。判断拿不准就渲染四宫格看图，别裸奔直接加。
- **errorCode 51 ≠ 失败**。是 SW 的过定义/冗余标记：配合能解算、截图位置正确 → 可接受。先看图/问用户，**别只信错误码就删配合**（本次因此把用户已确认成功的配合删过一次）。
- 跨零件比较法向/距离必须先变换到装配坐标系（各自零件局部坐标直接点积无意义）；三角网绕向不可靠，不能当"面朝向"判据。
- 找子装配内层零件用 `GetComponents(false)`（true 只有顶层）。
- 面朝向纠结时，用 `@就近`（贴同配合另一面的就近平行面，装配坐标算距离）比绕向判据稳。
- 每次预览/成功都会存配合面历史（`E:\my_data\mate_face_visuals\<id>.json`），historyId 可回溯、可重渲染。

## 本次实例（2026-08-29，拍齐顶升MD25 装配）

源配合 重合158（滚筒08A-1-双塔-17 端面 + 11齿26节-21 链板面）→ 补到 11齿26节-22：

```json
{"action":"add_planned_mate","mateNames":["重合158"],
 "replacements":{"11齿26节-21":"11齿26节-22",
                 "滚筒08A-1-双塔-17":"滚筒08A-1-双塔-16@同向"},
 "keyword":"11齿26节-22"}
```

结果：重合161 建立并保存；同心4/重合161 带 err=51（冗余标记），位置经用户确认正确。
