/**
 * 原 C# WinForms 的 Asm2DoProgressForm（asm2do_progress_form.cs）。
 * TypeScript/DOM 版本，用于本 TypeScript 项目（React/Vite/Electron）前端。
 * 功能保持一致：显示零件总数、进度条、当前零件名，并支持取消事件。
 */

export interface IAsm2DoProgressForm {
  show(parent?: HTMLElement): void;
  close(): void;
  dispose(): void;
  isDisposed: boolean;
  setStatus(text?: string | null): void;
  setTotal(total: number): void;
  reportProgress(current: number, total: number, partName: string): void;
  markFinished(text?: string | null): void;
  addCancelRequestedListener(listener: () => void): void;
  removeCancelRequestedListener(listener: () => void): void;
}

export class Asm2DoProgressForm implements IAsm2DoProgressForm {
  private title: string;
  private finished = false;
  private disposed = false;

  private overlay?: HTMLDivElement;
  private dialog?: HTMLDivElement;
  private titleLabel?: HTMLDivElement;
  private totalLabel?: HTMLDivElement;
  private progressBar?: HTMLProgressElement;
  private statusLabel?: HTMLDivElement;
  private cancelButton?: HTMLButtonElement;

  private cancelListeners: Array<() => void> = [];

  constructor(title = "批量导出") {
    this.title = title;
  }

  /** 注册取消回调（可多次注册）。 */
  public addCancelRequestedListener(listener: () => void): void {
    if (!this.cancelListeners.includes(listener)) {
      this.cancelListeners.push(listener);
    }
  }

  /** 移除取消回调。 */
  public removeCancelRequestedListener(listener: () => void): void {
    const idx = this.cancelListeners.indexOf(listener);
    if (idx >= 0) {
      this.cancelListeners.splice(idx, 1);
    }
  }

  /** 在指定容器或 body 中显示窗口。 */
  public show(parent?: HTMLElement): void {
    if (this.disposed) {
      return;
    }
    if (typeof document === "undefined") {
      throw new Error("Asm2DoProgressForm 只能在浏览器/DOM 环境中使用。");
    }
    this.build();
    const root = parent ?? document.body;
    if (this.overlay && this.overlay.parentElement !== root) {
      root.appendChild(this.overlay);
    }
  }

  /** 关闭并从 DOM 中移除。 */
  public close(): void {
    this.dispose();
  }

