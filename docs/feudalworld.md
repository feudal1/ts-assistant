# FeudalWorld 场景与资源更新

## 材质与画面风格

右上角「画面风格」可选「卡通 / 电影 / 写实」，默认卡通，选择保存在当前浏览器；独立试玩用「画风」按钮循环切换。卡通采用柔和的分层漫反射和轮廓亮边，电影与写实采用连续 PBR 受光；三档共用天空环境反射、斜阳投影、接触阴影、轻量辉光、调色和 FXAA。角色保留原贴图、骨骼与透明材质。这里改善的是现有资源的渲染，并未替换成写实高精度模型。

「写实」档把小镇表面换成 Quixel Megascans 实拍纹理（三平面投影按世界尺寸铺贴，再乘 原配色÷贴图均值 保留每栋房的配色差异；水面保留动态程序化波纹）：石墙/街面 = Roman Cobblestone Wall、灰泥墙 = Plaster Wall、木件 = Wood Planks、屋顶 = Roof Tiles、草地 = Grass、山体岩层 = Layered Rock、树冠/草丛 = Assorted Leaves。贴图不进仓库（Fab 许可 + 二进制），由本机 Fab 会话重新生成：

```powershell
python scripts/feudalworld-megascans.py            # 或 npm run megascans
```

脚本复用 `H:\QuixelMegascans` 批量下载器的登录会话，逐个拉 `texture-set` 格式 zip（默认 2k，素材清单在脚本 `SURFACES` 表里按 uid 前缀选），抽 Albedo + Displacement 压到 1024 写进 `src/feudalworld/megascans/` 并生成 manifest（含贴图均值与平铺尺度）。缺该目录时「写实」档自动退化为电影档渲染；换材质改 `SURFACES` 后 `--only <表面>` 单补。注意 dist 静态发布会把贴图一并拷出，公开站点慎用。

内置小镇新增按世界尺寸生成的石砖、灰泥、木纹、屋瓦、草地与动态水波凹凸；合批后纹理尺度保持一致，不增加外部贴图或 HDR 下载。完整版导入场景保留原材质贴图并应用画风和环境反射；接触阴影限定在已知比例的小镇，宽度小于700px时关闭以降低手机开销。渲染分辨率最高1.5倍设备像素比。

镇外地形（`src/feudalworld/villageScenery.ts`，种子固定、纯代码生成）：北面雪顶山脊、东西林地丘陵、南面条块农田与延伸的土路，镇内河道出城后沿河谷蜿蜒；约1100棵松/阔叶/桦树按森林噪声成片实例化，山上有风车与瞭望塔。镇内补了成片草丛、野花、石子、木桶、木箱、花坛、石井、树篱与白栅栏，街巷和门口保持通行。地形在城墙内只是装饰；城墙外（`VILLAGE_PLAY_BOUNDS`，约为镇区面积的 5 倍）已可步行，`groundTerrain` 让脚底贴合 `terrainHeight`，林中树干和风车有碰撞，南门土路可一直走到可玩边界。相机会被抬到地形之上，不会钻进山里。材质新增地形（岩层/草土）与树叶两类表面，灰泥加了斑驳、裂纹与墙角露砖，石砖/屋瓦加了倒角与苔痕，木板分板缝与木节，墙脚有贴地污渍。

高层街区不再是每侧一整块平板：每层每侧由 5 段宽窄不一的街面拼成，内缘前后错落、栏杆随之折转，外缘带垂藤，宽段内侧有花坛；支柱混用木柱与石墩并加斜撑；房屋位置、尺寸和墙/屋顶配色带小幅随机（固定种子，每次加载一致）。分段切口避开桥口，所有门、楼梯、桥与居民路线仍可通行。

