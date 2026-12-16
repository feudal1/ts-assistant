---
name: feudal3d-ai-draw
description: Feudal3D 公网 AI 全套操作说明（简体中文）：创建方块/圆柱/薄板；通过改 nativeBodies.operations 做切除/凸台/草图/旋转；草图识图；多零件装配与铰链；钣金/实体工作区；列项目与 PNG/真 3D 预览；含工程建模工作流程与自检（先定需求、先计划、逐件数值验收、装配配合/自由度、交付复核）及项目 id 持久化。
---

# Feudal3D AI（单一 skill：画 + 切 + 拉 + 装配 + 预览）

外部 AI / 助手用本 skill 操作 Feudal3D，**不必读应用源码**。所有建模能力集中在这一份文档（简体中文，方便人工检查）。

## 公网基址

- **AI_BASE** = `https://distinction-baskets-stereo-primary.trycloudflare.com`（本机 Windows cloudflared 穿透，无 Visit Site）
- 本 skill 镜像（Gist raw）：  
  `https://gist.githubusercontent.com/feudal1/23062ac03eb13fccda5fdf845ec27258/raw/skill.md`

### 请求头

当前 Cloudflare 快速隧道一般**不需要**额外头。若以后改回免费 ngrok，再加 `ngrok-skip-browser-warning: 1`，或先在浏览器点过 Visit Site。

```bash
AI_BASE=https://distinction-baskets-stereo-primary.trycloudflare.com
```

## 项目 id 会持久化（网页刷新不丢）

- `POST /api/feudal3d-ai/create` 与 `POST /api/feudal3d-project-save` 会返回稳定的 **`id`**（例如 `shiyu-cube-2`）。
- 文件保存在服务端 `feudal3d_projects/<id>.f3d.json`；浏览器刷新只丢会话，**不会丢项目文件**。
- 下次使用：记住上次的 `id`，或调用 `GET /api/feudal3d-ai/projects` 再列一遍；然后用  
  `GET /api/feudal3d-ai/document?id=…` / `preview?id=…`。
- create 响应里的 **`path`**（绝对路径）留给后面的 `project-write` 覆盖写入用。
- **创建项目时务必指定 `name`**（会变成稳定 `id`），并保存返回的 `id`。

---

## 0. 工程建模纪律（动手前先读）

> 本节把 SolidWorks 建模 Skill 的工程流程（只做真实零件、先定需求与计划、逐件校验、数值验收优先、装配查配合/自由度、交付前复核）落到 Feudal3D。**所有建模、改模、装配任务都适用。**

### 0.1 先定需求，再动手

- 动手前明确：用途与目标、单位（Feudal3D 一律 **mm**）、几何驱动尺寸、材料/配合/公差/紧固件/间隙等工程约束、制造或装配方式、要交付的产物。**缺关键信息且会影响几何、配合或安全时，说明缺什么并停下来问，不要编造数值。**
- 只做真实、可制造、功能正确的几何。不要用方块、示意体、装饰体或“视觉占位”冒充零件；多零件装配里每个物理零件都要有独立、可追溯的几何，不能用一个大块代替整组。
- 关键尺寸、标准件和规格（螺纹、轴承、法兰、板材厚度、紧固件等）要有图纸、标准或可靠厂家数据作依据，并在计划/交付里记下来源；不能凭记忆编造。非关键外观类默认值若由用户委托，要明确写出这是假设。
- Feudal3D 是几何建模器：**不提供**材料密度/强度/公差求解的自动校核。涉及这些结论时，由用户/标准给出依据，并在交付说明中写明没做哪些计算，不要自称已经验算。

### 0.2 先写计划，再改 JSON

在回复或本地笔记里写一个简短计划，再动模型：

- 工程 `id` / `path`、原点与坐标系（零件局部坐标 **mm**；装配 `transformSI` 平移 **米**）、基准；
- 特征顺序：基体 → 主结构 → 功能特征（孔/槽/凸台/旋转）→ 细节；每个特征的 `id` / `name` / `type` 与驱动尺寸、依据；避免后续顺序变化导致引用/切除失效；
- 如涉及材料、配合、公差、紧固、间隙、制造工艺：写清依据或假设；
- 装配组件清单、父子关系、固定件、配合/摆位方式、预期剩余自由度；
- 可量测的验收标准：体积、包围盒、关键中心距/深度/直径、干涉或间隙、所需交付文件清单。

