package com.feudal.callforward;

import android.Manifest;
import android.app.Activity;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.PowerManager;
import android.provider.Settings;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.Switch;
import android.widget.TextView;
import android.widget.Toast;

public class MainActivity extends Activity {

    private SharedPreferences prefs;
    private EditText urlInput;
    private TextView statusView;
    private TextView logView;
    private Switch keepaliveSwitch;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        prefs = getSharedPreferences(Prefs.FILE, Context.MODE_PRIVATE);

        int pad = dp(16);
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setPadding(pad, pad, pad, pad);

        TextView title = new TextView(this);
        title.setText("来电提醒 → 电脑任务栏");
        title.setTextSize(20);
        title.setTextColor(Color.BLACK);
        root.addView(title);

        statusView = new TextView(this);
        statusView.setPadding(0, dp(8), 0, dp(8));
        root.addView(statusView);

        Button permBtn = new Button(this);
        permBtn.setText("申请权限（电话 / 通话记录 / 短信 / 通知）");
        permBtn.setOnClickListener(v -> requestPerms());
        root.addView(permBtn);

        urlInput = new EditText(this);
        urlInput.setHint("http://192.168.x.x:8787/api/sms-forwarder");
        urlInput.setSingleLine();
        urlInput.setText(prefs.getString(Prefs.KEY_URL, ""));
        root.addView(urlInput);

        Button saveBtn = new Button(this);
        saveBtn.setText("保存 webhook 地址");
        saveBtn.setOnClickListener(v -> {
            prefs.edit().putString(Prefs.KEY_URL, urlInput.getText().toString().trim()).apply();
            Toast.makeText(this, "已保存", Toast.LENGTH_SHORT).show();
        });
        root.addView(saveBtn);

        Button testBtn = new Button(this);
        testBtn.setText("发送测试");
        testBtn.setOnClickListener(v -> {
            prefs.edit().putString(Prefs.KEY_URL, urlInput.getText().toString().trim()).apply();
            Poster.send(this, null, "TESTMSG", "来电提醒", "测试");
            Toast.makeText(this, "已发送，结果见下方日志", Toast.LENGTH_SHORT).show();
            logView.postDelayed(this::refreshLog, 1200);
        });
        root.addView(testBtn);

        keepaliveSwitch = new Switch(this);
        keepaliveSwitch.setText("后台保活（常驻通知，防杀后台）");
        keepaliveSwitch.setChecked(prefs.getBoolean(Prefs.KEY_KEEPALIVE, true));
        keepaliveSwitch.setOnCheckedChangeListener((b, on) -> {
            prefs.edit().putBoolean(Prefs.KEY_KEEPALIVE, on).apply();
            Intent i = new Intent(this, KeepAliveService.class);
            if (on) startForegroundService(i); else stopService(i);
        });
        root.addView(keepaliveSwitch);

        Button batBtn = new Button(this);
        batBtn.setText("忽略电池优化");
        batBtn.setOnClickListener(v -> requestIgnoreBattery());
        root.addView(batBtn);

        Button autoBtn = new Button(this);
        autoBtn.setText("自启动设置（国产 ROM 必开）");
        autoBtn.setOnClickListener(v -> openAutostart());
        root.addView(autoBtn);

        logView = new TextView(this);
        logView.setPadding(0, dp(12), 0, 0);
        logView.setTextSize(12);
        logView.setTextColor(Color.DKGRAY);
        root.addView(logView);

        ScrollView sv = new ScrollView(this);
        sv.addView(root);
        setContentView(sv);
    }

    @Override
    protected void onResume() {
        super.onResume();
        refreshStatus();
        refreshLog();
    }

    private void refreshStatus() {
        boolean phone = checkSelfPermission(Manifest.permission.READ_PHONE_STATE)
                == PackageManager.PERMISSION_GRANTED;
        boolean callLog = checkSelfPermission(Manifest.permission.READ_CALL_LOG)
                == PackageManager.PERMISSION_GRANTED;
        boolean sms = checkSelfPermission(Manifest.permission.RECEIVE_SMS)
                == PackageManager.PERMISSION_GRANTED;
        boolean notif = Build.VERSION.SDK_INT < 33
                || checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
                        == PackageManager.PERMISSION_GRANTED;
        PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
        boolean batteryOk = pm != null && pm.isIgnoringBatteryOptimizations(getPackageName());
        statusView.setText(String.format(
                "权限: 电话=%s 通话记录=%s 短信=%s 通知=%s 电池优化已忽略=%s\n%s",
                ok(phone), ok(callLog), ok(sms), ok(notif), ok(batteryOk),
                phone && callLog && sms ? "状态 OK，来电/短信会推送" : "权限不全，先点上面申请权限"));
    }

    private String ok(boolean b) {
        return b ? "√" : "×";
    }

    private void refreshLog() {
        logView.setText("发送日志：\n" + prefs.getString(Prefs.KEY_LOG, "（空）"));
    }

    private void requestPerms() {
        String[] perms = Build.VERSION.SDK_INT >= 33
                ? new String[]{Manifest.permission.READ_PHONE_STATE,
                        Manifest.permission.READ_CALL_LOG,
                        Manifest.permission.RECEIVE_SMS,
                        Manifest.permission.POST_NOTIFICATIONS}
                : new String[]{Manifest.permission.READ_PHONE_STATE,
                        Manifest.permission.READ_CALL_LOG,
                        Manifest.permission.RECEIVE_SMS};
        requestPermissions(perms, 1);
    }

    private void requestIgnoreBattery() {
        try {
            Intent i = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
                    Uri.parse("package:" + getPackageName()));
            startActivity(i);
        } catch (Exception e) {
            try {
                startActivity(new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS));
            } catch (Exception ignored) {
            }
        }
    }

    private void openAutostart() {
        String[][] tries = {
                {"com.miui.securitycenter", "com.miui.permcenter.autostart.AutoStartManagementActivity"},
                {"com.huawei.systemmanager", "com.huawei.systemmanager.startupmgr.ui.StartupNormalAppListActivity"},
                {"com.coloros.safecenter", "com.coloros.safecenter.permission.startup.StartupAppListActivity"},
                {"com.oplus.safecenter", "com.oplus.safecenter.permission.startup.StartupAppListActivity"},
                {"com.iqoo.secure", "com.iqoo.secure.safeguard.PurviewTabActivity"},
                {"com.vivo.permissionmanager", "com.vivo.permissionmanager.activity.BgStartUpManagerActivity"},
        };
        for (String[] t : tries) {
            try {
                Intent i = new Intent();
                i.setComponent(new ComponentName(t[0], t[1]));
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(i);
                return;
            } catch (Exception ignored) {
            }
        }
        try {
            startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                    Uri.parse("package:" + getPackageName())));
        } catch (Exception ignored) {
        }
    }

    private int dp(int v) {
        return (int) (v * getResources().getDisplayMetrics().density + 0.5f);
    }
}