中世纪风格：房屋带石砌墙基、木构半露梁（角柱、腰梁、斜撑、山墙中柱）、陡坡屋顶（茅草或瓦）、石烟囱，部分有挑出的角楼尖塔，职业住户门边挂行会招牌；工坊/卫所为石砌雉堞平顶。房屋朝向带 ±4° 随机偏转。小镇外圈是带雉堞的城墙、四角塔楼、南门双塔门楼（红旗、吊闸）与河道水门；东侧绿地有条纹遮篷的集市摊位。

骑马：南门内拴马桩旁有一匹披红色马衣的马。靠近按 R（手柄 X / 按钮 2）上马，再按下马；骑乘移动速度为步行的 2.4 倍，Shift/L3 奔跑仍可叠加，马会随速度小跑、点头、甩尾。骑乘时碰撞半径加大，仍能穿过城门和街巷；下马落在马的左侧空地（不通则原地）。完整版与独立版都支持，「回到镇口」/重置会先下马。实现 `src/feudalworld/horse.ts`、`VillageHorse.tsx`；测试 `tests/feudalworld-horse.test.ts`，API/Vite 运行时 `node tests/feudalworld-horse-ui.mjs`。

赛车：南门外乡村公路（`VILLAGE_CAR`，村庄单位约 (3, 46)）停着一辆真实 GLB 赛车（poly.pizza「Racing car」by scaranto，CC0，`src/feudalworld/race-car.glb`，构建时经 `carModel.ts` 的 `?url` 打包进产物，独立版同样可用）。靠近按 R 上车：W/S 油门刹车倒车、A/D 转向、Shift 加速，速度约为骑马跑步的 3 倍；再按 R 在车左侧下车（不通则车旁）。车身有街道碰撞（`syncCarCollider` 随车移动、驾驶时临时关闭），可开出镇口沿乡村公路到可玩边界。实现 `src/feudalworld/car.ts`（物理/上下车/碰撞体）、`carModel.ts`（GLB 加载归一化）、`VillageCar.tsx`（完整版）、`standalone.ts`（独立版）；测试 `tests/feudalworld-car.test.ts`、独立版 `node tests/feudalworld-car-ui.mjs`、完整版 `node tests/feudalworld-car-viewer-ui.mjs`。

实现：`src/feudalworld/worldMaterials.ts`、`worldVisuals.ts`、`WorldLookRenderer.tsx`。专项验收：Vite/API运行时执行 `node tests/feudalworld-rendering-ui.mjs`，覆盖两档实际渲染、移动、刷新记忆、手机布局和卸载；独立版执行 `npm run build:feudalworld` 后运行 `node tests/feudalworld-ui.mjs`。截图默认输出系统临时目录。

## 河湾学堂与教师

第七位居民「知秋 · 教师」住在高层街区后排的河湾学堂。通过镇民名单或头顶姓名打开对话即可进入学堂，打开期间暂停玩家移动，顶部「关闭课堂」始终可见。学堂直接嵌入原 `KaoyanQuizPage`，数学一、英语一、机械设计基础的出题、历史、草稿纸、模型设置与原页面共用，不另外建立题库。

教师技能：`study_report` 查看真实习题库及最近30天逐日统计，`assign_exercise` 调原出题页布置练习，`accept_homework` 按原题参考答案批改实际作答并保存，`make_lesson_video` 根据当前题目与批改生成视频。AI同时获得服务器统计和当前选题，不能把出题数当成做题数。后台闲聊不会自动出题、交卷或生成视频；教师仍仅跟随或对话时唤醒。

做题数按有实际草稿或提交批改的不同题目统计；仅贴题目图片不计入。生成、做题、批改、验收通过分别显示。同一天重复验收一道题只算一道，新的 `review-events.jsonl` 保留跨日重做记录；老数据仅有最后草稿/批改时间，无法补出已覆盖的历史。验收通过需模型返回明确的评分至少8/10且结论「通过」，缺标签不自动通过；实际验收会读取服务器原题，不接受客户端伪造参考答案。可直接输入解题过程，也可提交原草稿纸的文字、手写或贴图。

