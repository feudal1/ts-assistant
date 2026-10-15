# Feudal3D 装配工程从零出图经验（以 行星齿轮减速器 为例）

> 2026-10-15 会话总结。任务：用户说「找个机械用 feudal3d 画一下」，从零写脚本生成一台行星齿轮
> 减速器 `.f3d.json` 并推给 Feudal3D 装配页显示。结果：8 组件 / 6 零件 / 10 参数化实体全部绘制
> 成功，浏览器截图逐层验证（整机 → 藏壳体 → 藏行星架端盖看啮合）通过。
> 脚本：`scripts/build-planetary-gearbox.mts`；工程：`C:\my_data\feudal3d_projects\行星齿轮减速器.f3d.json`。

## 一、可复用的出图 SOP

1. **先抄现成脚本骨架**：`scripts/build-fourbar.mts`（带铰链运动副）、`build-bench-vise.mts`（静态装配，
   零件单独摆位）。套路 = 手写 `NativeBody[]` → manifold-3d 逐体 `evaluateNativeBody`（顺带打体积日志）
   → 组 `feudal3d-assembly-2` 快照 → 写盘。跑法：`npx tsx scripts/build-xxx.mts <输出.f3d.json>`。
2. **快照数据模型**（装配页 `Feudal3dAssembly.tsx` 直接消费）：
   - `components[]`：`{id, parentId:"", name, path, configuration, assembly:false, fixed, transformSI}`。
     `fixed:true` 只给一个（基准件）。**多实例共享零件**：同名 `path`（如 3 个行星轮共用
     `feudal3d:行星轮`），各自一套 `transformSI`。
   - `parts`：key = `feudal3d:<零件名>|<配置>`，值 `{nativeBodies:[…]}`。把求值结果 **烘焙进
     `body.evaluated`**（页面有 evaluated 就不再走 worker 二次求值，秒开）。
   - `mates`：没有可靠运动副就给 `[]`（见第四节）。
3. **transformSI 格式**（13 元素，世界位姿，米）：
   `[r00,r10,r20, r01,r11,r21, r02,r12,r22, tx,ty,tz, 1]` 列主序 3×4 + 平移**除以 1000** + 尺度。
   纯摆位用恒等旋转 + 平移；绕自身 Z 转 φ：`[cosφ,sinφ,0, -sinφ,cosφ,0, 0,0,1, tx,ty,tz, 1]`。
4. **坐标约定（正确性关键）**：bodies 一律在**零件局部坐标**里建模（组件原点 = 局部原点），
   `transformSI` 负责放到装配位。装配页对组件节点施加 transformSI、对体直接画 evaluated——
   老脚本（fourbar 连杆/摇杆）把 pivot 又加进 evaluated 又写进 transformSI，是**双重平移**隐患，别学。
5. **验证-推送闭环**（不出桌面就能看图）：
   ```bash
   node -e "fetch('http://127.0.0.1:8787/api/feudal3d-assembly-open',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({snapshot:JSON.parse(require('fs').readFileSync('<工程>','utf8'))})}).then(r=>r.json()).then(console.log)"
   ```
   Feudal3D 页轮询此接口弹出工程（**60 秒窗口**，页面加载慢就重推一次）。服务端在
   `server/chat-proxy.mjs` `/api/feudal3d-assembly-open`。前提 chat-proxy(8787) 在跑。
6. **浏览器截图验收**（control-browser 技能）：打开 `http://localhost:5173/?initialTab=feudal3d`。
   坑：层级树复选框是自定义控件，playwright `uncheck()` 会超时——直接 `tab.cua.click({x,y})` 坐标点；
   列表滚动 `tab.cua.scroll` **必须带 `scrollX:0`**（缺了直接校验报错）。逐个隐藏外壳件看内部啮合，
   看完记得勾回来再交付。首帧可能还没画完，视口空白先等 1~2 秒再截图。

## 二、几何/布尔踩坑（本次核心坑，报错见文末）

