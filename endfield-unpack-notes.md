# 终末地资源解包经验（以息壤龙泡泡进办公空间为例）

> 2026-10-16。目标：从现网客户端抽出「息壤龙泡泡」网格，放进办公空间模型库。
> 结果：lod0 在 `C:\my_data\endfield_mods\models\息壤龙泡泡\longpaopao_lod0.obj`（2980 顶点 / 4926 三角面）。它是物品，出现在物品栏，不进「人物」。
> 结论先说：**不要用 UnityPy 重写 CAB 头。** 原始 `.ab` 交给 AnimeStudio CLI（游戏名 `ArknightsEndfield`）即可。下面的弯路是为了说明为什么。

## 一、下次直接走的路径

1. **客户端与工具**
   - 游戏：`E:\Arknights Endfield\Endfield_Data\StreamingAssets\VFS`（另有 `Endfield_Data\Persistent`，布局差一个版本，见下）。
   - 读取器源码：`C:\Users\Administrator\.cache\EndfieldStudio-main`（Endfield 分支的 AnimeStudio）。
   - 已编译 CLI：`AnimeStudio.CLI\bin\Release\net9.0-windows\AnimeStudio.CLI.exe`。
   - 本次脚本在 `E:\tmp\endfield_extract\`（`vfs.py` / `bundle.py` / `catalog.json`），不在 git 里。格式以 C# 为准，Python 只适合切文件、不适合当最终解析器。

2. **从名字找到包**
   - `.blc` 是块目录：头 12 字节 nonce，其余 ChaCha20（counter 从 1 起）。解出来是 chunk 列表；物理数据是同目录 `<md5>.chk`。
   - StreamingAssets 是 v5：每个文件都有 `iv`，加密文件在 iv 后再跟 8 字节。Persistent 是 v4：iv 只在加密时出现，另外有 file tag。解析器必须按版本分支，不能一套读两边。
   - LZ4 字面量会把资源名留在 **chk 原始字节**里。直接 grep 名字（如 `longpaopao`），再用目录里的 `off/len` 映射回具体 `.ab`。grep 必须带上 chk 文件名，否则偏移无法回指。
   - 完整名字（`p_npc_general_item_longpaopao_a_01.prefab`）常被 LZ4 切段，压缩字节里只有短词。短词命中后让 CLI 报资源名，不要在压缩流里死磕全名。
   - 本次 46 个包命中 `longpaopao`。网格在 `Data/Bundles/Windows/main/68c42c11c820aa79f0878f1d.ab`（lod0–3 都在这一个包）。预制体名 `P_npc_general_item_longpaopao_a_01`，网格名 `S_npc_general_item_longpaopao_a_01_lodN`。同名字符串也会出现在 Animator / 动画 / 特效包里，那不是网格。

3. **用 CLI 读原始 `.ab`，导出 JSON**

   位置参数必须在选项前面，否则路径会被吃进 `--logger_flags`。游戏名是枚举 `ArknightsEndfield`，不是显示名 “Arknights Endfield”。

   ```text
   AnimeStudio.CLI.exe <某个.ab> <输出目录> --game ArknightsEndfield --export_type JSON --types Mesh --names longpaopao --logger_flags Info --logger_flags Warning --logger_flags Error
   ```

   - `--export_type Convert` 走 FBX，本机 CLI 目录没有 `libfbxsdk`，不要走这条。
   - `--export_type Dump` 能看字段名，但 `TypelessData`（顶点缓冲）只写出 `size`，字节被读掉后丢掉。要顶点用 JSON。
   - JSON 里网格已经展开：`m_Vertices` 是扁平 float xyz，`m_Indices` 是三角索引，`m_UV0` / `m_Normals` 同样是扁平数组。lod0：`m_VertexCount = 2980`，`indexCount = 14778`。
   - 面绕序和顶点法线同向，写 OBJ 时不用翻面。

4. **放进办公空间**
   - 目录：`C:\my_data\endfield_mods\models\<模型名>\`。有 `.pmx` 或目录名带「游戏模型」的进人物列表；只有 `.obj`、又不是游戏角色网格的（龙泡泡）进物品栏。页面约 4 秒轮询 `/api/endfield/models`。
   - `geometryFromObj` 把米乘 12.5（MMD 角色约 20 单位 ≈ 1.6 米），Y 朝上，落地并水平居中。Unity 网格本身就是 Y 朝上的米，直接写 `v x y z`。
   - UV 按顶点顺序写 `vt`，面写成 `f a/a b/b c/c`。加载器 `parseInt` 只取斜杠前的顶点号，且 UV 是按顶点下标平行拷贝的，不要做逐角拆 UV。
   - 龙泡泡长轴在 Z（约 1.12 米长、0.39 米高、0.25 米宽）。默认相机大体沿 +Z 看，侧影会被压短，转一圈才看得出身子。这是朝向，不是网格坏了。
   - 页面启动会读 `GET /api/endfield/view`（`C:\my_data\endfield_mods\view.json`）。这里记着当前模型，所有打开 `http://localhost:5173/?initialTab=endfield` 的浏览器（包括你自己的）跟的是同一份，约 4 秒内切过去。下拉换模型会 `PUT` 回去。
   - 固有色 / 法线放在 obj 旁边：`longpaopao_lod0_D.png`、`longpaopao_lod0_N.png`。加载器按文件名自动套上。法线原图蓝通道是 0（只存了 RG），要用 R/G 把 B 补回去，再把法线 Y 翻成 Three 的方向。
   - `/api/endfield/*` 带 `Access-Control-Allow-Origin: *`，并接受 `OPTIONS`。模型和贴图可以从页面以外的来源直接请求，数据仍是这一份 `my_data`。

