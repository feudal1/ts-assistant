package com.feudal.callforward;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Bundle;
import android.provider.Telephony;
import android.telephony.SmsMessage;

/** SMS_RECEIVED 广播：拼完长短信立即推「短信」。 */
public class SmsReceiver extends BroadcastReceiver {

    @Override
    public void onReceive(Context context, Intent intent) {
        if (!Telephony.Sms.Intents.SMS_RECEIVED_ACTION.equals(intent.getAction())) return;
        Bundle extras = intent.getExtras();
        if (extras == null) return;
        Object[] pdus = (Object[]) extras.get("pdus");
        if (pdus == null || pdus.length == 0) return;
        String format = intent.getStringExtra("format");

        String sender = "";
        StringBuilder body = new StringBuilder();
        for (Object pdu : pdus) {
            SmsMessage msg = format != null
                    ? SmsMessage.createFromPdu((byte[]) pdu, format)
                    : SmsMessage.createFromPdu((byte[]) pdu);
            if (msg == null) continue;
            if (sender.isEmpty() && msg.getOriginatingAddress() != null) {
                sender = msg.getOriginatingAddress();
            }
            if (msg.getMessageBody() != null) body.append(msg.getMessageBody());
        }
        String text = body.toString().trim();
        if (text.isEmpty()) return;

        SharedPreferences p = context.getSharedPreferences(Prefs.FILE, Context.MODE_PRIVATE);
        long now = System.currentTimeMillis();
        String key = sender + "|" + text;
        // 个别 ROM 会重复投递同一条短信，同内容 10 秒内去重
        if (key.equals(p.getString("lastSmsKey", null))
                && now - p.getLong("lastSmsAt", 0) < 10000) return;
        p.edit().putString("lastSmsKey", key).putLong("lastSmsAt", now).apply();

        Poster.send(context, goAsync(), sender.isEmpty() ? "未知号码" : sender, "短信", text);
    }
}
