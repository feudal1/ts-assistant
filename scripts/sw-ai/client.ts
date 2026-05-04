import { pipeRequest } from "./pipeBridge.js";
import type {
  BridgeActionInfo,
  BridgeCommandInfo,
  BridgeEquationInfo,
} from "./types.js";

export class SwCommandBridgeClient {
  async ping(): Promise<{ success: boolean; message: string }> {
    const response = await pipeRequest({ action: "ping" });
    return { success: response.success, message: response.message };
  }

  async listCommands(): Promise<{
    success: boolean;
    message: string;
    commands: BridgeCommandInfo[];
  }> {
    const response = await pipeRequest({ action: "list_commands" });
    return {
      success: response.success,
      message: response.message,
      commands: response.commands ?? [],
    };
  }

  async executeCommand(
    commandName: string,
  ): Promise<{ success: boolean; message: string }> {
    const response = await pipeRequest({
      action: "execute_command",
      commandName: commandName ?? "",
    });
    return { success: response.success, message: response.message };
  }

  async createVariant(
    variantName: string,
  ): Promise<{ success: boolean; message: string }> {
    const response = await pipeRequest({
      action: "create_variant",
      variantName: variantName ?? "",
    });
    return { success: response.success, message: response.message };
  }

  async captureAssemblyEquations(): Promise<{
    success: boolean;
    message: string;
  }> {
    const response = await pipeRequest({
      action: "capture_assembly_equations",
    });
    return { success: response.success, message: response.message };
  }

  async listActions(): Promise<{
    success: boolean;
    message: string;
    actions: BridgeActionInfo[];
  }> {
    const response = await pipeRequest({ action: "list_actions" });
    return {
      success: response.success,
      message: response.message,
      actions: response.actions ?? [],
    };
  }

  async listCurrentVariantEquations(keyword = ""): Promise<{
    success: boolean;
    message: string;
    equations: BridgeEquationInfo[];
  }> {
    const response = await pipeRequest({
      action: "list_current_variant_equations",
      keyword: keyword ?? "",
    });
    return {
      success: response.success,
      message: response.message,
      equations: response.equations ?? [],
    };
  }

  async updateCurrentVariantEquation(
    variableName: string,
    equationValue: string,
    applyNow = true,
  ): Promise<{ success: boolean; message: string }> {
    const response = await pipeRequest({
      action: "update_current_variant_equation",
      equationVariable: variableName ?? "",
      equationValue: equationValue ?? "",
      applyNow,
    });
    return { success: response.success, message: response.message };
  }
}
