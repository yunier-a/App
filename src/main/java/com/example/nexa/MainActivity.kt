package com.example.nexa

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.webkit.CookieManager
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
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
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.ContextCompat
import androidx.webkit.WebViewAssetLoader
import com.example.nexa.ui.theme.NEXATheme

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
        val granted = permissions.entries.all { it.value }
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

@Composable
fun NexaAppScreen(
    onOpenFilePicker: (ValueCallback<Array<Uri>>, Intent) -> Unit,
    onRequestWebPermissions: (PermissionRequest) -> Unit
) {
    var webViewRef by remember { mutableStateOf<WebView?>(null) }
    var canGoBack by remember { mutableStateOf(false) }
    var isLoading by remember { mutableStateOf(true) }
    var progress by remember { mutableFloatStateOf(0f) }
    var hasError by remember { mutableStateOf(false) }
    var errorMessage by remember { mutableStateOf("") }
    var currentTargetUrl by remember { mutableStateOf(RENDER_SERVER_URL) }
    var showCustomUrlDialog by remember { mutableStateOf(false) }
    var customUrlInput by remember { mutableStateOf(RENDER_SERVER_URL) }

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
                factory = { context ->
                    WebView(context).apply {
                        val cookieManager = CookieManager.getInstance()
                        cookieManager.setAcceptCookie(true)
                        cookieManager.setAcceptThirdPartyCookies(this, true)

                        val assetLoader = WebViewAssetLoader.Builder()
                            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(context))
                            .build()

                        settings.apply {
                            @Suppress("SetJavaScriptEnabled")
                            javaScriptEnabled = true
                            domStorageEnabled = true
                            mediaPlaybackRequiresUserGesture = false
                            allowFileAccess = true
                            allowContentAccess = true
                            loadWithOverviewMode = true
                            useWideViewPort = true
                            mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
                            userAgentString = "$userAgentString NexaAndroidApp/1.0"
                        }

                        webViewClient = object : WebViewClient() {
                            override fun shouldInterceptRequest(
                                view: WebView?,
                                request: WebResourceRequest?
                            ) = request?.url?.let { assetLoader.shouldInterceptRequest(it) }

                            override fun onPageFinished(view: WebView?, url: String?) {
                                super.onPageFinished(view, url)
                                isLoading = false
                                canGoBack = view?.canGoBack() == true
                            }

                            override fun onReceivedError(
                                view: WebView?,
                                request: WebResourceRequest?,
                                error: WebResourceError?
                            ) {
                                super.onReceivedError(view, request, error)
                                if (request?.isForMainFrame == true) {
                                    hasError = true
                                    val description = error?.description?.toString().orEmpty()
                                    errorMessage = if (currentTargetUrl.contains("onrender.com")) {
                                        "No se pudo conectar a Render ($description).\nSi el servidor gratuito estaba dormido, puede tardar 30-40 segundos en encender."
                                    } else {
                                        "No se pudo conectar al servidor ($description)."
                                    }
                                    isLoading = false
                                }
                            }

                            override fun onRenderProcessGone(
                                view: WebView?,
                                detail: android.webkit.RenderProcessGoneDetail?
                            ): Boolean {
                                view?.destroy()
                                hasError = true
                                errorMessage = "El proceso de renderizado de WebView fue reiniciado."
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

                        loadUrl(currentTargetUrl)
                        webViewRef = this
                    }
                },
                update = { webView ->
                    webViewRef = webView
                    canGoBack = webView.canGoBack()
                },
                modifier = Modifier.fillMaxSize()
            )

            if (isLoading && !hasError) {
                LinearProgressIndicator(
                    progress = { progress },
                    modifier = Modifier
                        .fillMaxWidth()
                        .align(Alignment.TopCenter),
                    color = Color(0xFF6C5CE7),
                    trackColor = Color(0xFF1E265C)
                )
            }

            if (hasError) {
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
                            text = errorMessage.ifBlank { "Comprueba tu conexión a Internet o que el backend en Render esté activo." },
                            fontSize = 14.sp,
                            color = Color(0xFFC7CBDD),
                            textAlign = TextAlign.Center
                        )
                        Spacer(modifier = Modifier.height(28.dp))

                        Button(
                            onClick = {
                                hasError = false
                                isLoading = true
                                currentTargetUrl = RENDER_SERVER_URL
                                webViewRef?.loadUrl(RENDER_SERVER_URL)
                            },
                            colors = ButtonDefaults.buttonColors(
                                containerColor = Color(0xFF6C5CE7)
                            ),
                            modifier = Modifier.fillMaxWidth(0.85f)
                        ) {
                            Text("Reintentar servidor en Render")
                        }

                        Spacer(modifier = Modifier.height(10.dp))

                        OutlinedButton(
                            onClick = {
                                hasError = false
                                isLoading = true
                                currentTargetUrl = LOCAL_SERVER_URL
                                webViewRef?.loadUrl(LOCAL_SERVER_URL)
                            },
                            colors = ButtonDefaults.outlinedButtonColors(
                                contentColor = Color(0xFF00F2FE)
                            ),
                            modifier = Modifier.fillMaxWidth(0.85f)
                        ) {
                            Text("Servidor local (10.0.2.2:3000)")
                        }

                        Spacer(modifier = Modifier.height(10.dp))

                        OutlinedButton(
                            onClick = {
                                hasError = false
                                isLoading = true
                                currentTargetUrl = LOCAL_ASSET_URL
                                webViewRef?.loadUrl(LOCAL_ASSET_URL)
                            },
                            colors = ButtonDefaults.outlinedButtonColors(
                                contentColor = Color(0xFFA855F7)
                            ),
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

            if (showCustomUrlDialog) {
                AlertDialog(
                    onDismissRequest = { showCustomUrlDialog = false },
                    title = { Text("Ingresar URL del servidor", color = Color.White) },
                    text = {
                        Column {
                            Text("Introduce la dirección web de tu backend en Render:", color = Color(0xFFCBD5E1))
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
                                            hasError = false
                                            isLoading = true
                                            currentTargetUrl = customUrlInput.trim()
                                            webViewRef?.loadUrl(currentTargetUrl)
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
                                    hasError = false
                                    isLoading = true
                                    currentTargetUrl = customUrlInput.trim()
                                    webViewRef?.loadUrl(currentTargetUrl)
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
