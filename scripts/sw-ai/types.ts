export type BridgeCommandInfo = {
  id: number;
  name: string;
  localizedName: string;
  tooltip: string;
};

export type BridgeActionInfo = {
  name: string;
  description: string;
};

export type BridgeEquationInfo = {
  part: string;
  index: number;
  variable: string;
  value: string;
};

export type ChatTurn = {
  role: string;
  content: string;
};

export type BridgeResponse = {
  success: boolean;
  message: string;
  commands?: BridgeCommandInfo[];
  actions?: BridgeActionInfo[];
  equations?: BridgeEquationInfo[];
};