视频复用同级 `python-tools/phil_video/matrix_axb/make_clear.py` 与 `tts_batch.py`，SOP见该库 `phil_video/MATH_VIDEO.md`：天津风日语旁白、中文字幕、印刷公式板书、无答案片尾练习页。`scripts/feudalworld-teacher-video.py` 是数据适配器，只读取模型生成的JSON，不执行模型生成的Python。任务写入习题存储目录的 `teacher-videos/`，单任务串行、最多3个排队；同题已有在途或成片则复用。关闭课堂任务继续，服务器重启中断的任务显示失败并允许重试。课堂可查看排队/讲稿/合成/失败状态并播放MP4（支持Range）。

默认Python为本机Python312，需matplotlib、Pillow、imageio_ffmpeg、gsv_tts及原管线音色模型。`FEUDALWORLD_VIDEO_PYTHON` 可覆盖解释器，`FEUDALWORLD_VIDEO_REPO` 可覆盖python-tools目录。缺依赖、公式渲染或TTS出错会显示失败，不会假报视频已完成。长公式或复杂矩阵仍受原mathtext板书能力限制。

验证：`node --test tests/feudalworld-teacher.test.mjs`；API/Vite启动后 `node tests/feudalworld-teacher-ui.mjs`。适配器可用 `--job <含lesson.json的目录> --repo <python-tools目录> --preview` 单独渲染预览；本次已实跑日语TTS至MP4的完整短样片管线。

学堂室内的讲台大桌、学生课桌与木椅使用本机 Quixel Megascans 3D 扫描件（日式旧木课桌椅，Fab 许可，二进制不进仓库）。源 GLB 在 `H:\QuixelMegascans\3d-model`（Urban Japanese School Desk Wooden Large / Worn 03 / Chair Wooden Old 02），经焊接简化后写入已 gitignore 的 `src/feudalworld/megascans/`（三件合计约 1.6MB）：

```powershell
node scripts/build-megascan-furniture.mjs
```

`villageWorld.ts` 在教师住宅内放 `megascan-classroom` 锚点组；`classroomFurniture.ts` 异步加载三件 GLB、按包围盒归一化落座面 y=0 后克隆摆放（教师桌椅在后排书架前，学生课桌两排配椅朝向讲台；村庄单位≈米，模型原生尺寸直接使用）。完整版经 `VillageClassroom.tsx`、独立版经 `standalone.ts` 挂载；GLB 缺失或加载失败时学堂只保留原方块家具，不影响运行。贴图走材质注入管线（`worldMaterials.ts` 给 GLB 标准材质加赛璐璐光与描边，不加程序化表面图案）。验证：`npm run build:feudalworld` 后 `node tests/feudalworld-classroom-ui.mjs`（断言锚点下家具数量、无页面错误，并渲染教室内手动机位截图）。

## 镇民可执行技能

技能表正本为 `src/feudalworld/residentSkills.json`，前后端共用：农夫播种/收获，铁匠冶炼/锻造，商人进货/售粮，医师整理药圃/制药/治疗，卫兵街口警戒/操练，旅店老板烹饪/供餐，以及全员休息，共14项。技能开始时预留材料，经过5–10秒工作动画后结算产出，完成后休息8秒；生命、体力和治安上限100。跟随和对话之外的居民默认执行本地职业日常，可在「日常工作」开关暂停，不增加AI调用；已接受的工作继续完成。

AI输入包含职业技能清单、可用材料、正在执行的工作和最近结果，返回可选的 `skill` 字段。后端过滤跨职业/未知技能，前端再校验材料、工作占用和冷却；模型只能提出技能请求，产出由游戏结算。对话内「职业技能与仓库」也能手动派工、查看工作结果。玩家状态、街区仓库、待完成工作、冷却和记录保存到浏览器 `feudalworld-resident-work-v1`，刷新会恢复已预留的工作，尚不与完整版其他物品栏或多设备同步。

