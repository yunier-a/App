package com.example.nexa

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.util.Log
import android.webkit.CookieManager
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.ContextCompat
import androidx.webkit.WebViewAssetLoader
import com.example.nexa.ui.theme.NEXATheme
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.net.HttpURLConnection
import java.net.URL

class MainActivity : ComponentActivity() {

    private var filePathCallback: ValueCallback<Array<Uri>>? = null
    private var pendingPermissionRequest: PermissionRequest? = null

    private val fileChooserLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        if (filePathCallback == null) return@registerForActivityResult
        val results: Array<Uri>? = if (result.resultCode == RESULT_OK) {
            val data = result.data
            if (data?.clipData != null) {
                val count = data.clipData!!.itemCount
                Array(count) { i -> data.clipData!!.getItemAt(i).uri }
            } else if (data?.data != null) {
                arrayOf(data.data!!)
            } else null
        } else null

        filePathCallback?.onReceiveValue(results)
        filePathCallback = null
    }

    private val permissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { permissions ->
        val granted = permissions.values.all { it }
        if (granted) {
            pendingPermissionRequest?.grant(pendingPermissionRequest?.resources)
        } else {
            pendingPermissionRequest?.deny()
        }
        pendingPermissionRequest = null
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()

        requestInitialPermissions()

        setContent {
            NEXATheme {
                Surface(
                    modifier = Modifier.fillMaxSize(),
                    color = Color(0xFF090E3A)
                ) {
                    NexaAppScreen(
                        onOpenFilePicker = { callback, intent ->
                            filePathCallback = callback
                            fileChooserLauncher.launch(intent)
                        },
                        onRequestWebPermissions = { request ->
                            pendingPermissionRequest = request
                            val needed = mutableListOf<String>()
                            for (res in request.resources) {
                                if (res == PermissionRequest.RESOURCE_AUDIO_CAPTURE) {
                                    if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO)
                                        != PackageManager.PERMISSION_GRANTED
                                    ) {
                                        needed.add(Manifest.permission.RECORD_AUDIO)
                                    }
                                } else if (res == PermissionRequest.RESOURCE_VIDEO_CAPTURE) {
                                    if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA)
                                        != PackageManager.PERMISSION_GRANTED
                                    ) {
                                        needed.add(Manifest.permission.CAMERA)
                                    }
                                }
                            }
                            if (needed.isNotEmpty()) {
                                permissionLauncher.launch(needed.toTypedArray())
                            } else {
                                request.grant(request.resources)
                            }
                        }
                    )
                }
            }
        }
    }

    override fun onPause() {
        super.onPause()
        try {
            CookieManager.getInstance().flush()
        } catch (e: Exception) {
            Log.e("NEXA", "Error al guardar cookies", e)
        }
    }

    private fun requestInitialPermissions() {
        val permissionsToRequest = mutableListOf<String>()
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
            permissionsToRequest.add(Manifest.permission.CAMERA)
        }
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            permissionsToRequest.add(Manifest.permission.RECORD_AUDIO)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                permissionsToRequest.add(Manifest.permission.POST_NOTIFICATIONS)
            }
        }
        if (permissionsToRequest.isNotEmpty()) {
            permissionLauncher.launch(permissionsToRequest.toTypedArray())
        }
    }
}

private const val RENDER_SERVER_URL = "https://app-nrq8.onrender.com"
private const val LOCAL_SERVER_URL = "http://10.0.2.2:3000"
private const val LOCAL_ASSET_URL = "file:///android_asset/index.html"
private const val TAG = "NEXA_NET"

