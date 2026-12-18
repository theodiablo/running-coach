package solutions.camboulive.run

import android.os.Handler
import android.os.Looper
import com.android.installreferrer.api.InstallReferrerClient
import com.android.installreferrer.api.InstallReferrerStateListener
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

// Reads Google Play's install referrer once, for the link-type count when onboarding completes
// (docs/link-source.md). Nothing is stored and nothing is logged: the JS side maps it to an enum
// in memory. No coroutine: each callback body is wrapped, because an exception escaping any of
// them would kill the process rather than reject the call.
@CapacitorPlugin(name = "InstallReferrer")
class InstallReferrerPlugin : Plugin() {

    // Rejects with unavailable | not_supported | timeout | failed.
    @PluginMethod
    fun read(call: PluginCall) {
        try {
            val done = AtomicBoolean(false)
            val main = Handler(Looper.getMainLooper())
            val worker = Executors.newSingleThreadExecutor()
            val client = InstallReferrerClient.newBuilder(context).build()

            // The first outcome wins; a late callback finds `done` set. The connection always ends.
            fun finish(code: String?, ret: JSObject?) {
                if (!done.compareAndSet(false, true)) return
                try { main.removeCallbacksAndMessages(null) } catch (_: Throwable) { }
                try { client.endConnection() } catch (_: Throwable) { }
                try { worker.shutdown() } catch (_: Throwable) { }
                try {
                    if (ret != null) call.resolve(ret) else call.reject(code ?: "failed")
                } catch (_: Throwable) { }
            }

            main.postDelayed({
                try { finish("timeout", null) } catch (_: Throwable) { }
            }, TIMEOUT_MS)

            client.startConnection(object : InstallReferrerStateListener {
                override fun onInstallReferrerSetupFinished(responseCode: Int) {
                    try {
                        when (responseCode) {
                            InstallReferrerClient.InstallReferrerResponse.OK ->
                                // A binder call: off the main thread.
                                worker.execute {
                                    try {
                                        val d = client.installReferrer
                                        finish(null, JSObject()
                                            .put("referrer", d.installReferrer ?: "")
                                            .put("installBeginSec", d.installBeginTimestampSeconds))
                                    } catch (_: Throwable) { finish("failed", null) }
                                }
                            InstallReferrerClient.InstallReferrerResponse.FEATURE_NOT_SUPPORTED ->
                                finish("not_supported", null)
                            InstallReferrerClient.InstallReferrerResponse.SERVICE_UNAVAILABLE ->
                                finish("unavailable", null)
                            else -> finish("failed", null)
                        }
                    } catch (_: Throwable) { finish("failed", null) }
                }

                override fun onInstallReferrerServiceDisconnected() {
                    try { finish("failed", null) } catch (_: Throwable) { }
                }
            })
        } catch (_: Throwable) {
            try { call.reject("unavailable") } catch (_: Throwable) { }
        }
    }

    private companion object {
        const val TIMEOUT_MS = 3000L
    }
}
