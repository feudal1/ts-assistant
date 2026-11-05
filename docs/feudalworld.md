# FeudalWorld 场景与资源更新

## 河湾学堂与教师

第七位居民「知秋 · 教师」住在高层街区后排的河湾学堂。通过镇民名单或头顶姓名打开对话即可进入学堂，打开期间暂停玩家移动，顶部「关闭课堂」始终可见。学堂直接嵌入原 `KaoyanQuizPage`，数学一、英语一、机械设计基础的出题、历史、草稿纸、模型设置与原页面共用，不另外建立题库。

教师技能：`study_report` 查看真实习题库及最近30天逐日统计，`assign_exercise` 调原出题页布置练习，`accept_homework` 按原题参考答案批改实际作答并保存，`make_lesson_video` 根据当前题目与批改生成视频。AI同时获得服务器统计和当前选题，不能把出题数当成做题数。后台闲聊不会自动出题、交卷或生成视频；教师仍仅跟随或对话时唤醒。

做题数按有实际草稿或提交批改的不同题目统计；仅贴题目图片不计入。生成、做题、批改、验收通过分别显示。同一天重复验收一道题只算一道，新的 `review-events.jsonl` 保留跨日重做记录；老数据仅有最后草稿/批改时间，无法补出已覆盖的历史。验收通过需模型返回明确的评分至少8/10且结论「通过」，缺标签不自动通过；实际验收会读取服务器原题，不接受客户端伪造参考答案。可直接输入解题过程，也可提交原草稿纸的文字、手写或贴图。

视频复用同级 `python-tools/phil_video/matrix_axb/make_clear.py` 与 `tts_batch.py`，SOP见该库 `phil_video/MATH_VIDEO.md`：天津风日语旁白、中文字幕、印刷公式板书、无答案片尾练习页。`scripts/feudalworld-teacher-video.py` 是数据适配器，只读取模型生成的JSON，不执行模型生成的Python。任务写入习题存储目录的 `teacher-videos/`，单任务串行、最多3个排队；同题已有在途或成片则复用。关闭课堂任务继续，服务器重启中断的任务显示失败并允许重试。课堂可查看排队/讲稿/合成/失败状态并播放MP4（支持Range）。

默认Python为本机Python312，需matplotlib、Pillow、imageio_ffmpeg、gsv_tts及原管线音色模型。`FEUDALWORLD_VIDEO_PYTHON` 可覆盖解释器，`FEUDALWORLD_VIDEO_REPO` 可覆盖python-tools目录。缺依赖、公式渲染或TTS出错会显示失败，不会假报视频已完成。长公式或复杂矩阵仍受原mathtext板书能力限制。

验证：`node --test tests/feudalworld-teacher.test.mjs`；API/Vite启动后 `node tests/feudalworld-teacher-ui.mjs`。适配器可用 `--job <含lesson.json的目录> --repo <python-tools目录> --preview` 单独渲染预览；本次已实跑日语TTS至MP4的完整短样片管线。

## 镇民可执行技能

技能表正本为 `src/feudalworld/residentSkills.json`，前后端共用：农夫播种/收获，铁匠冶炼/锻造，商人进货/售粮，医师整理药圃/制药/治疗，卫兵街口警戒/操练，旅店老板烹饪/供餐，以及全员休息，共14项。技能开始时预留材料，经过5–10秒工作动画后结算产出，完成后休息8秒；生命、体力和治安上限100。跟随和对话之外的居民默认执行本地职业日常，可在「日常工作」开关暂停，不增加AI调用；已接受的工作继续完成。

AI输入包含职业技能清单、可用材料、正在执行的工作和最近结果，返回可选的 `skill` 字段。后端过滤跨职业/未知技能，前端再校验材料、工作占用和冷却；模型只能提出技能请求，产出由游戏结算。对话内「职业技能与仓库」也能手动派工、查看工作结果。玩家状态、街区仓库、待完成工作、冷却和记录保存到浏览器 `feudalworld-resident-work-v1`，刷新会恢复已预留的工作，尚不与完整版其他物品栏或多设备同步。

