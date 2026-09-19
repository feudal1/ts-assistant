# SolidWorks 插件命令桥（sw-ai / TS AI）

本文档供 **`npm run sw-ai`**（`scripts/sw-ai`）维护者与 LLM 使用：说明本机插件如何通过命名管道暴露命令，以及与本 CLI 的协作方式。

<!-- SW_AI_LLM_BEGIN -->

### SolidWorks 桥接（本 CLI 必读）

- **前提**：Windows；SolidWorks 已打开且 `csharp_sw/sw_plugin` 插件已加载；命名管道 `my_c_sw_command_bridge_v1` 可用（插件连接 SW 后启动）。
- **本 CLI 不负责手写管道协议**：会话循环里已通过 `SwCommandBridgeClient` 调用 `list_commands`、`execute_command`、`create_variant` 等。你（模型）**不要编造 JSON 管道报文**；应指导用户用自然语言触发已有意图，或说「列一下你能执行的命令」让用户刷新列表。
- **诚实准则**：只有用户对话上下文里出现「动作成功」「已执行命令」等**明确成功观察**时，才能说「已经执行」；否则说明「需要先在 SW 里打开对应零件/装配/工程图」或「可以说具体一点以便匹配命令」。
- **命令如何匹配**：插件命令注册为 `name`（英文键）与 `localizedName`（本地化键），执行时二者任一命中即可（忽略大小写）。用户说「导出展开」「转 dwg」等会由程序侧模糊匹配；匹配不准时让用户说「列命令」或更具体的 **name**（如 `exportdwg`、`drw2dwg`）。
- **机型 / 方程式**：创建机型、采集装配体方程式、列/改当前机型方程式等走**结构化动作名**（不是普通绘图命令），详见下文「结构化动作」表。
- **文档类型**：装配体-only、零件-only、工程图-only 的命令必须在 SW 里打开对应文档；**实体右键类命令（常见 ID 200x）**通常需要先在图形区选中实体。
- **自动执行**：开启自动执行时，程序按匹配分阈值决定是否直接执行或先确认；未命中时不要假装执行。
- **喷漆标注（勿说只能手动）**：`mark_painted_parts_batch` 可按装配体 BOM 名称关键字批量标注子装配体（默认 `onlySubAssemblies=true`）：写入喷漆件向量库 + 文档自定义属性「喷漆颜色」（如 `RAL7001灰色`；口语 `7001`/`喷漆7001` 可自动规范）。单件用 `mark_painted_part`；按零件名查询/标注用 `assembly_part_by_name`（`partName`/`keyword`；无 `paintColor` 只查询；有 `paintColor` 则标注；默认 `onlySubAssemblies=false`）。调用前须打开并保存顶层装配体；勿改用「表面处理」「油漆编号」等非插件字段。
- **AI 工作流程**：编号手册在 `scripts/sw-ai/NN-*.md`（如 `06-mate-clone.md` = 滚筒-链条配合复制）。用户说「执行 AI 工作流程 N」→ 读对应编号文件按手册执行；tool 步骤用下表 action 经 `pipeRequest` 调用，「AI 核对」节点由你（模型）看图自行裁决，不必等外部确认。
- **调用日志**：`pipeRequest` 每次调用自动落盘 `E:\my_data\ai_workflow_runs\calls.jsonl`（`runLog.ts`；响应截图/预览图存 `images/`，日志只记路径，Electron「AI 工作流程」页·调用日志面板回显）。执行工作流程时参数带 `_wf:{num, step, note, images}` 标注归属（只进日志，插件收不到）；流程开始/AI 核对/结束用 `runLog.js` 的 `logWorkflowEvent({event:'start'|'ai'|'end', num, step, pass, note, images})` 打点。

<!-- SW_AI_LLM_END -->

---

## 传输与协议摘要

- **管道**：`\\.\pipe\my_c_sw_command_bridge_v1`，单行 UTF-8 JSON 请求，单行 JSON 响应（与 `pipeBridge.ts` 一致）。
- **Electron / HTTP**：见 `my_typescript/src/swMcpClient.ts`、`server/sw-bridge-proxy.mjs`；纯 CLI 直接用命名管道即可。
- **my_data 数据根（每台电脑自设，不进 git）**：C# 插件 `DataPaths`、`server/*.mjs`、`scripts/sw-ai/runLog.ts getMyDataRoot()` 统一读用户级环境变量 `SW_DATA_DIR`（旧名 `MY_DATA_DIR` 兼容；都没有时默认 `E:\my_data`）。新电脑 setup：`setx SW_DATA_DIR <本机数据目录>` 后重启 SolidWorks / chat-proxy 生效。BOM/尺寸等 SQLite 库、调用日志、feudal3d 项目文件都在这个根下。

