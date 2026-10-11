# Feudal3D 凸台件转钣金 复刻经验（以 斜滚筒-无动力滚筒支撑板 为例）

> 2026-09-20 会话总结。任务：Feudal3D 工程 `斜动力滚筒600x1000x750` 里用凸台（nativeBodies 拉伸体）画的
> 「斜滚筒-无动力滚筒支撑板」，参照 SW 原零件（本身是钣金件）改为 f3d 钣金建模，并处理"应用卡死没保存"的后续。
> 结果：磁盘工程已是钣金版（工程内第 7 个钣金件），体积/bbox/网格/视觉四重验证通过，且已推送回 Electron 应用显示。

## 一、可复用的转换 SOP

1. **定位工程与零件**
   - f3d 工程在 `SW_DATA_DIR/feudal3d_projects/<装配名>.f3d.json`（本机 `C:\my_data`，环境变量 `SW_DATA_DIR`）。
   - `parts["…<零件名>.SLDPRT|配置"]`：`nativeBodies` = 凸台/拉伸体；`sheet` = 钣金。**同 key 替换，装配 `components[].transformSI` 一律不动**——sheet 几何直接在 SW 零件坐标系构建（plane 用恒等基准面），装配位置自动保持。
   - 工程文件是**紧凑 JSON**（无缩进），写入时保持 `JSON.stringify(doc)`。

2. **从 SW 取权威几何（命令桥在线时）**
   - 探活：`pipeRequest({action:'ping'})`（HTTP 127.0.0.1:8789，经 `my_typescript/scripts/sw-ai/pipeBridge.ts`）。
   - `export_feudal3d_exact_part`：`documentPath`（**必须反斜杠**，零件须已在 SW 打开）+ `destinationPath`（.step 必须尚不存在）→ 精确 STEP + 特征树（含每特征显示尺寸）+ 实体体积。特征树直接给出 SW 建模顺序（SMBaseFlange / EdgeFlange / HoleWzd / Fillet / LPattern…），f3d history 按此命名。
   - `capture_feudal3d_sheet_part`：反推钣金摘要（板厚/K/基体轮廓/法兰参数）。批量结果见 `C:\code\code\_tmp_sw_test\sheet-probe\all-sheets.json`（哪些件能按钣金复刻、哪些"折弯壁无法解析"一目了然）。

3. **FreeCAD 解析 STEP**（`"C:\Program Files\FreeCAD 1.1\bin\python.exe"`）
   - 逐面打印 `类型/面积/法向/参数`；**面面积可反推几何**：半圆柱面积=π·R·T、1/4 环面=(π/4)(R外²−R内²)、COM 偏移定圆心（半圆柱 2R/π、1/4 圆柱 0.9R）。
   - 本例结论：基体=40 宽矩形+R20 半圆头（中心 Ø9 孔）；前缘整边 90° 反向折弯、内 R1、法兰高 34.25（SW 外尺寸 40）；法兰 2×Ø5（M6 底孔）@x=±12.5 高 20.25；顶角 R3。
   - **写入前先做体积分解自检**：基体面积×T + 法兰面积×T + (π/4)((R+T)²−R²)×边宽 ≈ SW 体积（本例 19919.4 vs 19919.7）才继续。

4. **写工程**：先备份 `*.f3d.json.bak-<用途>-<时间戳>`（沿用既有命名链），再替换 `parts[key] = {bodies:1, sheet}`（删 nativeBodies）。

5. **验证四件套**
   - 重建网格算体积/bbox：`buildSheetGeometry(sheetSpecToSheetPart(工程里的 sheet))`（tsx 直接 import `src/feudal3dSheet.ts`）。体积差应 <0.1%，bbox 应逐轴相等。
   - 双向网格距离（FreeCAD + numpy 自己写点到三角形距离）：f3d 全部顶点→SW 实体应=0（无多余材料）；SW 面采样→f3d 网格平均 <0.05mm。**例外要会解释**：孔口内部采样点（f3d 正确为空）、折弯端盖环面（见下）。
   - 展开核对：`sheetFlatLayout` + Type4 公式（见下）。
   - 渲染对照：离屏 Electron+THREE（参考 `scripts/render-unpowered-overlay.mjs` + preload）：SW 网格灰色实体 + f3d 网格红色线框，俯/侧/前/等轴四视图叠加，错位一眼可见。

## 二、f3d 钣金数据模型要点（写 sheet 前必读）