  /** 同 close()。 */
  public dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    if (this.overlay && this.overlay.parentElement) {
      this.overlay.parentElement.removeChild(this.overlay);
    }
  }

  public get isDisposed(): boolean {
    return this.disposed;
  }

  /** 阶段提示，例如「正在读取 BOM 清单…」。 */
  public setStatus(text?: string | null): void {
    this.runOnUi(() => {
      if (this.statusLabel) {
        this.statusLabel.textContent = text ?? "";
      }
    });
  }

  /** 设置零件总数（直接来自 BOM 清单）。 */
  public setTotal(total: number): void {
    this.runOnUi(() => {
      const t = Math.max(0, total);
      if (this.totalLabel) {
        this.totalLabel.textContent = `共 ${t} 个零件（来源：BOM 清单）`;
      }
      if (this.progressBar) {
        this.progressBar.max = Math.max(1, t);
        this.progressBar.value = 0;
      }
    });
  }

  /** 每件处理时更新进度条与「当前零件」。 */
  public reportProgress(current: number, total: number, partName: string): void {
    this.runOnUi(() => {
      if (this.progressBar && this.totalLabel) {
        if (total > 0) {
          this.progressBar.max = total;
          this.totalLabel.textContent = `共 ${total} 个零件（来源：BOM 清单）`;
        }
        const max = this.progressBar.max || 1;
        this.progressBar.value = Math.min(Math.max(current, 0), max);
      }
      if (this.statusLabel) {
        this.statusLabel.textContent = `[${current}/${total}] 当前零件：${partName}`;
      }
    });
  }

  /** 批处理结束：禁用取消按钮，进度条填满，可选更新状态。 */
  public markFinished(text?: string | null): void {
    this.runOnUi(() => {
      this.finished = true;
      if (this.progressBar) {
        this.progressBar.value = this.progressBar.max;
      }
      if (this.statusLabel && text != null && text.length > 0) {
        this.statusLabel.textContent = text;
      }
      if (this.cancelButton) {
        this.cancelButton.disabled = true;
      }
    });
  }

  private build(): void {
    if (this.overlay) {
      return;
    }

    // 遮罩层
    this.overlay = document.createElement("div");
    this.applyStyle(this.overlay, {
      position: "fixed",
      inset: "0",
      backgroundColor: "rgba(0, 0, 0, 0.35)",
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      zIndex: "10000",
      fontFamily:
        '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Microsoft YaHei", sans-serif',
    });

    // 对话框本体（约 480x190）
    this.dialog = document.createElement("div");
    this.applyStyle(this.dialog, {
      width: "480px",
      minHeight: "190px",
      backgroundColor: "#fff",
      borderRadius: "8px",
      boxShadow: "0 4px 20px rgba(0,0,0,0.25)",
      padding: "20px",
      boxSizing: "border-box",
      display: "flex",
      flexDirection: "column",
      gap: "12px",
    });

    // 标题
    this.titleLabel = document.createElement("div");
    this.titleLabel.textContent = this.title;
    this.applyStyle(this.titleLabel, {
      fontSize: "15px",
      fontWeight: "600",
      color: "#222",
      marginBottom: "4px",
    });

    // 总数标签
    this.totalLabel = document.createElement("div");
    this.totalLabel.textContent = "共 0 个零件（来源：BOM 清单）";
    this.applyStyle(this.totalLabel, {
      fontSize: "13px",
      color: "#555",
    });

    // 进度条
    this.progressBar = document.createElement("progress");
    this.progressBar.max = 100;
    this.progressBar.value = 0;
    this.applyStyle(this.progressBar, {
      width: "100%",
      height: "22px",
    });

    // 状态标签
    this.statusLabel = document.createElement("div");
    this.statusLabel.textContent = "等待开始…";
    this.applyStyle(this.statusLabel, {
      fontSize: "13px",
      color: "#333",
      minHeight: "36px",
      lineHeight: "1.4",
      wordBreak: "break-all",
    });

    // 取消按钮
    this.cancelButton = document.createElement("button");
    this.cancelButton.textContent = "取消导出";
    this.applyStyle(this.cancelButton, {
      alignSelf: "flex-end",
      padding: "6px 16px",
      fontSize: "13px",
      cursor: "pointer",
    });
    this.cancelButton.addEventListener("click", () => this.requestCancelFromUi());

    // 组装
    this.dialog.appendChild(this.titleLabel);
    this.dialog.appendChild(this.totalLabel);
    this.dialog.appendChild(this.progressBar);
    this.dialog.appendChild(this.statusLabel);
    this.dialog.appendChild(this.cancelButton);
    this.overlay.appendChild(this.dialog);

    // 处理中途关闭窗口视为取消
    this.dialog.addEventListener("click", (e) => e.stopPropagation());
    this.overlay.addEventListener("click", () => {
      if (!this.finished) {
        this.requestCancelFromUi();
      }
    });
  }

  private requestCancelFromUi(): void {
    if (this.cancelButton) {
      this.cancelButton.disabled = true;
      this.cancelButton.textContent = "正在取消…";
    }
    try {
      this.cancelListeners.slice().forEach((cb) => cb());
    } catch {
      // 忽略：取消回调异常不应中断批处理
    }
  }

  private runOnUi(action: () => void): void {
    if (this.disposed) {
      return;
    }
    try {
      action();
    } catch {
      // 忽略：进度显示失败不应中断批处理
    }
  }

  private applyStyle(element: HTMLElement, styles: Partial<CSSStyleDeclaration>): void {
    Object.assign(element.style, styles);
  }
}

export default Asm2DoProgressForm;
