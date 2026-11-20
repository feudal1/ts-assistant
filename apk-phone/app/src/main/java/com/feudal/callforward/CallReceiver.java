package com.feudal.callforward;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.telephony.TelephonyManager;

/** PHONE_STATE 广播：响铃立即推「来电」，响铃后未接推「未接来电」。 */
public class CallReceiver extends BroadcastReceiver {

    @Override
    public void onReceive(Context context, Intent intent) {
        if (!TelephonyManager.ACTION_PHONE_STATE_CHANGED.equals(intent.getAction())) return;
        String state = intent.getStringExtra(TelephonyManager.EXTRA_STATE);
        String number = intent.getStringExtra(TelephonyManager.EXTRA_INCOMING_NUMBER);
        SharedPreferences p = context.getSharedPreferences(Prefs.FILE, Context.MODE_PRIVATE);
        long now = System.currentTimeMillis();

        if (TelephonyManager.EXTRA_STATE_RINGING.equals(state)) {
            String n = number == null ? "" : number;
            // 双卡/系统可能连发多条 RINGING，同号 15 秒内去重
            if (n.equals(p.getString("lastRingNumber", null))
                    && now - p.getLong("lastRingAt", 0) < 15000) return;
            p.edit()
                    .putString("lastRingNumber", n)
                    .putLong("lastRingAt", now)
                    .putString("ringNumber", n)
                    .putBoolean("answered", false)
                    .apply();
            Poster.send(context, goAsync(), n.isEmpty() ? "未知号码" : n, "来电", "响铃中");
        } else if (TelephonyManager.EXTRA_STATE_OFFHOOK.equals(state)) {
            p.edit().putBoolean("answered", true).apply();
        } else if (TelephonyManager.EXTRA_STATE_IDLE.equals(state)) {
            String ringN = p.getString("ringNumber", null);
            boolean answered = p.getBoolean("answered", true);
            if (ringN == null) return;
            p.edit().remove("ringNumber").remove("answered").apply();
            if (!answered) {
                Poster.send(context, goAsync(), ringN.isEmpty() ? "未知号码" : ringN, "未接来电", "");
            }
        }
    }
}
