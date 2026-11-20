package com.feudal.callforward;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.SharedPreferences;

import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

/** 后台线程 POST 事件到 chat-proxy /api/sms-forwarder，并把结果写进本地日志。 */
final class Poster {

    static void send(Context context, BroadcastReceiver.PendingResult pr,
                     String from, String title, String content) {
        Context appCtx = context.getApplicationContext();
        String url = appCtx.getSharedPreferences(Prefs.FILE, Context.MODE_PRIVATE)
                .getString(Prefs.KEY_URL, "");
        if (url == null || url.trim().isEmpty()) {
            appendLog(appCtx, title + " " + from + " → 未配置 webhook 地址");
            if (pr != null) pr.finish();
            return;
        }
        String target = url.trim();
        new Thread(() -> {
            String result;
            try {
                result = post(target, from, title, content);
            } catch (Exception e) {
                result = "失败: " + e;
            }
            appendLog(appCtx, title + " " + from + " → " + result);
            if (pr != null) pr.finish();
        }, "poster").start();
    }

    private static String post(String target, String from, String title, String content) throws Exception {
        String json = "{\"from\":\"" + esc(from) + "\",\"title\":\"" + esc(title)
                + "\",\"content\":\"" + esc(content) + "\"}";
        byte[] body = json.getBytes(StandardCharsets.UTF_8);
        HttpURLConnection c = (HttpURLConnection) new URL(target).openConnection();
        try {
            c.setRequestMethod("POST");
            c.setRequestProperty("Content-Type", "application/json; charset=utf-8");
            c.setConnectTimeout(5000);
            c.setReadTimeout(8000);
            c.setDoOutput(true);
            try (OutputStream os = c.getOutputStream()) {
                os.write(body);
            }
            int code = c.getResponseCode();
            return "HTTP " + code;
        } finally {
            c.disconnect();
        }
    }

    private static String esc(String s) {
        if (s == null) return "";
        return s.replace("\\", "\\\\").replace("\"", "\\\"");
    }

    static synchronized void appendLog(Context ctx, String line) {
        SharedPreferences p = ctx.getSharedPreferences(Prefs.FILE, Context.MODE_PRIVATE);
        String ts = new SimpleDateFormat("MM-dd HH:mm:ss", Locale.US).format(new Date());
        String old = p.getString(Prefs.KEY_LOG, "");
        String next = ts + "  " + line + "\n" + old;
        if (next.length() > 4000) next = next.substring(0, 4000);
        p.edit().putString(Prefs.KEY_LOG, next).apply();
    }
}
