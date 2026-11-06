import type { CapacitorConfig } from "@capacitor/cli";

/**
 * 考研数学 APK（Capacitor WebView 壳）。
 * - 不打包本地 web：server.url 直接加载 feudal.ifree.page/kaoyan/ 的 PWA 外壳，
 *   外壳 PHP 每次现查穿透地址 iframe 嵌 /?initialTab=kaoyanMath，隧道变了不用重装 App。
 * - allowNavigation 全放开：外壳/穿透域名都可能跳转，私有工具不设白名单。
 * - allowMixedContent：穿透页内可能有 http 资源，放开混合内容。
 */
const config: CapacitorConfig = {
  appId: "com.feudal.kaoyan",
  appName: "考研数学",
  webDir: "www",
  server: {
    url: "https://feudal.ifree.page/kaoyan/",
    allowNavigation: ["*"],
  },
  android: {
    allowMixedContent: true,
  },
};

export default config;