轮廓必须闭合、不自交；坐标、轴向、深度、直径、宽高全部显式。Feudal3D 没有 SolidWorks 的草图约束求解器，本文的“完全定义”落实为：**没有隐含坐标，每个驱动尺寸都能复算，特征 `name` 与数值一致且能看懂**。

### 0.3 每个零件建模后立即验证

1. 用 `create` 建基体后读 `document`；全部特征写进 `operations`，改完**删掉 `evaluated`**；重新打开/预览触发求值后再读回。
2. 读回 `document` 自查：`operations` 的顺序、`type`、`name`，数量 ≤100，每个特征确实改变体积，`profile` 无自交，切除落在材料上；没有“没有改变实体”等失败。
3. **数值验收**：对每个 body 用 `evaluated.volumeMm3` 以及 `evaluated.positions` 算出的包围盒，与设计/图纸值对照。体积为 0 或 `evaluated` 缺失，表示未求值或失败，不能算完成。需要质量时，只有材料密度由用户/标准给出才换算，并注明来源。
4. **视觉复核**：三视图/示意图用 `preview-3view`（无需界面）；真 3D 用 `preview`（须打开界面）或 `view.png`。**图只能作视觉证据，不能替代 JSON、数值与尺寸检查。**
5. 保存/覆盖写盘（`project-write` 或 `project-save`）成功，并记下 `id`/`path`。一个零件没有验证并保存前，不要把它当作可交付件放进总装。

### 0.4 装配先保证零件，再查配合与自由度

- 装配开始前，所有零件都已保存且验证；`components` 用稳定 `path`，父子关系、`fixed`、`hidden`/`suppressed` 明确，通常**只有一个** `fixed:true`。
- `transformSI` 是列主序 3×4 + 平移（单位**米**，平移 = 毫米/1000）；局部坐标单位毫米。写入后读回，核对各实例位姿、父子关系，以及共用同一 `path` 的实例是否各自正确。
- Feudal3D 目前可靠的运动配合只有 `feudal3dHINGE`，且只有四杆拓扑（4 个组件、4 个铰链、恰好 1 个 fixed）才做运动求解；其他装配用 `mates: []` 做静态摆位。不要伪造配合或声称已有运动/自由度求解。
- HINGE 的 `parametersSI` 是局部坐标、单位**米**；装入后检查铰链两端组件一致、四杆拓扑完整，运动时不脱离（可在界面/演示中复核）。
- 装配验证：组件数、父子关系、位姿正确；有间隙/干涉要求时，用界面或可用数据/包围盒核对，不能只凭一张图说没问题；运动是否符合预期，或明确说明这是静态摆位、没有运动约束。
- 没有专用 API 的能力（装配 native 圆角、阵列、镜像、抽壳、跨零件布尔等）不要假装做了；用真实特征近似时，在交付说明里写清近似方式和限制，或停下来问。

### 0.5 交付前复核

- 报告：工程 `id`/`path`、最终特征序列摘要、可量测验收值（关键 body 的体积/包围盒/关键尺寸）、创建/读取/预览的结果、已用假设与来源、未验证或未做项。
- 预览/图片只是证据，不是数值验收的替代；数字对不上、缺 `evaluated`、有失败特征时，先修再交。
- 长任务记录：最终特征顺序、最终参数/脚本、可复现的错误与修复、非显而易见的经验，方便用户复用。
- 不要编造接口、字段或能力；本 skill 未列出的 endpoint 先从 `GET /api/feudal3d-ai` 索引查或停下来问，不要写进程序里假调用。

---

## 1. 操作总览

**没有**单独的 `POST /cut`、`POST /extrude` 这类接口。  
复杂切除 / 凸台 = 编辑 `feudal3d-assembly-2` 文档里 `parts[*].nativeBodies[*].operations[]`，再调用 `project-save` / `project-write`，可选再 `assembly-open` 推到界面。

