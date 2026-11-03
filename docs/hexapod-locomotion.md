# 六足：FeudalWorld、接触仿真与实机迁移

2026-11-03 用户确认硬件仍为 HTD-45H ×6、HTD-85H ×12、幻尔控制板，尚无实测数据。

## 现在运行的是什么

FeudalWorld 从相邻 `feudal3d` 仓库读取 CAD 和 `simulation/hexapod/robot.json`。六条腿各有偏航、髋、膝三个真实旋转轴，上下胫节和拼接夹板作为一个刚体。画面中的 18 个角度、机身位置和姿态均来自 MuJoCo；前端只插值显示，不再平移根节点或整体抬腿伪造走路。

AI 只决定跟随、等待、附近探索。确定性的控制器将速度命令转换为足端轨迹、逆运动学和有限速/限矩/延迟的关节控制。支撑足目标固定在世界坐标，摆动足采用端点速度、加速度为零的曲线；机身自由运动由重力、地面接触和执行器力矩产生。失稳后停止行走并保留阻尼，不会自动传送回站姿。移除机器人再加入可重新初始化。

当前目标速度为 0.055 米/秒，接近实体慢爬，不能再按角色奔跑速度追赶。平地搜索用的是 CEM 步态参数优化，不是 PPO 或神经网络。每轮训练改变质量、摩擦、力矩倍率和命令延迟；独立评估使用不同种子和更长时间。

## 启动

在 `feudal3d` 按 `simulation/hexapod/requirements.txt` 创建 `.venv-hexapod`。工作助手 API 第一次创建六足时自动启动该虚拟环境中的 Python，Windows 下隐藏窗口；Linux 使用 `.venv-hexapod/bin/python`。自定义环境可设置 `HEXAPOD_PYTHON`。环境缺失时明确显示错误，机器人不会回退到假动画。

物理积分 500Hz、关节控制 50Hz。浏览器约 10Hz 取得状态并平滑显示，网络卡顿时限制单次推进时间，避免恢复连接后瞬移。休眠/移除会释放会话，空闲进程会退出。小镇的碰撞墙、地台和桥面被转换为碰撞盒；显示模型保留详细 CAD，物理连杆是简化胶囊体、足端是球体。没有精确打印件碰撞、柔性脚掌、松土、雷达或真实相机传感器仿真。

## 训练和复现

在 `E:/code/feudal3d` 执行：

```powershell
.venv-hexapod/Scripts/python.exe simulation/hexapod/locomotion.py train --seconds 8 --generations 4 --population 10 --trials 8 --seed 17 --output simulation/hexapod/runs/my-flat-policy.json
.venv-hexapod/Scripts/python.exe simulation/hexapod/locomotion.py evaluate --policy simulation/hexapod/runs/my-flat-policy.json --seconds 20 --trials 12 --seed 731 --output simulation/hexapod/runs/my-flat-evaluation.json
.venv-hexapod/Scripts/python.exe simulation/hexapod/locomotion.py export-trajectory --policy simulation/hexapod/runs/my-flat-policy.json --seconds 20 --output simulation/hexapod/runs/my-flat-trajectory.jsonl
.venv-hexapod/Scripts/python.exe -m unittest discover -s simulation/hexapod -p test_locomotion.py -v
```

保存到 `results/flat-locomotion-2026-11-03.json` 的策略仅在模型/控制器版本指纹一致、平地短评估通过率不低于 80% 时由游戏读取；否则使用基线步态。此门槛只是选择仿真预览策略，绝不是实机部署标准。正式结果同时保留独立的 20 秒评估报告。改变 `robot.json` 或控制器版本后必须重新训练和评估，不能复用不匹配的策略。

测试包含解析运动学与 MuJoCo 足端位置一致、画面关节变换一致、停步/转向、延迟/限速、无电机时不能按速度指令移动、会话隔离及拒绝未校准实机目标导出。完整项目类型检查仍有其他模块现存错误。

## 实机迁移要补齐的参数

`robot.json` 的几何依据现有 CAD：大腿 175mm、小腿 302mm；机身参考原点在 CAD Z=235mm，前进方向为 CAD -Y。当前总质量约 8.25kg、摩擦、惯量、舵机 3.5/6.5/6.5 N·m 仿真上限、速度、PD 增益和延迟均为研究假设，**不是 HTD 舵机的实测连续额定值**。训练的鲁棒范围也不能替代实测。

到货装配后需要称重各连杆及整机，测量重心、18 路 ID/正反向/机械零位/可用角度，确认传动比及关节行程，测量负载下的速度、连续力矩、温升、电池压降、回差和命令延迟。按实测值更新模型和接线校准，重新训练并做独立验证；未测字段保留 null，不可为了通过导出而填猜测值。

离线轨迹以 50Hz 保存关节目标、实测模拟角度、机身状态、接触力和模型指纹。`simulation/hexapod/deployment.py` 提供离线“18 路弧度目标 → 校准后的舵机 ticks”接口，检查模型指纹、正反向、零位、角限、tick 限和速度。当前配置会拒绝实机目标导出；它不打开串口、不发送数据。真实幻尔控制板驱动协议、关节状态反馈、急停、掉线看门狗与上电站姿流程尚未实现/验收。运动控制层部署在本地实时循环，AI 和浏览器不承担舵机时序。

建议实测顺序是单舵机、支架上的单腿、整机悬空、受保护的平地慢爬，再验证负载、转弯、坡地和菜园地形。只有实物反馈通过后再开放自主巡逻。原每级 300mm 高、250mm 踏面的爬梯目标保留；本轮平地结果不证明爬梯已实现，旧爬梯失败记录不覆盖。
