package com.feudal.callforward;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Intent;
import android.os.IBinder;

/** 常驻前台服务：进程活着就不容易被国产 ROM 拦掉来电广播冷启动。 */
public class KeepAliveService extends Service {

    private static final String CHANNEL = "keepalive";

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (nm != null) {
            nm.createNotificationChannel(new NotificationChannel(
                    CHANNEL, "来电监听", NotificationManager.IMPORTANCE_MIN));
        }
        Notification n = new Notification.Builder(this, CHANNEL)
                .setContentTitle("来电监听运行中")
                .setContentText("响铃/未接会推送到电脑任务栏")
                .setSmallIcon(R.drawable.ic_launcher)
                .build();
        startForeground(1, n);
        return START_STICKY;
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
