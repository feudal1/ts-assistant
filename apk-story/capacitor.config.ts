import type { CapacitorConfig } from "@capacitor/cli";

/**
 * 自定义剧情对话 APK（Capacitor 全量离线包，与 apk-kaoyan 同模式）。
 * - webDir 指向构建脚本从 ts-assistant vite build 产出的 www/（整包工作助手 web，离线可开 UI）
 * - 数据接口走打包时 VITE_CHAT_API_URL 烘进去的电脑地址（默认探测局域网 :8787），
 *   见 src/chatProxyUrl.ts 的 isCapacitorNative 分支（不走 webview 同源/Gist）
 * - 打开默认停在自定义剧情页：构建注入 VITE_DEFAULT_TAB=customStory（rootTabs.ts 兜底）
 * - allowMixedContent：App 内页面是 https://localhost，数据接口走局域网 http://电脑IP:8787
 *   AndroidManifest 里已开 usesCleartextTraffic
 */
const config: CapacitorConfig = {
  appId: "com.feudal.story",
  appName: "剧情对话",
  webDir: "www",
  android: {
    allowMixedContent: true,
  },
};

export default config;