### 常用 action（插件 `CommandBridgeServer`）

| action | 说明 |
|--------|------|
| `ping` | 探活 |
| `create_guide_roller` | 新建尼龙导向滚轮并保存 SLDPRT/STEP，不覆盖已有文件。`documentPath` 必填；`arguments` 可传 `templatePath`、`outerDiameterMm`/`lengthMm`/`boreDiameterMm`/`seatDiameterMm`/`seatDepthMm`/`edgeRadiusMm`（默认70/120/27/47/14/8 mm，圆角0表示直角）。两端沉孔分别写入+0.030/+0.015 mm尺寸公差，材料属性为尼龙、数量4；默认R8来自本次用户确认，其他图纸应核对R值。按平面类型、法向、位置唯一识别端面；测量圆柱面检查同轴与孔深、检查单实体及重建状态。响应`data`含实测尺寸/圆柱面区间/公差及文件路径。可传`arguments.inspectConnection=true`只读连接诊断。 |
| `create_hex_step_shaft` | 新建并保存单实体六角阶梯轴（SLDPRT + STEP，不覆盖文件）。`documentPath` 必填；`arguments` 可传 `templatePath`、`acrossFlatsMm`/`hexLengthMm`/`shaftDiameterMm`/`shaftLengthMm`（默认 24/95/20/120 mm）。两端固定 ISO M12×1.75 深24、M16×2 深32，底孔深30/38、118°钻尖为建模假设；使用孔向导与装饰螺纹，圆轴尺寸写入 −0.03/−0.05 mm 公差。材料牌号未指定；表面处理属性镀锌、数量属性2。响应 `data` 含实测总长/对边、孔参数与输出路径；失败保留新建文档供检查。 |
| `feudal3d_build_model` | Feudal3D 特征列表 → 新建零件并保存 SLDPRT+STEP（不覆盖已有文件）。`documentPath` 必填；`arguments.features` 按建模顺序每项：`{type:"box", name, pos[3], size[3]}`（pos=最小角）或 `{type:"extrudeRect"/"extrudeCircle"/"extrudePolygon", name, o[3], n[3], ax[3], depth, outward}` + 形状参数（矩形 `cx,cy,w,h`；圆 `cx,cy,dia`；多边形 `pts:[[u,v]…]`，均为草图平面内坐标）。`extrudeRectTube`（空心方管）：`{type:"extrudeRectTube", name, o[3], n[3], ax[3], cx, cy, w, h, wall, depth, outward, fillets?}`——外矩形+内腔矩形嵌套两环同一草图一次凸台拉伸（内环成孔），`wall`=壁厚；`fillets:[{u,v,radius}]` 为外角圆角（u/v=外角草图坐标），内角圆角自动按 radius−wall 派生（转角壁厚不变），radius 必须大于 wall。坐标 mm、y 向上；逐特征「选法线轴匹配的标准基准面（前视±Z/上视±Y/右视±X，空草图实测法线验证）→ CreatePlaneAtOffset3 偏移 → 草图（ModelToSketchTransform 换算）→ 凸台拉伸（方向按草图法线与期望方向点乘定 Flip）」。只支持 ±X/±Y/±Z 轴对齐法线（Feudal3D 生成面均为轴对齐）。特征可带 `fillets:[{u,v,radius}…]`（草图平面内角点坐标+半径 mm）：全部拉伸完成后逐条按角点世界坐标找平行于拉伸方向的竖直边线并 `FeatureFillet3` 生成圆角特征（命名 `<特征>_圆角N`；box 带圆角时前端换算成等价矩形拉伸下发）。`arguments.expectedBBoxMm` 可选 6 数组，建模（含圆角）后与实测包围盒核对（偏差 >0.3mm 报错）。响应 `data` 含 documentPath/stepPath/solidBodies/bboxMm/check/features/fillets（圆角特征名列表）；失败保留新建文档供检查。前端入口：Feudal3D 页「生成到 SolidWorks」按钮（`src/feudal3dSwBuild.ts`）。 |
| `list_commands` | 当前插件注册的全部命令（权威列表） |
| `list_actions` | 机型/项目相关内置动作说明 |
| `sample_assembly_mate_point_cloud_preview` | 当前装配体零件点云；`summaryOnly=true` 只返回点数/包围盒 |
| `sample_part_face_point_cloud` | 当前零件各面三角网格 + 边环 + 已标注/拓扑召回名称；可选 `documentPath` |
| `list_part_face_label_catalog` | 面名称类别（默认含轴承孔面/普通孔面/配合面/轴承轴面/外攻牙面/内攻牙面及各类公差）和已标注零件 |
| `add_part_face_label_category` / `delete_part_face_label_category` | 增删面名称类别；删除会清掉该名称的面标注 |
| `set_part_face_category_tolerance` | 为面名称类别设置上下偏差（`faceLabel` + `upperDev`/`lowerDev`，单位 mm；两边空则清除）。`new_drw_cnc` 标注该类面时写入工程图尺寸上下公差 |
| `label_part_face` | 把选中面名称写入 `topology_labels.db`（`faceIndex` + `faceLabel` 如 轴承孔面；可选 `bodyName`） |
| `list_tools` | MCP 风格列表（含 `sw_cmd_{Id}`） |
| `execute_command` | `commandName` = `name` 或 `localizedName` |
| `call_tool` | `toolName` + `arguments`（插件侧 MCP） |
| `invoke_action` | `actionName` 为结构化动作或命令名 |
| `query_plugin_logs` | 查 `plugin_logs.db`（`keyword`/`search`、`recordId`、`summaryOnly`、`limit`；别名 `list_plugin_logs`）。`register_mate_annotation` 等过程日志不进对话窗口，用本动作查。 |
| `list_assembly_mates` | 特征树配合（含零件名/实体）；`latestInsertedMateGroups` 为按组件 ID 最近插入的顶层件；`latestInserted=true` 只返回后者；可选 `limit`、`mateNames` |
| `insert_assembly_component` | 向已打开装配体插入 .sldprt/.sldasm（`componentPath`；可选 `assemblyPath`；默认插到原点，插入后自动保存装配体） |
| `capture_active_view` | 截取当前图形窗口 PNG（不改视角；可选 `destinationPath`；响应 `screenshotPath`；别名 `screenshot_active_view`） |
| `locate_dimension` | 在图形区定位尺寸：`dimensionFullName`（可选 `documentPath`/`destinationPath`）；选中该尺寸并缩放到选区（草图未显示时自动进入所属草图编辑，阵列数退化为选中所属特征），响应 `screenshotPath`/`screenshotDataUrl` 定位截图；别名 `show_dimension` |
| `export_dimension_visual` | 尺寸可视化：`dimensions` 列表（每项 `{dimensionFullName, label, colorHex}`，label/colorHex 可选；可选 `documentPath`）。导出当前模型 GLB（原生 SaveAs，按文件修改时间缓存在 %AppData%\SolidWorksAddinStudy\dimension_visual_glb），并逐尺寸提取标注几何（标注线/箭头/参照点；阵列数尺寸补种子特征面三角网「区域」；草图未显示时短暂进草图读取后退出），响应 `dimensionVisualGlbPath` + `dimensionVisualRows`（`lines` 每条 [x1,y1,z1,x2,y2,z2]、`points`、`labelAnchor`、`regionVertices`/`regionIndices`，模型空间米，与 GLB 同坐标系）。前端 AI 尺寸映射面板据此在 GLB 上画线/画区域显示 AI 预测尺寸 |
| `visualize_mate_faces` | 采样配合实体点云并写入历史 PNG（不改 SW 颜色；`keyword` 过滤零件名；响应 `mateFaceVisualRows` / `screenshotPath`）。**加配合前先看面是否正确。** `copy_mated` / `stagger` / `restore` 成功后也会自动存一条。 |
| `visualize_planned_mate_faces` | 配合前拟用面预览：`mateNames`（如 `["重合158"]`）+ `replacements`（源组件短名→目标组件短名，如 `{"11齿26节-21":"11齿26节-22","滚筒08A-1-双塔-17":"滚筒08A-1-双塔-16"}`），把现有配合的引用实体映射到目标实例后采样 GLB+点云（不新增/修改配合）。replacements 值可带旗标：`@同向`=双塔另一层同方向最远端面（如 `滚筒08A-1-双塔-16@同向`）；`@就近`=换成与端面平行距离最近的替代面（默认不用，拓扑映射面即正确面）。历史 `source=planned_mate`；GLB 可用 `scripts/render-mate-face-visual.mjs` 离屏渲染成面片预览 PNG，`--combine <out.png> --labels 行1,行2 "json|零件,零件|配合名" json2` 可把多行多格合成一张四宫格对照图（如现有重合158 vs 拟用新建） |
| `list_mate_face_visuals` | 列出配合面核对历史（`E:\my_data\mate_face_visuals`；可选 `keyword`；响应 `mateFaceVisualHistoryRows`） |
| `read_mate_face_visual` | 按历史 id 读取点云（`argument` 或 `keyword` 为 id） |
| `sync_whole_machine_part_bom` | 从当前装配体收集已标注整机的零件 BOM 写入备料计算库（不导出 Excel；可选 `assemblyPath`） |
| `calculate_part_quantity` | 计算零件数量（**与「刷新模型」BOM「数量」列同源算法**，复用 CollectPartRowsForTaskPaneAsync）：`partName`/`keyword` 必填（先精确同名、未命中退回包含匹配；可选 `assemblyPath`）。响应 `partQuantity`：`totalQuantity` 合计 + `sources[]` 数量来源（每行 `partName`/`partPath`/`category`/`quantity`/`quantityText` + `liveInstancePaths` 未压缩实例父链如 `顶层装配-1/子装配-2/零件-3` + `suppressedInstancePaths` 压缩实例单列）；`message` 一句话给合计与「未压缩/压缩」实例数。用于核对「BOM 数量与实际件数不一致」（如 BOM 6 实际 4，来源明细能看出多在哪一处/是否压缩被剔除） |
| `add_part_drawing_info_table` | 为零件工程图添加/重建右下角零件信息表（**newdrw「添加表格」独立方法**，同口径但不重建视图、不重跑标注；多实体逐 sheet 用「零件名-实体名」+ 实体专属板厚属性，单实体先写文档级「材料」属性再默认 `$PRP/$PRPSHEET` 链接；镜像零件在表上方插独立大字注释；完成后静默保存零件与工程图）。`partPath` 必填（活动文档已是目标工程图时可省略，自动反查引用零件；可选 `assemblyPath`）。工程图不存在时报错提示先跑 `run_part_drawing_newdrw`。用于表格缺失/被删/材质数量过期时单独修复，不必重跑整个 newdrw |
| `set_part_category_override` | 人工改零件 BOM 类别并写库（`bom_workflow.db` 表 `bom_part_category_overrides`）：`partName` + `partPath`（可选）+ `category`（钣金件/管件/机加件/外购件/组合件/其他；空串=清除覆盖恢复自动识别）。自选下料页刷新与钣金/方管导出筛选会优先采用覆盖类别 |
| `list_part_category_overrides` | 列出全部类别覆盖（响应 `partCategoryOverrides`：`partName`/`partPath`/`category`/`updatedAt`） |
| `export_assembly_glb` | 把装配体用 SolidWorks 原生 SaveAs 导出整机型 GLB（Draco 压缩，节点名=组件实例名）并按装配体修改时间缓存于 `%AppData%\SolidWorksAddinStudy\assembly_glb`（可选 `assemblyPath`；响应 `assemblyGlbPath` / `assemblyPath` / `assemblyGlbComponentRows`）。自选下料页「3D 选件视图」用它在网页端点零件勾选下料，不必在 SolidWorks 里选中；首次导出约半分钟，之后缓存秒回 |

