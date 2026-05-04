import path from "node:path";

/** %LocalAppData%\my_c\... */
export function localMyCDir(...segments: string[]): string {
  const base =
    process.env.LOCALAPPDATA ||
    path.join(process.env.USERPROFILE || "", "AppData", "Local");
  return path.join(base, "my_c", ...segments);
}