- `plane`（origin/x/y/n）+ `dir`：基体零偏移面在 plane 上，材料沿 `n×dir` 方向厚 T。`dir:-1` = 基体顶面 z=0、材料向下。
- `contour`：任意折线环，弧一律密集折线（本例 R20 半圆 2°/段=89 点、孔 96 段）。两种绕向都支持（outward2 自动判）。
- 边线法兰 `flanges[]`：
  - `edgeIndex i` 指基体边 `pts[i]→pts[i+1]`，**u=0 在 pts[i]**；法兰孔/自定义轮廓用局部坐标 (u,v)，**v 自折弯切线起量**（本例孔 v=20.25−1=19.25）。
  - `length`=切线到端（外尺寸=length+OSSB）；`reverse:true` 时折弯**外弧自基板底面起**：内 R=`radius`、外 R=`radius+T`（本例内 R1/外 R5.75，与 SW 实测吻合）。
- `history[]`（与 SW 特征一一对应，供特征树点选高亮）：
  - `cut` + `diameter`：把 `holes[{regionId,index}]` 引用的种子环**重生成标准 96 段圆**（种子环只管位置）；
  - `fillet` + `regions=[法兰id]`：把该法兰轮廓**重生成顶角圆角标准形**（法兰 contour 存平矩形即可，width 取 max u）；
  - region 0=基体，其余=法兰 id。
- **展开（Type4 下料）腿长基准**：A′=基体腿长+OSSB 外伸到虚拟尖角，总长=A′+B−BD（BD 查表：T4.75→8.4）。本例 72.25+5.75+40−8.4=109.6，别混用"不含外伸的 A"算出 103.85。
- 引擎已知简化：`bendSector` 折弯端盖只在 θ=0 生成扁四边形（环面不填充）——**所有钣金件一致**，不影响体积/展开/显示，验证时按已知例外排除。

## 三、踩坑记录

| 坑 | 规避 |
|---|---|
| Git Bash heredoc 吃反斜杠，TS 里 `C:\工作\…` 变成 `C:工作…` | 路径用正斜杠 + 代码里 `split('/').join(String.fromCharCode(92))`；或用 node 生成脚本文件 |
| `export_feudal3d_exact_part` 报"需要已有的 SLDPRT 路径"/"尚未解析" | 前者=路径被吃斜杠；后者=正斜杠过 File.Exists 但过不了 `GetOpenDocumentByName`，**必须反斜杠**且零件已在 SW 打开 |
| `npx tsx -e "内联代码"` 在此 shell 下输出静默丢失 | 一律写 `.mts` 脚本文件再 `npx tsx xx.mts` |
| FreeCAD 1.1 API：无 `Part.Triangle`、`Mesh` 无 `getPointToPointDistance`、`addFacets` 不收索引三元组 | `Mesh.Mesh([[9 个坐标],…])`；距离自己 numpy 向量化（重心坐标判内部+三边距离） |
| 点到三角形距离 einsum 写错广播 | 模式是 `'nmj,mj->nm'`（批次×三角形），别抄成 `'nvj,mj->nvm'` |
| **"改完没保存"**：装配页快照存 **IndexedDB**（restore()），改磁盘 .f3d.json 应用不会自动读 | 磁盘文件才是权威；改完必须"推送进应用"（见下）。装配重建 142 组件主线程同步跑会卡十几秒，不是死机，别杀进程 |
| 推送整工程后 GET 探测队列把快照弹掉 | `/api/feudal3d-assembly-open` 的 **GET 会取走并清空队列**（页面 2s 轮询也在抢）；POST 后别用 GET 查状态，用截图确认 |
| curl 下载 Read 工具回传的含中文/反斜杠 CDN URL 失败 | 本地取证直接 `cp` 成 ASCII 文件名 |

## 四、把状态推送回 Electron 应用（chat-proxy，经 Vite 5173 代理）

- **单零件（本次验证有效）**：
  1. `PUT /api/feudal3d-document`，body=`{v:1, savedAt, workspace:"sheet", partName, thickness, kFactor, dir, sheet, …}`（类型见 `src/feudal3dDocument.ts` 的 `Feudal3dDocument`）→ 落盘 `feudal3d_last.json`；
  2. `POST /api/feudal3d-view`，body=`{command:"reloadLast"}` → 应用切到钣金页装载该件。
