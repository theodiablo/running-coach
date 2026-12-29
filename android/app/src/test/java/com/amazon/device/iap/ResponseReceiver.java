package com.amazon.device.iap;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

// Test-classpath stand-in: Robolectric instantiates every manifest receiver, and Amazon IAP's (via RevenueCat) fails the JVM verifier.
public class ResponseReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) { }
}
