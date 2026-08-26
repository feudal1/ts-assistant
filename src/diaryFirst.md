有，而且这条方向最近发展得很快。**截至 2026 年 8 月，最贴近“AI 自己进入建模环境、执行操作、发现错误并继续修改”的论文是 [IterCAD](https://www.alphaxiv.org/abs/2606.13368) 和 [Embodied CAD](https://www.alphaxiv.org/abs/2606.31252)**。不过目前多数工作不是让 AI 像人一样直接鼠标点击 SolidWorks/Blender，而是让智能体调用 CAD 后端、写参数化代码，再根据执行结果和渲染结果自动修正。

| 论文 | 时间 | 更接近哪种建模 | 核心特点 |
|---|---:|---|---|
| [aDSL: Agentic 3D Creation via Joint Agent-Program Design](https://www.alphaxiv.org/abs/2608.17975) | 2026-08-18 | 通用 3D 建模、场景、可动部件 | Planner–Coder–Critic 多智能体循环；AI 生成并执行结构化 3D 程序，自动检查空间关系和错误，支持局部修改 |
| [RA-CAD: Learning Post-Execution Critique for State-Aware Text-to-CAD Generation](https://www.alphaxiv.org/abs/2608.05714) | 2026-08-06 | 参数化 CAD | 执行 CAD 代码后再进行状态感知的自我批评和修正 |
| [TraceCAD: Trace-Guided Repair for Agentic CAD Generation](https://www.alphaxiv.org/abs/2608.03062) | 2026-08-04 | CAD 代码生成与修复 | 保留建模操作轨迹，利用轨迹判断哪些操作满足要求、哪些操作出错，再进行修复 |
| [CADIR: A Cross-Backend Editable Intermediate Representation for Agentic CAD Generation](https://www.alphaxiv.org/abs/2608.00891) | 2026-08-01 | 跨 CAD 后端 | 用可编辑的中间表示连接不同 CAD 后端，减少模型被某一种 CAD 脚本格式绑定 |
| [ArtisanCAD: An Industrial-Level CAD Agent with Expert-Grounded Knowledge Distillation](https://www.alphaxiv.org/abs/2607.05750) | 2026-07-07 | 工业零件 CAD | 面向长流程、特征依赖和 B-Rep 几何的工业级 CAD 智能体 |
| [ASSEMCAD: Production-Ready CAD Assembly Generation from Natural Language](https://www.alphaxiv.org/abs/2607.05123) | 2026-07-06 | 机械装配体 | 从自然语言生成多个零件及其装配关系 |
| [Embodied CAD: Solver-Grounded LLM Agents for Parametric B-Rep Assembly Modeling](https://www.alphaxiv.org/abs/2606.31252) | 2026-06-30 | FreeCAD、机械装配 | AI 逐步选择建模技能，调用 CAD 几何内核，读取 solver 的反馈，失败后重试或修复 |
| [IterCAD: An Iterative Multimodal Agent for Visually-Grounded CAD Generation and Editing](https://www.alphaxiv.org/abs/2606.13368) | 2026-06-30 | 工程图到 CAD、CAD 编辑 | 看多视图工程图，生成 CadQuery 代码，在 CAD sandbox 中执行、检查、修改，支持多轮编辑 |
| [TOOLCAD: Exploring Tool-Using Large Language Models in Text-to-CAD Generation with Reinforcement Learning](https://www.alphaxiv.org/abs/2604.07960) | 2026-04-09 | 工具调用式 CAD | 研究 LLM 如何调用 CAD 工具，并用强化学习提高长流程建模能力 |

### 最值得先看的两篇

**1. [IterCAD](https://www.alphaxiv.org/abs/2606.13368)：最像“AI 自己建模并反复改”**

它把 CAD 建模设计成一个多轮交互过程：

> 看工程图或文字需求 → 生成 CadQuery 代码 → 在 CAD sandbox 执行 → 获得错误信息和几何反馈 → 修改代码 → 再执行。 [Workflow](https://www.alphaxiv.org/abs/2606.13368?page=2)

它支持三类任务：工程图转代码、文字转代码、已有模型的交互式编辑。论文报告的 agentic workflow 中，IterCAD 的无效程序比例为 **0.30%**，AUC-TR 为 **0.61**，平均约 **2.48 轮**完成；不过这些结果是在作者构造的 benchmark 和 CAD sandbox 中得到的，不代表它已经能稳定操作复杂商业 CAD 软件。[Main Results](https://www.alphaxiv.org/abs/2606.13368?page=7)

**2. [Embodied CAD](https://www.alphaxiv.org/abs/2606.31252)：最像“AI 在 CAD 环境里做长流程装配”**

它不是一次生成完整脚本，而是让 AI 每一步选择一个 CAD 技能，例如创建圆柱、打孔、倒角、移动、镜像、装配等；确定参数的部分交给确定性模块，再让 FreeCAD 几何内核执行并返回反馈。流程可以概括为：

```mermaid
flowchart LR
A[自然语言需求] --> B[LLM 选择 CAD 技能]
B --> C[参数解析与几何定位]
C --> D[FreeCAD 执行]
D --> E{几何内核通过?}
E -->|是| F[继续下一步]
E -->|否| G[读取错误并修复]
G --> B
```

论文的关键点是把“代码写得像对的”与“几何内核真的接受”区分开来：最终模型必须是可编辑的参数化 B-Rep，而不仅仅是一个看起来正确的网格。[Method](https://www.alphaxiv.org/abs/2606.31252?page=1)

在其当前 benchmark 中，确定性强规划器的 FreeCAD 执行成功率为 **100%**；弱规划器的精确策略准确率约为 **93.2%**。但作者也明确指出，当前系统主要覆盖机械、工业设备和模具装配，自由曲面、有机形体、公差分析和制造仿真仍不在范围内。[Results and Limitations](https://www.alphaxiv.org/abs/2606.31252?page=6) [Limitations](https://www.alphaxiv.org/abs/2606.31252?page=8)

### 如果你说的是 Blender，而不是机械 CAD

那么更相关的是 [aDSL](https://www.alphaxiv.org/abs/2608.17975)。它不是调用 Blender 的 GUI，而是设计了一套面向 AI 的 3D 建模 DSL。AI 先规划组件和空间关系，再生成程序；程序执行后由 Critic 检查渲染结果和结构约束，发现问题后重新修改。论文明确把 Blender Python 脚本、参数化 CAD 程序和程序化建模都视为相关路线，但其自身采用的是结构化的 aDSL。[Agent Workflow](https://www.alphaxiv.org/abs/2608.17975?page=3)

所以可以这样理解：

- **机械零件、工程图、参数化建模**：先看 [IterCAD](https://www.alphaxiv.org/abs/2606.13368)、[Embodied CAD](https://www.alphaxiv.org/abs/2606.31252)。
- **Blender、场景、家具、角色、可动模型**：先看 [aDSL](https://www.alphaxiv.org/abs/2608.17975)。
- **研究“AI 如何真正调用工具，而不是只写代码”**：看 [TOOLCAD](https://www.alphaxiv.org/abs/2604.07960)、[RA-CAD](https://www.alphaxiv.org/abs/2608.05714) 和 [TraceCAD](https://www.alphaxiv.org/abs/2608.03062)。
- **工业级装配和制造**：看 [ArtisanCAD](https://www.alphaxiv.org/abs/2607.05750)、[ASSEMCAD](https://www.alphaxiv.org/abs/2607.05123) 和 [Embodied CAD](https://www.alphaxiv.org/abs/2606.31252)。

一句话总结：**最新主流路线已经从“一次性生成 3D 模型”转向“AI 在可执行建模环境中规划—执行—观察—修复”的闭环智能体，但离完全像人一样自由操作 SolidWorks、Blender 或 Maya 仍有明显距离。**