| 操作 | 数据落点 | 公网可写？ |
|------|----------|------------|
| 建方块 / 圆柱 / 薄板 | `POST /api/feudal3d-ai/create` | 是（专用接口） |
| 圆孔 / 方槽 / 草图 / 旋转 的切与加 | `nativeBodies[].operations` | 是（改 JSON） |
| 基体 extrusion | create 或手写 body | 是 |
| 基体 revolve / sprocket | 仅手写 JSON | 是 |
| 手绘 → 轮廓 | `POST /api/feudal3d-sketch-to-3d` | 是（只返回 profiles） |
| 装配组件 / 位姿 | `components[]` + `transformSI` | 是（JSON） |
| 四杆铰链 | `mates[]`，`type=feudal3dHINGE` | 是（JSON） |
| 钣金 flange / cut / fillet | `parts[*].sheet` 或 `PUT /api/feudal3d-document` | 半支持 |
| 实体工作区 cutExtrude / fillet | `PUT /api/feudal3d-document` 的 `solid.features` | 半支持（写 last.json） |
| 真 3D 预览（相机截图） | `preview` / `view.png` | 只读（须打开界面） |
| 三视图 / 示意图 PNG | `preview-3view` | 只读（无需界面） |
| 边圆角 fillet（装配 native） | — | **缺**（可用 revolve 近似） |
| 阵列 / 镜像 / 抽壳 | — | **无** |

### 装配工程写入步骤

1. `GET /api/feudal3d-ai/document?id=…` 读出 JSON  
2. 修改 `operations`（改完后**删掉**该 body 的 `evaluated`）  
3. 覆盖写盘：`POST /api/feudal3d-project-write`，body 为 `{path, document}`（`path` = create 返回的绝对路径）  
4. 或另存一份：`POST /api/feudal3d-project-save`，body 为 `{name, document}`  
5. 推到界面：`POST /api/feudal3d-assembly-open`，body 为 `{snapshot: document}`（页面须打开 `/?initialTab=feudal3d`，约 60 秒有效窗口）

**注意：** `PUT /api/feudal3d-document` 写的是 `feudal3d_last.json`（上次工作区），**不是**项目库里的 `.f3d.json`。`assembly-open` 若目标文件已存在，**不会**用新 snapshot 覆盖磁盘——改特征请用 `project-write` / `project-save`。

---

## 2. API 速查

| 目的 | 调用 |
|------|------|
| Skill 文档 | `GET /ai/skill.md`（或本 Gist） |
| 简短说明 | `GET /llms.txt` |
| API 索引 | `GET /api/feudal3d-ai` |
| AI 项目列表 | `GET /api/feudal3d-ai/projects` |
| 全量项目列表 | `GET /api/feudal3d-projects` |
| 读工程 JSON | `GET /api/feudal3d-ai/document?id={id}` |
| **真 3D 预览**（WebGL/相机截图） | `GET /api/feudal3d-ai/preview?id={id}` → `image/jpeg` 或 `image/png`（须打开 Feudal3D 页） |
| 三视图 / 示意图 PNG | `GET /api/feudal3d-ai/preview-3view?id={id}` → `image/png`（按 document/ops 重画，无需界面） |
| 缩略图 | `GET /api/feudal3d-ai/thumb?id={id}` |
| 创建原始体 | `POST /api/feudal3d-ai/create` |
| 草图识图 | `POST /api/feudal3d-sketch-to-3d` |
| 另存项目 | `POST /api/feudal3d-project-save` |
| 覆盖写盘 | `POST /api/feudal3d-project-write` |
| 推装配到界面 | `POST /api/feudal3d-assembly-open` |
| 读/写上次工作区 | `GET` / `PUT /api/feudal3d-document` |
| 真 3D 截图 | `GET /api/feudal3d-view.png`（须已打开 Feudal3D 页面） |
| 界面入口 | `GET /?initialTab=feudal3d` |

**`preview` = 真 3D 渲染截图**（与 `GET /api/feudal3d-view.png` 同一套相机/WebGL 捕获），不是三视图。

- 调用 `GET /api/feudal3d-ai/preview?id=…` 时会：按当前工程 JSON 往界面挂打开/刷新，等待 WebGL 截图回传；响应头 `X-Feudal3d-Preview-Kind: 3d`。
- **必须**保持 `/?initialTab=feudal3d` 打开（建议聚焦），否则约 22 秒后 `504`。
- 只要旧缓存：`?cached=1` / `?noRefresh=1`（读 `.preview-3d.png`）。
- **三视图 / 示意图**请用单独接口：`GET /api/feudal3d-ai/preview-3view?id=…`（`X-Feudal3d-Preview-Kind: 3view`，按 document/operations 重画，无需界面）。

---

## 3. 创建原始体（box / cylinder / plate）