专项验证：`node --import tsx --test tests/feudalworld-skills.test.ts`；API/Vite启动后运行 `node tests/feudalworld-skills-ui.mjs`，验证AI选择技能、定时结算、刷新恢复和不唤醒AI的本地工作。

## 职业居民与上下街区

河湾镇口南侧新增紧凑的双层职业街区：农夫阿禾、铁匠老锤、商人林杏在底层，医师白芷、卫兵石岩、旅店老板暖叶在高层。六人各有带门牌、可进入的独立住房，上下三间房在地图上重叠，高层由桥式平台承托，底层仍可通行；西侧楼梯连接两层。小地图按玩家高度过滤上层平台和墙体，并显示当前高度。

点击头顶姓名或右侧「镇民 · 六职业街区」打开对话；「跟随我」「停止跟随」控制随行。只有正在对话或跟随的居民每 20 秒调用一次 AI，关闭对话且停止跟随后立即停止定时调用，隐藏页面也暂停。职业已接入可执行的技能、仓库材料和玩家状态，见下文。居民采用本地原创简模和不同职业服色，不下载人物资源。

角色可以从高层边缘走落或按空格起跳落到底层，下落保持连续重力运动；上坡台阶限制和墙体碰撞仍生效。验证：`node --import tsx --test tests/feudalworld-residents.test.ts tests/feudalworld-physics.test.ts tests/feudalworld-locomotion.test.ts`；启动 API/Vite 后运行 `node tests/feudalworld-residents-ui.mjs`，检查六居民、对话、跟随、休眠停止轮询和真实角色下落。

工作助手的 FeudalWorld 页签沿用 `initialTab=endfield` 和 `/api/endfield/*`。内置「河湾小镇（轻量）」由代码生成：较紧凑的单层住宅（屋顶街道上继续加建单层房屋）、四面谷地、错落民居和折返石阶（保留地面 / 1.6 / 3.2 / 4.8 四层高度）、不同屋脊与檐口轮廓的旅舍 / 商铺 / 工坊 / 学堂、家具、广场、河流桥梁、田地和集市；角色移动有墙体和河岸碰撞。场景采用高分辨率斜阳阴影与柔和雾色。无需每次生成大模型或下载外部贴图。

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

开发入口 `http://127.0.0.1:5193/feudalworld.html`；构建目录 `dist-feudalworld` 可放到普通静态网站（包括 InfinityFree 的 `htdocs`），无需本地 API。约 532 KiB，HTTP gzip 约 139 KiB，内置原创简模角色、探索任务、小地图、触屏和手柄控制。它用于轻量试玩，完整角色与动作导入仍在工作助手页签中。

WASD 行走、Shift 加速、鼠标拖动转视角和滚轮缩放；独立试玩用 E 与路标交互。场景默认角色朝向小镇入口，房门留有通行空间。

工作助手页签的「人物 → 模型库」包含「河湾旅人（内置轻量）」，无需下载。它和 PMX 角色均支持 WASD / 左摇杆行走、Shift / 按下左摇杆切换走/跑（松开仍保持，再按恢复行走）、空格 / 手柄 A 跳跃；三杠键（标准按钮 9）/ I 打开菜单，RT 不开菜单；Y / F 拾取和放置，菜单中 A 确认；三杠键+右摇杆按下 / V 调视角。跳跃包含屈膝姿势和起落位移，按住不会连跳。PMX 默认带 FK 站立、走路、跑步、跳跃；选中的 VMD 替换行走或跑步，角色自己的跑步 VMD 自动预载，切换时淡入淡出。当前跳跃跟随台地高度落地，尚不支持跳上家具和屋顶。

河湾小镇有三只小鸡与两只小鸭，Y/F 近距拾取，可在物品栏、手持状态下放置；捡起一只鸭后还会补一只。AI 小伴靠近动物时可代捡。动物只在内置河湾场景显示。