专项验证：`node --import tsx --test tests/feudalworld-skills.test.ts`；API/Vite启动后运行 `node tests/feudalworld-skills-ui.mjs`，验证AI选择技能、定时结算、刷新恢复和不唤醒AI的本地工作。

## 职业居民与上下街区

河湾镇内的职业居民分布在不同高度：农夫阿禾、铁匠老锤、商人林杏、医师白芷、卫兵石岩、旅店老板暖叶和教师知秋各有带门牌、可进入的独立住房。居民街区沿西侧折返楼梯上叠五层，东西街区由多座桥巷相连；小地图显示当前楼层、街道和居民住房。

点击头顶姓名或右侧「镇民」列表打开对话；「跟随我」「停止跟随」控制随行。只有正在对话或跟随的居民每 20 秒调用一次 AI，关闭对话且停止跟随后立即停止定时调用，隐藏页面也暂停。职业已接入可执行的技能、仓库材料和玩家状态，见下文。居民采用本地原创简模和不同职业服色，不下载人物资源。

角色可以从高层边缘走落或按空格起跳落到底层，下落保持连续重力运动；上坡台阶限制和墙体碰撞仍生效。验证：`node --import tsx --test tests/feudalworld-residents.test.ts tests/feudalworld-physics.test.ts tests/feudalworld-locomotion.test.ts`；启动 API/Vite 后运行 `node tests/feudalworld-residents-ui.mjs`，检查七位居民、对话、跟随、休眠停止轮询和真实角色下落。

工作助手的 FeudalWorld 页签 canonical 入口是 `initialTab=feudalworld` / `/feudalworld-tab`（`/feudalworld` 是独立试玩页）；旧 `initialTab=endfield` / `/endfield` 仍兼容，接口继续沿用 `/api/endfield/*`。内置「河湾小镇（轻量）」由代码生成：底层可活动占地限定为 68 × 72 个建筑单位，人物与房屋维持原有比例；中央广场、街巷和河岸都收在这片底层范围内。西侧折返楼梯逐层通往五层街面，架空桥巷连通东西住宅，桥下仍留有地面通道。各层住宅使用不同墙色、屋脊、屋檐、窗户、门廊和室内陈设，包含旅舍、商铺、工坊与学堂；斜阳投影、暖色灯光、广场和河畔组成场景。无需下载外部贴图或模型。

外部场景库：`C:/my_data/endfield_mods/scenes/<场景名>/` 下放 `.glb/.gltf/.pmx/.obj` 即成为可选场景（`/api/endfield/scenes` 自动列出，glb 优先于 pmx/obj）。GLB 场景加载时整体缩放 ×12.5 并把顶点最密地面挪到原点；场景目录里放 `scene.json`（`{"scale":20}`）可按场景覆盖缩放（工坊即 ×20）。外部场景没有碰撞数据，角色在 y=0 平面自由行走。场景「工坊」(`scenes/工坊/workshop.glb`) = 仓库厂房内放大型发电机与叉车，由三个 poly.pizza 模型缩放落地居中后合并为单文件（厂房 Warehouse by Lavender Harmony、发电机 Large Electric Generator by miro_art_studio、叉车 Forklift by KolosStudios，均 CC-BY，链接与处理说明见场景目录 `README.txt`）。拼装/检查 GLB 场景可用 `scripts/glb-preview.mjs`（离屏拼图）、`scripts/glb-analyze.mjs`（射线可行走性分析）、`scripts/glb-playerview.mjs`（按游戏视角渲染）。

场景「河湾·中世纪镇」(`scenes/河湾·中世纪镇/scene.glb`，约 100MB) = 用本机 `H:\QuixelMegascans\3d-model` 里 90+ 种 Megascans 3D 扫描件拼的写实中世纪镇：砖墙围合、半木屋、石井广场、教堂废墟、护城河与拱桥、冬季枯树和整套农场道具。产物与中间缓存不进仓库（Fab 许可），重建：

```powershell
npm run megascan-town            # = node scripts/build-megascan-town.mjs（加 --fast 跳几何简化快排）
```