1. **轮廓多边形必须「沿边界单调走」**：`ExtrudeGeometry`（earcut）对来回重叠的边会输出重叠三角形，
   manifold 判 `Not manifold`，页面上报「源实体边界未闭合」。本次齿面 `flank` 把端点先推、中点后推，
   边界 A→B→中点(在 AB 上)→…直接自重叠。**修法：中间点在前、端点在后**。
2. **手写线段自检不可靠**：naive 相交检测在共端点/近共线段上一堆误报（连求值成功的内齿圈都报 96 处）。
   隔离复现办法：同一份 loops 手搓 `THREE.Shape → ExtrudeGeometry → kernel.Mesh`（多 shape 时
   **非索引几何，`g.index` 可能为 null**，要兜底 `Uint32Array.from({length:pos.count},(_,i)=>i)`），
   以 manifold 接受与否为准。
3. **齿根半角钳制**：`aRoot ≤ (根圆周节弧 − 0.8mm) / (2·rf)`，否则相邻齿根谷宽度 ≤0，谷弧反向。
4. **布尔特征零变化即报错**：`evaluateNativeBody` 要求每个 operation 体积有变化（「没有改变实体」），
   切/加的位置要先算好确实落在材料上。单体操作数 ≤100、depth>0。
5. **跨体/跨零件不布尔**：同零件多体（销+盘、轴+齿轮）直接重叠建模即可，内藏面不可见不用管；
   跨零件干涉也不报错——干涉/间隙全靠摆位自己控制。
6. **防共面 z-fighting**：钉子顶端别与盘面齐平（销多穿出 4mm 当轴肩）；addCylinder 凸台外径别与
   基体外径齐平（±1mm 错开）。
7. **revolve profile**：`(r,z)` 简单闭合多边形，**避免 r=0 的点**（lathe 退化为重叠三角形），
   空心轴用小孔 r（如 Ø10）代替实心到轴。

## 三、行星轮系速查（这次用的参数）

- 条件：`z_r = z_s + 2·z_p`（同心），`(z_s + z_r) / 行星轮数` 为整数（装配）。本次 12/18/48、3 行星轮。
- 中心距 `a = m(z_s+z_p)/2` = 30；行星轮分布圆上 120° 均布。
- **齿相位可以全零**：接触线方向上「行星轮齿槽 ↔ 太阳轮齿/内齿圈齿」互补即可。推导：行星轮两侧
  接触线夹 180° = 9×20° 节距（z_p=18 偶数 → 两侧同特征），取「两侧都是齿槽」，则太阳轮要在
  270/330/90 处有齿（节距 30° 整除 ✓）、齿圈要在 90/210/330 处有齿（节距 7.5° 整除 ✓）——
  三者齿中心都放 0° 相位自然满足。不满足时给行星轮实例的 transformSI 加自转角对齿。
- 齿形用「圆弧齿顶/齿根 + 20° 斜齿面」近似渐开线，display 级完全够；每齿约 11 点（谷 3 + 面 2×2 + 顶 4）。

## 四、运动副现状（决定「静态出图」还是「动起来」）

- `feudal3dHINGE` 只解**四杆拓扑**（`feudal3dHinge.ts findFourBar`：恰好 4 组件、4 铰链、1 固定件，
  地杆×2 + 连杆×1），其它布置不求解。
- 其余一律静态摆位（台虎钳先例）：`mates: []`，零件可在页面单独拖动试装。轴向转动副（丝杆、轴系）
  现阶段没有，别在这上面浪费时间。

## 五、报错速查

| 报错 | 根因 | 处理 |
|------|------|------|
| 源实体边界未闭合，无法进行可靠切除 | 轮廓多边形自交/边重叠（earcut 出重叠三角形） | 查点序单调性（二节 1） |
| 「xxx」没有改变实体 | 切/加特征没落在材料上 | 核对位置尺寸 |
| ManifoldError: Not manifold（隔离复现时） | 同上或法向混乱 | 修轮廓； ExtrudeGeometry 后 `signedVolume<0` 要翻索引 |
| 页面推了快照没反应 | 60 秒窗口过期 / 8787 没起 | 重推；`netstat :8787` |
