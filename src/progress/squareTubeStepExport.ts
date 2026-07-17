import type { SwCommandBridgeResult } from "../electronApiTypes";
import { executeSolidWorksRegisteredCommand } from "../swCommandRegistry";
import { swBridgeRequest } from "../swMcpClient";
import { Asm2DoProgressForm } from "./Asm2DoProgressForm";

/**
 * 显示「导出 STEP（方管）」进度窗，并通过 SolidWorks 命令桥执行 export_step_square_tube。
 * 取消按钮会触发 cancel_current_command 请求插件中止。
 */
export async function runSquareTubeStepExportWithProgress(
  assemblyPath?: string,
): Promise<SwCommandBridgeResult> {
  const form = new Asm2DoProgressForm("导出STEP（方管）");
  form.setStatus("正在读取 BOM 清单…");
  form.setTotal(0);
  form.show();

  const onCancel = () => {
    form.setStatus("正在请求取消…");
    void (async () => {
      try {
        await swBridgeRequest(
          { action: "cancel_current_command" },
          { userInitiated: true },
        );
      } catch {
        // 忽略：取消请求失败不影响主流程
      }
    })();
  };
  form.addCancelRequestedListener(onCancel);

  try {
    const result = await executeSolidWorksRegisteredCommand(
      "export_step_square_tube",
      {
        userInitiated: true,
        useAssemblyDwgOutput: true,
        ...(assemblyPath?.trim() ? { assemblyPath: assemblyPath.trim() } : {}),
      },
    );

    if (result.success) {
      form.markFinished(result.message || "导出完成");
    } else {
      form.setStatus(`导出失败：${result.message || "未知错误"}`);
      form.markFinished(undefined);
    }

    return result;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    form.setStatus(`导出失败：${msg}`);
    form.markFinished(undefined);
    return { success: false, message: msg };
  } finally {
    setTimeout(() => {
      form.removeCancelRequestedListener(onCancel);
      form.close();
    }, 2000);
  }
}

export default runSquareTubeStepExportWithProgress;