```bash
curl -sS -H "$H" -H 'Content-Type: application/json' \
  -d '{"name":"plate-1","shape":"plate","width":80,"depth":50,"height":3,"openInUi":true}' \
  "$AI_BASE/api/feudal3d-ai/create"
```

| 字段 | 说明 |
|------|------|
| `shape` / `type` | `box`（默认）、`cylinder`、`plate` |
| `name` | 文件名主干 → 稳定 `id`（**创建时一定要给**） |
| `width` | 毫米；圆柱可用 `diameter` |
| `depth` / `length` | 毫米；圆柱默认等于直径 |
| `height` / `thickness` | 毫米；plate 默认 2 |
| `openInUi` | 默认 true：写入待打开队列，方便界面弹出 |

返回字段：`id`、`path`（绝对路径）、`documentUrl`、`previewUrl`。

生成的 body：`type: "extrusion"`，`operations: []`；文档 `format: "feudal3d-assembly-2"`，单个组件 `fixed:true`。  
**create 不接受 operations**；打孔 / 凸台请看下一节。

```bash
# 真 3D（须界面打开）
curl -sS -H "$H" -o plate-3d.jpg \
  "$AI_BASE/api/feudal3d-ai/preview?id=plate-1"
# 三视图/示意图（无需界面）
curl -sS -H "$H" -o plate-3view.png \
  "$AI_BASE/api/feudal3d-ai/preview-3view?id=plate-1"
```

---

## 4. 实体特征：切除 / 凸台 / 草图 / 旋转

全部写入：`document.parts[partKey].nativeBodies[i].operations[]`。

### operation.type（类型枚举，代码里保持英文）

| type | 含义 | 必填字段 |
|------|------|----------|
| `cutCylinder` | 圆孔切除 | origin, axis, depth, diameter |
| `addCylinder` | 圆柱凸台 | 同上 |
| `cutBox` | 矩形切槽 | origin, axis, depth, width, height |
| `addBox` | 矩形凸台 | 同上 |
| `cutSketch` | 任意轮廓切除 | origin, axis, depth, **profile** `{x,y,loops}` |
| `addSketch` | 任意轮廓凸台 | 同上 |
| `cutRevolve` | 旋转切除 | origin, axis, **profile**（loops[0] 为 (r,z)） |
| `addRevolve` | 旋转凸台 | 同上 |

公共字段：`id`、`name`、`type`、`origin:[x,y,z]`（毫米）、`axis`（单位方向）、`depth`、`diameter`、`width`、`height`（用不到的填 `0`）。可选：`sketchPrim`、`planeOffset`。

坐标在**零件局部坐标系**，单位毫米；工具默认沿局部 Z，再旋到 `axis`。

### 标准流程

```bash
# 1) 有基体就直接读；没有先 create（务必记下 id 与 path）
curl -sS -H "$H" -H 'Content-Type: application/json' \
  -d '{"name":"my-part","shape":"box","width":40,"depth":30,"height":20,"openInUi":false}' \
  "$AI_BASE/api/feudal3d-ai/create"

# 2) 读 JSON
curl -sS -H "$H" "$AI_BASE/api/feudal3d-ai/document?id=my-part" -o /tmp/doc.json

# 3) 编辑：在唯一 nativeBody.operations 里追加特征，并删除 evaluated

# 4) 写回（覆盖）
curl -sS -H "$H" -H 'Content-Type: application/json' \
  -d @/tmp/write.json \
  "$AI_BASE/api/feudal3d-project-write"

# 或另存
curl -sS -H "$H" -H 'Content-Type: application/json' \
  -d '{"name":"my-part-cut","document":{...}}' \
  "$AI_BASE/api/feudal3d-project-save"

# 5) 推到已打开的 Feudal3D 页面
curl -sS -H "$H" -H 'Content-Type: application/json' \
  -d '{"snapshot":{...整份 document...}}' \
  "$AI_BASE/api/feudal3d-assembly-open"
```

`project-write` 的请求体：

```json
{
  "path": "/workspace/my_data/feudal3d_projects/my-part.f3d.json",
  "document": { "format": "feudal3d-assembly-2" }
}
```

约定 path：`/workspace/my_data/feudal3d_projects/<id>.f3d.json`（以 create 返回为准）。

### 特征 JSON 示例（40×30×20 方块）

```json
{
  "id": "center-hole",
  "name": "中心孔 Ø10",
  "type": "cutCylinder",
  "origin": [20, 0, -1],
  "axis": [0, 0, 1],
  "depth": 22,
  "diameter": 10,
  "width": 0,
  "height": 0
}
```

```json
{
  "id": "boss",
  "name": "凸台 Ø16×8",
  "type": "addCylinder",
  "origin": [20, 0, 20],
  "axis": [0, 0, 1],
  "depth": 8,
  "diameter": 16,
  "width": 0,
  "height": 0
}
```

```json
{
  "id": "slot",
  "name": "矩形槽 12×6×8",
  "type": "cutBox",
  "origin": [20, 0, 12],
  "axis": [0, 0, 1],
  "depth": 8,
  "diameter": 0,
  "width": 12,
  "height": 6
}
```

```json
{
  "id": "pocket",
  "name": "草图型腔",
  "type": "cutSketch",
  "origin": [0, 0, 10],
  "axis": [0, 0, 1],
  "depth": 5,
  "diameter": 0,
  "width": 0,
  "height": 0,
  "profile": {
    "x": [1, 0, 0],
    "y": [0, 1, 0],
    "loops": [[[5, -8], [35, -8], [35, 8], [5, 8]]]
  }
}
```

公网可参考的样例 id：`ASME-B16.5-CL150-NPS2滑套法兰`（多孔）、`王静图集-圆柱直齿轮LJT01.01`（cutSketch + cutRevolve）、`台虎钳`（大量 addBox / cutCylinder）。

### 硬约束

- 单个 body 最多 **100** 个 operations  
- 每个特征必须真正改变体积，否则会报「没有改变实体」  
- 轮廓不能自交；切除必须落在材料上  
- 改完 operations 后务必 **删除** 该 body 的 `evaluated`  
- create 会写 `.preview-3view.png` 示意图；**真 3D**请用 `GET .../preview?id=`（界面打开）或 `GET /api/feudal3d-view.png`；三视图用 `.../preview-3view?id=`  
- 不要发明 `POST /api/feudal3d-ai/cut`；不要把 `PUT /api/feudal3d-document` 当成项目库；不要跨零件做布尔运算

Body 类型还可手写：`extrusion` | `revolve` | `sprocket` | `importedBody`。

---

## 5. 草图识图 → 轮廓

```bash
curl -sS -H "$H" -H 'Content-Type: application/json' \
  -d '{
    "imageDataUrl":"data:image/png;base64,...",
    "widthPx":800,"heightPx":600,
    "spanMm":100,"depthHintMm":10,
    "partKind":"machined"
  }' \
  "$AI_BASE/api/feudal3d-sketch-to-3d"
```

- `imageDataUrl` 必填；`partKind`：`machined`（机加）或 `sheet`（钣金）  
- `depthHintMm`：机加 ≈ 主体高度；钣金 ≈ 板厚（图上若写了 T=，以图为准）  
- 出参 `profiles[]`：`{name, plane, origin, loops, depth, op}`，其中 `op` 为 `extrude` 或 `revolve`  
- **只返回轮廓，不写 `.f3d.json`**。后续把 profile 转成 `nativeBodies` 的 extrusion / revolve，或 `addSketch` / `cutSketch`，再 `project-save`，可选再 `assembly-open`  
- plane：`top` / `front` / `right`（世界坐标，毫米，Y 向上）

---

## 6. 多零件装配与铰链

### 打开 / 推送

```bash
curl -sS -H "$H" -H 'Content-Type: application/json' \
  -d '{"snapshot":{"format":"feudal3d-assembly-2"}}' \
  "$AI_BASE/api/feudal3d-assembly-open"
```

要求：`format` 必须是 `feudal3d-assembly-2`；界面打开 `/?initialTab=feudal3d`；pending 大约 60 秒有效。

### components[]（组件）

```json
{
  "id": "底座-1",
  "parentId": "",
  "name": "底座",
  "path": "feudal3d:底座",
  "configuration": "默认",
  "assembly": false,
  "suppressed": false,
  "hidden": false,
  "fixed": true,
  "transformSI": [1,0,0, 0,1,0, 0,0,1, 0,0,0, 1]
}
```

- `path` + `configuration` → `parts` 的键：`feudal3d:底座|默认`  
- 多个实例可以共用同一个 `path`，各自写自己的 `transformSI`  
- 通常只让 **一个** 组件 `fixed:true`  
- `transformSI`：列主序 3×4 + 平移（单位 **米**）+ 末尾 1；平移 = 毫米/1000  