- **整工程**：`POST /api/feudal3d-assembly-open`，body=`{snapshot:<f3d.json 全文>}`（format 必须是 feudal3d-assembly-2）→ 页面轮询后自动打开装配。多窗口同源时可能被隐藏窗口消费（IndexedDB 同源共享，通常仍会生效）；不确定就让用户在装配页「打开项目」选磁盘文件，最稳。
- **取证/断言**：`GET /api/feudal3d-view?format=json`（≤22s 长轮询）→ 回传 `debug`（thickness/totalVertices/contour 头两点/法兰数）可**程序化断言**当前装载的就是目标零件（本例 5940 顶点与离线构建完全一致）；图片在 `C:\my_data\feudal3d_view.png`。
- 命令队列还支持：`demoSheet` / `reloadPage` / `selectFeature:<id>` / `fitFeature:<id>` / `clearFeatureSelection`（`src/feudal3dViewSync.ts`）。

## 五、本次产物与现状

- 工程：`C:\my_data\feudal3d_projects\斜动力滚筒600x1000x750.f3d.json`（目标件已钣金化；备份 `…bak-unpowered-support-1789902597406`）。工程内钣金件 7 个：左/右滚筒支撑架1050、挡料轮支撑板底座、斜滚筒链条护板1050-改直、连接支架板、连接梁端板、无动力滚筒支撑板。仍是凸台的钣金类零件（伺服电机固定底板等）是 SW 侧提取时就判定"折弯壁无法解析"的，见 all-sheets.json 的 warnings。
- 可复用脚本（`my_typescript/scripts/`）：`convert-unpowered-support.mts`（几何构建+备份+写入+体积断言，改成参数化可转下一个件）、`check-flat-layout.mts`（展开核对）、`push-sheet-doc.mts` / `push-project.mts`（推送应用）、`render-unpowered-overlay.mjs`+preload（四视图叠加渲染）。
- 验证物（`C:\code\code\_tmp_sw_test\sheet-probe\`）：`无动力滚筒支撑板-exact.step`、`…-feature-tree.json`、`…-对比.png`（左右对照）、`overlay-check.png`（叠加线框）、`…-应用截图.png`（应用内确认）。
- 验证数字：体积 19919.0 vs SW 19919.7 mm³（0.004%）；bbox 逐轴相等；f3d 顶点→SW 表面最大 0.0000mm；SW 采样平均偏差 0.025mm；展开 40×109.6 符合 Type4。

## 六、2026-09-21 追记：斜滚筒-伺服电机固定底板（S 形多折弯链）复刻经验

> 工程`斜动力滚筒600x1000x750`里最后一个钣金类凸台占位件（SW 自动提取判"4 个折弯壁无法解析"）手工转为钣金。
> 四重验证全过：体积 92777.92 vs 92777.68（比值 1.00000）；bbox 最大差 0.0026mm；SW 面细分采样→f3d 网格 max 0.0033mm；f3d 顶点→SW 实体 max 0.0001mm。脚本 `convert-servo-dipan.mts` + `convert-servo-dipan-spec.mts`（spec 独立模块便于调试脚本共用）。

### S 形（反向折弯）链的引擎规律
- 全部 4 个折弯（含 76.89°/103.11° 斜折弯）`reverse:true` 均成立——S 形的反转由"子法兰坐标系继承上一折弯的 nDir"自动完成，无需交替 flip。唯一注意 bend3 那种"折弯跨越反向点"要用 `reverse:false`（判断标准：**父区域零偏移面（E 皮）必须是该折弯的 R+T 外弧皮**；反着推一次坐标系即可，错的化 bbox 立刻爆）。
- 折弯角度 = SW 特征树 D4@边线折弯N（mrad，1570.796=90°）；两折弯圆心距沿坡向投影 = 中段板切线长。
- **基体轮廓边存在外皮切线位置**（折弯圆心正下方/正上方），不是 SW 草图虚拟尖角边；展开时 `unshrinkBaseContour` 自动补 R+T。本例基体折弯边 x=10.25，草图边 x=20。

### 易错点
| 坑 | 规避 |
|---|---|
| "4×Ø9 孔"其实是 **2×腰形槽 10×9**（f 面只有 3 条 wires 才暴露） | 数 face wires；孔特征必须逐圆柱核对半径与轴 |
| history `fillet` 重生成**要求法兰显式存 contour**（空 contour 直接 continue 静默跳过） | 要圆角的法兰存平矩形 `[[0,0],[w,0],[w,L],[0,L]]`；症状=尖角顶点距 SW 实体 ~1.24mm |
| 腰形槽/混合孔径的 cut history **不能带 diameter**（会把种子重生成圆） | 非圆孔用精确离散折线种子 + 无 diameter 的 cut |
| 老检查脚本参数矩形采样落在大孔内 → 假阳性 21.8mm | 用 `f.tessellate(0.35)` 顶点采样（必在裁剪后面内） |
| toNonIndexed 网格算体积必须 `i += 3` 步进顶点 | 否则体积乱跳；索引路径（getIndex().array）无此坑 |
| 体积对但局部错（+1.36%）时 | 分级构建（flanges.slice(0,n)）逐段对比解析值定位；渲染叠加看形 |

### 斜板孔位换算（通用手法）
孔在世界坐标（圆柱 axis 原点）→ 斜板局部 (u,v)：`u = 35 − y`（挂接边方向为 −Y）；`v = dot(P − T2, 坡向单位向量)`，T2 = 折弯圆心 + (R+T)·顶面法向。验算：孔组中点应 = 板长/2。

## 七、2026-09-21 追记：左滚筒支撑架1050（工程里的 stub 补全为完整钣金）

> 工程里「左滚筒支撑架1050」此前是 4 法兰的 stub（无孔、返回边 length 2 而非 10.25、缺 10 个侧口边耳），
> 「右滚筒支撑架1050」才是完整版（上一轮 side-tabs 修复的产物）。本轮按右件配方补齐左件：
> `build_left_tabs.py`（FreeCAD 从左件精确 STEP 提取）→ `scripts/convert-left-support.ts`（组装 spec + 断言）→ `scripts/push-left-support.ts`（单件文档 + 整工程推送）。

- **不能直接镜像右件**：左右两件的基板开口槽与 10 个侧口边耳位置**完全相同**（槽 x∈[−475.23,−451.23]…[402.36,426.36]，边耳挂接 a=[bx,22.5]→[bx,3.5]、out=[−1,0]、13.04°、length 24.45712621、每耳 1×Ø8.2），**侧法兰孔却不同**：右件 +y 法兰 4 孔 / −y 法兰 8 孔；左件 **+y 法兰 0 孔 / −y 法兰 6×Ø9**。左右差异只在这 6 个孔（+y 侧无孔）。所以左件 spec = 右件 spec 结构 + 左件自己的 sideHoles。
- 提取配方（右件同款）：基板槽 = 大面（面积>70000、COM.z≈0）的非外轮廓 wires；边耳 = 面积 400–410、`n.z>0.9 && |n.x|>0.1` 的平面，`tangent = max-x 顶点且 y>20`，局部基 x=(0,−1,0)、y=(−cosα,0,−sinα)，attachment a=[bx,22.5]/b=[bx,3.5]、bx=tangent.x+4.75·sinα；侧孔 = 面积>30000 且 COM.y≈±45 的平面，id2 原 (−525,45,2)/x=(1,0,0)、id3 原 (525,−45,2)/x=(−1,0,0)、y=(0,0,1)。
- 返回折边：STEP 实测条带 y=30..40.25、z=34.5..37.25 → 90°、length 10.25、radius 2、reverse:false（stub 里是 length 2 / 180°）。
- 验证四件套（全部通过）：bbox [−525,−45,−8.32, 525,45,37.25] 全轴吻合；体积 523591.36 vs SW 523618.07（0.0051%）；SW `tessellate(0.35)` 顶点 7524 个 → f3d 网格 max 0.0018mm；f3d 顶点 37476 个 → SW 网格 max 0.0000mm；展开 26 孔（10 槽 + 6 侧孔 + 10 耳孔）。
- **假阳性坑（重要）**：`f.valueAt(随机 u,v)` 在**裁剪面外的参数矩形区**采样会得到面外的空中点，报出 2–4mm 偏差（曾把边耳区域判成不匹配）。改 `tessellate` 顶点采样后立刻归零——与第三节"参数矩形采样落在大孔内"同一坑，**面距离校验一律用 tessellate 顶点**。
- 圆柱 COM 不等于圆心（圆弧面 COM 偏 R·0.6R≈2.7mm）；孔位一律从面 wires 取，别用圆柱 COM 反推。

### 装配页：选中零件 → 特征树跳转
`Feudal3dAssembly.tsx`：树节点加 `data-tree-id`；3D 点选/选中变化时若 `!treeOpen` 则展开面板、`tab!=="tree"` 则切到层级页签；第二个 effect（依赖 `[selected,treeOpen,tab,snapshot]`，保证面板/页签状态生效后树已渲染）用 `treeListRef` + `CSS.escape(selected)` 查节点并 `scrollIntoView({block:"nearest"})`。id 含 `/`（子装配层级），selector 必须 `CSS.escape`。