脚本两阶段：先把每个源 GLB 缓存优化到 `C:/my_data/endfield_mods/_megatown-cache`（webp1024 贴图 + 焊接 + 简化），再按布局表摆实例、生成地面/河道/水面导出单文件。摆位坐标 = 各资产包围盒中心；注意源 GLB 的 leaf 节点普遍烘了 -90°X 旋转，居中只能改平移列（`scripts/build-megascan-town.mjs` 里有注释）。外部场景同样无碰撞。

跨骨架动作重定向：`scripts/retarget-motion.mjs` 把任意人物模型（pmx/pmd/fbx/glb）+ 任意来源动作（vmd 直接绑、fbx/glb 走方向匹配重定向——每帧逐骨把目标骨「指向下一关节」的世界方向对准源骨对应方向，叶骨用世界旋转增量转移；对两边绑定姿势差（PMX A-pose vs Mixamo T-pose）和骨骼本地轴差异都免疫）烘成单文件带动画 GLB——两侧骨名先归一到标准人形键（hips/spine/arm/leg…，mixamorig 前缀与 MMD 日文名都能认），目标骨长和绑定姿势自动保留，髋部平移按两侧髋高比缩放，配不上的骨名用 `--map <json>`（标准键→源骨名）手动补：

```powershell
npm run retarget-motion -- <模型.pmx|pmd|fbx|glb> <输出.glb> <动作1> [动作2...] [--in-place] [--map m.json] [--report]
node scripts/anim-check.mjs <输出.glb> <截图前缀> [clip名]   # 验收：侧面 0/25/50/75% 帧 + 骨架图
```

`--in-place` 去掉髋骨水平位移做原地循环。Mixamo 下的 FBX/GLB、MMD 配的 VMD、别家动画 GLB 都能当动作源；PMX 的 Toon 材质导出时自动转 Standard。

VMD 输入会先经 MMDAnimationHelper 逐帧解算（IK + grant）再烘轨——真实 MMD 配布动作的腿部在 IK 轨道里，不解算腿不会动；解算后 FK 结果落地，D 骨经 grant 自然跟上。应用内 VMD 播放同样走 helper：clip 含 IK 骨轨道时 CharacterController 会对该动作状态自动开启 ik 解算。

补充参数：`--via <模型>` 把 VMD 先绑到动作原作者的骨架、再重定向到目标（动作是为别的绑定做的、直接绑会摆位崩时用）；`--vmd-out <目录>` 把每个输出 clip 另写成贴合目标骨架的 .vmd（可直接放进 `endfield_mods/motions` 走应用内 MMD 链路；D 骨轨道不落盘，留给 grant 解算传播避免旋转加倍）。注意 PMX 的 D 骨（左足首D 等）才是蒙皮实际跟随的形变骨、和普通骨是平行链：导出的 GLB 已把旋转直接烘到 D 骨上；应用内 VMD 链路靠 MMDAnimationHelper 的 grant 解算传播，`bindVmdToRig` 对没有 grant 的 D 骨会自动补轨。袖/装饰等辅助形变骨（左腕袖→左ひじ袖 这类平行链，MMD 里原本靠刚体物理摆动）在没物理的环境会冻结拉皮：加载动作后 `augmentClipWithAuxFollow` 会给「带蒙皮权重、无旋转轨、无轨后代」的子树顶骨补一条跟随轨（复制最近有轨骨的旋转增量），烘焙脚本同样内置此步——主干骨（有轨骨的祖先，如 肩C）不补以免改变躯干姿态。

动作命名约定：`模型名·动作.vmd` 只配该模型；**不带 `·` 的文件名（待机.vmd / 走路.vmd / 跑步.vmd）是通用动作**，模型没有专属动作时自动兜底（默认取走路，Shift 跑步预载跑步）。注意通用 VMD 是本地四元数，只在绑定姿势相近的标准 MMD 骨架间通用——绑定姿势差得远（如 Roxy 烘的待机套到 miku_v2）会整体歪斜，此时给该模型烘专属动作。

