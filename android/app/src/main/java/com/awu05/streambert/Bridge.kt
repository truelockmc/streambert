package com.awu05.streambert

import android.app.UiModeManager
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.webkit.WebView
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import androidx.webkit.WebMessageCompat
import org.json.JSONObject

class Bridge(private val activity: MainActivity, private val origin: String) {
    fun install(webView: WebView) {
        val tv = activity.getSystemService(UiModeManager::class.java)?.currentModeType ==
            Configuration.UI_MODE_TYPE_TELEVISION ||
            activity.packageManager.hasSystemFeature(PackageManager.FEATURE_LEANBACK)
        val allowedOrigins = setOf(origin)
        if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            WebViewCompat.addDocumentStartJavaScript(
                webView, "if (window.top === window) window.__streambertAndroid = { tv: $tv };", allowedOrigins
            )
        }
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) return
        WebViewCompat.addWebMessageListener(webView, "StreambertAndroid", allowedOrigins) {
                view, message, sourceOrigin, isMainFrame, proxy ->
            if (!isMainFrame || !ServerAddress.sameOrigin(sourceOrigin.toString(), origin)) {
                return@addWebMessageListener
            }
            val currentUrl = view.url
            if (currentUrl == null || !ServerAddress.sameOrigin(currentUrl, origin)) {
                return@addWebMessageListener
            }
            if (message.type != WebMessageCompat.TYPE_STRING) return@addWebMessageListener
            val request = runCatching { JSONObject(message.data.orEmpty()) }.getOrNull()
                ?: return@addWebMessageListener
            val id = request.optInt("id", -1)
            if (id < 1) return@addWebMessageListener
            fun reply(body: JSONObject) {
                runCatching { proxy.postMessage(body.put("id", id).toString()) }
            }
            when (request.optString("type")) {
                "getInfo" -> reply(JSONObject()
                    .put("type", "info")
                    .put("version", BuildConfig.VERSION_NAME)
                    .put("tv", tv)
                    .put("server", origin))
                "changeServer" -> {
                    reply(JSONObject().put("type", "ok"))
                    activity.changeServer()
                }
                "checkUpdates" -> activity.checkForUpdates(::reply)
            }
        }
    }
}
