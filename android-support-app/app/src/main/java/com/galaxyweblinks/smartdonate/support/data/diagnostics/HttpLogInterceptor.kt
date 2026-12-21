package com.galaxyweblinks.smartdonate.support.data.diagnostics

import java.io.IOException
import java.util.concurrent.TimeUnit
import okhttp3.Interceptor
import okhttp3.Response

/** Logs the method, path, status and time of a request, never its headers or body. */
class HttpLogInterceptor(private val log: (String) -> Unit) : Interceptor {
    override fun intercept(chain: Interceptor.Chain): Response {
        val request = chain.request()
        val started = System.nanoTime()
        fun elapsed() = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - started)
        val name = "${request.method} ${request.url.encodedPath}"
        return try {
            chain.proceed(request).also { log("$name → ${it.code} (${elapsed()} ms)") }
        } catch (error: IOException) {
            if (!chain.call().isCanceled()) log("$name failed: ${error.javaClass.simpleName} (${elapsed()} ms)")
            throw error
        }
    }
}