AI 计费：小伴只在当前页面已挂载时工作；初次思考和每 20 秒跟随/探索复评只发文本决策，不附图，不调用视觉模型。停下等待时不轮询。只有用户在通讯录主动发消息时才抓一张当前场景图（最长边 640px）、调用一次视觉描述，再调用所选「出题」模型做动作与回复。切换浏览器标签页不再发送后续请求，页面卸载会清理计时器并 abort 在途客户端请求；已到达服务商的请求仍无法撤回。

完整版默认加入橙衣简易 AI 角色「小伴」。三杠键 / I →「通讯录」→ 选择「小伴」进入对话，可查看本次会话消息、发文字指令、移除/重新加入；普通场景不再显示右下角聊天框。手柄 A 进入联系人，B 逐级返回。每次决策读取「模型设置 → 出题」当前模型（含 Ollama）；通讯录共用同一个模型下拉。

小伴每次思考会获得当前游戏相机截图（仅 WebGL 场景，JPEG 最长边 640，不含桌面及聊天 UI），先经已有视觉通道描述，再把观察结果与玩家/自身坐标、最近对话交给所选 AI 决策。视觉通道沿用现有 GLM/OpenRouter 兜底；所选 Ollama 支持图片时优先尝试。AI 自主选择跟随、等候、附近散步、跳跃，并显示头顶台词。决策完成后每 20 秒再思考一次，无并发请求；失败时停下并显示错误。移动遵守现有场景碰撞，暂未接寻路绕墙。接口为 POST `/api/endfield/companion`，API Key 只在服务器端使用。可设置 `FEUDALWORLD_LIVE_VISION=1` 运行完整版 UI 测试，额外验证真实游戏截图的视觉调用。

完整版回归：`node --import tsx --test tests/feudalworld-locomotion.test.ts tests/endfield-rig-binding.test.ts`；API 和 Vite 启动后运行 `node tests/feudalworld-viewer-ui.mjs`，验证人物栏、轻量人物与 PMX 的走跑跳切换和落地。

验证：`node --import tsx --test tests/feudalworld-physics.test.ts`、`python tests/feudalworld-assets.test.py`；独立网页构建后可运行 `node tests/feudalworld-ui.mjs` 检查真实键盘行走、入屋、任务进度和手机界面。

西侧新增重庆式山城叠建区：谷底、3.2、6.4、9.6 四层屋顶街道以左右折返石阶连通，可从入口步行到顶并原路返回。下层立面、上层屋顶巷道与错落加建住宅共用同一套地形碰撞。

住宅统一为单层，依山叠建。四面高处通过连续高架步道直接互通，并以支路连接各坡顶和西侧屋顶街区；无需回谷底换区。高架面与地面按角色脚下高度分别检测，桥下行走不会被吸到桥上。

## AI 二次元表情包

小伴（含六足头顶气泡）和镇民对话支持 AI 返回可选 `sticker` ID，按语境发送本地 GIF，也可直接说“发个抱抱表情包”。素材与来源清单在 `public/feudalworld-stickers/`；不依赖外部图床。非法 ID 被服务端忽略，旧的不含表情字段的回复继续正常显示。

## QQ 群聊持续学习

采集器在同级 `python-tools/qq_learning`，通过 NapCat 本机 HTTP 接口读取随机群聊。默认每天 3 群、200 条当天消息、20 张不重复候选图片，北京时间 22 点标注与归纳；不开私聊，不发送消息。安装、开机任务、扫码与诊断见该目录 README。

`C:/my_data/feudalworld/qq-learning/catalog.json` 中仅 `isSticker=true` 的素材供游戏使用；服务端读取最近 60 张加入 AI 表情选择清单，旧表情记录仍能按 ID 取图。`study-YYYY-MM-DD.json` 最近三天归纳作为对话表达参考。`QQ_LEARNING_HOME` 可覆盖数据目录，服务与工作助手须保持一致。

图片通过 `/api/endfield/qq-sticker?id=qq_<hash>` 按严格清单读取，不接受任意路径。个人群聊、候选图片、模型输出和配置不入源码仓库，跨电脑不自动同步。标注命令 `scripts/qq-learning-label.mjs` 复用出题模型配置，只解析 JSON，不执行模型生成代码。学习不改变模型权重。
