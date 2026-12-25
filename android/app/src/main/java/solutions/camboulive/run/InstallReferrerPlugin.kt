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
import java.util.concurrent.ExecutorService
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
        val done = AtomicBoolean(false)
        var main: Handler? = null
        var worker: ExecutorService? = null
        var client: InstallReferrerClient? = null

        // The first outcome wins; a late callback finds `done` set. Every path ends here: timeout
        // removed, connection and executor closed.
        fun finish(code: String?, ret: JSObject?) {
            if (!done.compareAndSet(false, true)) return
            try { main?.removeCallbacksAndMessages(null) } catch (_: Throwable) { }
            try { client?.endConnection() } catch (_: Throwable) { }
            try { worker?.shutdown() } catch (_: Throwable) { }
            try {
                if (ret != null) call.resolve(ret) else call.reject(code ?: "failed")
            } catch (_: Throwable) { }
        }

        try {
            val handler = Handler(Looper.getMainLooper())
            val executor = Executors.newSingleThreadExecutor()
            val c = InstallReferrerClient.newBuilder(context).build()
            main = handler
            worker = executor
            client = c

            handler.postDelayed({
                try { finish("timeout", null) } catch (_: Throwable) { }
            }, TIMEOUT_MS)

            c.startConnection(object : InstallReferrerStateListener {
                override fun onInstallReferrerSetupFinished(responseCode: Int) {
                    try {
                        when (responseCode) {
                            InstallReferrerClient.InstallReferrerResponse.OK ->
                                // A binder call: off the main thread.
                                executor.execute {
                                    try {
                                        val d = c.installReferrer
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
            try { finish("unavailable", null) } catch (_: Throwable) { }
        }
    }

    private companion object {
        const val TIMEOUT_MS = 3000L
    }
}