基准配套：`models/初音ミク/初音ミク.pmd`（three.js MMDLoader 官方示例模型，带材质/眼球贴图）+ 通用 `走路.vmd`/`跑步.vmd`（同示例的 higuchuu4 经典走跑，`motions/_lib/` 留原件）是模型-骨架-动作真配套基准链，验证动作问题先在她身上看；`初音ミク·待机.vmd` 是生成的静态绑定姿势（绑定姿势本身就是自然站姿）。模型库同时认 `.pmx` 和 `.pmd`（服务端扫描、`detectModelKind`、场景 kind、`loadPmxFromUrl` 走 MMDLoader 两种都解析）；PMX/PMD 引用缺失贴图时材质只留底色（`preparePmxMaterials` 会剥掉 image 为空的 map，缺贴图不再渲成黑块）。

已验证可直接下载的成套/资产源（GitHub，blob API 拉文件，>1MB 走 git blob 拿 base64）：

- **Zhengyan1224/Zhengyan.DigitalWife** `assets/mmd/samples/`：真·整套——`Character/Body/标准身体.pmx` + `Motion/Basic/basic_{stand,wait,walk,run}.vmd` + `Motion/Dance/Lamb/Lamb.vmd`，同仓原配。已装 `models/标准身体/` + `标准身体·{待机,等待,走路,跑步,跳舞}.vmd`。
- **Carlutic/snowbreak** `chars/`：尘白禁区角色 PMX + 全套贴图（已装 卜卜、芬妮；还有 Acacia/Enya/Katya 等同构目录可同法装）。**模型仓不含 VMD**——动作要配通用套或 motions 仓。
- **Carlutic/motions**（及 motions2~motions8）：VMD 动作库，无配套模型——标准 MMD 骨名通用。已装 `tracks/1Motion/Motion.vmd`→`跳舞.vmd`、`tracks/AOA_-_Good_Luck/Good Luck.vmd`→`好运舞.vmd`（165s/76s 舞台舞蹈，带大幅度センター根位移）。
- 跳舞类动作带舞台根位移是正常现象：应用内播时角色会在原地周边真实走位。验收截图注意 anim-check 相机已按骨骼世界位置取景（bind 几何包围盒跟不上位移）。

## 资源单独下载

