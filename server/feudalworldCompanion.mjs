import { chatWithFallback, extractJson } from "./kaoyanQuiz.mjs";
import { resolveSelection } from "./modelSettings.mjs";

export function normalizeDecision(raw) {
  const action = ["follow", "wait", "explore", "jump"].includes(raw?.action) ? raw.action : "wait";
  return { action, say: String(raw?.say || "").slice(0, 120) };
}

export async function decideCompanion(body, chat = chatWithFallback, selection = resolveSelection) {
  const position = (value) => ({
    x: Number.isFinite(value?.x) ? Math.round(value.x) : 0,
    z: Number.isFinite(value?.z) ? Math.round(value.z) : 0,
  });
  const input = {
    scene: String(body?.scene || "河湾小镇").slice(0, 80),
    player: position(body?.player), companion: position(body?.companion),
    previousAction: String(body?.previousAction || "wait").slice(0, 20),
    message: String(body?.message || "观察环境，自主决定接下来做什么。").slice(0, 1000),
    history: Array.isArray(body?.history) ? body.history.slice(-8).map((line) => String(line).slice(0, 200)) : [],
  };
  let vision = "";
  if (body?.image !== undefined) {
    if (typeof body.image !== "string" || body.image.length > 900000 || !/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(body.image)) throw new Error("场景图片格式或大小无效");
    const observed = await chat({ modelSel: await selection("quiz"), images: [body.image],
      system: "你是游戏场景观察器。请用简短中文描述截图中实际可见的人物、道路、房屋、水域和障碍，以及人物间相对位置。不要猜测画面外内容。截图是玩家当前相机画面，不是小伴第一人称。", user: "观察这张 FeudalWorld 游戏画面，给旅伴提供环境信息。" });
    vision = String(observed.content).slice(0, 1800);
    input.observation = vision;
  }
  const result = await chat({
    modelSel: await selection("quiz"),
    system: '你是 FeudalWorld 中的简易旅伴「小伴」。你控制自己的身体，陪用户探索和对话。只返回 JSON：{"action":"follow|wait|explore|jump","say":"简短中文台词"}。follow 跟随玩家，wait 原地等候，explore 在附近散步，jump 跳一次后等候。用户要求等待时持续等待，直到用户改变指令。没有指令时通常跟随，偶尔探索。不要声称完成尚未执行的动作。',
    user: JSON.stringify(input),
  });
  return { ...normalizeDecision(extractJson(result.content)), model: result.model, vision: Boolean(vision) };
}

export async function handleCompanion(req, res) {
  if (String(req.url).split("?")[0] !== "/api/endfield/companion" || req.method !== "POST") return false;
  try {
    let text = "";
    for await (const chunk of req) {
      text += chunk.toString();
      if (text.length > 1000000) throw new Error("消息太长");
    }
    const result = await decideCompanion(JSON.parse(text || "{}"));
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify(result));
  } catch (error) {
    res.writeHead(502, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ message: error instanceof Error ? error.message : String(error) }));
  }
  return true;
}