结构化动作示例：`create_variant`、`capture_assembly_equations`、`list_current_variant_equations`、`update_current_variant_equation`、`get_work_projects_xml`、`set_work_projects_xml`、`get_bound_assembly`、`set_bound_assembly`、`list_assembly_part_file_paths`（列出装配体各零件 SLDPRT 与同级 SLDDRW 路径，可选 `keyword` 过滤零件名）、`mark_painted_part`（单件标注喷漆：向量库 + 文档「喷漆颜色」，`documentPath`、`paintColor`）、`mark_painted_parts_batch`（批量：按 `keyword` 过滤子装配体名 + `paintColor`，默认 `onlySubAssemblies=true`）、`assembly_part_by_name`（按 `partName`/`keyword` 查询或标注喷漆件；无 `paintColor` 查询，有则标注）、`calculate_part_quantity`（计算零件数量：与「刷新模型」BOM「数量」列同源算法，`partName` 必填；响应 `partQuantity.totalQuantity` + `sources[]` 数量来源/实例父链）、`add_part_drawing_info_table`（为零件工程图添加/重建右下角信息表，newdrw「添加表格」同口径不重建视图；`partPath` 必填，活动工程图可省略）、`list_part_equations`、`apply_part_equation`（改零件全局变量方程式，支持 `equationDelta`）、`lookup_type4_deduction`（查 Type=4 板厚→扣除表，`thicknessMm` 如 2.75→4.6；省略返回完整表）、`calc_fixed_beam_mount_hole_length`（固定梁实际长度，中心距默认 95 mm，可传 `centerDistanceMm`；11 齿 65–中心距、14 齿 75–中心距；`designLengthMm`；返回长度 + 离边=调整量÷2）、`apply_fixed_beam_equations`（按 11 齿规则计算并写入固定梁零件方程式：总长、离边、孔数=段数+1、中心距；`designLengthMm` + `keyword`/`documentPath`）、`apply_power_roller_line_equations`（动力滚筒线整体改：固定梁+链条护板 11 齿规则 + 拉杆方管「拉杆总长」= 设计总长 − (离边+中心距+81.25)×2，离边来自 11 齿计算；`designLengthMm` + `centerDistanceMm` 必填）、`pack_model`（装配体同名子文件夹 + 单一文件夹 Pack and Go；`copySheetAndTubeFolders=true` 复制同级钣金/方管）。

**缺 action 时**：允许在 `CommandBridgeServer.cs` + `share/src` 新增桥接方法；改完后用 `.vscode/scripts/reload-sw-plugin.ps1` 重载（不必重启 SW），详见 `.cursor/rules/solidworks-plugin-bridge.mdc`「开发重载」。

零件类别查询：`query_current_part_category_type`（也可用 `action` 直调或 `call_tool` / `toolName`），无参数；零件窗口用当前活动零件，装配体须在图中选中目标零件上的对象；响应含与 BOM「类别」一致的 `partCategoryType`、可选 `topologyAnnotatedPartCategory`（拓扑库用户标注）、`bomPartDimensionDisplay`、`topologyPartRegistered`、`resolvedPartPath`。

---

## 命令 ID / 名称对照（静态参考）

以 **`list_commands`** 实时结果为准；下表便于搜索。

### function.cs（命令栏类）

| Id | name / localizedName | 提要 |
|----|----------------------|------|
| 1001 | asm2export / 导出展开 | 装配体批量展开 |
| 1047 | asm_export_selected_expand_clipboard / 选中零件导出展开→剪贴板 | 装配体选中零件：导出展开 DWG 并复制到剪贴板 |
| 1002 | exportdwg / 导出展开 | 零件展开 DWG 并复制到剪贴板 |
| 1003 | drw2dwg / 工程图转 DWG | 当前工程图转 DWG |
| 1004 | newdrw / 新建工程图 | 零件新建工程图 |
| 1005 | new_drw_cnc / 新建工程图 | 零件/装配体新建工程图 |
| 1006 | opendwg / 打开 DWG工程图 | |
| 1008 | asmnewdrw / 新建装配体工程图 | 三视图 + BOM；有爆炸视图时各视图按爆炸状态显示、右下角加爆炸等轴侧，三视图与等轴侧统一按包络自适应缩小 |
| 1009 | asm2check / 装配体批量检查展开 | 刷新出图状态 + 按 body 板厚 K 检查 |
| 1046 | asm2fix_bends / 装配体批量修正折弯K | 按 body 板厚写回各钣金件（展开前置） |
| 1010 | checkkfactor / 检查K因子 | 零件 |
| 1011 | export_bom_assembly / 导出BOM（装配体） | |
| 1012 | export_bom_parts / 导出BOM（零件） | |
| 1013 | export_step_all_parts / 导出STEP（全部零件） | |
| 1015 | copyfile / 复制DWG文件到剪贴板 | |
| 1016 | dimension_bends / 标折弯尺寸 | 工程图 |
| 1017 | copy_current_sldprt / 复制当前零件 | |
| 1018 | check_name_size_match / 名称尺寸匹配替换 | 装配体 |
| 1019 | asm_all_drw2dwg / 工程图转DWG（全部DRW） | 装配体 |
| 1020 | export_step_square_tube / 导出STEP（方管） | |
| 1021 | export_bom_tube / 导出BOM（方管） | |
| 1022 | export_bom_sheet_drawing / 导出BOM（钣金重量喷漆面积） | 一行/零件，底部合计行算喷漆面积（m²）与总重量（kg），「装配体名_重量喷漆面积BOM.xlsx」 |
| 1044 | export_bom_sheet_blanking / 导出BOM（钣金下料） | 一行/实体，「装配体名_下料.xlsx」 |
| 1045 | export_bom_assembly_hierarchical / 导出喷漆bom | 一级子装配体合并行 + 二级零件三列，「装配体名_喷漆.xlsx」 |
| 1084 | export_bom_assembly_hierarchical_material_prep / 备料BOM（喷漆版） | 按 1045 代码重新生成并追加「备料数」列，「装配体名_备料BOM（喷漆版）.xlsx」 |
| 1048 | export_bom_assembly_hierarchical_merged / 导出BOM（多装配体层级合并） | 多选装配体，逐个 1045 后合并为「钣金\装配体名_层级合并.xlsx」 |
| 1023 | set_selected_view_bend_note_size / 选中视图折弯注释字号 | 工程图 |
| 1058 | check_selected_view_arc_bend_clearance / 选中视图圆弧折弯距检查 | 工程图：圆心到折弯>2×板厚+圆半径 |
| 1024 | close_delete_drw / 关闭并删除工程图 | |
| 1025 | export_selected_subasm_sldprt / 导出选中子装配体为SLDPRT | |
| 1026 | fix_bends_kcheck / 修正折弯K | 钣金 |
| 1027 | copy_last_exported_subasm_sldprt / 上次导出机型SLDPRT→剪贴板 | |
| 1043 | part_drawing_bulk_drw2dwg / 导出全部钣金工程图 | 装配体；仅 BOM 钣金件同名 SLDDRW→DWG（装配体侧，不含展开下料） |
| 1083 | part_drawing_bulk_drw2dwg_prep_zero / 导出0备料钣金工程图 | 装配体；仅手动备料数量为0的 BOM 钣金件同名 SLDDRW→DWG（装配体侧） |
| 1085 | export_tube_bom_step_prep_zero / 导出0备料方管BOM+STEP | 装配体；仅导出手动备料数量为0的方管 BOM 与 STEP |
| 1086 | export_material_prep_zero_bom / 导出备料为0零件BOM | 装配体；仅导出手动备料数量为0的零件 BOM，并添加备料数量列 |
| 1087 | export_paint_material_prep_zero_bom / 导出备料为0喷漆BOM | 装配体；仅导出手动备料数量为0的喷漆 BOM，并添加备料数量列 |

### body_context_menu.cs（实体右键，需选中）

| Id | name / localizedName |
|----|----------------------|
| 2001 | new_drw_menu / 实体新建工程图（钣金；选中组件打开后出图） |
| 2002 | mark_painted_part_menu / 标注为喷漆件 |
| 2003 | export_selected_to_step / 实体导出STEP |
| 2004 | check_k_factor / 实体检查K因子 |
| 2005 | modify_equations / 实体修改零件尺寸 | 独立新文件按新尺寸命名（名称最大数→新包围盒最大边，同 asm2bom 规则；一致/无数字/取不到框时弹窗必填新名，取消则中止并清理）并切换装配体引用后改尺寸（原文件不变，临时文件即时改名、交付不带 _副本/_临时 后缀；返回信息含改名与引用切换清单） |
| 2006 | new_drw_cnc_menu / 新建cnc图纸 |
| 2007 | mark_square_tube / 标注为方管 |
| 2008 | fix_bends_kcheck_menu / 实体修正折弯K |
| 2009 | mark_part_for_deletion / 从拓扑库删除零件 |
| 2010 | query_current_part_category_type / 查询零件类别 |
| 2011 | delete_painted_part_menu / 删除喷漆件标注 |

远程 MCP 调用可使用工具名 **`sw_cmd_{Id}`**（无参数，依赖当前文档与选择）。