## 二、`.ab` 实际是什么

不是 UnityFS，也不是 FairGuard。`FileReader` 对不上 `UnityFS` / `ENCR` 等字符串签名后，用 `VFSUtils.IsValidHeader`（`ArknightsEndfield` 与 CB3）认成 `FileType.VFSFile`。

`AssetsManager.LoadGameBlockFile` 的现网分支：

- `new VFSFile(reader, path, Game.Type)` 解出内部流；
- 内部流是 Assets 文件就 `LoadAssetsFromMemory` → `new SerializedFile`；
- 否则当资源流缓存。

`AssetsManager` **不改类型树、不重排 CAB 头**。类型树由 `SerializedFile.TypeTreeBlobRead` 按标准 blob 读（节点数 + 字符串缓冲）。对象条目的 `byteSize` 在这份源码里始终是 `u32`；`LargeFilesSupport` 之后 `byteStart` 才是 `i64`。

外层容器（Python `bundle.py` 已对过小包）：

- 头 8 字节：大端 `a, b`，`b` 必须等于由 `a ^ 0x4A92F0CD` 算出的校验。
- 随后字段被异或和旋转打散（见 `VFSUtils.ReadHeader` 的 Endfield 分支）。块 flags 的旋转是 **16 位**，写成 32 位会解错。
- 数据块 `flags == 0` 明文，`flags == 5` 为 VFSAES 再 LZ4Inv。
- Python 解码器对一部分较大的包会 `index out of range`（节点名循环越界）。这些包 CLI 仍能读。网格包就在失败名单里。以 CLI 为准，不要把 Python 失败当成文件坏了。

## 三、弯路（不要再走）

| 现象 | 实际原因 |
| --- | --- |
| UnityPy 静默 0 对象 | 它不认识这层 VFS 容器。现网包没有藏在某个偏移的 `UnityFS` 头。 |
| 头上版本串能读、其余像选择性混淆 | 外层是固定模板的自定义容器，不是 FairGuard。崩 3 的 XORShift 不是这条分支。 |
| 把 CAB 头重写成标准 48 字节后，类型树、字符串、对象表一直漂 | Python 解出的 CAB 比块声明短（例：声明 25508，解出 24870）。头槽位、类型树、「type0 后面没有标准类型头」都是这条截断的下游。bundle 字节 MD5 对，只说明压缩块没切错，不能说明 LZ4Inv 语义对。 |
| 给 UnityPy 打补丁：跳过类型树字符串、关掉 v22 的 type dependencies、`byteSize` 改 u32 | 方向里有对的（AnimeStudio 的 `byteSize` 确实是 u32；type dependencies 不是 v22 的字段），但喂进去的 CAB 已经短了，补丁救不回来。 |
| `manifest.hgmmap` 二层加密 / Oodle / iv 后 8 字节当 nonce | 找单个资源不必解 manifest。chk 明文 grep 就够。那 8 字节是 v5 加密文件的固定尾，不是二层密钥。 |
| Dump 里 `m_DataSize = 107280` 但没有顶点字节 | `TypeTreeHelper` 对 `TypelessData` 只打印 size。改导出 JSON。 |
| CLI 报 `Required argument missing` 且路径被当成 logger 枚举 | 用法是 `CLI <input> <output> [options]`，选项不能写在路径前面。 |

## 四、办公空间侧的核对

加载成功时，物品栏里能取出「息壤龙泡泡」，网格上能看到固有色（黄灰身体、脸上的眼睛）。当作手持或放下的物体时，世界包围盒大约 x ±1.55、y 0–4.88、z ±7.02（已乘 12.5）。顶点或三角面数对不上 2980 / 4926，就是 OBJ 写错或加载了别的档。人物列表里不应再出现它。

## 五、武陵梨花小径 GLB 场景贴图（2026-10-17）

现象：场景 GLB 大面积「贴图坏」——树光秃、墙变百叶条纹、崖壁整块消失、远景一片黑噪点。

根因（资产侧，治本要在网盘 Blender 工程里修后重导）：
- 导出的 `scene.glb` 里**大量 baseColor 贴图的 alpha 通道是坏的**：22 张 100% 全透明（RGB 完好）、一批 95~99%、还有纯噪声拉丝型（如 mat_110 的 alpha 是横纹噪声，但 RGB 是正常的构件图集）。真镂空叶牌（梨花 mat_170 ≈52% 透明）反而是对的。
- 全部 88 个图元在 Blender 里 join 成了一个 mesh（mesh_1066.003），页面端无法按物件拆分修复。
- 实体墙/岩/树干材质的 alpha 也是坏的（mat_151 树干 95% 全透明→树看着光秃就是它）。区分「真叶牌卡片」和「坏 alpha 实体件」的可靠信号是**三角形面积**：叶牌全是 <0.5（场景单位²）的小卡片，实体件必有大三角。

页面端兜底（`src/endfield/modelLoader.ts` 的 `loadSceneFromGlbUrl`）：
- 贴图不透明像素 <1%（canvas 48×48 下采样数 alpha≥200），或所在 mesh 最大三角形面积 ≥2（实体件）→ 强制不透明（alphaTest=0），当无 alpha 显示整张 RGB。
- 其余 BLEND 仍转 alphaTest 0.35 抠黑底（梨花/草丛照常镂空）。
- 副作用：机械构件图集类材质（mat_110 等，黑底+灰条）修成不透明后黑底会露出来，远景看是黑白条纹板——那本来就是远处背景件，可接受；治本还是重导。
