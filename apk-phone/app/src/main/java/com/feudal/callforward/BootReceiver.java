package com.feudal.callforward;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

public class BootReceiver extends BroadcastReceiver {

    @Override
    public void onReceive(Context context, Intent intent) {
        if (!Intent.ACTION_BOOT_COMPLETED.equals(intent.getAction())) return;
        boolean keepalive = context.getSharedPreferences(Prefs.FILE, Context.MODE_PRIVATE)
                .getBoolean(Prefs.KEY_KEEPALIVE, true);
        if (keepalive) {
            context.startForegroundService(new Intent(context, KeepAliveService.class));
        }
    }
}