现有角色、动作、武器和大场景已放在独立的[私有 Gitee 资源库](https://gitee.com/feudal_1/feudalworld-assets)。首版压缩约 439.92 MiB，分成 16 个不超过 40 MiB 的包；源码仓库不保存这些二进制文件。

其他电脑先拉源码并安装依赖，再在源码目录执行（需要 Python 3、Git 以及资源库的 Gitee SSH 权限）：

```powershell
python scripts/feudalworld-assets.py update --all
```

默认还原至 `C:/my_data/endfield_mods`；需要自定义目录时加 `--target <目录>`，并与服务端数据根路径配置保持一致。省略 `--all` 只解压角色、动作、武器和当前场景；归档大场景仍随资源库下载，位于 `scenes_archive`，不会自动加入当前场景列表或替换当前选择。

首次下载浅克隆至用户目录 `.cache/feudalworld-assets`，后续命令拉取更新，SHA-256 校验后只替换变化的文件。被覆盖的本地旧文件备份到数据根目录 `.asset-backups`；脚本不删除其他本地文件。直接从 Gitee 登录下载 ZIP 并解压也可以安装：

```powershell
python scripts/feudalworld-assets.py update --all --no-pull --cache E:/downloads/feudalworld-assets
```

发布新资源，在源码目录运行 `python scripts/feudalworld-assets.py pack --output E:/code/feudalworld-assets`，检查资源库 manifest 后在资源库提交、推送。保留模型原有使用说明，不打包旧 `.bak`、缓存、日志。二进制版本会累积 Git 历史体积，资源库仍受 Gitee 配额约束。

## 独立轻量网页试玩

```powershell
npm run dev:feudalworld
npm run build:feudalworld
```

开发入口 `http://127.0.0.1:5193/feudalworld.html`；构建目录 `dist-feudalworld` 可放到普通静态网站（包括 InfinityFree 的 `htdocs`），无需本地 API。约 601 KiB，HTTP gzip 约 160 KiB，内置原创简模角色、探索任务、小地图、触屏和手柄控制。它用于轻量试玩，完整角色与动作导入仍在工作助手页签中。

WASD 行走、Shift 加速、R 上/下马、鼠标拖动转视角和滚轮缩放；独立试玩用 E 与路标交互。场景默认角色朝向小镇入口，房门留有通行空间。

工作助手页签的「人物 → 模型库」包含「河湾旅人（内置轻量）」，无需下载。它和 PMX 角色均支持 WASD / 左摇杆行走、Shift / 按下左摇杆切换走/跑（松开仍保持，再按恢复行走）、空格 / 手柄 A 跳跃；三杠键（标准按钮 9）/ I 打开菜单，RT 不开菜单；Y / F 拾取和放置，菜单中 A 确认；三杠键+右摇杆按下 / V 调视角。跳跃包含屈膝姿势和起落位移，按住不会连跳。PMX 默认带 FK 站立、走路、跑步、跳跃；选中的 VMD 替换行走或跑步，角色自己的跑步 VMD 自动预载，切换时淡入淡出。当前跳跃跟随台地高度落地，尚不支持跳上家具和屋顶。PMX 模型自带 MMD 刚体/关节数据时自动启用 ammo.js 物理（`ammojs3` wasm 构建按需懒加载），头发、裙摆、挂饰随走跑跳摆动；无刚体的模型（武器、方块小人）不受影响。

河湾小镇有三只小鸡与两只小鸭，Y/F 近距拾取，可在物品栏、手持状态下放置；捡起一只鸭后还会补一只。AI 小伴靠近动物时可代捡。动物只在内置河湾场景显示。

AI 计费：小伴只在当前页面已挂载时工作；初次思考和每 20 秒跟随/探索复评只发文本决策，不附图，不调用视觉模型。停下等待时不轮询。只有用户在通讯录主动发消息时才抓一张当前场景图（最长边 640px）、调用一次视觉描述，再调用所选「出题」模型做动作与回复。切换浏览器标签页不再发送后续请求，页面卸载会清理计时器并 abort 在途客户端请求；已到达服务商的请求仍无法撤回。

完整版默认加入橙衣简易 AI 角色「小伴」。三杠键 / I →「通讯录」→ 选择「小伴」进入对话，可查看本次会话消息、发文字指令、移除/重新加入；普通场景不再显示右下角聊天框。手柄 A 进入联系人，B 逐级返回。每次决策读取「模型设置 → 出题」当前模型（含 Ollama）；通讯录共用同一个模型下拉。

小伴每次思考会获得当前游戏相机截图（仅 WebGL 场景，JPEG 最长边 640，不含桌面及聊天 UI），先经已有视觉通道描述，再把观察结果与玩家/自身坐标、最近对话交给所选 AI 决策。视觉通道沿用现有 GLM/OpenRouter 兜底；所选 Ollama 支持图片时优先尝试。AI 自主选择跟随、等候、附近散步、跳跃，并显示头顶台词。决策完成后每 20 秒再思考一次，无并发请求；失败时停下并显示错误。移动遵守现有场景碰撞，暂未接寻路绕墙。接口为 POST `/api/endfield/companion`，API Key 只在服务器端使用。可设置 `FEUDALWORLD_LIVE_VISION=1` 运行完整版 UI 测试，额外验证真实游戏截图的视觉调用。

完整版回归：`node --import tsx --test tests/feudalworld-locomotion.test.ts tests/endfield-rig-binding.test.ts`；API 和 Vite 启动后运行 `node tests/feudalworld-viewer-ui.mjs`，验证人物栏、轻量人物与 PMX 的走跑跳切换和落地。

验证：`node --import tsx --test tests/feudalworld-physics.test.ts`、`python tests/feudalworld-assets.test.py`；独立网页构建后可运行 `node tests/feudalworld-ui.mjs` 检查真实键盘行走、入屋、任务进度和手机界面。

原西侧分散坡地区已调整为紧凑的五层叠建街区：底层、6.4、12.8、19.2、25.6 五个高度由折返石阶连通，可从镇口步行到顶并原路返回。

每层有独立街面与错落住宅，不同层的房屋不再压在同一平面坐标。东西两侧高层街面以木桥连接，底层河面另有步桥；高架面与地面按角色脚下高度分别检测，桥下行走仍留在底层。

## AI 二次元表情包

小伴（含六足头顶气泡）和镇民对话支持 AI 返回可选 `sticker` ID，按语境发送本地 GIF，也可直接说“发个抱抱表情包”。素材与来源清单在 `public/feudalworld-stickers/`；不依赖外部图床。非法 ID 被服务端忽略，旧的不含表情字段的回复继续正常显示。

## QQ 群聊持续学习

采集器在同级 `python-tools/qq_learning`，通过 NapCat 本机 HTTP 接口读取随机群聊。默认每天 3 群、200 条当天消息、20 张不重复候选图片，北京时间 22 点标注与归纳；不开私聊，不发送消息。安装、开机任务、扫码与诊断见该目录 README。

`C:/my_data/feudalworld/qq-learning/catalog.json` 中仅 `isSticker=true` 的素材供游戏使用；服务端读取最近 60 张加入 AI 表情选择清单，旧表情记录仍能按 ID 取图。`study-YYYY-MM-DD.json` 最近三天归纳作为对话表达参考。`QQ_LEARNING_HOME` 可覆盖数据目录，服务与工作助手须保持一致。

图片通过 `/api/endfield/qq-sticker?id=qq_<hash>` 按严格清单读取，不接受任意路径。个人群聊、候选图片、模型输出和配置不入源码仓库，跨电脑不自动同步。标注命令 `scripts/qq-learning-label.mjs` 复用出题模型配置，只解析 JSON，不执行模型生成代码。学习不改变模型权重。

## Feudal3D 模型编辑（游戏内覆盖层）

摆放的 feudal3d 零件/装配走近按 F（手柄 Y）开对象菜单 →「在 Feudal3D 中编辑」，装配页以 iframe 全屏盖在游戏上（场景不卸载、关闭即回）。子页与父级 postMessage 双向通信：回执 ready → 父级发编辑请求（path+snapshot+part），「← 返回小镇」/Esc/✕ 关层；嵌入时零件请求先开装配页并聚焦该零件，改单体从装配页再进编辑器。

关闭时按项目路径清几何缓存，摆出去/拿在手上的同款重新求值——保存的改动立刻换脸。exe 壳本地实现编辑所需端点（project-save/project-write、document、assembly-open、chat-artifact 读盘），离线可编辑保存。UI 链路测试：
ode tests/endfield-f3d-edit-ui.mjs。

LT��������/ ���� Q ������������ѡ���Ͼ��λ��ֱ�׼�Ƕ����ǣ���ѡ�������������ѡ�������ֳ֣����������ԭ��LB/RB ������ת����ɾ����ѡ��ȡ��ѡ��ȫ��ѡ�С�ʰȡ�ж�����Ʒ��Χ�б�������㡪��վ��/���Ŵ��������ʾ��Y ʰȡ���������ߵ���Ʒԭ�㡣feudal3d װ�������ʱ���Ӽ���ɶ�����Ʒ��partIndex ���л��� view.placed�����ɴ浵����װ��ָ�ʱҲ�Զ��𿪣�ÿ���Ӽ��ɵ�������/�ƶ�/�༭���༭������� partKey �۽�����
