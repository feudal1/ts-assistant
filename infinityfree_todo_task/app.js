(() => {
  const STORAGE_KEY = "todo_task_page_tasks_v1";
  // 服务端正本（同目录 api.php → todo-task-data.json）：手机/电脑打开同一份，
  // chat-proxy 走 FTP 读它把新任务投任务栏铃铛。图片 dataURL 不同步，只留本地。
  const API_URL = "api.php";

  const els = {
    counts: document.getElementById("todoCounts"),
    status: document.getElementById("storageStatus"),
    empty: document.getElementById("emptyHint"),
    list: document.getElementById("todoList"),
    addBtn: document.getElementById("addTaskBtn"),
    modal: document.getElementById("createModal"),
    form: document.getElementById("createForm"),
    title: document.getElementById("titleInput"),
    note: document.getElementById("noteInput"),
    paste: document.getElementById("imagePaste"),
    imageStatus: document.getElementById("imageStatus"),
    clearImage: document.getElementById("clearImageBtn"),
    preview: document.getElementById("imagePreview"),
    closeBtn: document.getElementById("modalCloseBtn"),
    cancelBtn: document.getElementById("modalCancelBtn"),
    submitBtn: document.getElementById("createSubmitBtn"),
  };

  /** @type {Array<{id:string,title:string,note:string,imageDataUrl?:string,completed:boolean,awaitingConfirm:boolean,createdAt:number,completedAt?:number}>} */
  let tasks = [];
  let imageDataUrl = undefined;
  let imageName = "";
  let isReadingImage = false;
  function isValidTask(item) {
    if (!item || typeof item !== "object") return false;
    return (
      typeof item.id === "string" &&
      typeof item.title === "string" &&
      typeof item.note === "string" &&
      typeof item.completed === "boolean" &&
      (typeof item.awaitingConfirm === "boolean" || typeof item.awaitingConfirm === "undefined") &&
      typeof item.createdAt === "number" &&
      (typeof item.completedAt === "number" || typeof item.completedAt === "undefined") &&
      (typeof item.imageDataUrl === "string" || typeof item.imageDataUrl === "undefined")
    );
  }

  function parseTasks(raw) {
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed.filter(isValidTask).map((task) => ({
        ...task,
        awaitingConfirm: task.awaitingConfirm === true,
      }));
    } catch {
      return [];
    }
  }

  function sortTasks(list) {
    return [...list].sort((a, b) => {
      if (a.completed !== b.completed) return a.completed ? 1 : -1;
      return b.createdAt - a.createdAt;
    });
  }

  function setStatus(text) {
    els.status.textContent = text;
  }

  function loadTasks() {
    try {
      return parseTasks(localStorage.getItem(STORAGE_KEY));
    } catch {
      return [];
    }
  }

  function saveTasks(list) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
      setStatus(`已写入本地（${new Date().toLocaleTimeString()}）`);
      return true;
    } catch (error) {
      setStatus(`保存失败：${error instanceof Error ? error.message : "存储空间不足"}`);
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

  function render() {
    const completedCount = tasks.filter((t) => t.completed).length;
    els.counts.textContent = `共 ${tasks.length} 项，已完成 ${completedCount} 项`;

    if (tasks.length === 0) {
      els.empty.hidden = false;
      els.list.hidden = true;
      els.list.replaceChildren();
      return;
    }

    els.empty.hidden = true;
    els.list.hidden = false;

    const sorted = sortTasks(tasks);
    let pendingSeq = 0;
    const frag = document.createDocumentFragment();

    for (const task of sorted) {
      const pendingIndex = task.completed ? null : ++pendingSeq;
      const li = document.createElement("li");
      li.className = task.completed ? "todo-item todo-item--completed" : "todo-item";
      li.dataset.id = task.id;

      const head = document.createElement("div");
      head.className = "todo-item-head";

      const label = document.createElement("label");
      label.className = "todo-item-head-main";

      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.checked = task.completed;
      checkbox.addEventListener("change", () => toggleCompleted(task.id));
      label.appendChild(checkbox);

      if (pendingIndex != null) {
        const idx = document.createElement("span");
        idx.className = "todo-item-index";
        idx.textContent = String(pendingIndex);
        label.appendChild(idx);
      }

      const title = document.createElement("span");
      title.textContent = task.title;
      label.appendChild(title);
      head.appendChild(label);

      if (pendingIndex != null) {
        const confirmBtn = document.createElement("button");
        confirmBtn.type = "button";
        confirmBtn.className = task.awaitingConfirm
          ? "todo-item-confirm todo-item-confirm--on"
          : "todo-item-confirm";
        confirmBtn.textContent = "待确认";
        confirmBtn.addEventListener("click", () => toggleAwaitingConfirm(task.id));
        head.appendChild(confirmBtn);
      }

      li.appendChild(head);

      if (task.note || isSafeImageUrl(task.imageDataUrl)) {
        const detail = document.createElement("div");
        detail.className = "todo-item-detail-box";
        if (task.note) {
          const note = document.createElement("p");
          note.className = "todo-item-note";
          note.textContent = task.note;
          detail.appendChild(note);
        }
        if (isSafeImageUrl(task.imageDataUrl)) {
          const img = document.createElement("img");
          img.className = "todo-item-image";
          img.src = task.imageDataUrl;
          img.alt = task.title;
          detail.appendChild(img);
        }
        li.appendChild(detail);
      }

      const meta = document.createElement("span");
      meta.className = "toolbar-muted";
      let metaText = `创建：${formatTime(task.createdAt)}`;
      if (task.completedAt) metaText += ` · 完成：${formatTime(task.completedAt)}`;
      meta.textContent = metaText;
      li.appendChild(meta);

      frag.appendChild(li);
    }

    els.list.replaceChildren(frag);
  }

  function isSafeImageUrl(url) {
    return typeof url === "string" && url.startsWith("data:image/");
  }

  function persistAndRender() {
    saveTasks(tasks);
    render();
    syncPush();
  }

  /** 上传用副本：去掉图片 dataURL（体积大，服务端只存文字） */
  function stripForSync(list) {
    return list.map((t) => ({
      id: t.id,
      title: t.title,
      note: t.note,
      completed: t.completed,
      awaitingConfirm: t.awaitingConfirm === true,
      createdAt: t.createdAt,
      completedAt: t.completedAt,
    }));
  }

  let syncPushTimer = 0;
  function syncPush() {
    window.clearTimeout(syncPushTimer);
    syncPushTimer = window.setTimeout(async () => {
      try {
        const res = await fetch(API_URL, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ tasks: stripForSync(tasks) }),
        });
        const j = await res.json();
        if (j && j.ok) {
          setStatus(`已同步服务器（${new Date().toLocaleTimeString()}）`);
        } else {
          setStatus(`服务器保存失败：${(j && j.error) || res.status}，本地仍在`);
        }
      } catch {
        setStatus("服务器连不上，仅保存在本地");
      }
    }, 400);
  }

  /** 开机拉服务端：服务端为准；本地多出来的（离线新建没传上去的）补进来再传一次；
   *  图片按 id 从本地副本找回（服务端不存图）。 */
  async function syncPullOnBoot() {
    try {
      const res = await fetch(API_URL, { cache: "no-store" });
      const j = await res.json();
      if (!j || !j.ok || !Array.isArray(j.tasks)) throw new Error("bad");
      const remote = j.tasks.filter(isValidTask);
      const localImages = new Map();
      for (const t of tasks) {
        if (isSafeImageUrl(t.imageDataUrl)) localImages.set(t.id, t.imageDataUrl);
      }
      const withImages = remote.map((t) =>
        localImages.has(t.id) ? { ...t, imageDataUrl: localImages.get(t.id) } : t,
      );
      const remoteIds = new Set(remote.map((t) => t.id));
      const localOnly = tasks.filter((t) => !remoteIds.has(t.id));
      tasks = [...localOnly, ...withImages];
      saveTasks(tasks);
      render();
      if (localOnly.length > 0) {
        setStatus(`补传 ${localOnly.length} 条本地任务到服务器…`);
        syncPush();
      } else {
        setStatus(`已从服务器同步（${new Date().toLocaleTimeString()}）`);
      }
    } catch {
      setStatus("服务器连不上，显示本地副本");
    }
  }

  function toggleCompleted(taskId) {
    tasks = tasks.map((task) => {
      if (task.id !== taskId) return task;
      const completed = !task.completed;
      return {
        ...task,
        completed,
        awaitingConfirm: completed ? false : task.awaitingConfirm,
        completedAt: completed ? Date.now() : undefined,
      };
    });
    persistAndRender();
  }

  function toggleAwaitingConfirm(taskId) {
    tasks = tasks.map((task) => {
      if (task.id !== taskId || task.completed) return task;
      return { ...task, awaitingConfirm: !task.awaitingConfirm };
    });
    persistAndRender();
  }

  function resetForm() {
    els.form.reset();
    els.title.value = "";
    els.note.value = "";
    els.paste.value = "";
    imageDataUrl = undefined;
    imageName = "";
    isReadingImage = false;
    updateImageUi();
  }

  function updateImageUi() {
    if (imageName) {
      els.imageStatus.textContent = `已粘贴：${imageName}`;
    } else {
      els.imageStatus.textContent = "未粘贴图片";
    }
    els.clearImage.disabled = !imageDataUrl;
    if (isSafeImageUrl(imageDataUrl)) {
      els.preview.src = imageDataUrl;
      els.preview.hidden = false;
    } else {
      els.preview.removeAttribute("src");
      els.preview.hidden = true;
    }
    els.submitBtn.disabled = !els.title.value.trim() || isReadingImage;
    els.submitBtn.textContent = isReadingImage ? "读取图片中..." : "新建任务";
  }

  function openModal() {
    resetForm();
    els.modal.hidden = false;
    els.title.focus();
  }

  function closeModal() {
    els.modal.hidden = true;
    resetForm();
  }

  function fileToDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(new Error("读取图片失败"));
      reader.readAsDataURL(file);
    });
  }

  els.addBtn.addEventListener("click", openModal);
  els.closeBtn.addEventListener("click", closeModal);
  els.cancelBtn.addEventListener("click", closeModal);

  els.modal.addEventListener("pointerdown", (event) => {
    if (event.target === els.modal) closeModal();
  });

  window.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !els.modal.hidden) closeModal();
  });

  els.title.addEventListener("input", updateImageUi);

  els.clearImage.addEventListener("click", () => {
    imageDataUrl = undefined;
    imageName = "";
    els.paste.value = "";
    updateImageUi();
  });

  els.paste.addEventListener("paste", async (event) => {
    const items = event.clipboardData ? Array.from(event.clipboardData.items) : [];
    const imageItem = items.find((item) => item.type.startsWith("image/"));
    if (!imageItem) return;
    const file = imageItem.getAsFile();
    if (!file) return;
    event.preventDefault();
    try {
      isReadingImage = true;
      updateImageUi();
      const dataUrl = await fileToDataUrl(file);
      if (!dataUrl.startsWith("data:image/")) {
        throw new Error("不是图片");
      }
      imageDataUrl = dataUrl;
      imageName = file.name || "粘贴图片";
    } catch {
      alert("图片读取失败，请重试");
    } finally {
      isReadingImage = false;
      updateImageUi();
    }
  });

  els.form.addEventListener("submit", (event) => {
    event.preventDefault();
    const trimmedTitle = els.title.value.trim();
    if (!trimmedTitle || isReadingImage) return;

    const nextTask = {
      id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
      title: trimmedTitle,
      note: els.note.value.trim(),
      imageDataUrl,
      completed: false,
      awaitingConfirm: false,
      createdAt: Date.now(),
    };
    tasks = [nextTask, ...tasks];
    persistAndRender();
    closeModal();
  });

  window.addEventListener("storage", (event) => {
    if (event.key !== STORAGE_KEY) return;
    tasks = parseTasks(event.newValue);
    render();
    setStatus(`已从其它标签页同步（${new Date().toLocaleTimeString()}）`);
  });

  tasks = loadTasks();
  render();
  setStatus(
    tasks.length > 0 ? `已加载 ${tasks.length} 项` : "已从本地加载",
  );
  void syncPullOnBoot();
})();
