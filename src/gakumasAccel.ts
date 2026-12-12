import { getChatProxyOrigin } from "./chatProxyUrl";

export type GakumasAccelResult = {
  ok: boolean;
  message: string;
  /** 加速脚本路径（主仓库 tools/game-accel/GakumasAccel.bat） */
  bat?: string;
  batExists?: boolean;
  /** 上次记住的游戏主程序；空 = 还没选过 */
  gamePath?: string;
  /** 游戏进程是否正在运行 */
  running?: boolean;
};

async function readJson(res: Response): Promise<GakumasAccelResult> {
  const text = await res.text();
  if (!text.trim()) {
    return { ok: false, message: `接口没有返回内容（HTTP ${res.status}）` };
  }
  try {
    return JSON.parse(text) as GakumasAccelResult;
  } catch {
    return { ok: false, message: `接口返回不是 JSON（HTTP ${res.status}）` };
  }
}

/** 拉起 GakumasAccel.bat：只给游戏进程注入代理，其他应用不代理。 */
export async function startGakumasAccel(): Promise<GakumasAccelResult> {
  try {
    const res = await fetch(`${getChatProxyOrigin()}/api/gakumas-accel/start`, { method: "POST" });
    const data = await readJson(res);
    if (!res.ok && data.ok !== false) {
      return { ok: false, message: data.message || `启动失败（HTTP ${res.status}）` };
    }
    return data;
  } catch (err) {
    return {
      ok: false,
      message: `无法连接工作助手接口：${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

export async function fetchGakumasAccelStatus(): Promise<GakumasAccelResult> {
  try {
    const res = await fetch(`${getChatProxyOrigin()}/api/gakumas-accel/status`);
    return await readJson(res);
  } catch (err) {
    return {
      ok: false,
      message: `无法连接工作助手接口：${err instanceof Error ? err.message : String(err)}`,
    };
  }
}
