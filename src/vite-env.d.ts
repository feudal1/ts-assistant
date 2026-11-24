/// <reference types="vite/client" />

declare module "exceljs" {
  export default class Workbook {
    addWorksheet(name: string): Worksheet;
    addImage(options: { buffer: Buffer; extension: string }): number;
    xlsx: { writeFile(path: string): Promise<void> };
  }
  export interface Worksheet {
    columns: unknown;
    getRow(n: number): Row;
    addRow(values: Record<string, unknown>): Row;
    addImage(
      imageId: number,
      range: {
        tl: { col: number; row: number };
        /** 右下角锚点（0 起）；提供时为 twoCellAnchor，图片嵌入并充满 tl~br 单元格范围 */
        br?: { col: number; row: number };
        /** twoCell=随单元格移动且缩放；oneCell=只随移动不缩放；absolute=不随 */
        editAs?: "twoCell" | "oneCell" | "absolute";
        ext?: { width: number; height: number };
      },
    ): void;
  }
  export interface Row {
    height: number;
    alignment: unknown;
    font: unknown;
  }
}

declare module "sql.js" {
  export interface SqlJsStatic {
    Database: new (data?: ArrayLike<number> | Buffer | null) => Database;
    exec(sql: string): Array<{ columns: string[]; values: unknown[][] }>;
  }
  export interface Database {
    run(sql: string, params?: unknown[]): void;
    prepare(sql: string): Statement;
    exec(sql: string): Array<{ columns: string[]; values: unknown[][] }>;
    close(): void;
  }
  export interface Statement {
    bind(params?: unknown[]): boolean;
    step(): boolean;
    getAsObject(): Record<string, unknown>;
    free(): void;
  }
  export default function initSqlJs(config?: {
    locateFile?: (file: string) => string;
  }): Promise<SqlJsStatic>;
}

interface ImportMetaEnv {
  /** 对话后端完整 URL，例如 http://127.0.0.1:8787/chat（由你的服务实现 POST） */
  readonly VITE_CHAT_API_URL?: string;
  /** 图谱文件接口完整 URL，例如 http://127.0.0.1:8787/api/graph */
  readonly VITE_GRAPH_API_URL?: string;
  /** SolidWorks 插件命令桥 POST 根地址（完整 URL，不设则开发环境直连 http://127.0.0.1:8789/ 或从 VITE_CHAT_API_URL 走 /api/sw-command-bridge） */
  readonly VITE_SW_BRIDGE_URL?: string;
  /** ptools Python 命令桥 POST 根地址（完整 URL，不设则直连 8790 或走 /api/ptools-command-bridge） */
  readonly VITE_PTOOLS_BRIDGE_URL?: string;
  /** 工具栏队列 HTTP 根（/api/sw-command-drain）；不设时从 VITE_CHAT_API_URL 推导，否则默认 http://127.0.0.1:8789（插件桥） */
  readonly VITE_SW_QUEUE_PROXY_BASE?: string;
  /** 设为 "1" 时跳过 SolidWorks 耗时桥接前的人机 confirm（仅开发调试） */
  readonly VITE_SW_SKIP_HEAVY_CONFIRM?: string;
  /** 出图尺寸记录 SQLite 数据库路径/URL（公网或本地）；为空时回退到 E:\\my_data\\part_drawing_dimensions.db */
  readonly VITE_PART_DRAWING_DIMENSION_DB_PATH?: string;
  /** 零件库存 API 完整 URL（覆盖默认 chat-proxy 推导的 /api/part-inventory） */
  readonly VITE_PART_INVENTORY_API_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

declare module "ammojs3/dist/ammo.wasm.js" {
  const AmmoFactory: (args?: { locateFile?: (file: string) => string }) => Promise<unknown>;
  export default AmmoFactory;
}

declare module "ammojs3/dist/ammo.wasm.wasm?url" {
  const url: string;
  export default url;
}