@Composable
fun NexaAppScreen(
    onOpenFilePicker: (ValueCallback<Array<Uri>>, Intent) -> Unit,
    onRequestWebPermissions: (PermissionRequest) -> Unit
) {
    val context = LocalContext.current
    val coroutineScope = rememberCoroutineScope()

    var webViewRef by remember { mutableStateOf<WebView?>(null) }
    var canGoBack by remember { mutableStateOf(false) }
    var isLoading by remember { mutableStateOf(true) }
    var progress by remember { mutableFloatStateOf(0f) }

    // Estados de conexión y error
    var hasError by remember { mutableStateOf(false) }
    var errorMessage by remember { mutableStateOf("") }
    var isWakingUpServer by remember { mutableStateOf(false) }
    var warmupAttempt by remember { mutableIntStateOf(0) }
    var maxWarmupAttempts by remember { mutableIntStateOf(15) }
    var warmupStatusText by remember { mutableStateOf("") }
    var currentTargetUrl by remember { mutableStateOf(RENDER_SERVER_URL) }

    var showCustomUrlDialog by remember { mutableStateOf(false) }
    var customUrlInput by remember { mutableStateOf(RENDER_SERVER_URL) }
    var isNetworkConnected by remember { mutableStateOf(true) }

    var warmupJob by remember { mutableStateOf<Job?>(null) }

    // Monitoreo continuo del estado de la red del dispositivo
    DisposableEffect(context) {
        val connectivityManager = context.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        val networkCallback = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) {
                isNetworkConnected = true
                webViewRef?.post { webViewRef?.setNetworkAvailable(true) }
            }

            override fun onLost(network: Network) {
                isNetworkConnected = false
                webViewRef?.post { webViewRef?.setNetworkAvailable(false) }
            }
        }

        val networkRequest = NetworkRequest.Builder()
            .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
            .build()

        try {
            connectivityManager.registerNetworkCallback(networkRequest, networkCallback)
        } catch (e: Exception) {
            Log.e(TAG, "Error registrando network callback", e)
        }

        onDispose {
            try {
                connectivityManager.unregisterNetworkCallback(networkCallback)
            } catch (_: Exception) {}
        }
    }

    // Función de verificación de salud del servidor y reconexión progresiva
    fun connectWithWarmup(targetUrl: String) {
        warmupJob?.cancel()
        currentTargetUrl = targetUrl
        hasError = false
        errorMessage = ""

        // Para URLs locales o asset offline no hace falta warm-up de Render
        if (targetUrl.startsWith("file:") || targetUrl.contains("10.0.2.2") || targetUrl.contains("localhost")) {
            isWakingUpServer = false
            isLoading = true
            webViewRef?.loadUrl(targetUrl)
            return
        }

        warmupJob = coroutineScope.launch {
            isWakingUpServer = true
            isLoading = true
            warmupAttempt = 0
            maxWarmupAttempts = 15

            val healthCheckUrl = if (targetUrl.contains("onrender.com")) {
                "$targetUrl/health"
            } else {
                targetUrl
            }

            var serverReady = false

            while ((warmupAttempt < maxWarmupAttempts) && !serverReady) {
                warmupAttempt++
                warmupStatusText = "Comprobando conexión con el servidor (intento $warmupAttempt de $maxWarmupAttempts)..."

                val isOk = withContext(Dispatchers.IO) {
                    try {
                        val connection = (URL(healthCheckUrl).openConnection() as HttpURLConnection).apply {
                            connectTimeout = 4000
                            readTimeout = 4000
                            requestMethod = "GET"
                            setRequestProperty("User-Agent", "NexaAndroidApp/1.0 Warmup")
                        }
                        val responseCode = connection.responseCode
                        connection.disconnect()
                        responseCode in 200..399
                    } catch (e: Exception) {
                        Log.w(TAG, "Chequeo de salud fallido en intento $warmupAttempt: ${e.message}")
                        false
                    }
                }

                if (isOk) {
                    serverReady = true
                    break
                }

                if (targetUrl.contains("onrender.com")) {
                    warmupStatusText = "El servidor en Render se está encendiendo (intento $warmupAttempt de $maxWarmupAttempts).\nEsto puede tardar entre 20 y 40 segundos si estaba en reposo."
                }

                delay(3000)
            }

            isWakingUpServer = false

            if (serverReady) {
                isLoading = true
                webViewRef?.loadUrl(targetUrl)
            } else {
                isLoading = false
                hasError = true
                errorMessage = "No se pudo establecer una conexión estable con $targetUrl tras varias tentativas.\nVerifica tu conexión a Internet o que el servidor esté activo."
            }
        }
    }

    // Inicio por primera vez
    LaunchedEffect(Unit) {
        connectWithWarmup(RENDER_SERVER_URL)
    }

    BackHandler(enabled = canGoBack) {
        webViewRef?.goBack()
    }

    Scaffold(
        modifier = Modifier.fillMaxSize(),
        containerColor = Color(0xFF090E3A)
    ) { innerPadding ->
        Box(
            modifier = Modifier
                .fillMaxSize()
                .padding(innerPadding)
        ) {
            AndroidView(
                factory = { ctx ->
                    WebView(ctx).apply {
                        val cookieManager = CookieManager.getInstance()
                        cookieManager.setAcceptCookie(true)
                        cookieManager.setAcceptThirdPartyCookies(this, true)

                        val assetLoader = WebViewAssetLoader.Builder()
                            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(ctx))
                            .build()

                        @Suppress("DEPRECATION")
                        settings.apply {
                            javaScriptEnabled = true
                            domStorageEnabled = true
                            databaseEnabled = true
                            mediaPlaybackRequiresUserGesture = false
                            allowFileAccess = true
                            allowContentAccess = true
                            loadWithOverviewMode = true
                            useWideViewPort = true
                            mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
                            cacheMode = WebSettings.LOAD_DEFAULT
                            userAgentString = "$userAgentString NexaAndroidApp/1.0"
                        }

                        webViewClient = object : WebViewClient() {
                            override fun shouldInterceptRequest(
                                view: WebView?,
                                request: WebResourceRequest?
                            ): WebResourceResponse? {
                                return request?.url?.let { assetLoader.shouldInterceptRequest(it) }
                            }

                            override fun onPageFinished(view: WebView?, url: String?) {
                                super.onPageFinished(view, url)
                                isLoading = false
                                canGoBack = view?.canGoBack() == true
                            }

                            override fun onReceivedHttpError(
                                view: WebView?,
                                request: WebResourceRequest?,
                                errorResponse: WebResourceResponse?
                            ) {
                                super.onReceivedHttpError(view, request, errorResponse)
                                val statusCode = errorResponse?.statusCode ?: 0
                                if (request?.isForMainFrame == true && statusCode in listOf(502, 503, 504)) {
                                    Log.w(TAG, "Error HTTP $statusCode en main frame. Iniciando reintento de calentamiento.")
                                    if (!isWakingUpServer) {
                                        connectWithWarmup(currentTargetUrl)
                                    }
                                }
                            }

                            override fun onReceivedError(
                                view: WebView?,
                                request: WebResourceRequest?,
                                error: WebResourceError?
                            ) {
                                super.onReceivedError(view, request, error)
                                if (request?.isForMainFrame == true) {
                                    val description = error?.description?.toString().orEmpty()
                                    Log.e(TAG, "Error WebView en main frame: $description (código: ${error?.errorCode})")
                                    if (!isWakingUpServer) {
                                        connectWithWarmup(currentTargetUrl)
                                    }
                                }
                            }

                            override fun onRenderProcessGone(
                                view: WebView?,
                                detail: android.webkit.RenderProcessGoneDetail?
                            ): Boolean {
                                view?.destroy()
                                hasError = true
                                errorMessage = "El proceso de visualización de WebView fue reiniciado por el sistema."
                                return true
                            }
                        }

                        webChromeClient = object : WebChromeClient() {
                            override fun onProgressChanged(view: WebView?, newProgress: Int) {
                                progress = newProgress / 100f
                                if (newProgress >= 100) {
                                    isLoading = false
                                }
                            }

                            override fun onShowFileChooser(
                                webView: WebView?,
                                filePathCallback: ValueCallback<Array<Uri>>?,
                                fileChooserParams: FileChooserParams?
                            ): Boolean {
                                if (filePathCallback == null) return false
                                val intent = fileChooserParams?.createIntent() ?: Intent(Intent.ACTION_GET_CONTENT).apply {
                                    type = "*/*"
                                    putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
                                }
                                onOpenFilePicker(filePathCallback, intent)
                                return true
                            }

                            override fun onPermissionRequest(request: PermissionRequest?) {
                                request?.let { onRequestWebPermissions(it) }
                            }
                        }

                        webViewRef = this
                    }
                },
                update = { webView ->
                    webViewRef = webView
                    canGoBack = webView.canGoBack()
                },
                modifier = Modifier.fillMaxSize()
            )

            // Indicador de progreso de carga habitual
            if (isLoading && !hasError && !isWakingUpServer) {
                LinearProgressIndicator(
                    progress = { progress },
                    modifier = Modifier
                        .fillMaxWidth()
                        .align(Alignment.TopCenter),
                    color = Color(0xFF6C5CE7),
                    trackColor = Color(0xFF1E265C)
                )
            }

            // Pantalla de encendido / calentamiento del servidor (Render waking up)
            if (isWakingUpServer) {
                Box(
                    modifier = Modifier
                        .fillMaxSize()
                        .background(Color(0xFF090E3A))
                        .padding(28.dp),
                    contentAlignment = Alignment.Center
                ) {
                    Column(
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.Center
                    ) {
                        Text(
                            text = "Nexa",
                            fontSize = 36.sp,
                            fontWeight = FontWeight.Bold,
                            color = Color.White
                        )
                        Spacer(modifier = Modifier.height(6.dp))
                        Text(
                            text = "Ideas que conectan",
                            fontSize = 14.sp,
                            color = Color(0xFFA0A7CC)
                        )
                        Spacer(modifier = Modifier.height(36.dp))

                        CircularProgressIndicator(
                            color = Color(0xFF6C5CE7),
                            strokeWidth = 3.dp,
                            modifier = Modifier.size(54.dp)
                        )

                        Spacer(modifier = Modifier.height(24.dp))
                        Text(
                            text = "Estableciendo conexión...",
                            fontSize = 20.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = Color.White,
                            textAlign = TextAlign.Center
                        )
                        Spacer(modifier = Modifier.height(10.dp))
                        Text(
                            text = warmupStatusText,
                            fontSize = 14.sp,
                            color = Color(0xFFCBD5E1),
                            textAlign = TextAlign.Center,
                            lineHeight = 20.sp
                        )
                        Spacer(modifier = Modifier.height(24.dp))

                        val progressRatio = warmupAttempt.toFloat() / maxWarmupAttempts.toFloat()
                        LinearProgressIndicator(
                            progress = { progressRatio.coerceIn(0f, 1f) },
                            modifier = Modifier
                                .fillMaxWidth(0.85f)
                                .height(6.dp),
                            color = Color(0xFF00F2FE),
                            trackColor = Color(0xFF1E265C)
                        )

                        Spacer(modifier = Modifier.height(32.dp))

                        OutlinedButton(
                            onClick = {
                                warmupJob?.cancel()
                                isWakingUpServer = false
                                connectWithWarmup(LOCAL_ASSET_URL)
                            },
                            colors = ButtonDefaults.outlinedButtonColors(contentColor = Color(0xFFA855F7)),
                            modifier = Modifier.fillMaxWidth(0.85f)
                        ) {
                            Text("Usar interfaz fuera de línea mientras enciende")
                        }
                    }
                }
            }

            // Pantalla de error de conexión
            if (hasError && !isWakingUpServer) {
                Box(
                    modifier = Modifier
                        .fillMaxSize()
                        .background(Color(0xFF090E3A))
                        .padding(24.dp),
                    contentAlignment = Alignment.Center
                ) {
                    Column(
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.Center
                    ) {
                        Text(
                            text = "Nexa",
                            fontSize = 32.sp,
                            fontWeight = FontWeight.Bold,
                            color = Color.White
                        )
                        Spacer(modifier = Modifier.height(6.dp))
                        Text(
                            text = "Ideas que conectan",
                            fontSize = 14.sp,
                            color = Color(0xFFA0A7CC)
                        )
                        Spacer(modifier = Modifier.height(28.dp))

                        Text(
                            text = "No se pudo conectar con el servidor",
                            fontSize = 18.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = Color.White,
                            textAlign = TextAlign.Center
                        )
                        Spacer(modifier = Modifier.height(8.dp))
                        Text(
                            text = errorMessage.ifBlank { "Comprueba tu conexión a Internet o intenta nuevamente." },
                            fontSize = 14.sp,
                            color = Color(0xFFC7CBDD),
                            textAlign = TextAlign.Center
                        )
                        Spacer(modifier = Modifier.height(28.dp))

                        Button(
                            onClick = {
                                connectWithWarmup(RENDER_SERVER_URL)
                            },
                            colors = ButtonDefaults.buttonColors(containerColor = Color(0xFF6C5CE7)),
                            modifier = Modifier.fillMaxWidth(0.85f)
                        ) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Text("Reintentar conexión con Render")
                            }
                        }

                        Spacer(modifier = Modifier.height(10.dp))

                        OutlinedButton(
                            onClick = {
                                connectWithWarmup(LOCAL_SERVER_URL)
                            },
                            colors = ButtonDefaults.outlinedButtonColors(contentColor = Color(0xFF00F2FE)),
                            modifier = Modifier.fillMaxWidth(0.85f)
                        ) {
                            Text("Servidor local (10.0.2.2:3000)")
                        }

                        Spacer(modifier = Modifier.height(10.dp))

                        OutlinedButton(
                            onClick = {
                                connectWithWarmup(LOCAL_ASSET_URL)
                            },
                            colors = ButtonDefaults.outlinedButtonColors(contentColor = Color(0xFFA855F7)),
                            modifier = Modifier.fillMaxWidth(0.85f)
                        ) {
                            Text("Cargar interfaz fuera de línea (Demo)")
                        }

                        Spacer(modifier = Modifier.height(10.dp))

                        TextButton(
                            onClick = { showCustomUrlDialog = true }
                        ) {
                            Text("Ingresar otra URL...", color = Color(0xFF94A3B8))
                        }
                    }
                }
            }

            // Diálogo para ingresar URL personalizada
            if (showCustomUrlDialog) {
                AlertDialog(
                    onDismissRequest = { showCustomUrlDialog = false },
                    title = { Text("Ingresar URL del servidor", color = Color.White) },
                    text = {
                        Column {
                            Text("Introduce la dirección web del servidor backend:", color = Color(0xFFCBD5E1))
                            Spacer(modifier = Modifier.height(8.dp))
                            OutlinedTextField(
                                value = customUrlInput,
                                onValueChange = { customUrlInput = it },
                                singleLine = true,
                                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
                                keyboardActions = KeyboardActions(
                                    onDone = {
                                        if (customUrlInput.isNotBlank()) {
                                            showCustomUrlDialog = false
                                            connectWithWarmup(customUrlInput.trim())
                                        }
                                    }
                                ),
                                colors = OutlinedTextFieldDefaults.colors(
                                    focusedBorderColor = Color(0xFF6C5CE7),
                                    unfocusedBorderColor = Color(0xFF475569),
                                    focusedTextColor = Color.White,
                                    unfocusedTextColor = Color.White
                                ),
                                modifier = Modifier.fillMaxWidth()
                            )
                        }
                    },
                    confirmButton = {
                        Button(
                            onClick = {
                                if (customUrlInput.isNotBlank()) {
                                    showCustomUrlDialog = false
                                    connectWithWarmup(customUrlInput.trim())
                                }
                            },
                            colors = ButtonDefaults.buttonColors(containerColor = Color(0xFF6C5CE7))
                        ) {
                            Text("Conectar")
                        }
                    },
                    dismissButton = {
                        TextButton(onClick = { showCustomUrlDialog = false }) {
                            Text("Cancelar", color = Color.Gray)
                        }
                    },
                    containerColor = Color(0xFF1E1B4B)
                )
            }
        }
    }
}
