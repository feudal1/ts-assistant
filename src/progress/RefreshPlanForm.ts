import { swBridgeRequest } from "../swMcpClient";

export interface RefreshPlanProgressPart {
  partName: string;
  partPath: string;
  category: string;
}

export interface RefreshPlanStageDetail {
  method: string;
  message: string;
  elapsedMs: number;
}

export interface RefreshPlanProgressStage {
  name: string;
  status: "pending" | "running" | "done" | "error";
  message?: string;
  details?: RefreshPlanStageDetail[];
  totalElapsedMs?: number;
}

export interface RefreshPlanProgress {
  assemblyPath: string;
  startedAt: number;
  updatedAt: number;
  finished: boolean;
  success: boolean;
  message: string;
  stages: RefreshPlanProgressStage[];
  parts: RefreshPlanProgressPart[];
}

/**
 * 刷新模型执行计划弹窗：列出 BOM 零件及每个阶段的状态灯，轮询后端进度 JSON。
 *
 * 只接受「本会话」进度：`startedAt` 须接近弹窗打开时间，避免把上一次已完成的 JSON 当成本次显示。
 */
export type RefreshPlanFormOptions = {
  /**
   * true：界面已先开窗再跑命令，勿把上一轮刚结束的进度当成完成态。
   * false/缺省：工具栏 drain 可能晚于 Finish，需接受「刚结束」的进度以免卡在等待。
   */
  expectNewSession?: boolean;
};

export class RefreshPlanForm {
  /** SW 可能先 TryStart 再通知前端弹窗；允许会话开始略早于 openedAt。 */
  private static readonly SESSION_SLACK_MS = 15000;
  /**
   * 工具栏 drain / 页面晚挂载时，弹窗可能在任务已 Finish 之后才打开。
   * 仅在 expectNewSession=false 时启用。
   */
  private static readonly LATE_OPEN_FINISHED_SLACK_MS = 10 * 60 * 1000;
  /** 取消后若进度未结束，超时后允许强制关闭，避免卡在「正在取消…」。 */
  private static readonly CANCEL_FORCE_CLOSE_MS = 8000;

  private overlay?: HTMLDivElement;
  private dialog?: HTMLDivElement;
  private statusLabel?: HTMLDivElement;
  private closeButton?: HTMLButtonElement;
  private leftPane?: HTMLDivElement;
  private rightPane?: HTMLDivElement;
  private timer?: ReturnType<typeof setInterval>;
  private cancelForceTimer?: ReturnType<typeof setTimeout>;
  private disposed = false;
  private running = false;
  private cancelRequested = false;
  private forceCloseAllowed = false;
  private openedAt = 0;
  /** 已绑定的会话 startedAt；绑定后直至 Finish 都认同一会话（不受 SESSION_SLACK 限制）。 */
  private boundStartedAt: number | null = null;
  private selectedStageName?: string;
  private readonly titleText: string;
  private readonly expectNewSession: boolean;
  private boundCloseHandler?: () => void;

  constructor(titleText = "刷新模型执行计划", options?: RefreshPlanFormOptions) {
    this.titleText = titleText;
    this.expectNewSession = options?.expectNewSession === true;
  }

  public show(): void {
    if (this.disposed || typeof document === "undefined") {
      return;
    }
    this.build();
    const root = document.body;
    if (this.overlay && this.overlay.parentElement !== root) {
      root.appendChild(this.overlay);
    }
    this.running = true;
    this.cancelRequested = false;
    this.forceCloseAllowed = false;
    this.boundStartedAt = null;
    if (this.cancelForceTimer) {
      clearTimeout(this.cancelForceTimer);
      this.cancelForceTimer = undefined;
    }
    this.openedAt = Date.now();
    this.selectedStageName = undefined;
    this.statusLabel = this.dialog?.querySelector('[data-role="status"]') as HTMLDivElement | undefined;
    this.closeButton = this.dialog?.querySelector('[data-role="close"]') as HTMLButtonElement | undefined;
    if (this.closeButton) {
      this.closeButton.textContent = "取消";
      this.closeButton.disabled = false;
      if (this.boundCloseHandler) {
        this.closeButton.removeEventListener("click", this.boundCloseHandler);
      }
      this.boundCloseHandler = () => this.handleCloseOrCancel();
      this.closeButton.addEventListener("click", this.boundCloseHandler);
    }
    this.renderWaiting();
    this.startPolling();
  }

