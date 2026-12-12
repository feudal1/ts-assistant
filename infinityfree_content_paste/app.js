(() => {
  const STORAGE_KEY = "content-paste-v2";
  const API_URL = "api.php";
  const POLL_MS = 20000;
  const MAX_IMAGE_BYTES = 1_800_000;

  const els = {
    status: document.getElementById("statusLine"),
    pasteClipBtn: document.getElementById("pasteClipBtn"),
    clearAllBtn: document.getElementById("clearAllBtn"),
    pasteBox: document.getElementById("pasteBox"),
    boardTitle: document.getElementById("boardTitle"),
    emptyHint: document.getElementById("emptyHint"),
    board: document.getElementById("board"),
  };

  /** @type {Array<{ id: string, kind: "text" | "image", createdAt: number, text?: string, src?: string, name?: string }>} */
  let items = [];
  let saveTimer = 0;
  let reading = false;
  let serverUpdated = 0;
  let pushing = false;

  function setStatus(text) {
    els.status.textContent = text;
  }

  function newId() {
    return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  }

  function isValidItem(row) {
    if (!row || typeof row !== "object") return false;
    if (typeof row.id !== "string" || typeof row.createdAt !== "number") return false;
    if (row.kind === "text") return typeof row.text === "string" && row.text.trim() !== "";
    if (row.kind === "image") {
      return typeof row.src === "string" && row.src.startsWith("data:image/");
    }
    return false;
  }

  function parseItems(raw) {
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed.filter(isValidItem);
    } catch {
      return [];
    }
  }

  function sortItems(list) {
    return [...list].sort((a, b) => b.createdAt - a.createdAt);
  }

  function loadLocal() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) return sortItems(parseItems(raw));
      const legacy = localStorage.getItem("content-paste-v1");
      if (!legacy) return [];
      const old = JSON.parse(legacy);
      if (!old || typeof old !== "object") return [];
      const migrated = [];
      const now = Date.now();
      if (typeof old.text === "string" && old.text.trim()) {
        migrated.push({ id: newId(), kind: "text", text: old.text, createdAt: now });
      }
      if (Array.isArray(old.images)) {
        let t = now - 1;
        for (const img of old.images) {
          if (!img || typeof img.src !== "string" || !img.src.startsWith("data:")) continue;
          migrated.push({
            id: typeof img.id === "string" ? img.id : newId(),
            kind: "image",
            src: img.src,
            name: typeof img.name === "string" ? img.name : "粘贴图片",
            createdAt: t--,
          });
        }
      }
      return sortItems(migrated);
    } catch {
      return [];
    }
  }

  function saveLocal(list) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
      return true;
    } catch (error) {
      setStatus(`本地缓存失败：${error instanceof Error ? error.message : "内容可能过大"}`);
      return false;
    }
  }

  function formatTime(ts) {
    try {
      return new Date(ts).toLocaleString();
    } catch {
      return String(ts);
    }
  }

  function syncButtons() {
    els.clearAllBtn.disabled = items.length === 0;
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      /* 回退 */
    }
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }

  async function copyImageDataUrl(dataUrl) {
    try {
      const res = await fetch(dataUrl);
      const blob = await res.blob();
      const type = blob.type || "image/png";
      await navigator.clipboard.write([new ClipboardItem({ [type]: blob })]);
      return true;
    } catch {
      return false;
    }
  }

  function readFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result ?? ""));
      reader.onerror = () => reject(new Error("读取图片失败"));
      reader.readAsDataURL(file);
    });
  }

  function render() {
    const sorted = sortItems(items);
    els.boardTitle.textContent = items.length ? `内容（${items.length}）` : "内容";
    els.emptyHint.hidden = items.length > 0;
    els.board.replaceChildren();

    for (const item of sorted) {
      const li = document.createElement("li");
      li.className =
        item.kind === "text" ? "paste-card paste-card--text" : "paste-card paste-card--image";

      const meta = document.createElement("p");
      meta.className = "toolbar-muted paste-card-meta";
      meta.textContent = formatTime(item.createdAt);
      li.appendChild(meta);

      if (item.kind === "text") {
        const body = document.createElement("p");
        body.className = "paste-text-body";
        body.textContent = item.text ?? "";
        li.appendChild(body);
      } else {
        const preview = document.createElement("img");
        preview.className = "paste-preview";
        preview.src = item.src ?? "";
        preview.alt = item.name || "粘贴图片";
        li.appendChild(preview);
        const name = document.createElement("p");
        name.className = "toolbar-muted paste-card-name";
        name.textContent = item.name || "粘贴图片";
        li.appendChild(name);
      }

      const actions = document.createElement("div");
      actions.className = "paste-card-actions";

      const copyBtn = document.createElement("button");
      copyBtn.type = "button";
      copyBtn.textContent = item.kind === "text" ? "复制文字" : "复制图片";
      copyBtn.addEventListener("click", () => {
        if (item.kind === "text") {
          void copyText(item.text ?? "").then((ok) =>
            setStatus(ok ? "已复制文字" : "复制失败"),
          );
        } else {
          void copyImageDataUrl(item.src ?? "").then((ok) =>
            setStatus(ok ? `已复制图片：${item.name || "粘贴图片"}` : "复制图片失败"),
          );
        }
      });

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.textContent = "删除";
      delBtn.addEventListener("click", () => {
        items = items.filter((row) => row.id !== item.id);
        persistAndRender();
        setStatus("已删除一条");
      });

      actions.append(copyBtn, delBtn);
      li.appendChild(actions);
      els.board.append(li);
    }
    syncButtons();
  }

  function schedulePush() {
    window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => {
      void syncPush();
    }, 400);
  }

  function persistAndRender() {
    items = sortItems(items);
    saveLocal(items);
    render();
    schedulePush();
  }

  async function syncPush() {
    if (pushing) return;
    pushing = true;
    try {
      const res = await fetch(API_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items }),
      });
      const j = await res.json();
      if (j && j.ok) {
        setStatus(`已同步服务器（${new Date().toLocaleTimeString()}）`);
      } else {
        setStatus(`服务器保存失败：${(j && j.error) || res.status}，本地副本仍在`);
      }
    } catch {
      setStatus("服务器连不上，仅保存在本地");
    } finally {
      pushing = false;
    }
  }

  function mergeRemote(remoteItems, remoteUpdated) {
    const remote = remoteItems.filter(isValidItem);
    const remoteIds = new Set(remote.map((r) => r.id));
    const localOnly = items.filter((r) => !remoteIds.has(r.id));
    items = sortItems([...localOnly, ...remote]);
    serverUpdated = remoteUpdated;
    saveLocal(items);
    render();
    if (localOnly.length > 0) {
      setStatus(`补传 ${localOnly.length} 条到服务器…`);
      schedulePush();
    }
  }

  async function syncPull(silent) {
    try {
      const res = await fetch(API_URL, { cache: "no-store" });
      const j = await res.json();
      if (!j || !j.ok || !Array.isArray(j.items)) throw new Error("bad");
      const remoteUpdated = typeof j.updated === "number" ? j.updated : 0;
      if (silent && remoteUpdated > 0 && remoteUpdated === serverUpdated && items.length === j.items.length) {
        return;
      }
      mergeRemote(j.items, remoteUpdated);
      if (!silent) {
        setStatus(`已从服务器同步（${new Date().toLocaleTimeString()}）`);
      } else if (!pushing) {
        setStatus(`已与服务器对齐（${new Date().toLocaleTimeString()}）`);
      }
    } catch {
      if (!silent) setStatus("服务器连不上，显示本地副本");
    }
  }

  async function addTextItem(text) {
    const trimmed = text.trim();
    if (!trimmed) return false;
    items.unshift({
      id: newId(),
      kind: "text",
      text: trimmed,
      createdAt: Date.now(),
    });
    persistAndRender();
    setStatus("已添加文字");
    return true;
  }

  async function addImageFile(file) {
    reading = true;
    els.pasteBox.placeholder = "正在读取图片…";
    try {
      const dataUrl = await readFileAsDataUrl(file);
      if (!dataUrl.startsWith("data:image/")) {
        setStatus("不是图片格式");
        return false;
      }
      if (dataUrl.length > MAX_IMAGE_BYTES) {
        setStatus("图片过大，请压缩后再粘（约 1.5MB 以内）");
        return false;
      }
      items.unshift({
        id: newId(),
        kind: "image",
        src: dataUrl,
        name: file.name || "粘贴图片",
        createdAt: Date.now(),
      });
      persistAndRender();
      setStatus(`已添加图片：${file.name || "粘贴图片"}`);
      return true;
    } catch {
      setStatus("图片读取失败");
      return false;
    } finally {
      reading = false;
      els.pasteBox.placeholder =
        "点击这里后按 Ctrl+V；每次粘贴会新增一张卡片到列表最上方";
    }
  }

  function imageFromClipboardData(clipboardData) {
    const itemsList = clipboardData?.items;
    if (!itemsList) return null;
    const imageItem = Array.from(itemsList).find((item) => item.type.startsWith("image/"));
    if (!imageItem) return null;
    return imageItem.getAsFile();
  }

  async function handleClipboardData(clipboardData) {
    const file = imageFromClipboardData(clipboardData);
    if (file) {
      await addImageFile(file);
      return;
    }
    const text = clipboardData?.getData("text/plain") ?? "";
    if (text.trim()) {
      await addTextItem(text);
    } else {
      setStatus("剪贴板里没有文字或图片");
    }
  }

  async function pasteFromClipboardApi() {
    try {
      const clipItems = await navigator.clipboard.read();
      for (const item of clipItems) {
        const imageType = item.types.find((t) => t.startsWith("image/"));
        if (imageType) {
          const blob = await item.getType(imageType);
          const file = new File([blob], "clipboard.png", { type: imageType });
          await addImageFile(file);
          return;
        }
      }
      const text = (await navigator.clipboard.readText()).trim();
      if (text) {
        await addTextItem(text);
        return;
      }
      setStatus("剪贴板没有文字或图片");
    } catch {
      setStatus("无法读剪贴板，请点粘贴区后 Ctrl+V");
    }
  }

  els.pasteBox.addEventListener("paste", (event) => {
    if (reading) {
      event.preventDefault();
      return;
    }
    event.preventDefault();
    void handleClipboardData(event.clipboardData);
  });

  els.pasteClipBtn.addEventListener("click", () => {
    void pasteFromClipboardApi();
  });

  els.clearAllBtn.addEventListener("click", () => {
    if (items.length === 0) return;
    if (!window.confirm("清空服务器上的全部内容？其它设备也会看不到。")) return;
    items = [];
    persistAndRender();
    setStatus("已清空");
  });

  window.addEventListener("storage", (event) => {
    if (event.key !== STORAGE_KEY) return;
    items = parseItems(event.newValue);
    render();
    setStatus(`已从其它标签页同步（${new Date().toLocaleTimeString()}）`);
    schedulePush();
  });

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void syncPull(true);
  });

  window.setInterval(() => {
    if (document.visibilityState === "visible") void syncPull(true);
  }, POLL_MS);

  items = loadLocal();
  render();
  setStatus(items.length ? `本地 ${items.length} 条，正在拉服务器…` : "正在拉服务器…");
  void syncPull(false);
})();