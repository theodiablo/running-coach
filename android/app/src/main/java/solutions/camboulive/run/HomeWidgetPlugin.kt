package solutions.camboulive.run

import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Intent
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin

// The home-screen widget's bridge (docs/home-widget.md). Every body is wrapped: an exception
// escaping one would kill the process rather than reject the call.
@CapacitorPlugin(name = "HomeWidget")
class HomeWidgetPlugin : Plugin() {

    override fun load() {
        try { deliver(activity?.intent) } catch (_: Exception) { }
    }

    override fun handleOnNewIntent(intent: Intent?) {
        try {
            super.handleOnNewIntent(intent)
            deliver(intent)
        } catch (_: Exception) { }
    }

    // Retained so a cold-start tap waits for the JS listener.
    private fun deliver(intent: Intent?) {
        HomeWidgetTap.take(intent)?.let { notifyListeners("widgetTap", it, true) }
    }

    @PluginMethod
    fun setPayload(call: PluginCall) {
        try {
            val json = call.getString("json") ?: return call.reject("json required")
            HomeWidgetStore.write(context, json)
            HomeWidgetProvider.redrawAll(context)
            call.resolve(JSObject())
        } catch (e: Exception) { call.reject(e.message ?: "failed") }
    }

    @PluginMethod
    fun clear(call: PluginCall) {
        try {
            HomeWidgetStore.clear(context)
            HomeWidgetProvider.redrawAll(context)
            call.resolve(JSObject())
        } catch (e: Exception) { call.reject(e.message ?: "failed") }
    }

    @PluginMethod
    fun status(call: PluginCall) {
        try {
            val manager = AppWidgetManager.getInstance(context)
            call.resolve(JSObject()
                .put("pinSupported", manager?.isRequestPinAppWidgetSupported == true)
                .put("count", HomeWidgetProvider.ids(context).size))
        } catch (e: Exception) { call.reject(e.message ?: "failed") }
    }

    @PluginMethod
    fun requestPin(call: PluginCall) {
        val requested = try {
            val manager = AppWidgetManager.getInstance(context)
            manager != null && manager.isRequestPinAppWidgetSupported &&
                manager.requestPinAppWidget(ComponentName(context, HomeWidgetProvider::class.java), null, null)
        } catch (_: Exception) { false }
        call.resolve(JSObject().put("requested", requested))
    }
}