几何在零件局部坐标系（毫米）；装配位姿只靠 `transformSI`。

### mates（铰链）

目前可靠类型只有：`feudal3dHINGE`。四杆机构拓扑（4 个组件、4 个铰链、恰好 1 个 fixed）才会做运动求解；其它情况用 `mates: []` 做静态摆位。

```json
{
  "id": "铰链A",
  "name": "机架-曲柄",
  "type": "feudal3dHINGE",
  "alignment": "swMateAlignALIGNED",
  "suppressed": false,
  "entities": [
    {"componentId": "机架-1", "type": "point", "parametersSI": [0, 0, 0], "parametersFrame": "local"},
    {"componentId": "曲柄-1", "type": "point", "parametersSI": [0, 0, 0], "parametersFrame": "local"}
  ]
}
```

`parametersSI` 是局部坐标，单位 **米**。样例：`GET .../document?id=四杆机构`。台虎钳等复杂装配常用 `mates: []`。

---

## 7. 预览与检查

| 目的 | 调用 |
|------|------|
| API 索引 | `GET /api/feudal3d-ai` |
| 列项目 | `GET /api/feudal3d-ai/projects` |
| 读 JSON | `GET /api/feudal3d-ai/document?id={id}` |
| **真 3D 预览** | `GET /api/feudal3d-ai/preview?id={id}`（须打开界面；`X-Feudal3d-Preview-Kind: 3d`） |
| 三视图 / 示意图 | `GET /api/feudal3d-ai/preview-3view?id={id}`（无需界面；`Kind: 3view`） |
| 当前窗口截图 | `GET /api/feudal3d-view.png`（不按 id；当前已打开的画面） |

- `preview` 会先按 id 刷新工程到界面，再截 WebGL；`cached=1` 读上次 3D 缓存  
- `preview-3view` 按 document/operations 重画正交/示意图 PNG，**不是** 3D  
- 检查特征：读 document，看 `nativeBodies[].operations[].type` / `name`  
- 样例 id：`shiyu-cube-hole3`、`ASME-B16.5-CL150-NPS2滑套法兰`、`台虎钳`、`四杆机构`

---

## 8. 钣金 / 实体「上次工作区」（与装配项目库分开）

```bash
# 读
curl -sS -H "$H" "$AI_BASE/api/feudal3d-document"
# 写（带版本校验：可传 baseRev）
curl -sS -H "$H" -H 'Content-Type: application/json' \
  -d '{"baseRev":1,"document":{"v":1,"workspace":"sheet"}}' \
  -X PUT "$AI_BASE/api/feudal3d-document"
```

写入目标是 `feudal3d_last.json`，不是 `feudal3d_projects/*.f3d.json`。要装进界面还需 `POST /api/feudal3d-view`（例如 `reloadLast`），且页面在线。

- 钣金 history.type：`baseFlange` | `edgeFlange` | `cut` | `fillet` | `linearPattern`  
- 钣金也可嵌在装配的 `parts[key].sheet`（替代 nativeBodies）；改完用 `project-write` / `assembly-open`  
- solid.features：`box` | `extrude` | `fillet` | `cutExtrude`（界面实体工作区重放树，**不是** assembly 的 `operations` 枚举）  

装配多零件打孔请走第 4 节，不要走本路径。

---

## 给助手的一句话

可以建零件、打孔 / 切槽 / 凸台 / 草图 / 旋转、识图、装配铰链；看结果用 `preview`（真 3D，须打开界面）或 `preview-3view`（三视图示意图）。复杂切拉靠改 JSON + `project-save` / `project-write`，不是独立的 cut / extrude HTTP 接口。创建时给 `name`，记住返回的 **`id`**（或再调 `GET .../projects`），刷新网页也能找回。先写计划再改模型，每件做完按 §0 做数值与视觉验收，装配查配合/自由度，未列出的能力不要假装有。装配级圆角 / 阵列仍缺专用 API。

---

## 参考来源

§0 的工程流程参考 **SolidWorks 建模 Skill**（`solidworks-design` 的 `SKILL.md` 与同目录 `AGENTS.md`；同源公开版：`Erfouni/solidworks-GPT-plugin`，MIT）。原 skill 的知识库联网、会话上报、SolidWorks 专用脚本不适用于 Feudal3D，这里只保留工程纪律与验收原则，并换成 Feudal3D 的字段与接口。