  public close(): void {
    this.dispose();
  }

  public get isOpen(): boolean {
    return !this.disposed;
  }

  /** 仍在等待/执行中（未收到 finished）。 */
  public get isRunning(): boolean {
    return !this.disposed && this.running;
  }

  public get title(): string {
    return this.titleText;
  }

  public dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.running = false;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
    if (this.cancelForceTimer) {
      clearTimeout(this.cancelForceTimer);
      this.cancelForceTimer = undefined;
    }
    if (this.overlay && this.overlay.parentElement) {
      this.overlay.parentElement.removeChild(this.overlay);
    }
  }

  private startPolling(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
    void this.poll();
    this.timer = setInterval(() => void this.poll(), 800);
  }

  /** 是否属于本次弹窗对应的刷新会话（忽略上一次已完成的落盘 JSON）。 */
  private isCurrentSession(progress: RefreshPlanProgress): boolean {
    const startedAt = typeof progress.startedAt === "number" ? progress.startedAt : 0;
    if (startedAt <= 0) {
      return false;
    }
    // 已绑定本会话：跑完 Finish 也继续认，避免「弹窗晚于 TryStart 15s+」时结束瞬间被 SESSION_SLACK 拒掉
    if (this.boundStartedAt != null && startedAt === this.boundStartedAt) {
      return true;
    }
    // 进行中：工具栏入队可能晚于 TryStart 才弹窗，一律接受未完成进度
    if (!progress.finished) {
      return true;
    }
    // 尚未绑定且弹窗仍在等待：工具栏/晚挂载场景下任务可能已在打开前结束
    if (this.boundStartedAt == null && !this.expectNewSession) {
      const updatedAt = typeof progress.updatedAt === "number" ? progress.updatedAt : 0;
      const now = Date.now();
      if (
        updatedAt > 0
        && updatedAt >= this.openedAt - RefreshPlanForm.LATE_OPEN_FINISHED_SLACK_MS
        && now - updatedAt <= RefreshPlanForm.LATE_OPEN_FINISHED_SLACK_MS
      ) {
        return true;
      }
    }
    // 已结束：打开弹窗前很久就已经 Finished 的是上一轮结果
    if (progress.updatedAt < this.openedAt) {
      return false;
    }
    // 会话须在弹窗打开前后的宽松窗口内启动（允许 SW 先 TryStart）；取消中则放宽以解锁按钮
    if (
      !this.cancelRequested
      && startedAt < this.openedAt - RefreshPlanForm.SESSION_SLACK_MS
    ) {
      return false;
    }
    return true;
  }

  private renderWaiting(): void {
    if (this.statusLabel) {
      this.statusLabel.textContent = "等待中…";
    }
    if (this.leftPane) {
      this.leftPane.innerHTML = "";
      const note = document.createElement("div");
      note.textContent = "正在等待本次刷新进度…";
      this.applyStyle(note, { fontSize: "13px", color: "#666" });
      this.leftPane.appendChild(note);
    }
    if (this.rightPane) {
      this.rightPane.innerHTML = "";
    }
    if (this.closeButton) {
      this.closeButton.textContent = "取消";
      this.closeButton.disabled = false;
    }
  }

  private async poll(): Promise<void> {
    if (this.disposed) {
      return;
    }
    try {
      const res = await swBridgeRequest(
        { action: "read_refresh_plan_progress" },
        { userInitiated: true },
      );
      const progress = (res.progress ?? undefined) as RefreshPlanProgress | undefined;
      // 用 startedAt（会话起点）而非 updatedAt，避免把上一轮「已完成」误当成当前进度
      if (progress && this.isCurrentSession(progress)) {
        const startedAt = typeof progress.startedAt === "number" ? progress.startedAt : 0;
        if (startedAt > 0) {
          // 新未完成会话可覆盖误绑的旧完成态
          if (
            this.boundStartedAt == null
            || (!progress.finished && startedAt !== this.boundStartedAt)
          ) {
            this.boundStartedAt = startedAt;
          }
        }
        if (!progress.finished && !this.running) {
          this.running = true;
          this.forceCloseAllowed = false;
          if (this.cancelForceTimer) {
            clearTimeout(this.cancelForceTimer);
            this.cancelForceTimer = undefined;
          }
          if (this.closeButton) {
            this.closeButton.textContent = "取消";
            this.closeButton.disabled = false;
          }
        }
        this.render(progress);
        if (progress.finished) {
          this.markFinishedUi(progress.success);
        } else if (this.cancelRequested && this.statusLabel) {
          this.statusLabel.textContent = `正在取消…${progress.message ? ` · ${progress.message}` : ""}`;
        }
      } else if (this.cancelRequested && this.forceCloseAllowed && this.closeButton) {
        this.closeButton.textContent = "强制关闭";
        this.closeButton.disabled = false;
      }
    } catch {
      // 轮询失败时静默，不打扰主流程
    }
  }

  private markFinishedUi(success: boolean): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
    if (this.cancelForceTimer) {
      clearTimeout(this.cancelForceTimer);
      this.cancelForceTimer = undefined;
    }
    this.running = false;
    this.forceCloseAllowed = false;
    if (this.closeButton) {
      this.closeButton.textContent = success ? "完成" : "关闭";
      this.closeButton.disabled = false;
    }
  }

  private render(progress: RefreshPlanProgress): void {
    if (!this.statusLabel || !this.leftPane || !this.rightPane) {
      return;
    }
    const runningStage = progress.stages.find((s) => s.status === "running");
    const overall = progress.finished
      ? progress.success
        ? "已完成"
        : "失败"
      : runningStage
        ? `当前阶段：${runningStage.name}`
        : "等待中";
    this.statusLabel.textContent = `${overall}${progress.message ? ` · ${progress.message}` : ""}`;

    this.leftPane.innerHTML = "";
    const note = document.createElement("div");
    note.textContent = `清单 ${progress.parts?.length ?? 0} 项`;
    this.applyStyle(note, {
      fontSize: "12px",
      color: "#666",
      marginBottom: "6px",
    });
    this.leftPane.appendChild(note);

    const table = document.createElement("table");
    this.applyStyle(table, {
      width: "100%",
      borderCollapse: "collapse",
      tableLayout: "fixed",
      fontSize: "13px",
    });

    const thead = document.createElement("thead");
    const headerRow = document.createElement("tr");
    headerRow.appendChild(this.thCell("阶段", { width: "65%" }));
    headerRow.appendChild(this.thCell("状态", { width: "35%" }));
    thead.appendChild(headerRow);
    table.appendChild(thead);

    const tbody = document.createElement("tbody");
    for (const stage of progress.stages) {
      const tr = document.createElement("tr");
      tr.style.cursor = "pointer";
      tr.title = "点击查看明细";
      if (this.selectedStageName === stage.name) {
        this.applyStyle(tr, { backgroundColor: "#e6f7ff" });
      }
      const name = stage.name;
      tr.addEventListener("click", () => {
        this.selectedStageName = name;
        this.render(progress);
      });
      tr.appendChild(this.tdCell(stage.name));
      tr.appendChild(this.stageCell(stage));
      tbody.appendChild(tr);
    }
    table.appendChild(tbody);
    this.leftPane.appendChild(table);
    this.leftPane.scrollTop = this.leftPane.scrollHeight;

    const selectedStage = progress.stages.find((s) => s.name === this.selectedStageName)
      ?? runningStage
      ?? progress.stages.slice().reverse().find((s) => s.details && s.details.length > 0)
      ?? progress.stages[progress.stages.length - 1];

    this.rightPane.innerHTML = "";
    const detailHeader = document.createElement("div");
    this.applyStyle(detailHeader, {
      fontWeight: "700",
      marginBottom: "8px",
      color: "#333",
      overflow: "hidden",
    });

    const totalMs = selectedStage?.totalElapsedMs;
    const totalText = totalMs != null ? `（总 ${totalMs}ms）` : "";

    const copyBtn = document.createElement("button");
    copyBtn.textContent = "复制";
    this.applyStyle(copyBtn, {
      float: "right",
      fontSize: "12px",
      padding: "2px 6px",
      cursor: "pointer",
    });
    copyBtn.disabled = !selectedStage || (selectedStage.details?.length ?? 0) === 0;
    copyBtn.addEventListener("click", () => this.copyDetails(selectedStage));
    detailHeader.appendChild(copyBtn);

    const titleSpan = document.createElement("span");
    titleSpan.textContent = `明细：${selectedStage?.name ?? ""}${totalText}`;
    detailHeader.appendChild(titleSpan);
    this.rightPane.appendChild(detailHeader);

    const details = selectedStage?.details ?? [];
    const total = selectedStage?.totalElapsedMs;
    const sum = details.reduce((a, d) => a + d.elapsedMs, 0);
    const other = total != null ? Math.max(0, total - sum) : 0;
    const displayDetails = [...details];
    if (other > 0) {
      displayDetails.push({ method: "其它开销", message: "未单独计时的间隙/框架开销", elapsedMs: other });
    }

    if (displayDetails.length === 0) {
      const empty = document.createElement("div");
      empty.textContent = "暂无明细";
      this.applyStyle(empty, { color: "#999" });
      this.rightPane.appendChild(empty);
    } else {
      const detailTable = document.createElement("table");
      this.applyStyle(detailTable, {
        width: "100%",
        borderCollapse: "collapse",
        tableLayout: "fixed",
        fontSize: "12px",
      });
      const dThead = document.createElement("thead");
      const dHeadRow = document.createElement("tr");
      dHeadRow.appendChild(this.thCell("方法", { width: "55%" }));
      dHeadRow.appendChild(this.thCell("耗时", { width: "20%" }));
      dHeadRow.appendChild(this.thCell("备注", { width: "25%" }));
      dThead.appendChild(dHeadRow);
      detailTable.appendChild(dThead);

      const dTbody = document.createElement("tbody");
      for (const d of displayDetails) {
        const dTr = document.createElement("tr");
        dTr.appendChild(this.tdCell(d.method));
        dTr.appendChild(this.tdCell(`${d.elapsedMs}ms`));
        dTr.appendChild(this.tdCell(d.message));
        dTbody.appendChild(dTr);
      }
      detailTable.appendChild(dTbody);

      if (total != null) {
        const dTfoot = document.createElement("tfoot");
        const totalRow = document.createElement("tr");
        const totalLabel = document.createElement("td");
        totalLabel.textContent = "总计";
        this.applyStyle(totalLabel, {
          fontWeight: "700",
          borderTop: "1px solid #ccc",
          padding: "6px 4px",
        });
        totalLabel.colSpan = 2;
        const totalValue = document.createElement("td");
        totalValue.textContent = `${total}ms`;
        this.applyStyle(totalValue, {
          fontWeight: "700",
          borderTop: "1px solid #ccc",
          padding: "6px 4px",
        });
        totalRow.appendChild(totalLabel);
        totalRow.appendChild(totalValue);
        dTfoot.appendChild(totalRow);
        detailTable.appendChild(dTfoot);
      }

      this.rightPane.appendChild(detailTable);
    }
    this.renderMethodTotals(progress);
  }

  private renderMethodTotals(progress: RefreshPlanProgress): void {
    if (!this.rightPane || !progress.finished) {
      return;
    }
    const totals = new Map<string, { count: number; total: number }>();
    for (const stage of progress.stages) {
      for (const d of stage.details ?? []) {
        const existing = totals.get(d.method);
        if (existing) {
          existing.count += 1;
          existing.total += d.elapsedMs;
        } else {
          totals.set(d.method, { count: 1, total: d.elapsedMs });
        }
      }
    }
    if (totals.size === 0) return;
    const sorted = Array.from(totals.entries()).sort((a, b) => b[1].total - a[1].total);

    const summaryHeader = document.createElement("div");
    summaryHeader.textContent = "全阶段方法累计耗时";
    this.applyStyle(summaryHeader, {
      fontWeight: "700",
      marginTop: "16px",
      marginBottom: "8px",
      color: "#333",
    });
    this.rightPane.appendChild(summaryHeader);

    const summaryTable = document.createElement("table");
    this.applyStyle(summaryTable, {
      width: "100%",
      borderCollapse: "collapse",
      tableLayout: "fixed",
      fontSize: "12px",
    });
    const sThead = document.createElement("thead");
    const sHeadRow = document.createElement("tr");
    sHeadRow.appendChild(this.thCell("方法", { width: "55%" }));
    sHeadRow.appendChild(this.thCell("次数", { width: "15%" }));
    sHeadRow.appendChild(this.thCell("累计", { width: "30%" }));
    sThead.appendChild(sHeadRow);
    summaryTable.appendChild(sThead);

    const sTbody = document.createElement("tbody");
    for (const [method, { count, total }] of sorted) {
      const sTr = document.createElement("tr");
      sTr.appendChild(this.tdCell(method));
      sTr.appendChild(this.tdCell(String(count)));
      sTr.appendChild(this.tdCell(`${total}ms`));
      sTbody.appendChild(sTr);
    }
    summaryTable.appendChild(sTbody);
    this.rightPane.appendChild(summaryTable);
  }

  private copyDetails(stage: RefreshPlanProgressStage | undefined): void {
    if (!stage) return;
    const details = stage.details ?? [];
    const total = stage.totalElapsedMs;
    const lines: string[] = [
      `明细：${stage.name}${total != null ? `（总 ${total}ms）` : ""}`,
    ];
    for (const d of details) {
      lines.push(`${d.method}\t${d.message}\t${d.elapsedMs}ms`);
    }
    if (total != null) {
      const sum = details.reduce((a, d) => a + d.elapsedMs, 0);
      const other = Math.max(0, total - sum);
      if (other > 0) {
        lines.push(`其它开销\t\t${other}ms`);
      }
      lines.push(`总计\t\t${total}ms`);
    }
    const text = lines.join("\n");
    if (navigator.clipboard && navigator.clipboard.writeText) {
      void navigator.clipboard.writeText(text);
    } else {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
    }
  }

  private thCell(text: string, styles?: Record<string, string>): HTMLTableCellElement {
    const th = document.createElement("th");
    th.textContent = text;
    this.applyStyle(th, {
      padding: "6px 4px",
      borderBottom: "1px solid #ccc",
      textAlign: "left",
      background: "#f5f5f5",
      fontWeight: "600",
      ...(styles || {}),
    });
    return th;
  }

  private tdCell(text: string, styles?: Record<string, string>): HTMLTableCellElement {
    const td = document.createElement("td");
    td.textContent = text;
    this.applyStyle(td, {
      padding: "4px",
      borderBottom: "1px solid #eee",
      overflow: "hidden",
      textOverflow: "ellipsis",
      whiteSpace: "nowrap",
      ...(styles || {}),
    });
    return td;
  }

  private stageCell(stage: RefreshPlanProgressStage): HTMLTableCellElement {
    const td = document.createElement("td");
    const circle = document.createElement("span");
    const color =
      stage.status === "done"
        ? "#22c55e"
        : stage.status === "running"
          ? "#f59e0b"
          : stage.status === "error"
            ? "#ef4444"
            : "#d1d5db";
    this.applyStyle(circle, {
      display: "inline-block",
      width: "12px",
      height: "12px",
      borderRadius: "50%",
      backgroundColor: color,
    });
    td.appendChild(circle);
    if (stage.message) {
      const msg = document.createElement("span");
      msg.textContent = ` ${stage.message}`;
      msg.title = stage.message;
      td.appendChild(msg);
    }
    this.applyStyle(td, {
      textAlign: "left",
      padding: "4px",
      borderBottom: "1px solid #eee",
    });
    return td;
  }

  private handleCloseOrCancel(): void {
    if (this.disposed) {
      return;
    }
    if (!this.running) {
      this.close();
      return;
    }
    // 取消超时后允许再点一次强制关掉弹窗（后台任务可能仍在跑，但 UI 不再卡死）
    if (this.cancelRequested && this.forceCloseAllowed) {
      this.close();
      return;
    }
    void this.requestCancel();
  }

  private async requestCancel(): Promise<void> {
    if (this.cancelRequested) {
      return;
    }
    this.cancelRequested = true;
    this.forceCloseAllowed = false;
    if (this.statusLabel) {
      this.statusLabel.textContent = "正在取消…";
    }
    if (this.closeButton) {
      this.closeButton.textContent = "正在取消…";
      this.closeButton.disabled = true;
    }
    if (this.cancelForceTimer) {
      clearTimeout(this.cancelForceTimer);
    }
    this.cancelForceTimer = setTimeout(() => {
      if (this.disposed || !this.running) {
        return;
      }
      this.forceCloseAllowed = true;
      if (this.closeButton) {
        this.closeButton.textContent = "强制关闭";
        this.closeButton.disabled = false;
      }
      if (this.statusLabel) {
        this.statusLabel.textContent = "取消超时：可强制关闭窗口（后台若仍在跑将继续协作式中止）";
      }
    }, RefreshPlanForm.CANCEL_FORCE_CLOSE_MS);
    try {
      await swBridgeRequest({ action: "cancel_current_command" }, { userInitiated: true });
    } catch {
      // 取消请求失败也继续等待后端状态；超时后仍可强制关闭
    }
  }

  private build(): void {
    if (this.overlay) {
      return;
    }
    this.overlay = document.createElement("div");
    this.applyStyle(this.overlay, {
      position: "fixed",
      top: "0",
      left: "0",
      right: "0",
      bottom: "0",
      backgroundColor: "rgba(0,0,0,0.45)",
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      zIndex: "10000",
    });

    this.dialog = document.createElement("div");
    this.applyStyle(this.dialog, {
      backgroundColor: "#fff",
      borderRadius: "8px",
      width: "90vw",
      maxWidth: "1200px",
      maxHeight: "90vh",
      display: "flex",
      flexDirection: "column",
      overflow: "hidden",
      boxShadow: "0 10px 30px rgba(0,0,0,0.25)",
    });

    const header = document.createElement("div");
    this.applyStyle(header, {
      padding: "12px 16px",
      borderBottom: "1px solid #eee",
      display: "flex",
      justifyContent: "space-between",
      alignItems: "center",
      fontWeight: "700",
    });
    const title = document.createElement("span");
    title.textContent = this.titleText;
    header.appendChild(title);

    const closeBtn = document.createElement("button");
    closeBtn.textContent = "关闭";
    closeBtn.setAttribute("data-role", "close");
    this.applyStyle(closeBtn, { cursor: "pointer" });
    header.appendChild(closeBtn);

    const status = document.createElement("div");
    status.setAttribute("data-role", "status");
    this.applyStyle(status, {
      padding: "8px 16px",
      borderBottom: "1px solid #eee",
      color: "#666",
      fontSize: "13px",
    });

    const content = document.createElement("div");
    content.setAttribute("data-role", "content");
    this.applyStyle(content, {
      flex: "1",
      overflow: "hidden",
      padding: "0",
      display: "flex",
      flexDirection: "row",
    });

    const leftPane = document.createElement("div");
    this.applyStyle(leftPane, {
      flex: "1",
      overflow: "auto",
      padding: "12px 16px",
    });
    this.leftPane = leftPane;

    const rightPane = document.createElement("div");
    this.applyStyle(rightPane, {
      width: "340px",
      overflow: "auto",
      padding: "12px 16px",
      borderLeft: "1px solid #eee",
      backgroundColor: "#fafafa",
      fontSize: "12px",
    });
    this.rightPane = rightPane;

    content.appendChild(leftPane);
    content.appendChild(rightPane);
    this.dialog.appendChild(header);
    this.dialog.appendChild(status);
    this.dialog.appendChild(content);
    this.overlay.appendChild(this.dialog);
  }

  private applyStyle(el: HTMLElement, styles: Record<string, string>): void {
    for (const [k, v] of Object.entries(styles)) {
      (el.style as unknown as Record<string, string>)[k] = v;
    }
  }
}
