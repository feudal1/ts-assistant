import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, "..");
const REPO_ROOT = path.resolve(PROJECT_ROOT, "..");

const IMAGE_VECTOR_FILE_PATH = path.resolve(
  process.cwd(),
  "相关文档/设计笔记/image-vector-cache.json",
);

const IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp", ".bmp", ".gif"]);

/** @type {Promise<import('@xenova/transformers').FeatureExtractionPipeline> | null} */
let clipPipelinePromise = null;

function basenameOnly(fileName) {
  return path.basename(String(fileName ?? "").trim());
}

function cosineSimilarity(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length || !a.length) {
    return -1;
  }
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i += 1) {
    const x = Number(a[i]);
    const y = Number(b[i]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    dot += x * y;
    na += x * x;
    nb += y * y;
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  return denom > 0 ? dot / denom : -1;
}

async function ensureStoreDir() {
  await fs.mkdir(path.dirname(IMAGE_VECTOR_FILE_PATH), { recursive: true });
}

async function readStore() {
  try {
    const raw = await fs.readFile(IMAGE_VECTOR_FILE_PATH, "utf8");
    const parsed = raw ? JSON.parse(raw) : {};
    const items = Array.isArray(parsed.items) ? parsed.items : [];
    return {
      version: 1,
      updatedAt: typeof parsed.updatedAt === "number" ? parsed.updatedAt : Date.now(),
      items: items
        .filter((x) => x && typeof x === "object" && typeof x.fileName === "string")
        .map((x) => ({
          fileName: basenameOnly(x.fileName),
          embedding: Array.isArray(x.embedding)
            ? x.embedding.map((v) => Number(v)).filter((v) => Number.isFinite(v))
            : [],
          createdAt: typeof x.createdAt === "number" ? x.createdAt : Date.now(),
        }))
        .filter((x) => x.fileName && x.embedding.length > 0),
    };
  } catch (err) {
    if (err && typeof err === "object" && "code" in err && err.code === "ENOENT") {
      return { version: 1, updatedAt: Date.now(), items: [] };
    }
    throw err;
  }
}

async function writeStore(store) {
  await ensureStoreDir();
  const payload = {
    version: 1,
    updatedAt: Date.now(),
    items: store.items,
  };
  await fs.writeFile(IMAGE_VECTOR_FILE_PATH, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
  return payload;
}

async function getClipPipeline() {
  if (!clipPipelinePromise) {
    clipPipelinePromise = (async () => {
      const { pipeline, env } = await import("@xenova/transformers");
      env.cacheDir = path.join(PROJECT_ROOT, ".cache", "transformers");
      env.allowLocalModels = true;
      return pipeline("feature-extraction", "Xenova/clip-vit-base-patch32");
    })();
  }
  return clipPipelinePromise;
}

async function embedImageWithNodeClip(imageAbsPath) {
  const { RawImage } = await import("@xenova/transformers");
  const extractor = await getClipPipeline();
  const image = await RawImage.read(imageAbsPath);
  const tensor = await extractor(image, { pooling: "mean", normalize: true });
  return Array.from(tensor.data);
}

function resolvePythonForClip() {
  const candidates = [
    process.env.IMAGE_CLIP_PYTHON?.trim(),
    path.join(REPO_ROOT, "my_python", ".venv", "Scripts", "python.exe"),
    path.join(REPO_ROOT, "my_python", ".venv", "bin", "python"),
    "python",
    "python3",
  ].filter(Boolean);
  return candidates;
}

async function embedImageWithPythonClip(imageAbsPath) {
  const scriptPath = path.join(REPO_ROOT, "my_python", "ptools", "image_vector", "clip_embed.py");
  const pyCandidates = resolvePythonForClip();
  let lastErr = "";
  for (const py of pyCandidates) {
    try {
      const out = await new Promise((resolve, reject) => {
        const chunks = [];
        const errChunks = [];
        const child = spawn(py, [scriptPath, "--image-path", imageAbsPath], {
          cwd: REPO_ROOT,
          windowsHide: true,
        });
        child.stdout.on("data", (c) => chunks.push(c));
        child.stderr.on("data", (c) => errChunks.push(c));
        child.on("error", reject);
        child.on("close", (code) => {
          const text = Buffer.concat(chunks).toString("utf8").trim();
          if (code !== 0) {
            reject(
              new Error(
                Buffer.concat(errChunks).toString("utf8").trim() ||
                  text ||
                  `Python CLIP 退出码 ${code}`,
              ),
            );
            return;
          }
          resolve(text);
        });
      });
      const parsed = JSON.parse(out);
      if (!Array.isArray(parsed.embedding)) {
        throw new Error("Python CLIP 返回缺少 embedding");
      }
      return parsed.embedding.map((v) => Number(v)).filter((v) => Number.isFinite(v));
    } catch (e) {
      lastErr = e instanceof Error ? e.message : String(e);
    }
  }
  throw new Error(lastErr || "无法启动 Python CLIP");
}

async function writeTempImageFromBase64(base64, extHint = ".png") {
  const ext = IMAGE_EXTS.has(extHint.toLowerCase()) ? extHint.toLowerCase() : ".png";
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sqh-imgvec-"));
  const filePath = path.join(dir, `upload${ext}`);
  await fs.writeFile(filePath, Buffer.from(base64, "base64"));
  return filePath;
}

async function embedImageFile(imageAbsPath) {
  try {
    return await embedImageWithPythonClip(imageAbsPath);
  } catch (pyErr) {
    try {
      return await embedImageWithNodeClip(imageAbsPath);
    } catch (nodeErr) {
      const a = pyErr instanceof Error ? pyErr.message : String(pyErr);
      const b = nodeErr instanceof Error ? nodeErr.message : String(nodeErr);
      throw new Error(
        `CLIP 嵌入失败。请安装 Python 依赖：pip install torch open-clip-torch Pillow（${a}）` +
          (b.includes("Cannot find package") ? "" : `；或 npm i @xenova/transformers（${b}）`),
      );
    }
  }
}

/**
 * @param {{ fileName: string; imageBase64?: string; imagePath?: string }} item
 */
export async function ingestImageVectorItem(item) {
  const fileName = basenameOnly(item.fileName);
  if (!fileName) {
    throw new Error("fileName 不能为空");
  }
  const ext = path.extname(fileName).toLowerCase();
  if (!IMAGE_EXTS.has(ext)) {
    throw new Error(`不支持的图片扩展名：${ext || "（无）"}`);
  }

  let tempPath = "";
  let embedding = [];
  try {
    if (typeof item.imagePath === "string" && item.imagePath.trim()) {
      tempPath = path.resolve(item.imagePath.trim());
      embedding = await embedImageFile(tempPath);
    } else if (typeof item.imageBase64 === "string" && item.imageBase64.trim()) {
      tempPath = await writeTempImageFromBase64(item.imageBase64.trim(), ext);
      embedding = await embedImageFile(tempPath);
    } else {
      throw new Error("需要 imageBase64 或 imagePath");
    }
  } finally {
    if (tempPath.includes(os.tmpdir()) && tempPath.startsWith(os.tmpdir())) {
      await fs.unlink(tempPath).catch(() => {});
    }
  }

  if (!embedding.length) {
    throw new Error("CLIP 未返回有效向量");
  }

  const store = await readStore();
  const now = Date.now();
  const without = store.items.filter(
    (x) => x.fileName.toLowerCase() !== fileName.toLowerCase(),
  );
  without.push({ fileName, embedding, createdAt: now });
  without.sort((a, b) => a.fileName.localeCompare(b.fileName, "zh-CN"));
  const saved = await writeStore({ ...store, items: without });
  return {
    ok: true,
    fileName,
    dim: embedding.length,
    total: saved.items.length,
    path: IMAGE_VECTOR_FILE_PATH,
  };
}

export async function listImageVectorItems() {
  const store = await readStore();
  return {
    ok: true,
    path: IMAGE_VECTOR_FILE_PATH,
    updatedAt: store.updatedAt,
    items: store.items.map((x) => ({
      fileName: x.fileName,
      dim: x.embedding.length,
      createdAt: x.createdAt,
    })),
  };
}

export async function deleteImageVectorByFileName(fileNameRaw) {
  const fileName = basenameOnly(fileNameRaw);
  const store = await readStore();
  const next = store.items.filter((x) => x.fileName.toLowerCase() !== fileName.toLowerCase());
  if (next.length === store.items.length) {
    return { ok: false, error: `未找到：${fileName}` };
  }
  await writeStore({ ...store, items: next });
  return { ok: true, fileName, remaining: next.length };
}

/**
 * @param {{ imageBase64?: string; imagePath?: string; topK?: number }} opts
 */
export async function searchImageVectorByImage(opts) {
  const topK = Math.min(20, Math.max(1, Number(opts.topK) || 5));
  let tempPath = "";
  let queryEmbedding = [];
  try {
    if (typeof opts.imagePath === "string" && opts.imagePath.trim()) {
      tempPath = path.resolve(opts.imagePath.trim());
      queryEmbedding = await embedImageFile(tempPath);
    } else if (typeof opts.imageBase64 === "string" && opts.imageBase64.trim()) {
      tempPath = await writeTempImageFromBase64(opts.imageBase64.trim());
      queryEmbedding = await embedImageFile(tempPath);
    } else {
      throw new Error("需要 imageBase64 或 imagePath");
    }
  } finally {
    if (tempPath.includes(os.tmpdir()) && tempPath.startsWith(os.tmpdir())) {
      await fs.unlink(tempPath).catch(() => {});
    }
  }

  const store = await readStore();
  const ranked = store.items
    .map((x) => ({
      fileName: x.fileName,
      score: cosineSimilarity(queryEmbedding, x.embedding),
      createdAt: x.createdAt,
    }))
    .filter((x) => x.score >= 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);

  return { ok: true, results: ranked, queryDim: queryEmbedding.length };
}
