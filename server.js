const express = require("express");
const cors = require("cors");
const multer = require("multer");
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
let webPush = null;
try {
  webPush = require("web-push");
} catch (error) {
  if (error.code !== "MODULE_NOT_FOUND" ||
      !error.message.includes("Cannot find module 'web-push'")) {
    throw error;
  }
  console.error("web-push no está instalado; las notificaciones push quedarán deshabilitadas.");
}
for (const [variable, protocol] of [
  ["CLOUDINARY_URL", "cloudinary://"],
  ["CLOUDINARY_ACCOUNT_URL", "account://"],
]) {
  const value = process.env[variable];
  if (value && !value.trim().toLowerCase().startsWith(protocol)) {
    console.error(`${variable} tiene un formato inválido; se ignora y las cargas de medios quedan deshabilitadas.`);
    delete process.env[variable];
  }
}
const cloudinary = require("cloudinary").v2;
const { AccessToken, LiveKitAPI } = require("livekit-server-sdk");
const { pool, initializeDatabase, persistState } = require("./database");

const app = express();
const PORT = process.env.PORT || 3000;
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const UPLOAD_DIR = process.env.UPLOAD_DIR || path.join(__dirname, "uploads");
const TEMP_UPLOAD_DIR = path.join(os.tmpdir(), "el-hilo-vivo-uploads");
const vapidPublicKey = process.env.VAPID_PUBLIC_KEY?.trim() || "";
const vapidPrivateKey = process.env.VAPID_PRIVATE_KEY?.trim() || "";
const configuredVapidSubject = process.env.VAPID_SUBJECT?.trim() || "";
const vapidSubject = configuredVapidSubject || "mailto:admin@nexa.app";
let vapidSubjectIsValid = false;
try {
  const parsedSubject = new URL(vapidSubject);
  vapidSubjectIsValid = parsedSubject.protocol === "https:" || parsedSubject.protocol === "mailto:";
} catch {
  vapidSubjectIsValid = false;
}
let pushNotificationsEnabled = Boolean(
  vapidPublicKey && vapidPrivateKey && webPush && vapidSubjectIsValid
);
const SEASON_THEME_COLORS = {
  spring: "#3d7c2d",
  summer: "#0b75b5",
  autumn: "#a6401b",
  winter: "#123c78",
};
const MEDIA_EXTENSIONS = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/avif": "avif",
  "video/mp4": "mp4",
  "video/webm": "webm",
  "video/quicktime": "mov",
  "audio/webm": "webm",
  "audio/webm;codecs=opus": "webm",
  "audio/ogg": "ogg",
  "audio/ogg;codecs=opus": "ogg",
  "audio/mpeg": "mp3",
  "audio/mp4": "m4a",
  "audio/wav": "wav",
  "application/pdf": "pdf",
  "text/plain": "txt",
  "text/csv": "csv",
  "application/zip": "zip",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
};

function getSeasonForDate(date = new Date()) {
  const month = date.getMonth();
  if (month >= 2 && month <= 4) return "spring";
  if (month >= 5 && month <= 7) return "summer";
  if (month >= 8 && month <= 10) return "autumn";
  return "winter";
}

fs.mkdirSync(UPLOAD_DIR, { recursive: true });
fs.mkdirSync(TEMP_UPLOAD_DIR, { recursive: true });
cloudinary.config();
app.set("trust proxy", 1);

if (configuredVapidSubject && !vapidSubjectIsValid) {
  console.error("VAPID_SUBJECT debe ser una URL https:// o un correo mailto:; Push queda deshabilitado.");
} else if (pushNotificationsEnabled) {
  try {
    webPush.setVapidDetails(vapidSubject, vapidPublicKey, vapidPrivateKey);
  } catch {
    pushNotificationsEnabled = false;
    console.error("La configuración VAPID no es válida; Push queda deshabilitado.");
  }
} else if (vapidPublicKey && vapidPrivateKey) {
  console.error("No se pueden habilitar las notificaciones push porque falta web-push.");
} else if (vapidPublicKey || vapidPrivateKey) {
  console.error("Configura VAPID_PUBLIC_KEY y VAPID_PRIVATE_KEY juntas para habilitar Web Push.");
}

const cloudConfig = cloudinary.config();
const hasCloudinaryConfig = Boolean(
  cloudConfig.cloud_name && cloudConfig.api_key && cloudConfig.api_secret
);
const mediaUpload = multer({
  storage: multer.diskStorage({
    destination: TEMP_UPLOAD_DIR,
    filename: (_req, file, callback) => {
      callback(null, `${crypto.randomBytes(16).toString("hex")}.${MEDIA_EXTENSIONS[file.mimetype]}`);
    },
  }),
  limits: { files: 10, fileSize: 50 * 1024 * 1024 },
  fileFilter: (_req, file, callback) => {
    if ((file.mimetype.startsWith("image/") || file.mimetype.startsWith("video/")) &&
        MEDIA_EXTENSIONS[file.mimetype]) {
      callback(null, true);
      return;
    }

    callback(new Error("Formato no compatible. Usa JPG, PNG, GIF, WEBP, AVIF, MP4, WEBM o MOV."));
  },
});
const chatMediaUpload = multer({
  storage: multer.diskStorage({
    destination: TEMP_UPLOAD_DIR,
    filename: (_req, file, callback) => {
      callback(null, `${crypto.randomBytes(16).toString("hex")}.${MEDIA_EXTENSIONS[file.mimetype]}`);
    },
  }),
  limits: { files: 10, fileSize: 50 * 1024 * 1024 },
  fileFilter: (_req, file, callback) => {
    if (MEDIA_EXTENSIONS[file.mimetype]) {
      callback(null, true);
      return;
    }

    callback(new Error("Adjunta una imagen, video, audio, PDF, texto, CSV, ZIP, DOCX o XLSX compatible."));
  },
});
const profileImageUpload = multer({
  storage: multer.diskStorage({
    destination: TEMP_UPLOAD_DIR,
    filename: (_req, file, callback) => {
      callback(null, `${crypto.randomBytes(16).toString("hex")}.${MEDIA_EXTENSIONS[file.mimetype]}`);
    },
  }),
  limits: { files: 2, fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, callback) => {
    if (file.mimetype.startsWith("image/") && MEDIA_EXTENSIONS[file.mimetype]) {
      callback(null, true);
      return;
    }

    callback(new Error("Las fotos de perfil y portada deben ser JPG, PNG, WEBP, GIF o AVIF."));
  },
});

const defaultOrigins = [
  "http://localhost:3000",
  "http://127.0.0.1:3000",
  "http://10.0.2.2:3000",
  "https://app-nrq8.onrender.com",
  "https://appassets.androidplatform.net",
  "file://",
  "null",
];

const allowedOrigins = new Set([
  ...defaultOrigins,
  ...(process.env.FRONTEND_ORIGINS || "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean),
]);

function isAllowedOrigin(origin, ownOrigin) {
  if (!origin) return true;
  if (origin === ownOrigin) return true;
  if (allowedOrigins.has(origin)) return true;
  return false;
}

const moderatorEmails = new Set(
  (process.env.ADMIN_EMAILS || "")
    .split(",")
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean)
);

app.use(cors({
  origin(origin, callback) {
    if (!origin || allowedOrigins.has(origin)) {
      callback(null, true);
    } else {
      callback(null, false);
    }
  },
  credentials: true,
}));
app.use(express.json());
app.use("/uploads", express.static(UPLOAD_DIR, { maxAge: "1d" }));
app.use(
  "/seasonal-icons",
  express.static(path.join(__dirname, "seasonal-icons"), { maxAge: "1y", immutable: true })
);

function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, 64, (error, derivedKey) => {
      if (error) {
        reject(error);
        return;
      }
      resolve(`scrypt:${salt.toString("hex")}:${derivedKey.toString("hex")}`);
    });
  });
}

function verifyPassword(password, passwordHash) {
  const [algorithm, saltHex, hashHex] = passwordHash.split(":");
  if (algorithm !== "scrypt" || !saltHex || !hashHex) return Promise.resolve(false);
  const expected = Buffer.from(hashHex, "hex");
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, Buffer.from(saltHex, "hex"), expected.length, (error, derivedKey) => {
      if (error) {
        reject(error);
        return;
      }
      resolve(crypto.timingSafeEqual(expected, derivedKey));
    });
  });
}

function readCookie(req, name) {
  const cookieHeader = req.headers.cookie || "";
  const cookie = cookieHeader.split(";").map((part) => part.trim())
    .find((part) => part.startsWith(`${name}=`));
  return cookie ? cookie.slice(name.length + 1) : "";
}

function setSessionCookie(res, token) {
  const isProduction = process.env.NODE_ENV === "production" || process.env.RENDER;
  const secure = isProduction ? "; Secure" : "";
  const sameSite = isProduction ? "None" : "Lax";
  res.setHeader(
    "Set-Cookie",
    `hilo_session=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=${sameSite}; Max-Age=${SESSION_TTL_MS / 1000}${secure}`
  );
}

function clearSessionCookie(res) {
  const isProduction = process.env.NODE_ENV === "production" || process.env.RENDER;
  const secure = isProduction ? "; Secure" : "";
  const sameSite = isProduction ? "None" : "Lax";
  res.setHeader(
    "Set-Cookie",
    `hilo_session=; Path=/; HttpOnly; SameSite=${sameSite}; Max-Age=0${secure}`
  );
}

function publicUser(user) {
  return {
    id: user.id,
    displayName: user.display_name,
    email: user.email,
    bio: user.bio,
    avatarUrl: user.avatar_url || "",
    bannerUrl: user.banner_url || "",
    creatorModeEnabled: Boolean(user.creator_mode_enabled),
    isModerator: moderatorEmails.has(user.email.toLowerCase()),
  };
}

async function createSession(userId) {
  const token = crypto.randomBytes(32).toString("base64url");
  const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
  await pool.query(
    "INSERT INTO user_sessions (token_hash, user_id, expires_at) VALUES ($1, $2, $3)",
    [tokenHash, userId, expiresAt]
  );
  return token;
}

app.use(async (req, res, next) => {
  if (!pool || !req.path.startsWith("/api/")) {
    next();
    return;
  }

  const token = readCookie(req, "hilo_session");
  if (!token) {
    next();
    return;
  }

  try {
    const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
    const result = await pool.query(
      `SELECT users.id, users.display_name, users.email, users.bio,
              users.avatar_url, users.banner_url, users.creator_mode_enabled,
              user_sessions.token_hash
       FROM user_sessions
       JOIN users ON users.id = user_sessions.user_id
       WHERE user_sessions.token_hash = $1 AND user_sessions.expires_at > now()`,
      [tokenHash]
    );
    if (result.rowCount > 0) {
      req.user = publicUser(result.rows[0]);
      req.sessionTokenHash = result.rows[0].token_hash;
    }
    next();
  } catch (error) {
    console.error("No se pudo validar la sesión:", error);
    res.status(500).json({ error: "No se pudo validar la sesión." });
  }
});

app.use((req, res, next) => {
  const mutatingMethod = ["POST", "PUT", "PATCH", "DELETE"].includes(req.method);
  if (!pool || !req.user || !mutatingMethod) {
    next();
    return;
  }

  const origin = req.get("origin");
  const ownOrigin = `${req.protocol}://${req.get("host")}`;
  if (!isAllowedOrigin(origin, ownOrigin)) {
    res.status(403).json({ error: "Origen no autorizado para esta acción." });
    return;
  }
  next();
});

function requireAuth(req, res, next) {
  if (pool && !req.user) {
    return res.status(401).json({ error: "Inicia sesión para realizar esta acción." });
  }
  next();
}

function getLiveKitConfig() {
  const liveKitUrl = process.env.LIVEKIT_URL?.trim();
  const apiKey = process.env.LIVEKIT_API_KEY?.trim();
  const apiSecret = process.env.LIVEKIT_API_SECRET?.trim();
  if (!liveKitUrl || !apiKey || !apiSecret) return null;

  try {
    const parsedUrl = new URL(liveKitUrl);
    if (!["https:", "http:", "wss:", "ws:"].includes(parsedUrl.protocol)) return null;
    if (parsedUrl.pathname !== "/" || parsedUrl.search || parsedUrl.hash) return null;

    const secure = parsedUrl.protocol === "https:" || parsedUrl.protocol === "wss:";
    return {
      wsUrl: `${secure ? "wss:" : "ws:"}//${parsedUrl.host}`,
      apiHost: `${secure ? "https:" : "http:"}//${parsedUrl.host}`,
      apiKey,
      apiSecret,
    };
  } catch (error) {
    return null;
  }
}

function requireLiveKit(req, res, next) {
  if (!pool) {
    return res.status(503).json({ error: "Configura PostgreSQL para habilitar los directos." });
  }
  if (!req.user) {
    return res.status(401).json({ error: "Inicia sesión para usar los directos." });
  }

  const config = getLiveKitConfig();
  if (!config) {
    return res.status(503).json({
      error: "Configura LIVEKIT_URL, LIVEKIT_API_KEY y LIVEKIT_API_SECRET en el servidor.",
    });
  }

  req.liveKitConfig = config;
  next();
}

async function createLiveKitToken(config, stream, user, role) {
  const identity = role === "publisher" ? `host-${user.id}` : `viewer-${crypto.randomUUID()}`;
  const token = new AccessToken(config.apiKey, config.apiSecret, {
    identity,
    name: user.displayName,
    ttl: "15m",
  });
  token.addGrant({
    roomJoin: true,
    room: stream.room_name,
    canPublish: role === "publisher",
    canSubscribe: true,
    canPublishData: true,
  });
  return { token: await token.toJwt(), wsUrl: config.wsUrl };
}

function requireModerator(req, res, next) {
  if (!req.user || !moderatorEmails.has(req.user.email.toLowerCase())) {
    return res.status(403).json({ error: "No tienes permisos de moderación." });
  }
  next();
}

async function addNotification(userId, actorId, kind, payload = {}, database = pool) {
  await database.query(
    `INSERT INTO notifications (id, user_id, actor_id, kind, payload)
     VALUES ($1, $2, $3, $4, $5::jsonb)`,
    [crypto.randomUUID(), userId, actorId, kind, JSON.stringify(payload)]
  );
}

async function sendPushNotification(userId, kind, actorName, payload = {}) {
  if (!pushNotificationsEnabled || !pool) return;

  const messages = {
    message: ["Nuevo mensaje en Nexa", `${actorName} te envió un mensaje.`],
    call: [
      payload.callType === "video" ? "Videollamada entrante" : "Llamada entrante",
      `${actorName} te está llamando.`,
    ],
    reply: ["Nueva respuesta", `${actorName} respondió a uno de tus hilos.`],
    follow: ["Nuevo seguidor", `${actorName} empezó a seguirte.`],
    friend_request: ["Solicitud de amistad", `${actorName} quiere conectar contigo.`],
    friend_accepted: ["Solicitud aceptada", `${actorName} aceptó tu solicitud de amistad.`],
    live: ["Directo en vivo", `${actorName} comenzó un directo: ${payload.title || "En vivo"}.`],
    like: ["Nuevo me gusta", `${actorName} indicó que le gusta tu hilo.`],
  };
  const [title, body] = messages[kind] || ["Nueva notificación", `${actorName} realizó una actividad en Nexa.`];

  try {
    const subscriptions = await pool.query(
      "SELECT endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = $1",
      [userId]
    );
    await Promise.all(subscriptions.rows.map(async (subscription) => {
      try {
        await webPush.sendNotification({
          endpoint: subscription.endpoint,
          keys: { p256dh: subscription.p256dh, auth: subscription.auth },
        }, JSON.stringify({
          title,
          body,
          url: payload.conversationId
            ? `/?conversation=${encodeURIComponent(payload.conversationId)}`
            : payload.streamId
            ? `/?live=${encodeURIComponent(payload.streamId)}`
            : payload.threadId
              ? `/?thread=${encodeURIComponent(payload.threadId)}`
              : ["follow", "friend_request", "friend_accepted"].includes(kind)
                ? `/?profile=${encodeURIComponent(actorName)}`
                : "/",
        }));
      } catch (error) {
        if (error.statusCode === 404 || error.statusCode === 410) {
          await pool.query("DELETE FROM push_subscriptions WHERE endpoint = $1", [subscription.endpoint]);
          return;
        }
        console.error("No se pudo enviar una notificación push:", error);
      }
    }));
  } catch (error) {
    console.error("No se pudieron cargar las suscripciones push:", error);
  }
}

function receiveMedia(req, res, next) {
  mediaUpload.array("media", 10)(req, res, (error) => {
    if (!error) {
      next();
      return;
    }

    const status = error instanceof multer.MulterError
      ? error.code === "LIMIT_FILE_SIZE" ? 413 : 400
      : 415;
    res.status(status).json({ error: error.message });
  });
}

function receiveChatMedia(req, res, next) {
  chatMediaUpload.array("media", 10)(req, res, (error) => {
    if (!error) {
      next();
      return;
    }

    const status = error instanceof multer.MulterError
      ? error.code === "LIMIT_FILE_SIZE" ? 413 : 400
      : 415;
    res.status(status).json({ error: error.message });
  });
}

function receiveProfileImages(req, res, next) {
  profileImageUpload.fields([
    { name: "avatar", maxCount: 1 },
    { name: "banner", maxCount: 1 },
  ])(req, res, (error) => {
    if (!error) {
      next();
      return;
    }

    const status = error instanceof multer.MulterError
      ? error.code === "LIMIT_FILE_SIZE" ? 413 : 400
      : 415;
    res.status(status).json({ error: error.message });
  });
}

async function removeTemporaryFiles(files) {
  for (const file of files) {
    try {
      await fs.promises.unlink(file.path);
    } catch (error) {
      if (error.code !== "ENOENT") {
        console.error("No se pudo limpiar un archivo temporal:", error);
      }
    }
  }
}

async function storeMediaFiles(files) {
  if (files.length > 0 && !hasCloudinaryConfig && (process.env.NODE_ENV === "production" || process.env.RENDER)) {
    const error = new Error("Configura CLOUDINARY_URL en el servidor antes de publicar medios en producción.");
    error.statusCode = 503;
    throw error;
  }

  const storedItems = [];

  try {
    for (const file of files) {
      const details = {
        mediaType: file.mimetype,
        originalName: path.basename(file.originalname).slice(0, 200),
        size: file.size,
      };

      if (hasCloudinaryConfig) {
        const resourceType = file.mimetype.startsWith("image/")
          ? "image"
          : file.mimetype.startsWith("video/") || file.mimetype.startsWith("audio/")
            ? "video"
            : "raw";
        const uploaded = await cloudinary.uploader.upload(file.path, {
          folder: "el-hilo-vivo",
          resource_type: resourceType,
        });
        storedItems.push({
          ...details,
          url: uploaded.secure_url,
          storage: "cloudinary",
          publicId: uploaded.public_id,
          resourceType,
        });
      } else {
        const filename = `${crypto.randomBytes(16).toString("hex")}.${MEDIA_EXTENSIONS[file.mimetype]}`;
        await fs.promises.copyFile(file.path, path.join(UPLOAD_DIR, filename));
        storedItems.push({
          ...details,
          url: `/uploads/${filename}`,
          storage: "local",
          filename,
        });
      }
    }
  } catch (error) {
    for (const item of storedItems) {
      try {
        if (item.storage === "cloudinary") {
          await cloudinary.uploader.destroy(item.publicId, { resource_type: item.resourceType });
        } else {
          await fs.promises.unlink(path.join(UPLOAD_DIR, item.filename));
        }
      } catch (cleanupError) {
        console.error("No se pudo limpiar un medio subido parcialmente:", cleanupError);
      }
    }
    throw error;
  }

  return storedItems.map(({ storage, publicId, resourceType, filename, ...item }) => item);
}

function getMediaUploadErrorMessage(error) {
  if (/unsupported video format or file/i.test(error.message || "")) {
    return "El servicio no pudo procesar este video. Si lo grabaste en iPhone, expórtalo como MP4 con códec H.264 y vuelve a intentarlo.";
  }
  return error.message || "No se pudieron guardar los archivos.";
}

// Estado inicial en memoria (fácil de reemplazar luego por PostgreSQL/MongoDB)
let state = {
  profiles: [
    { author: "Yunier M.", bio: "Comparte aprendizajes sobre producción de audio y video." },
    { author: "Carlos R.", bio: "Aporta ideas visuales y consejos prácticos a la comunidad." },
    { author: "Elena Dev", bio: "Conversaciones sobre desarrollo de software y herramientas digitales." },
    { author: "Homero Live", bio: "Sketches, humor y momentos detrás de cámara." },
    { author: "Tú", bio: "" },
  ],
  stories: [
    {
      id: "s1",
      author: "Yunier M.",
      authorUserId: null,
      authorAvatarUrl: "",
      body: "Preparando nuevas ideas para compartir con la comunidad.",
      mediaItems: [],
      createdAt: new Date(Date.now() - 12 * 60 * 60 * 1000).toISOString(),
      expiresAt: new Date(Date.now() + 12 * 60 * 60 * 1000).toISOString(),
      seenBy: [],
    },
    {
      id: "s2",
      author: "Carlos R.",
      authorUserId: null,
      authorAvatarUrl: "",
      body: "Un vistazo rápido a lo que estoy creando hoy.",
      mediaItems: [],
      createdAt: new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString(),
      expiresAt: new Date(Date.now() + 21 * 60 * 60 * 1000).toISOString(),
      seenBy: [],
    },
    {
      id: "s3",
      author: "Elena Dev",
      authorUserId: null,
      authorAvatarUrl: "",
      body: "Pequeños avances, grandes posibilidades. ✨",
      mediaItems: [],
      createdAt: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
      expiresAt: new Date(Date.now() + 23 * 60 * 60 * 1000).toISOString(),
      seenBy: [],
    },
    {
      id: "s4",
      author: "Homero Live",
      authorUserId: null,
      authorAvatarUrl: "",
      body: "¿Listos para el próximo directo?",
      mediaItems: [],
      createdAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
      seenBy: [],
    },
  ],
  circles: [
    {
      id: "c1",
      name: "Creadores & Producción",
      description: "Comunidad de video, audio, podcasts y crecimiento digital",
    },
    {
      id: "c2",
      name: "Tech & Apps",
      description: "Desarrollo web, bots, IA y arquitectura de software",
    },
    {
      id: "c3",
      name: "Comedia & Cultura",
      description: "Sketches, historias cotidianas y directos en vivo",
    },
  ],
  threads: [
    {
      id: "t1",
      circleId: "c1",
      author: "Yunier M.",
      title: "Cómo lograr audio limpio en un estudio cerrado sin gastar de más",
      format: "clip",
      body: "Clip rápido de 35s mostrando por qué aislar la interfaz de audio de la mesa elimina los golpes mecánicos.",
      mediaLabel: "⚡ Clip Vertical (0:35) • 1080x1920",
      createdAt: new Date().toISOString(),
      reactions: { insight: 14, bookmark: 9 },
      posts: [
        {
          id: "p1",
          author: "Carlos R.",
          format: "gallery",
          body: "Subo 3 fotos de cómo monté los brazos articulados en mi escritorio siguiendo ese consejo.",
        },
        {
          id: "p2",
          author: "Yunier M.",
          format: "long_video",
          body: "🎬 Video completo (18:40): Configuración paso a paso de micrófonos dinámicos, ganancia y escena en OBS.",
        },
      ],
    },
    {
      id: "t2",
      circleId: "c2",
      author: "Elena Dev",
      title: "Arquitectura de un feed adaptable sin pestañas desconectadas",
      format: "gallery",
      body: "Secuencia visual con el diagrama de entidades: Círculo -> Hilo Vivo -> Publicación Multi-Formato.",
      mediaLabel: "🖼️ Galería Visual (4 diapositivas)",
      createdAt: new Date().toISOString(),
      reactions: { insight: 22, bookmark: 17 },
      posts: [],
    },
    {
      id: "t3",
      circleId: "c3",
      author: "Homero Live",
      title: "Cuando intentas grabar un sketch serio y pasa de todo detrás de cámara",
      format: "clip",
      body: "Toma falsa #4 del directo de anoche. ¿Quieren la versión extendida con comentarios?",
      mediaLabel: "⚡ Clip Vertical (0:28) • Tendencia en Explorar",
      createdAt: new Date().toISOString(),
      reactions: { insight: 41, bookmark: 12 },
      posts: [],
    },
  ],
};

// Ruta de verificación para Render
app.get("/health", (_req, res) => {
  res.json({ status: "ok", service: "hilo-vivo-backend", database: pool ? "postgres" : "demo-memory" });
});

app.get("/api/auth/me", (req, res) => {
  res.json({ enabled: Boolean(pool), user: req.user || null });
});

app.get("/api/push/vapid-public-key", (_req, res) => {
  if (!pool || !pushNotificationsEnabled) {
    return res.status(503).json({ error: "Las notificaciones push no están configuradas en el servidor." });
  }
  return res.json({ publicKey: vapidPublicKey });
});

app.post("/api/push/subscriptions", requireAuth, async (req, res) => {
  if (!pool || !pushNotificationsEnabled) {
    return res.status(503).json({ error: "Las notificaciones push no están configuradas en el servidor." });
  }
  const subscription = req.body?.subscription;
  if (!subscription || typeof subscription.endpoint !== "string" ||
      typeof subscription.keys?.p256dh !== "string" || typeof subscription.keys?.auth !== "string" ||
      subscription.endpoint.length > 2048 || subscription.keys.p256dh.length > 256 ||
      subscription.keys.auth.length > 128) {
    return res.status(400).json({ error: "La suscripción de notificaciones no es válida." });
  }
  try {
    const endpointUrl = new URL(subscription.endpoint);
    const allowedPushHost = endpointUrl.hostname === "fcm.googleapis.com" ||
      endpointUrl.hostname.endsWith(".push.services.mozilla.com") ||
      endpointUrl.hostname.endsWith(".push.apple.com") ||
      endpointUrl.hostname.endsWith(".notify.windows.com");
    if (endpointUrl.protocol !== "https:" || !allowedPushHost) {
      return res.status(400).json({ error: "El endpoint de notificaciones no es compatible." });
    }
    await pool.query(
      `INSERT INTO push_subscriptions (endpoint, user_id, p256dh, auth)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (endpoint) DO UPDATE
       SET user_id = EXCLUDED.user_id, p256dh = EXCLUDED.p256dh,
           auth = EXCLUDED.auth, updated_at = now()`,
      [subscription.endpoint, req.user.id, subscription.keys.p256dh, subscription.keys.auth]
    );
    return res.status(201).json({ subscribed: true });
  } catch (error) {
    if (error instanceof TypeError) {
      return res.status(400).json({ error: "El endpoint de notificaciones no es válido." });
    }
    console.error("No se pudo guardar la suscripción push:", error);
    return res.status(500).json({ error: "No se pudo activar las notificaciones." });
  }
});

app.delete("/api/push/subscriptions", requireAuth, async (req, res) => {
  if (!pool) return res.status(503).json({ error: "Configura PostgreSQL para gestionar notificaciones push." });
  const endpoint = typeof req.body?.endpoint === "string" ? req.body.endpoint : "";
  if (!endpoint || endpoint.length > 2048) {
    return res.status(400).json({ error: "La suscripción de notificaciones no es válida." });
  }
  try {
    const result = await pool.query(
      "DELETE FROM push_subscriptions WHERE endpoint = $1 AND user_id = $2",
      [endpoint, req.user.id]
    );
    return res.json({ unsubscribed: result.rowCount > 0 });
  } catch (error) {
    console.error("No se pudo eliminar la suscripción push:", error);
    return res.status(500).json({ error: "No se pudo desactivar las notificaciones." });
  }
});

app.get("/api/live-streams", async (_req, res) => {
  if (!pool) {
    return res.status(503).json({ error: "Configura PostgreSQL para habilitar los directos." });
  }

  try {
    await pool.query(
      `UPDATE live_streams
       SET status = 'ended', ended_at = now()
       WHERE status = 'live' AND heartbeat_at < now() - interval '90 seconds'`
    );
    const result = await pool.query(
      `SELECT live_streams.id, live_streams.host_user_id, live_streams.title,
              live_streams.created_at, users.display_name AS host_name,
              users.avatar_url AS host_avatar_url
       FROM live_streams
       JOIN users ON users.id = live_streams.host_user_id
       WHERE live_streams.status = 'live'
       ORDER BY live_streams.created_at DESC
       LIMIT 50`
    );
    return res.json(result.rows.map((stream) => ({
      id: stream.id,
      title: stream.title,
      hostName: stream.host_name,
      hostAvatarUrl: stream.host_avatar_url || "",
      startedAt: stream.created_at,
      isMine: _req.user?.id === stream.host_user_id,
    })));
  } catch (error) {
    console.error("No se pudieron cargar los directos:", error);
    return res.status(500).json({ error: "No se pudieron cargar los directos." });
  }
});

app.post("/api/live-streams", requireLiveKit, async (req, res) => {
  const title = typeof req.body.title === "string" ? req.body.title.trim() : "";
  if (!title || title.length > 100) {
    return res.status(400).json({ error: "El título debe tener entre 1 y 100 caracteres." });
  }

  const streamId = crypto.randomUUID();
  const roomName = `hilo-${streamId}`;
  const stream = { id: streamId, room_name: roomName };

  try {
    const issuedToken = await createLiveKitToken(req.liveKitConfig, stream, req.user, "publisher");
    const client = await pool.connect();
    let result;
    try {
      await client.query("BEGIN");
      await client.query(
        `UPDATE live_streams
         SET status = 'ended', ended_at = now()
         WHERE status = 'live' AND heartbeat_at < now() - interval '90 seconds'`
      );
      result = await client.query(
        `INSERT INTO live_streams (id, host_user_id, room_name, title)
         VALUES ($1, $2, $3, $4)
         RETURNING id, title, created_at`,
        [streamId, req.user.id, roomName, title]
      );
      const followers = await client.query(
        `SELECT user_follows.follower_id
         FROM user_follows
         WHERE user_follows.followed_id = $1
           AND NOT EXISTS (
             SELECT 1 FROM user_blocks
             WHERE (user_blocks.blocker_id = user_follows.follower_id AND user_blocks.blocked_id = $1)
                OR (user_blocks.blocker_id = $1 AND user_blocks.blocked_id = user_follows.follower_id)
           )`,
        [req.user.id]
      );
      for (const follower of followers.rows) {
        await addNotification(
          follower.follower_id,
          req.user.id,
          "live",
          { streamId, title },
          client
        );
      }
      await client.query("COMMIT");
      followers.rows.forEach((follower) => {
        void sendPushNotification(follower.follower_id, "live", req.user.displayName, { streamId, title });
      });
    } catch (error) {
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        console.error("No se pudo revertir el inicio del directo:", rollbackError);
      }
      throw error;
    } finally {
      client.release();
    }
    return res.status(201).json({
      stream: {
        id: result.rows[0].id,
        title: result.rows[0].title,
        hostName: req.user.displayName,
        startedAt: result.rows[0].created_at,
        isMine: true,
      },
      ...issuedToken,
      role: "publisher",
    });
  } catch (error) {
    if (error.code === "23505") {
      return res.status(409).json({ error: "Ya tienes un directo activo." });
    }
    console.error("No se pudo iniciar el directo:", error);
    return res.status(500).json({ error: "No se pudo iniciar el directo." });
  }
});

app.post("/api/live-streams/:streamId/token", requireLiveKit, async (req, res) => {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(req.params.streamId)) {
    return res.status(400).json({ error: "El directo indicado no es válido." });
  }

  try {
    const result = await pool.query(
      `SELECT live_streams.id, live_streams.host_user_id, live_streams.room_name,
              live_streams.title, live_streams.created_at,
              users.display_name AS host_name
       FROM live_streams
       JOIN users ON users.id = live_streams.host_user_id
       WHERE live_streams.id = $1 AND live_streams.status = 'live'
         AND live_streams.heartbeat_at >= now() - interval '90 seconds'`,
      [req.params.streamId]
    );
    if (result.rowCount === 0) {
      return res.status(404).json({ error: "Este directo ya no está disponible." });
    }

    const row = result.rows[0];
    const role = row.host_user_id === req.user.id ? "publisher" : "viewer";
    const stream = { id: row.id, room_name: row.room_name };
    const issuedToken = await createLiveKitToken(req.liveKitConfig, stream, req.user, role);
    return res.json({
      stream: {
        id: row.id,
        title: row.title,
        hostName: row.host_name,
        startedAt: row.created_at,
        isMine: role === "publisher",
      },
      ...issuedToken,
      role,
    });
  } catch (error) {
    console.error("No se pudo generar acceso al directo:", error);
    return res.status(500).json({ error: "No se pudo entrar al directo." });
  }
});

app.post("/api/live-streams/:streamId/heartbeat", requireAuth, async (req, res) => {
  if (!pool || !req.user) {
    return res.status(503).json({ error: "Se necesita una cuenta con PostgreSQL para transmitir." });
  }
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(req.params.streamId)) {
    return res.status(400).json({ error: "El directo indicado no es válido." });
  }

  try {
    const result = await pool.query(
      `UPDATE live_streams SET heartbeat_at = now()
       WHERE id = $1 AND host_user_id = $2 AND status = 'live'
       RETURNING id`,
      [req.params.streamId, req.user.id]
    );
    if (result.rowCount === 0) {
      return res.status(404).json({ error: "El directo ya no está activo." });
    }
    return res.sendStatus(204);
  } catch (error) {
    console.error("No se pudo actualizar el estado del directo:", error);
    return res.status(500).json({ error: "No se pudo mantener activo el directo." });
  }
});

app.delete("/api/live-streams/:streamId", requireLiveKit, async (req, res) => {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(req.params.streamId)) {
    return res.status(400).json({ error: "El directo indicado no es válido." });
  }

  try {
    const result = await pool.query(
      `SELECT room_name FROM live_streams
       WHERE id = $1 AND host_user_id = $2 AND status = 'live'`,
      [req.params.streamId, req.user.id]
    );
    if (result.rowCount === 0) {
      return res.status(404).json({ error: "El directo no existe o ya terminó." });
    }

    let cleanupError = null;
    try {
      const liveKitApi = new LiveKitAPI({
        host: req.liveKitConfig.apiHost,
        apiKey: req.liveKitConfig.apiKey,
        secret: req.liveKitConfig.apiSecret,
      });
      const rooms = await liveKitApi.room.listRooms([result.rows[0].room_name]);
      if (rooms.length > 0) await liveKitApi.room.deleteRoom(result.rows[0].room_name);
    } catch (error) {
      cleanupError = error;
      console.error("No se pudo cerrar la sala LiveKit; se marcará el directo como terminado:", error);
    }

    await pool.query(
      `UPDATE live_streams SET status = 'ended', ended_at = now()
       WHERE id = $1 AND host_user_id = $2 AND status = 'live'`,
      [req.params.streamId, req.user.id]
    );
    if (cleanupError) {
      return res.status(202).json({
        warning: "El directo terminó, pero LiveKit no confirmó el cierre de la sala.",
      });
    }
    return res.sendStatus(204);
  } catch (error) {
    console.error("No se pudo finalizar el directo:", error);
    return res.status(500).json({ error: "No se pudo actualizar el estado del directo." });
  }
});

app.post("/api/auth/register", async (req, res) => {
  if (!pool) {
    return res.status(503).json({ error: "Configura DATABASE_URL para activar las cuentas." });
  }

  const displayName = typeof req.body.displayName === "string" ? req.body.displayName.trim() : "";
  const email = typeof req.body.email === "string" ? req.body.email.trim().toLowerCase() : "";
  const password = typeof req.body.password === "string" ? req.body.password : "";

  if (displayName.length < 2 || displayName.length > 40) {
    return res.status(400).json({ error: "El nombre debe tener entre 2 y 40 caracteres." });
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    return res.status(400).json({ error: "Escribe un correo electrónico válido." });
  }
  if (password.length < 8 || password.length > 128) {
    return res.status(400).json({ error: "La contraseña debe tener entre 8 y 128 caracteres." });
  }

  try {
    const passwordHash = await hashPassword(password);
    const result = await pool.query(
      `INSERT INTO users (id, display_name, email, password_hash)
       VALUES ($1, $2, $3, $4)
       RETURNING id, display_name, email, bio, avatar_url, banner_url, creator_mode_enabled`,
      [crypto.randomUUID(), displayName, email, passwordHash]
    );
    const user = result.rows[0];
    state.profiles.push({ author: user.display_name, bio: user.bio });
    await persistState(state);
    const token = await createSession(user.id);
    setSessionCookie(res, token);
    return res.status(201).json({ user: publicUser(user) });
  } catch (error) {
    if (error.code === "23505") {
      return res.status(409).json({ error: "Ese correo o nombre de usuario ya está registrado." });
    }
    console.error("No se pudo crear la cuenta:", error);
    return res.status(500).json({ error: "No se pudo crear la cuenta." });
  }
});

app.post("/api/auth/login", async (req, res) => {
  if (!pool) {
    return res.status(503).json({ error: "Configura DATABASE_URL para activar las cuentas." });
  }

  const email = typeof req.body.email === "string" ? req.body.email.trim().toLowerCase() : "";
  const password = typeof req.body.password === "string" ? req.body.password : "";
  if (!email || !password) {
    return res.status(400).json({ error: "El correo y la contraseña son obligatorios." });
  }

  try {
    const result = await pool.query(
      `SELECT id, display_name, email, bio, avatar_url, banner_url,
              creator_mode_enabled, password_hash
       FROM users WHERE email = $1`,
      [email]
    );
    const user = result.rows[0];
    if (!user || !(await verifyPassword(password, user.password_hash))) {
      return res.status(401).json({ error: "Correo o contraseña incorrectos." });
    }

    await pool.query("DELETE FROM user_sessions WHERE expires_at <= now()");
    const token = await createSession(user.id);
    setSessionCookie(res, token);
    return res.json({ user: publicUser(user) });
  } catch (error) {
    console.error("No se pudo iniciar sesión:", error);
    return res.status(500).json({ error: "No se pudo iniciar sesión." });
  }
});

app.post("/api/auth/logout", async (req, res) => {
  try {
    if (pool && req.sessionTokenHash) {
      await pool.query("DELETE FROM user_sessions WHERE token_hash = $1", [req.sessionTokenHash]);
    }
    clearSessionCookie(res);
    return res.json({ success: true });
  } catch (error) {
    console.error("No se pudo cerrar sesión:", error);
    return res.status(500).json({ error: "No se pudo cerrar sesión." });
  }
});

app.patch("/api/profiles/me", requireAuth, receiveProfileImages, async (req, res) => {
  const files = Object.values(req.files || {}).flat();
  if (!pool) {
    await removeTemporaryFiles(files);
    return res.status(503).json({ error: "Configura DATABASE_URL para editar perfiles." });
  }

  const body = req.body || {};
  const displayName = typeof body.displayName === "string" ? body.displayName.trim() : "";
  const bio = typeof body.bio === "string" ? body.bio.trim() : "";
  if (displayName.length < 2 || displayName.length > 40) {
    await removeTemporaryFiles(files);
    return res.status(400).json({ error: "El nombre debe tener entre 2 y 40 caracteres." });
  }
  if (bio.length > 280) {
    await removeTemporaryFiles(files);
    return res.status(400).json({ error: "La biografía no puede superar los 280 caracteres." });
  }

  try {
    const storedItems = await storeMediaFiles(files);
    const uploadedUrls = new Map(
      files.map((file, index) => [file.fieldname, storedItems[index].url])
    );
    const result = await pool.query(
      `UPDATE users
       SET display_name = $1, bio = $2,
           avatar_url = COALESCE($4, avatar_url),
           banner_url = COALESCE($5, banner_url)
       WHERE id = $3
       RETURNING id, display_name, email, bio, avatar_url, banner_url, creator_mode_enabled`,
      [
        displayName,
        bio,
        req.user.id,
        uploadedUrls.get("avatar") || null,
        uploadedUrls.get("banner") || null,
      ]
    );
    const oldName = req.user.displayName;
    state.profiles = state.profiles.filter((profile) => profile.author !== oldName);
    state.profiles.push({
      author: displayName,
      bio,
      avatarUrl: result.rows[0].avatar_url,
      bannerUrl: result.rows[0].banner_url,
    });
    state.threads.forEach((thread) => {
      if (thread.author === oldName) thread.author = displayName;
      (thread.posts || []).forEach((post) => {
        if (post.author === oldName) post.author = displayName;
      });
    });
    await persistState(state);
    return res.json({ user: publicUser(result.rows[0]) });
  } catch (error) {
    if (error.code === "23505") {
      return res.status(409).json({ error: "Ese nombre ya está en uso." });
    }
    console.error("No se pudo actualizar el perfil:", error);
    return res.status(500).json({ error: "No se pudo actualizar el perfil." });
  } finally {
    await removeTemporaryFiles(files);
  }
});

app.patch("/api/profiles/me/creator-mode", requireAuth, async (req, res) => {
  if (!pool) {
    return res.status(503).json({ error: "Configura PostgreSQL para cambiar el tipo de perfil." });
  }
  const enabled = req.body?.enabled;
  if (typeof enabled !== "boolean") {
    return res.status(400).json({ error: "Indica si quieres activar o desactivar el modo creador." });
  }

  try {
    const result = await pool.query(
      `UPDATE users
       SET creator_mode_enabled = $1
       WHERE id = $2
       RETURNING creator_mode_enabled`,
      [enabled, req.user.id]
    );
    if (result.rowCount === 0) {
      return res.status(404).json({ error: "No encontramos tu cuenta." });
    }
    return res.json({ creatorModeEnabled: result.rows[0].creator_mode_enabled });
  } catch (error) {
    console.error("No se pudo actualizar el modo de creador:", error);
    return res.status(500).json({ error: "No se pudo cambiar el tipo de perfil." });
  }
});

app.get("/api/saved-threads", requireAuth, async (req, res) => {
  if (!pool) return res.json([]);
  try {
    const result = await pool.query(
      "SELECT thread_id FROM saved_threads WHERE user_id = $1 ORDER BY created_at DESC",
      [req.user.id]
    );
    return res.json(result.rows.map((row) => row.thread_id));
  } catch (error) {
    console.error("No se pudieron cargar los guardados:", error);
    return res.status(500).json({ error: "No se pudieron cargar los guardados." });
  }
});

app.put("/api/saved-threads/:threadId", requireAuth, async (req, res) => {
  if (!pool) return res.status(503).json({ error: "Configura DATABASE_URL para sincronizar los guardados." });
  const threadExists = state.threads.some((thread) => thread.id === req.params.threadId);
  if (!threadExists) return res.status(404).json({ error: "Hilo no encontrado." });
  try {
    await pool.query(
      "INSERT INTO saved_threads (user_id, thread_id) VALUES ($1, $2) ON CONFLICT DO NOTHING",
      [req.user.id, req.params.threadId]
    );
    return res.json({ saved: true });
  } catch (error) {
    console.error("No se pudo guardar el hilo:", error);
    return res.status(500).json({ error: "No se pudo guardar el hilo." });
  }
});

app.delete("/api/saved-threads/:threadId", requireAuth, async (req, res) => {
  if (!pool) return res.status(503).json({ error: "Configura DATABASE_URL para sincronizar los guardados." });
  try {
    await pool.query(
      "DELETE FROM saved_threads WHERE user_id = $1 AND thread_id = $2",
      [req.user.id, req.params.threadId]
    );
    return res.json({ saved: false });
  } catch (error) {
    console.error("No se pudo quitar el hilo guardado:", error);
    return res.status(500).json({ error: "No se pudo quitar el hilo guardado." });
  }
});

// Listar círculos
app.get("/api/circles", (_req, res) => {
  res.json(state.circles);
});

app.get("/api/users/search", async (req, res) => {
  if (!pool) {
    return res.status(503).json({ error: "Configura PostgreSQL para buscar personas." });
  }
  const query = typeof req.query.q === "string" ? req.query.q.trim() : "";
  if (query.length < 2) return res.json([]);
  if (query.length > 40) {
    return res.status(400).json({ error: "La búsqueda no puede superar 40 caracteres." });
  }

  try {
    const result = await pool.query(
      `SELECT users.id, users.display_name, users.bio, users.avatar_url
       FROM users
       WHERE position(lower($1) in lower(users.display_name)) > 0
         AND (
           $2::uuid IS NULL
           OR (
             users.id <> $2::uuid
             AND NOT EXISTS (
               SELECT 1 FROM user_blocks
               WHERE (user_blocks.blocker_id = $2::uuid AND user_blocks.blocked_id = users.id)
                  OR (user_blocks.blocker_id = users.id AND user_blocks.blocked_id = $2::uuid)
             )
           )
         )
       ORDER BY CASE WHEN lower(users.display_name) = lower($1) THEN 0 ELSE 1 END,
                lower(users.display_name)
       LIMIT 20`,
      [query, req.user?.id || null]
    );
    return res.json(result.rows.map((user) => ({
      id: user.id,
      displayName: user.display_name,
      bio: user.bio,
      avatarUrl: user.avatar_url || "",
    })));
  } catch (error) {
    console.error("No se pudieron buscar personas:", error);
    return res.status(500).json({ error: "No se pudieron buscar personas." });
  }
});

app.get("/api/profiles", async (req, res) => {
  let author = typeof req.query.author === "string" ? req.query.author : "";
  let profile = state.profiles.find((item) => item.author === author);
  let profileUser = null;
  let blockedByViewer = false;
  let blockingViewer = false;

  if (pool) {
    try {
      const result = await pool.query(
        `SELECT id, display_name, bio, avatar_url, banner_url
         FROM users WHERE lower(display_name) = lower($1)`,
        [author]
      );
      profileUser = result.rows[0] || null;
      if (profileUser) {
        author = profileUser.display_name;
        profile = {
          author: profileUser.display_name,
          bio: profileUser.bio,
          avatarUrl: profileUser.avatar_url,
          bannerUrl: profileUser.banner_url,
        };
      }
      if (profileUser && req.user) {
        const blockResult = await pool.query(
          `SELECT
             EXISTS(SELECT 1 FROM user_blocks WHERE blocker_id = $1 AND blocked_id = $2) AS viewer_blocked,
             EXISTS(SELECT 1 FROM user_blocks WHERE blocker_id = $2 AND blocked_id = $1) AS target_blocked`,
          [req.user.id, profileUser.id]
        );
        blockedByViewer = blockResult.rows[0].viewer_blocked;
        blockingViewer = blockResult.rows[0].target_blocked;
      }
    } catch (error) {
      console.error("No se pudo consultar el perfil:", error);
      return res.status(500).json({ error: "No se pudo cargar el perfil solicitado." });
    }
  }

  const activity = [];

  state.threads.forEach((thread) => {
    const circle = state.circles.find((item) => item.id === thread.circleId);
    if (!blockedByViewer && !blockingViewer && thread.author === author) {
      activity.push({
        kind: "thread",
        threadId: thread.id,
        threadTitle: thread.title,
        body: thread.body,
        format: thread.format,
        circleName: circle ? circle.name : "Comunidad",
        createdAt: thread.createdAt,
        mediaItems: thread.mediaItems || [],
        mediaLabel: thread.mediaLabel || "",
      });
    }

    (thread.posts || []).forEach((post) => {
      if (!blockedByViewer && !blockingViewer && post.author === author) {
        activity.push({
          kind: "reply",
          threadId: thread.id,
          postId: post.id,
          threadTitle: thread.title,
          body: post.body,
          format: post.format,
          circleName: circle ? circle.name : "Comunidad",
          createdAt: post.createdAt || thread.createdAt,
          mediaItems: post.mediaItems || [],
          mediaLabel: "",
        });
      }
    });
  });

  if (!profile && !profileUser && activity.length === 0) {
    return res.status(404).json({ error: "No encontramos el perfil solicitado." });
  }

  const circles = [...new Set(activity.map((item) => item.circleName))];
  const formats = [...new Set(activity.map((item) => item.format))];

  const response = {
    author,
    bio: profile ? profile.bio : "",
    avatarUrl: profileUser ? profileUser.avatar_url : profile?.avatarUrl || "",
    bannerUrl: profileUser ? profileUser.banner_url : profile?.bannerUrl || "",
    threadCount: activity.filter((item) => item.kind === "thread").length,
    replyCount: activity.filter((item) => item.kind === "reply").length,
    circles,
    formats,
    activity: activity
      .sort((first, second) => new Date(second.createdAt) - new Date(first.createdAt))
      .slice(0, 20),
    isCurrentUser: pool
      ? Boolean(profileUser && req.user && profileUser.id === req.user.id)
      : author === "Tú",
    userId: profileUser ? profileUser.id : null,
    isBlocked: blockedByViewer,
    blockedBy: blockingViewer,
    canMessage: Boolean(
      profileUser && req.user && profileUser.id !== req.user.id &&
      !blockedByViewer && !blockingViewer
    ),
  };
  response.followable = response.canMessage;

  if (pool && profileUser) {
    try {
      const counts = await pool.query(
        `SELECT
           (SELECT count(*) FROM user_follows WHERE followed_id = $1) AS followers,
           (SELECT count(*) FROM user_follows WHERE follower_id = $1) AS following,
           (SELECT count(*) FROM user_friendships
            WHERE status = 'accepted' AND (user_low_id = $1 OR user_high_id = $1)) AS friends`,
        [profileUser.id]
      );
      response.followerCount = Number(counts.rows[0].followers);
      response.followingCount = Number(counts.rows[0].following);
      response.friendCount = Number(counts.rows[0].friends);
      response.isFollowing = Boolean(req.user && await pool.query(
        "SELECT 1 FROM user_follows WHERE follower_id = $1 AND followed_id = $2",
        [req.user.id, profileUser.id]
      ).then((result) => result.rowCount));
      if (req.user && req.user.id !== profileUser.id) {
        const [lowId, highId] = [req.user.id, profileUser.id].sort();
        const friendship = await pool.query(
          `SELECT status, requested_by
           FROM user_friendships
           WHERE user_low_id = $1 AND user_high_id = $2`,
          [lowId, highId]
        );
        if (friendship.rowCount > 0) {
          const relationship = friendship.rows[0];
          response.friendshipStatus = relationship.status === "accepted"
            ? "friends"
            : relationship.requested_by === req.user.id
              ? "request_sent"
              : "request_received";
        } else {
          response.friendshipStatus = "none";
        }
      }
    } catch (error) {
      console.error("No se pudieron cargar las relaciones del perfil:", error);
      return res.status(500).json({ error: "No se pudieron cargar las relaciones del perfil." });
    }
  }

  return res.json(response);
});

app.get("/api/creator/dashboard", requireAuth, async (req, res) => {
  if (!pool) {
    return res.status(503).json({ error: "Configura PostgreSQL para usar el panel de creador." });
  }
  if (!req.user.creatorModeEnabled) {
    return res.status(403).json({ error: "Activa el modo creador desde tu perfil para abrir el panel." });
  }

  const recentSince = Date.now() - 30 * 24 * 60 * 60 * 1000;
  const isRecent = (date) => {
    const timestamp = Date.parse(date);
    return Number.isFinite(timestamp) && timestamp >= recentSince;
  };
  const authoredThreads = state.threads.filter((thread) => thread.author === req.user.displayName);
  const threadIds = authoredThreads.map((thread) => thread.id);
  const repliesByThread = new Map();
  let repliesReceived = 0;
  let recentRepliesReceived = 0;

  for (const thread of authoredThreads) {
    const replies = (thread.posts || []).filter((post) => post.author !== req.user.displayName);
    repliesByThread.set(thread.id, replies.length);
    repliesReceived += replies.length;
    recentRepliesReceived += replies.filter((post) => isRecent(post.createdAt || thread.createdAt)).length;
  }

  try {
    const [followersResult, likesResult, qualifiedViewsResult, watchTimeResult] = await Promise.all([
      pool.query(
        `SELECT count(*) AS total,
                count(*) FILTER (WHERE created_at >= now() - interval '30 days') AS recent
         FROM user_follows
         WHERE followed_id = $1`,
        [req.user.id]
      ),
      threadIds.length > 0
        ? pool.query(
          `SELECT thread_id, count(*) AS total,
                  count(*) FILTER (WHERE created_at >= now() - interval '30 days') AS recent
           FROM thread_likes
           WHERE thread_id = ANY($1::text[]) AND user_id <> $2
           GROUP BY thread_id`,
          [threadIds, req.user.id]
        )
        : Promise.resolve({ rows: [] }),
      pool.query(
        `SELECT count(*) AS total,
                count(*) FILTER (WHERE qualified_at >= now() - interval '30 days') AS recent
         FROM creator_video_qualified_views
         WHERE creator_id = $1`,
        [req.user.id]
      ),
      pool.query(
        `SELECT COALESCE(sum(watched_seconds), 0) AS seconds
         FROM creator_video_watch_sessions
         WHERE creator_id = $1
           AND updated_at >= now() - interval '30 days'`,
        [req.user.id]
      ),
    ]);

    const likesByThread = new Map(likesResult.rows.map((row) => [
      row.thread_id,
      { total: Number(row.total), recent: Number(row.recent) },
    ]));
    const likesReceived = Array.from(likesByThread.values())
      .reduce((total, likes) => total + likes.total, 0);
    const recentLikesReceived = Array.from(likesByThread.values())
      .reduce((total, likes) => total + likes.recent, 0);
    const topThreads = authoredThreads
      .map((thread) => {
        const likes = likesByThread.get(thread.id) || { total: 0, recent: 0 };
        const replies = repliesByThread.get(thread.id) || 0;
        return {
          id: thread.id,
          title: thread.title,
          likes: likes.total,
          replies,
          interactions: likes.total + replies,
          createdAt: thread.createdAt,
        };
      })
      .sort((first, second) =>
        second.interactions - first.interactions ||
        Date.parse(second.createdAt) - Date.parse(first.createdAt)
      )
      .slice(0, 5);

    return res.json({
      periodDays: 30,
      totals: {
        followers: Number(followersResult.rows[0].total),
        threads: authoredThreads.length,
        likes: likesReceived,
        replies: repliesReceived,
      },
      last30Days: {
        newFollowers: Number(followersResult.rows[0].recent),
        threads: authoredThreads.filter((thread) => isRecent(thread.createdAt)).length,
        likes: recentLikesReceived,
        replies: recentRepliesReceived,
        qualifiedVideoViews: Number(qualifiedViewsResult.rows[0].recent),
        videoWatchHours: Number(watchTimeResult.rows[0].seconds) / 3600,
      },
      topThreads,
    });
  } catch (error) {
    console.error("No se pudo cargar el panel de creador:", error);
    return res.status(500).json({ error: "No se pudieron cargar las estadísticas del creador." });
  }
});

app.post("/api/creator/metrics/video-watch", requireAuth, async (req, res) => {
  if (!pool) {
    return res.status(503).json({ error: "Configura PostgreSQL para registrar métricas de video." });
  }
  const { threadId, postId = "", sessionId, durationSeconds, watchedSeconds } = req.body || {};
  const validUuid = (value) => typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
  if (typeof threadId !== "string" || !threadId || threadId.length > 100 ||
      (postId !== "" && !validUuid(postId)) ||
      !validUuid(sessionId) ||
      !Number.isInteger(durationSeconds) || durationSeconds < 1 || durationSeconds > 14400 ||
      !Number.isInteger(watchedSeconds) || watchedSeconds < 1 || watchedSeconds > 3600) {
    return res.status(400).json({ error: "Los datos de reproducción no son válidos." });
  }

  const thread = state.threads.find((item) => item.id === threadId);
  if (!thread) return res.status(404).json({ error: "No encontramos ese contenido." });
  const post = postId ? (thread.posts || []).find((item) => item.id === postId) : null;
  if (postId && !post) return res.status(404).json({ error: "No encontramos esa publicación." });
  const contentAuthor = post ? post.author : thread.author;
  const mediaItems = post ? post.mediaItems || [] : thread.mediaItems || [];
  const contentId = `${post ? "post" : "thread"}:${post ? post.id : thread.id}`;
  const hasVideo = [
    ...mediaItems,
  ].some((item) => typeof item.mediaType === "string" && item.mediaType.startsWith("video/"));
  if (!hasVideo) return res.status(400).json({ error: "La publicación no contiene un video medible." });

  let client = null;
  let inTransaction = false;
  try {
    const creatorResult = await pool.query(
      `SELECT id, creator_mode_enabled
       FROM users
       WHERE lower(display_name) = lower($1)`,
      [contentAuthor]
    );
    const creator = creatorResult.rows[0];
    if (!creator || !creator.creator_mode_enabled || creator.id === req.user.id) {
      return res.json({ recorded: false });
    }

    const blocked = await pool.query(
      `SELECT 1 FROM user_blocks
       WHERE (blocker_id = $1 AND blocked_id = $2)
          OR (blocker_id = $2 AND blocked_id = $1)`,
      [req.user.id, creator.id]
    );
    if (blocked.rowCount > 0) return res.json({ recorded: false });

    client = await pool.connect();
    await client.query("BEGIN");
    inTransaction = true;
    const existing = await client.query(
      `SELECT viewer_id, creator_id, thread_id, content_id, duration_seconds,
              watched_seconds, updated_at
       FROM creator_video_watch_sessions
       WHERE session_id = $1
       FOR UPDATE`,
      [sessionId]
    );

    let updatedSeconds = watchedSeconds;
    if (existing.rowCount === 0) {
      if (watchedSeconds > 5) {
        await client.query("ROLLBACK");
        inTransaction = false;
        return res.status(400).json({ error: "El primer reporte de reproducción excede el límite." });
      }
      await client.query(
        `INSERT INTO creator_video_watch_sessions
           (session_id, viewer_id, creator_id, thread_id, content_id,
            duration_seconds, watched_seconds)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [sessionId, req.user.id, creator.id, threadId, contentId, durationSeconds, watchedSeconds]
      );
    } else {
      const session = existing.rows[0];
      if (session.viewer_id !== req.user.id || session.creator_id !== creator.id ||
          session.thread_id !== threadId || session.content_id !== contentId ||
          session.duration_seconds !== durationSeconds) {
        await client.query("ROLLBACK");
        inTransaction = false;
        return res.status(403).json({ error: "La sesión de reproducción no corresponde a este contenido." });
      }
      if (watchedSeconds <= session.watched_seconds) {
        await client.query("COMMIT");
        inTransaction = false;
        return res.json({
          recorded: true,
          qualified: session.watched_seconds >= Math.min(10, Math.ceil(durationSeconds / 2)),
        });
      }
      const elapsedSeconds = Math.max(
        0,
        (Date.now() - new Date(session.updated_at).getTime()) / 1000
      );
      const maximumIncrement = Math.min(15, Math.ceil(elapsedSeconds) + 2);
      if (watchedSeconds - session.watched_seconds > maximumIncrement) {
        await client.query("ROLLBACK");
        inTransaction = false;
        return res.status(400).json({ error: "El tiempo reportado supera el intervalo de reproducción." });
      }
      updatedSeconds = watchedSeconds;
      await client.query(
        `UPDATE creator_video_watch_sessions
         SET watched_seconds = $1, updated_at = now()
         WHERE session_id = $2`,
        [updatedSeconds, sessionId]
      );
    }

    const qualifyingSeconds = Math.min(10, Math.ceil(durationSeconds / 2));
    const qualifies = updatedSeconds >= qualifyingSeconds;
    let newQualifiedView = false;
    if (qualifies) {
      const qualifiedView = await client.query(
        `INSERT INTO creator_video_qualified_views
           (viewer_id, creator_id, thread_id, content_id)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (viewer_id, content_id) DO UPDATE
         SET creator_id = EXCLUDED.creator_id, qualified_at = now()
         WHERE creator_video_qualified_views.qualified_at < now() - interval '30 days'
         RETURNING content_id`,
        [req.user.id, creator.id, threadId, contentId]
      );
      newQualifiedView = qualifiedView.rowCount > 0;
    }
    await client.query("COMMIT");
    inTransaction = false;
    return res.json({
      recorded: true,
      qualified: qualifies,
      newQualifiedView,
    });
  } catch (error) {
    if (client && inTransaction) {
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        console.error("No se pudo revertir la métrica de video:", rollbackError);
      }
    }
    console.error("No se pudo registrar la métrica de video:", error);
    return res.status(500).json({ error: "No se pudo registrar la reproducción." });
  } finally {
    if (client) client.release();
  }
});

app.post("/api/profiles/:author/follow", requireAuth, async (req, res) => {
  if (!pool) return res.status(503).json({ error: "Configura DATABASE_URL para activar los seguimientos." });
  let client = null;
  let inTransaction = false;
  try {
    client = await pool.connect();
    const targetResult = await client.query(
      "SELECT id FROM users WHERE lower(display_name) = lower($1)",
      [req.params.author]
    );
    const target = targetResult.rows[0];
    if (!target) return res.status(404).json({ error: "No encontramos esa cuenta." });
    if (target.id === req.user.id) return res.status(400).json({ error: "No puedes seguir tu propia cuenta." });
    const blocked = await client.query(
      `SELECT 1 FROM user_blocks
       WHERE (blocker_id = $1 AND blocked_id = $2)
          OR (blocker_id = $2 AND blocked_id = $1)`,
      [req.user.id, target.id]
    );
    if (blocked.rowCount > 0) return res.status(403).json({ error: "No puedes seguir esa cuenta." });
    await client.query("BEGIN");
    inTransaction = true;
    const followed = await client.query(
      `INSERT INTO user_follows (follower_id, followed_id)
       VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING followed_id`,
      [req.user.id, target.id]
    );
    if (followed.rowCount > 0) {
      await addNotification(target.id, req.user.id, "follow", {}, client);
    }
    await client.query("COMMIT");
    inTransaction = false;
    if (followed.rowCount > 0) {
      void sendPushNotification(target.id, "follow", req.user.displayName);
    }
    return res.json({ following: true });
  } catch (error) {
    if (client && inTransaction) {
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        console.error("No se pudo revertir el seguimiento:", rollbackError);
      }
    }
    console.error("No se pudo seguir la cuenta:", error);
    return res.status(500).json({ error: "No se pudo seguir la cuenta." });
  } finally {
    if (client) client.release();
  }
});

app.delete("/api/profiles/:author/follow", requireAuth, async (req, res) => {
  if (!pool) return res.status(503).json({ error: "Configura DATABASE_URL para activar los seguimientos." });
  try {
    await pool.query(
      `DELETE FROM user_follows
       WHERE follower_id = $1
         AND followed_id = (SELECT id FROM users WHERE lower(display_name) = lower($2))`,
      [req.user.id, req.params.author]
    );
    return res.json({ following: false });
  } catch (error) {
    console.error("No se pudo dejar de seguir la cuenta:", error);
    return res.status(500).json({ error: "No se pudo dejar de seguir la cuenta." });
  }
});

app.post("/api/profiles/:author/friend-request", requireAuth, async (req, res) => {
  if (!pool) return res.status(503).json({ error: "Configura PostgreSQL para agregar amigos." });
  let client = null;
  let inTransaction = false;
  try {
    client = await pool.connect();
    const targetResult = await client.query(
      "SELECT id FROM users WHERE lower(display_name) = lower($1)",
      [req.params.author]
    );
    const target = targetResult.rows[0];
    if (!target) return res.status(404).json({ error: "No encontramos esa cuenta." });
    if (target.id === req.user.id) {
      return res.status(400).json({ error: "No puedes agregarte como amigo." });
    }

    await client.query("BEGIN");
    inTransaction = true;
    const blocked = await client.query(
      `SELECT 1 FROM user_blocks
       WHERE (blocker_id = $1 AND blocked_id = $2)
          OR (blocker_id = $2 AND blocked_id = $1)`,
      [req.user.id, target.id]
    );
    if (blocked.rowCount > 0) {
      await client.query("ROLLBACK");
      inTransaction = false;
      return res.status(403).json({ error: "No puedes enviar una solicitud a esa cuenta." });
    }

    const [lowId, highId] = [req.user.id, target.id].sort();
    const existing = await client.query(
      `SELECT status, requested_by
       FROM user_friendships
       WHERE user_low_id = $1 AND user_high_id = $2`,
      [lowId, highId]
    );
    if (existing.rowCount > 0) {
      await client.query("ROLLBACK");
      inTransaction = false;
      const relationship = existing.rows[0];
      if (relationship.status === "accepted") {
        return res.status(409).json({ error: "Ya son amigos." });
      }
      return res.status(409).json({
        error: relationship.requested_by === req.user.id
          ? "Ya enviaste una solicitud a esa cuenta."
          : "Esa persona ya te envió una solicitud; acéptala desde su perfil.",
      });
    }

    const inserted = await client.query(
      `INSERT INTO user_friendships (user_low_id, user_high_id, requested_by, status)
       VALUES ($1, $2, $3, 'pending')
       ON CONFLICT DO NOTHING
       RETURNING user_low_id`,
      [lowId, highId, req.user.id]
    );
    if (inserted.rowCount === 0) {
      await client.query("ROLLBACK");
      inTransaction = false;
      return res.status(409).json({ error: "Ya existe una relación o solicitud de amistad." });
    }
    await addNotification(target.id, req.user.id, "friend_request", {}, client);
    await client.query("COMMIT");
    inTransaction = false;
    void sendPushNotification(target.id, "friend_request", req.user.displayName);
    return res.status(201).json({ friendshipStatus: "request_sent" });
  } catch (error) {
    if (client && inTransaction) {
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        console.error("No se pudo revertir la solicitud de amistad:", rollbackError);
      }
    }
    console.error("No se pudo enviar la solicitud de amistad:", error);
    return res.status(500).json({ error: "No se pudo enviar la solicitud de amistad." });
  } finally {
    if (client) client.release();
  }
});

app.patch("/api/profiles/:author/friend-request", requireAuth, async (req, res) => {
  if (!pool) return res.status(503).json({ error: "Configura PostgreSQL para gestionar amistades." });
  let client = null;
  let inTransaction = false;
  try {
    client = await pool.connect();
    const targetResult = await client.query(
      "SELECT id FROM users WHERE lower(display_name) = lower($1)",
      [req.params.author]
    );
    const target = targetResult.rows[0];
    if (!target) return res.status(404).json({ error: "No encontramos esa cuenta." });
    if (target.id === req.user.id) {
      return res.status(400).json({ error: "No puedes aceptar una solicitud propia." });
    }
    const [lowId, highId] = [req.user.id, target.id].sort();

    await client.query("BEGIN");
    inTransaction = true;
    const blocked = await client.query(
      `SELECT 1 FROM user_blocks
       WHERE (blocker_id = $1 AND blocked_id = $2)
          OR (blocker_id = $2 AND blocked_id = $1)`,
      [req.user.id, target.id]
    );
    if (blocked.rowCount > 0) {
      await client.query("ROLLBACK");
      inTransaction = false;
      return res.status(403).json({ error: "No puedes aceptar una solicitud de esa cuenta." });
    }
    const accepted = await client.query(
      `UPDATE user_friendships
       SET status = 'accepted', updated_at = now()
       WHERE user_low_id = $1 AND user_high_id = $2
         AND status = 'pending' AND requested_by = $3
       RETURNING user_low_id`,
      [lowId, highId, target.id]
    );
    if (accepted.rowCount === 0) {
      await client.query("ROLLBACK");
      inTransaction = false;
      return res.status(409).json({ error: "No hay una solicitud pendiente de esa persona." });
    }
    await addNotification(target.id, req.user.id, "friend_accepted", {}, client);
    await client.query("COMMIT");
    inTransaction = false;
    void sendPushNotification(target.id, "friend_accepted", req.user.displayName);
    return res.json({ friendshipStatus: "friends" });
  } catch (error) {
    if (client && inTransaction) {
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        console.error("No se pudo revertir la aceptación de amistad:", rollbackError);
      }
    }
    console.error("No se pudo aceptar la solicitud de amistad:", error);
    return res.status(500).json({ error: "No se pudo aceptar la solicitud de amistad." });
  } finally {
    if (client) client.release();
  }
});

app.delete("/api/profiles/:author/friend-request", requireAuth, async (req, res) => {
  if (!pool) return res.status(503).json({ error: "Configura PostgreSQL para gestionar amistades." });
  try {
    const target = await pool.query(
      "SELECT id FROM users WHERE lower(display_name) = lower($1)",
      [req.params.author]
    );
    if (target.rowCount === 0) return res.status(404).json({ error: "No encontramos esa cuenta." });
    const [lowId, highId] = [req.user.id, target.rows[0].id].sort();
    const removed = await pool.query(
      `DELETE FROM user_friendships
       WHERE user_low_id = $1 AND user_high_id = $2 AND status = 'pending'
       RETURNING requested_by`,
      [lowId, highId]
    );
    if (removed.rowCount === 0) {
      return res.status(409).json({ error: "No hay una solicitud pendiente para cancelar o rechazar." });
    }
    return res.json({ friendshipStatus: "none" });
  } catch (error) {
    console.error("No se pudo retirar la solicitud de amistad:", error);
    return res.status(500).json({ error: "No se pudo retirar la solicitud de amistad." });
  }
});

app.delete("/api/profiles/:author/friendship", requireAuth, async (req, res) => {
  if (!pool) return res.status(503).json({ error: "Configura PostgreSQL para gestionar amistades." });
  try {
    const target = await pool.query(
      "SELECT id FROM users WHERE lower(display_name) = lower($1)",
      [req.params.author]
    );
    if (target.rowCount === 0) return res.status(404).json({ error: "No encontramos esa cuenta." });
    const [lowId, highId] = [req.user.id, target.rows[0].id].sort();
    const removed = await pool.query(
      `DELETE FROM user_friendships
       WHERE user_low_id = $1 AND user_high_id = $2 AND status = 'accepted'`,
      [lowId, highId]
    );
    if (removed.rowCount === 0) return res.status(409).json({ error: "Ya no son amigos." });
    return res.json({ friendshipStatus: "none" });
  } catch (error) {
    console.error("No se pudo eliminar la amistad:", error);
    return res.status(500).json({ error: "No se pudo eliminar la amistad." });
  }
});

// Crear círculo
app.post("/api/circles", requireAuth, async (req, res) => {
  const body = req.body && typeof req.body === "object" ? req.body : {};
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const description = typeof body.description === "string" && body.description.trim()
    ? body.description.trim()
    : "Espacio comunitario";
  if (!name) {
    return res.status(400).json({ error: "El nombre del círculo es obligatorio." });
  }

  const newCircle = {
    id: `c${crypto.randomUUID()}`,
    name,
    description,
  };

  let client = null;
  let inTransaction = false;
  try {
    if (pool) {
      client = await pool.connect();
      await client.query("BEGIN");
      inTransaction = true;
    }

    state.circles.push(newCircle);
    await persistState(state, client || pool);
    if (client) {
      await client.query(
        "INSERT INTO circle_memberships (user_id, circle_id) VALUES ($1, $2) ON CONFLICT DO NOTHING",
        [req.user.id, newCircle.id]
      );
      await client.query("COMMIT");
      inTransaction = false;
    }
  } catch (error) {
    state.circles = state.circles.filter((circle) => circle.id !== newCircle.id);
    if (client && inTransaction) {
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        console.error("No se pudo revertir la creación del círculo:", rollbackError);
      }
    }
    console.error("No se pudo guardar el círculo:", error);
    return res.status(500).json({ error: "No se pudo guardar el círculo." });
  } finally {
    if (client) client.release();
  }
  return res.status(201).json(newCircle);
});

app.post("/api/circles/:id/membership", requireAuth, async (req, res) => {
  if (!pool) return res.status(503).json({ error: "Configura DATABASE_URL para guardar tus círculos." });
  if (!state.circles.some((circle) => circle.id === req.params.id)) {
    return res.status(404).json({ error: "Círculo no encontrado." });
  }
  try {
    await pool.query(
      "INSERT INTO circle_memberships (user_id, circle_id) VALUES ($1, $2) ON CONFLICT DO NOTHING",
      [req.user.id, req.params.id]
    );
    return res.json({ joined: true });
  } catch (error) {
    console.error("No se pudo unir al círculo:", error);
    return res.status(500).json({ error: "No se pudo unir al círculo." });
  }
});

app.delete("/api/circles/:id/membership", requireAuth, async (req, res) => {
  if (!pool) return res.status(503).json({ error: "Configura DATABASE_URL para guardar tus círculos." });
  try {
    await pool.query(
      "DELETE FROM circle_memberships WHERE user_id = $1 AND circle_id = $2",
      [req.user.id, req.params.id]
    );
    return res.json({ joined: false });
  } catch (error) {
    console.error("No se pudo salir del círculo:", error);
    return res.status(500).json({ error: "No se pudo salir del círculo." });
  }
});

// Obtener hilos (soporta ?feed=circle&circleId=c1 o ?feed=explore)
app.get("/api/threads", async (req, res) => {
  const feed = req.query.feed === "explore" ? "explore" : "circle";
  const circleId = req.query.circleId;

  let filtered =
    feed === "explore"
      ? state.threads
      : circleId
        ? state.threads.filter((t) => t.circleId === circleId)
        : state.threads;

  if (pool && req.user) {
    try {
      const blockedUsers = await pool.query(
        `SELECT DISTINCT users.display_name
         FROM user_blocks
         JOIN users
           ON users.id = CASE
             WHEN user_blocks.blocker_id = $1 THEN user_blocks.blocked_id
             ELSE user_blocks.blocker_id
           END
         WHERE user_blocks.blocker_id = $1 OR user_blocks.blocked_id = $1`,
        [req.user.id]
      );
      const blockedNames = new Set(blockedUsers.rows.map((row) => row.display_name));
      filtered = filtered
        .filter((thread) => !blockedNames.has(thread.author))
        .map((thread) => ({
          ...thread,
          posts: (thread.posts || []).filter((post) => !blockedNames.has(post.author)),
        }));
      const threadIds = filtered.map((thread) => thread.id);
      const likes = threadIds.length > 0
        ? await pool.query(
          "SELECT thread_id FROM thread_likes WHERE user_id = $1 AND thread_id = ANY($2::text[])",
          [req.user.id, threadIds]
        )
        : { rows: [] };
      const likedThreadIds = new Set(likes.rows.map((row) => row.thread_id));
      filtered = filtered.map((thread) => ({
        ...thread,
        likedByMe: likedThreadIds.has(thread.id),
      }));
    } catch (error) {
      console.error("No se pudieron aplicar los bloqueos al feed:", error);
      return res.status(500).json({ error: "No se pudo cargar el feed." });
    }
  }

  return res.json(filtered);
});

app.get("/api/stories", async (req, res) => {
  const now = Date.now();
  let activeStories = (Array.isArray(state.stories) ? state.stories : [])
    .filter((story) => story && Number.isFinite(Date.parse(story.expiresAt)) &&
      Date.parse(story.expiresAt) > now);
  let blockedNames = new Set();

  if (pool && req.user) {
    try {
      const blockedUsers = await pool.query(
        `SELECT DISTINCT users.display_name
         FROM user_blocks
         JOIN users
           ON users.id = CASE
             WHEN user_blocks.blocker_id = $1 THEN user_blocks.blocked_id
             ELSE user_blocks.blocker_id
           END
         WHERE user_blocks.blocker_id = $1 OR user_blocks.blocked_id = $1`,
        [req.user.id]
      );
      blockedNames = new Set(blockedUsers.rows.map((row) => row.display_name));
    } catch (error) {
      console.error("No se pudieron aplicar los bloqueos a los estados:", error);
      return res.status(500).json({ error: "No se pudieron cargar los estados." });
    }
  }

  const viewerId = pool && req.user ? req.user.id : "demo";
  const stories = activeStories
    .filter((story) => !blockedNames.has(story.author))
    .sort((left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt))
    .map((story) => {
      const { seenBy = [], ...publicStory } = story;
      const profile = (state.profiles || []).find((item) => item.author === story.author);
      return {
        ...publicStory,
        authorAvatarUrl: story.authorAvatarUrl || profile?.avatarUrl || "",
        isOwn: pool
          ? Boolean(req.user && story.authorUserId === req.user.id)
          : story.author === "Tú",
        seen: Array.isArray(seenBy) && seenBy.includes(viewerId),
      };
    });

  return res.json(stories);
});

app.post("/api/stories", requireAuth, receiveMedia, async (req, res) => {
  const files = req.files || [];
  const body = typeof req.body?.body === "string" ? req.body.body.trim() : "";

  if (body.length > 500) {
    await removeTemporaryFiles(files);
    return res.status(400).json({ error: "El texto del estado no puede superar 500 caracteres." });
  }
  if (files.length > 1) {
    await removeTemporaryFiles(files);
    return res.status(400).json({ error: "Un estado puede incluir un solo archivo." });
  }
  if (!body && files.length === 0) {
    await removeTemporaryFiles(files);
    return res.status(400).json({ error: "Escribe un mensaje o añade una foto o video." });
  }

  let mediaItems;
  try {
    mediaItems = await storeMediaFiles(files);
  } catch (error) {
    console.error("Error guardando el medio del estado:", error);
    return res.status(error.statusCode || 502).json({ error: getMediaUploadErrorMessage(error) });
  } finally {
    await removeTemporaryFiles(files);
  }

  const createdAt = new Date();
  const author = pool
    ? req.user.displayName
    : typeof req.body?.author === "string" && req.body.author.trim()
      ? req.body.author.trim()
      : "Tú";
  const profile = (state.profiles || []).find((item) => item.author === author);
  const story = {
    id: crypto.randomUUID(),
    author,
    authorUserId: pool ? req.user.id : null,
    authorAvatarUrl: pool ? req.user.avatarUrl || "" : profile?.avatarUrl || "",
    body,
    mediaItems,
    createdAt: createdAt.toISOString(),
    expiresAt: new Date(createdAt.getTime() + 24 * 60 * 60 * 1000).toISOString(),
    seenBy: [],
  };

  state.stories = (Array.isArray(state.stories) ? state.stories : [])
    .filter((item) => item && Number.isFinite(Date.parse(item.expiresAt)) &&
      Date.parse(item.expiresAt) > createdAt.getTime());
  state.stories.unshift(story);
  try {
    await persistState(state);
  } catch (error) {
    state.stories = state.stories.filter((item) => item !== story);
    console.error("No se pudo guardar el estado:", error);
    return res.status(500).json({ error: "No se pudo guardar el estado." });
  }

  return res.status(201).json({ ...story, isOwn: true, seen: false });
});

app.post("/api/stories/:id/views", requireAuth, async (req, res) => {
  const story = (Array.isArray(state.stories) ? state.stories : [])
    .find((item) => item.id === req.params.id &&
      Number.isFinite(Date.parse(item.expiresAt)) &&
      Date.parse(item.expiresAt) > Date.now());
  if (!story) return res.status(404).json({ error: "El estado ya no está disponible." });

  const isOwn = pool && req.user
    ? story.authorUserId === req.user.id
    : story.author === "Tú";
  if (isOwn) return res.json({ seen: false });

  const viewerId = pool && req.user ? req.user.id : "demo";
  const previousSeenBy = Array.isArray(story.seenBy) ? story.seenBy : [];
  if (!previousSeenBy.includes(viewerId)) {
    story.seenBy = [...previousSeenBy, viewerId];
    try {
      await persistState(state);
    } catch (error) {
      story.seenBy = previousSeenBy;
      console.error("No se pudo registrar la visualización del estado:", error);
      return res.status(500).json({ error: "No se pudo registrar la visualización." });
    }
  }

  return res.json({ seen: true });
});

// Crear nuevo hilo
app.post("/api/threads", requireAuth, receiveMedia, async (req, res) => {
  const files = req.files || [];
  const { circleId, author, title, format, body, mediaLabel } = req.body || {};
  const validFormats = ["clip", "gallery", "long_video"];
  const cleanTitle = typeof title === "string" ? title.trim() : "";
  const cleanBody = typeof body === "string" ? body.trim() : "";
  const cleanMediaLabel = typeof mediaLabel === "string" ? mediaLabel.trim() : "";

  if (!circleId || !cleanTitle || (!cleanBody && files.length === 0)) {
    await removeTemporaryFiles(files);
    return res.status(400).json({ error: "circleId, título y texto o archivo adjunto son obligatorios." });
  }

  const circleExists = state.circles.some((c) => c.id === circleId);
  if (!circleExists) {
    await removeTemporaryFiles(files);
    return res.status(404).json({ error: "El círculo indicado no existe." });
  }

  const chosenFormat = validFormats.includes(format) ? format : "clip";
  if (files.some((file) => chosenFormat !== "gallery" && !file.mimetype.startsWith("video/"))) {
    await removeTemporaryFiles(files);
    return res.status(400).json({ error: "Este formato requiere archivos de video. Usa Galería para adjuntar imágenes." });
  }
  let mediaItems;

  try {
    mediaItems = await storeMediaFiles(files);
  } catch (error) {
    console.error("Error guardando medios:", error);
    return res.status(error.statusCode || 502).json({ error: getMediaUploadErrorMessage(error) });
  } finally {
    await removeTemporaryFiles(files);
  }

  const newThread = {
    id: crypto.randomUUID(),
    circleId,
    author: pool ? req.user.displayName : typeof author === "string" && author.trim() ? author.trim() : "Tú",
    title: cleanTitle,
    format: chosenFormat,
    body: cleanBody,
    mediaLabel: cleanMediaLabel || (mediaItems.length ? "" : `${chosenFormat} • Contenido adjunto`),
    mediaItems,
    createdAt: new Date().toISOString(),
    reactions: { insight: 1, bookmark: 0 },
    posts: [],
  };

  state.threads.unshift(newThread);
  try {
    await persistState(state);
  } catch (error) {
    state.threads = state.threads.filter((thread) => thread !== newThread);
    console.error("No se pudo guardar el hilo:", error);
    return res.status(500).json({ error: "No se pudo guardar el hilo." });
  }
  return res.status(201).json(newThread);
});

// Añadir aporte / respuesta a un hilo
app.post("/api/threads/:id/posts", requireAuth, receiveMedia, async (req, res) => {
  const files = req.files || [];
  const thread = state.threads.find((t) => t.id === req.params.id);
  if (!thread) {
    await removeTemporaryFiles(files);
    return res.status(404).json({ error: "Hilo no encontrado." });
  }

  const { author, format, body } = req.body || {};
  const validFormats = ["clip", "gallery", "long_video"];
  const chosenFormat = validFormats.includes(format) ? format : "clip";
  const cleanBody = typeof body === "string" ? body.trim() : "";

  if (!cleanBody && files.length === 0) {
    await removeTemporaryFiles(files);
    return res.status(400).json({ error: "Escribe un aporte o adjunta un archivo." });
  }

  if (files.some((file) => chosenFormat !== "gallery" && !file.mimetype.startsWith("video/"))) {
    await removeTemporaryFiles(files);
    return res.status(400).json({ error: "Este formato requiere archivos de video. Usa Galería para adjuntar imágenes." });
  }

  let mediaItems;
  try {
    mediaItems = await storeMediaFiles(files);
  } catch (error) {
    console.error("Error guardando medios de la respuesta:", error);
    return res.status(error.statusCode || 502).json({ error: getMediaUploadErrorMessage(error) });
  } finally {
    await removeTemporaryFiles(files);
  }

  const newPost = {
    id: crypto.randomUUID(),
    author: pool ? req.user.displayName : typeof author === "string" && author.trim() ? author.trim() : "Tú",
    format: chosenFormat,
    body: cleanBody,
    mediaItems,
    createdAt: new Date().toISOString(),
  };

  thread.posts.push(newPost);
  let client = null;
  let inTransaction = false;
  let notificationRecipientId = null;
  try {
    if (pool) {
      const threadAuthor = await pool.query(
        "SELECT id FROM users WHERE lower(display_name) = lower($1)",
        [thread.author]
      );
      client = await pool.connect();
      await client.query("BEGIN");
      inTransaction = true;
      await persistState(state, client);
      if (threadAuthor.rowCount > 0 && threadAuthor.rows[0].id !== req.user.id) {
        notificationRecipientId = threadAuthor.rows[0].id;
        await addNotification(
          notificationRecipientId,
          req.user.id,
          "reply",
          { threadId: thread.id },
          client
        );
      }
      await client.query("COMMIT");
      inTransaction = false;
    } else {
      await persistState(state);
    }
    if (notificationRecipientId) {
      void sendPushNotification(notificationRecipientId, "reply", req.user.displayName, {
        threadId: thread.id,
      });
    }
  } catch (error) {
    if (inTransaction) {
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        console.error("No se pudo revertir la respuesta:", rollbackError);
      }
    }
    const failedPostIndex = thread.posts.indexOf(newPost);
    if (failedPostIndex >= 0) thread.posts.splice(failedPostIndex, 1);
    console.error("No se pudo guardar la respuesta:", error);
    return res.status(500).json({ error: "No se pudo guardar la respuesta." });
  } finally {
    if (client) client.release();
  }
  return res.status(201).json(newPost);
});

// Registrar o retirar me gusta; bookmark se conserva por compatibilidad.
app.post("/api/threads/:id/reactions", requireAuth, async (req, res) => {
  const thread = state.threads.find((t) => t.id === req.params.id);
  if (!thread) {
    return res.status(404).json({ error: "Hilo no encontrado." });
  }

  const { type } = req.body || {};
  if (type !== "insight" && type !== "bookmark") {
    return res
      .status(400)
      .json({ error: "Tipo de reacción no válido (usa 'insight' o 'bookmark')." });
  }

  const previousCount = thread.reactions[type];
  if (type === "insight" && pool && req.user) {
    let client = null;
    let liked = false;
    let notificationRecipientId = null;
    try {
      client = await pool.connect();
      await client.query("BEGIN");
      const added = await client.query(
        `INSERT INTO thread_likes (user_id, thread_id)
         VALUES ($1, $2)
         ON CONFLICT DO NOTHING
         RETURNING thread_id`,
        [req.user.id, thread.id]
      );
      if (added.rowCount > 0) {
        thread.reactions[type] += 1;
        liked = true;
        const owner = await client.query(
          "SELECT id FROM users WHERE lower(display_name) = lower($1)",
          [thread.author]
        );
        if (owner.rowCount > 0 && owner.rows[0].id !== req.user.id) {
          notificationRecipientId = owner.rows[0].id;
          await addNotification(
            notificationRecipientId,
            req.user.id,
            "like",
            { threadId: thread.id },
            client
          );
        }
      } else {
        const removed = await client.query(
          "DELETE FROM thread_likes WHERE user_id = $1 AND thread_id = $2 RETURNING thread_id",
          [req.user.id, thread.id]
        );
        if (removed.rowCount > 0) thread.reactions[type] = Math.max(0, thread.reactions[type] - 1);
      }
      await persistState(state, client);
      await client.query("COMMIT");
      if (notificationRecipientId) {
        void sendPushNotification(notificationRecipientId, "like", req.user.displayName, { threadId: thread.id });
      }
      return res.json({ ...thread.reactions, liked });
    } catch (error) {
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        console.error("No se pudo revertir el me gusta:", rollbackError);
      }
      thread.reactions[type] = previousCount;
      console.error("No se pudo registrar el me gusta:", error);
      return res.status(500).json({ error: "No se pudo registrar el me gusta." });
    } finally {
      if (client) client.release();
    }
  }

  thread.reactions[type] += 1;
  try {
    await persistState(state);
  } catch (error) {
    thread.reactions[type] = previousCount;
    console.error("No se pudo guardar la reacción:", error);
    return res.status(500).json({ error: "No se pudo guardar la reacción." });
  }
  return res.json(thread.reactions);
});

app.get("/api/notifications", requireAuth, async (req, res) => {
  if (!pool) return res.json({ items: [], unreadCount: 0 });
  try {
    const result = await pool.query(
      `SELECT notifications.id, notifications.kind, notifications.payload,
              notifications.created_at, notifications.read_at,
              COALESCE(users.display_name, 'Alguien') AS actor_name,
              users.avatar_url AS actor_avatar_url,
              messages.body AS message_body
       FROM notifications
       LEFT JOIN users ON users.id = notifications.actor_id
       LEFT JOIN messages ON messages.id::text = notifications.payload->>'messageId'
       WHERE notifications.user_id = $1
       ORDER BY notifications.created_at DESC
       LIMIT 50`,
      [req.user.id]
    );
    const unread = await pool.query(
      "SELECT count(*) FROM notifications WHERE user_id = $1 AND read_at IS NULL",
      [req.user.id]
    );
    return res.json({
      items: result.rows.map((row) => ({
        id: row.id,
        kind: row.kind,
        payload: row.payload,
        actorName: row.actor_name,
        actorAvatarUrl: row.actor_avatar_url || "",
        preview: row.message_body || "",
        createdAt: row.created_at,
        readAt: row.read_at,
      })),
      unreadCount: Number(unread.rows[0].count),
    });
  } catch (error) {
    console.error("No se pudieron cargar las notificaciones:", error);
    return res.status(500).json({ error: "No se pudieron cargar las notificaciones." });
  }
});

app.patch("/api/notifications/read", requireAuth, async (req, res) => {
  if (!pool) return res.json({ updated: 0 });
  const conversationId = typeof req.body.conversationId === "string"
    ? req.body.conversationId
    : "";
  const notificationId = typeof req.body.notificationId === "string"
    ? req.body.notificationId
    : "";
  if (conversationId &&
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(conversationId)) {
    return res.status(400).json({ error: "La conversación no es válida." });
  }
  if (notificationId &&
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(notificationId)) {
    return res.status(400).json({ error: "La notificación no es válida." });
  }
  if (conversationId && notificationId) {
    return res.status(400).json({ error: "Selecciona una notificación o una conversación." });
  }
  try {
    const result = notificationId
      ? await pool.query(
        `UPDATE notifications SET read_at = now()
         WHERE user_id = $1 AND id = $2 AND read_at IS NULL`,
        [req.user.id, notificationId]
      )
      : conversationId
        ? await pool.query(
          `UPDATE notifications SET read_at = now()
           WHERE user_id = $1 AND read_at IS NULL
             AND payload->>'conversationId' = $2`,
          [req.user.id, conversationId]
        )
        : await pool.query(
          "UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL",
          [req.user.id]
        );
    return res.json({ updated: result.rowCount });
  } catch (error) {
    console.error("No se pudieron marcar las notificaciones:", error);
    return res.status(500).json({ error: "No se pudieron marcar las notificaciones." });
  }
});

async function canReceiveMessageFrom(database, recipientId, senderId) {
  const result = await database.query(
    `SELECT COALESCE(user_messaging_preferences.allow_from, 'everyone') AS allow_from
     FROM users
     LEFT JOIN user_messaging_preferences
       ON user_messaging_preferences.user_id = users.id
     WHERE users.id = $1`,
    [recipientId]
  );
  const allowFrom = result.rows[0]?.allow_from || "everyone";
  if (allowFrom === "everyone") return true;
  if (allowFrom === "followed") {
    const followed = await database.query(
      "SELECT 1 FROM user_follows WHERE follower_id = $1 AND followed_id = $2",
      [recipientId, senderId]
    );
    return followed.rowCount > 0;
  }
  const friends = await database.query(
    `SELECT 1 FROM user_friendships
     WHERE user_low_id = LEAST($1::uuid, $2::uuid)
       AND user_high_id = GREATEST($1::uuid, $2::uuid)`,
    [recipientId, senderId]
  );
  return friends.rowCount > 0;
}

async function hasBlockedConversationParticipant(database, conversationId, userId) {
  const result = await database.query(
    `SELECT 1 FROM user_blocks
     JOIN conversation_members peer ON peer.conversation_id = $1 AND peer.user_id <> $2
     WHERE (user_blocks.blocker_id = $2 AND user_blocks.blocked_id = peer.user_id)
        OR (user_blocks.blocker_id = peer.user_id AND user_blocks.blocked_id = $2)
     LIMIT 1`,
    [conversationId, userId]
  );
  return result.rowCount > 0;
}

app.get("/api/conversations", requireAuth, async (req, res) => {
  if (!pool) return res.json([]);
  try {
    const result = await pool.query(
      `SELECT conversations.id,
              conversations.title,
              conversations.is_group,
              mine.restricted_at,
              mine.is_muted,
              members.items AS members,
              other_user.id AS other_user_id,
              other_user.display_name AS other_user_name,
              latest.body AS latest_body,
              latest.created_at AS latest_created_at,
              (SELECT count(*) FROM messages unread
               WHERE unread.conversation_id = conversations.id
                 AND unread.sender_id <> $1
                 AND NOT EXISTS (
                   SELECT 1 FROM message_reads
                   WHERE message_reads.message_id = unread.id
                     AND message_reads.user_id = $1
                 )) AS unread_count
       FROM conversations
       JOIN conversation_members mine
         ON mine.conversation_id = conversations.id AND mine.user_id = $1
       LEFT JOIN LATERAL (
         SELECT users.id, users.display_name
         FROM conversation_members peers
         JOIN users ON users.id = peers.user_id
         WHERE peers.conversation_id = conversations.id AND peers.user_id <> $1
         ORDER BY users.display_name
         LIMIT 1
       ) other_user ON true
       JOIN LATERAL (
         SELECT json_agg(json_build_object(
           'id', users.id,
           'displayName', users.display_name
         ) ORDER BY users.display_name) AS items
         FROM conversation_members peers
         JOIN users ON users.id = peers.user_id
         WHERE peers.conversation_id = conversations.id
       ) members ON true
       LEFT JOIN LATERAL (
         SELECT body, created_at FROM messages
         WHERE conversation_id = conversations.id
         ORDER BY created_at DESC LIMIT 1
       ) latest ON true
       WHERE mine.hidden_at IS NULL
         AND NOT EXISTS (
         SELECT 1
         FROM conversation_members peers
         JOIN user_blocks ON
           (user_blocks.blocker_id = $1 AND user_blocks.blocked_id = peers.user_id)
           OR (user_blocks.blocker_id = peers.user_id AND user_blocks.blocked_id = $1)
         WHERE peers.conversation_id = conversations.id
           AND peers.user_id <> $1
       )
       ORDER BY COALESCE(latest.created_at, conversations.created_at) DESC`,
      [req.user.id]
    );
    return res.json(result.rows.map((row) => ({
      id: row.id,
      otherUserId: row.other_user_id,
      otherUserName: row.other_user_name,
      isGroup: row.is_group,
      title: row.title || "",
      members: row.members || [],
      restricted: Boolean(row.restricted_at),
      muted: row.is_muted,
      latestBody: row.latest_body || "",
      updatedAt: row.latest_created_at || null,
      unreadCount: Number(row.unread_count),
    })));
  } catch (error) {
    console.error("No se pudieron cargar las conversaciones:", error);
    return res.status(500).json({ error: "No se pudieron cargar las conversaciones." });
  }
});

app.post("/api/conversations", requireAuth, async (req, res) => {
  if (!pool) return res.status(503).json({ error: "Configura PostgreSQL para iniciar conversaciones." });
  const recipientName = typeof req.body.recipientName === "string"
    ? req.body.recipientName.trim()
    : "";
  if (!recipientName || recipientName.length > 40) {
    return res.status(400).json({ error: "Indica el nombre de la cuenta destinataria." });
  }

  let client = null;
  let inTransaction = false;
  try {
    client = await pool.connect();
    const targetResult = await client.query(
      "SELECT id, display_name FROM users WHERE lower(display_name) = lower($1)",
      [recipientName]
    );
    const target = targetResult.rows[0];
    if (!target) return res.status(404).json({ error: "Esa cuenta no existe." });
    if (target.id === req.user.id) {
      return res.status(400).json({ error: "No puedes iniciar una conversación contigo." });
    }

    const blocked = await client.query(
      `SELECT 1 FROM user_blocks
       WHERE (blocker_id = $1 AND blocked_id = $2)
          OR (blocker_id = $2 AND blocked_id = $1)`,
      [req.user.id, target.id]
    );
    if (blocked.rowCount > 0) {
      return res.status(403).json({ error: "No se puede iniciar esta conversación." });
    }
    if (!await canReceiveMessageFrom(client, target.id, req.user.id)) {
      return res.status(403).json({ error: "Esta cuenta solo acepta mensajes de sus contactos." });
    }

    const existing = await client.query(
      `SELECT conversations.id
       FROM conversations
       JOIN conversation_members mine
         ON mine.conversation_id = conversations.id AND mine.user_id = $1
       JOIN conversation_members theirs
         ON theirs.conversation_id = conversations.id AND theirs.user_id = $2
       WHERE (SELECT count(*) FROM conversation_members members
              WHERE members.conversation_id = conversations.id) = 2
       LIMIT 1`,
      [req.user.id, target.id]
    );
    if (existing.rowCount > 0) {
      await client.query(
        "UPDATE conversation_members SET hidden_at = NULL WHERE conversation_id = $1 AND user_id = $2",
        [existing.rows[0].id, req.user.id]
      );
      return res.json({ id: existing.rows[0].id, otherUserName: target.display_name });
    }

    const conversationId = crypto.randomUUID();
    await client.query("BEGIN");
    inTransaction = true;
    await client.query("INSERT INTO conversations (id) VALUES ($1)", [conversationId]);
    await client.query(
      "INSERT INTO conversation_members (conversation_id, user_id) VALUES ($1, $2), ($1, $3)",
      [conversationId, req.user.id, target.id]
    );
    await client.query("COMMIT");
    inTransaction = false;
    return res.status(201).json({ id: conversationId, otherUserName: target.display_name });
  } catch (error) {
    if (client && inTransaction) {
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        console.error("No se pudo revertir la conversación:", rollbackError);
      }
    }
    console.error("No se pudo iniciar la conversación:", error);
    return res.status(500).json({ error: "No se pudo iniciar la conversación." });
  } finally {
    if (client) client.release();
  }
});

app.post("/api/conversations/groups", requireAuth, async (req, res) => {
  if (!pool) return res.status(503).json({ error: "Configura PostgreSQL para crear grupos." });
  const title = typeof req.body.title === "string" ? req.body.title.trim() : "";
  const names = Array.isArray(req.body.memberNames)
    ? req.body.memberNames
      .filter((name) => typeof name === "string")
      .map((name) => name.trim().toLocaleLowerCase())
      .filter(Boolean)
    : [];
  const uniqueNames = [...new Set(names)];
  if (!title || title.length > 60 || uniqueNames.length < 2 || uniqueNames.length > 30) {
    return res.status(400).json({ error: "Indica un nombre y entre 2 y 30 integrantes para el grupo." });
  }

  let client = null;
  let inTransaction = false;
  try {
    client = await pool.connect();
    const targets = await client.query(
      "SELECT id, display_name FROM users WHERE lower(display_name) = ANY($1::text[])",
      [uniqueNames]
    );
    if (targets.rowCount !== uniqueNames.length) {
      return res.status(404).json({ error: "No encontramos una o más cuentas del grupo." });
    }

    const targetIds = targets.rows.map((target) => target.id);
    if (targetIds.includes(req.user.id)) {
      return res.status(400).json({ error: "No incluyas tu propia cuenta; te añadiremos automáticamente." });
    }
    const blocked = await client.query(
      `SELECT 1 FROM user_blocks
       WHERE (blocker_id = $1 AND blocked_id = ANY($2::uuid[]))
          OR (blocked_id = $1 AND blocker_id = ANY($2::uuid[]))
       LIMIT 1`,
      [req.user.id, targetIds]
    );
    if (blocked.rowCount > 0) {
      return res.status(403).json({ error: "No se puede crear un grupo con una cuenta bloqueada." });
    }
    for (const targetId of targetIds) {
      if (!await canReceiveMessageFrom(client, targetId, req.user.id)) {
        return res.status(403).json({ error: "Una o más cuentas solo aceptan mensajes de sus contactos." });
      }
    }

    const conversationId = crypto.randomUUID();
    await client.query("BEGIN");
    inTransaction = true;
    await client.query(
      "INSERT INTO conversations (id, title, is_group) VALUES ($1, $2, true)",
      [conversationId, title]
    );
    await client.query(
      `INSERT INTO conversation_members (conversation_id, user_id)
       SELECT $1, member_id FROM unnest($2::uuid[]) AS member_id
       UNION ALL SELECT $1, $3`,
      [conversationId, targetIds, req.user.id]
    );
    await client.query("COMMIT");
    inTransaction = false;
    return res.status(201).json({
      id: conversationId,
      title,
      isGroup: true,
      members: [...targets.rows, { id: req.user.id, display_name: req.user.displayName }]
        .map((member) => ({ id: member.id, displayName: member.display_name })),
    });
  } catch (error) {
    if (client && inTransaction) {
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        console.error("No se pudo revertir la creación del grupo:", rollbackError);
      }
    }
    console.error("No se pudo crear el grupo:", error);
    return res.status(500).json({ error: "No se pudo crear el grupo." });
  } finally {
    if (client) client.release();
  }
});

app.delete("/api/conversations/:conversationId", requireAuth, async (req, res) => {
  if (!pool) return res.status(503).json({ error: "Configura PostgreSQL para eliminar chats." });
  try {
    const result = await pool.query(
      `UPDATE conversation_members
       SET hidden_at = now()
       WHERE conversation_id = $1 AND user_id = $2`,
      [req.params.conversationId, req.user.id]
    );
    if (result.rowCount === 0) return res.status(404).json({ error: "Conversación no encontrada." });
    return res.json({ hidden: true });
  } catch (error) {
    console.error("No se pudo ocultar la conversación:", error);
    return res.status(500).json({ error: "No se pudo eliminar el chat de tu bandeja." });
  }
});

app.patch("/api/conversations/:conversationId/settings", requireAuth, async (req, res) => {
  if (!pool) return res.status(503).json({ error: "Configura PostgreSQL para editar el chat." });
  const restricted = typeof req.body.restricted === "boolean" ? req.body.restricted : null;
  const muted = typeof req.body.muted === "boolean" ? req.body.muted : null;
  if (restricted === null && muted === null) {
    return res.status(400).json({ error: "No se indicaron ajustes válidos." });
  }
  try {
    const result = await pool.query(
      `UPDATE conversation_members
       SET restricted_at = CASE
             WHEN $3::boolean IS NULL THEN restricted_at
             WHEN $3 THEN COALESCE(restricted_at, now())
             ELSE NULL
           END,
           is_muted = COALESCE($4::boolean, is_muted)
       WHERE conversation_id = $1 AND user_id = $2
       RETURNING restricted_at, is_muted`,
      [req.params.conversationId, req.user.id, restricted, muted]
    );
    if (result.rowCount === 0) return res.status(404).json({ error: "Conversación no encontrada." });
    return res.json({
      restricted: Boolean(result.rows[0].restricted_at),
      muted: result.rows[0].is_muted,
    });
  } catch (error) {
    console.error("No se pudieron guardar los ajustes del chat:", error);
    return res.status(500).json({ error: "No se pudieron guardar los ajustes del chat." });
  }
});

app.get("/api/messaging/preferences", requireAuth, async (req, res) => {
  if (!pool) return res.json({ allowFrom: "everyone", notificationsEnabled: true, soundEnabled: true });
  try {
    const result = await pool.query(
      `SELECT allow_from, notifications_enabled, sound_enabled
       FROM user_messaging_preferences WHERE user_id = $1`,
      [req.user.id]
    );
    const preferences = result.rows[0];
    return res.json({
      allowFrom: preferences?.allow_from || "everyone",
      notificationsEnabled: preferences?.notifications_enabled ?? true,
      soundEnabled: preferences?.sound_enabled ?? true,
    });
  } catch (error) {
    console.error("No se pudieron cargar las preferencias de mensajes:", error);
    return res.status(500).json({ error: "No se pudieron cargar las preferencias de mensajes." });
  }
});

app.put("/api/messaging/preferences", requireAuth, async (req, res) => {
  if (!pool) return res.status(503).json({ error: "Configura PostgreSQL para guardar preferencias." });
  const { allowFrom, notificationsEnabled, soundEnabled } = req.body || {};
  if (!["everyone", "followed", "friends"].includes(allowFrom) ||
      typeof notificationsEnabled !== "boolean" ||
      typeof soundEnabled !== "boolean") {
    return res.status(400).json({ error: "Las preferencias de mensajes no son válidas." });
  }
  try {
    await pool.query(
      `INSERT INTO user_messaging_preferences
         (user_id, allow_from, notifications_enabled, sound_enabled, updated_at)
       VALUES ($1, $2, $3, $4, now())
       ON CONFLICT (user_id) DO UPDATE SET
         allow_from = EXCLUDED.allow_from,
         notifications_enabled = EXCLUDED.notifications_enabled,
         sound_enabled = EXCLUDED.sound_enabled,
         updated_at = now()`,
      [req.user.id, allowFrom, notificationsEnabled, soundEnabled]
    );
    return res.json({ allowFrom, notificationsEnabled, soundEnabled });
  } catch (error) {
    console.error("No se pudieron guardar las preferencias de mensajes:", error);
    return res.status(500).json({ error: "No se pudieron guardar las preferencias de mensajes." });
  }
});

app.get("/api/private-calls/availability", requireAuth, (_req, res) => {
  return res.json({ enabled: Boolean(pool && getLiveKitConfig()) });
});

app.post("/api/conversations/:conversationId/calls", requireLiveKit, async (req, res) => {
  const callType = req.body?.callType;
  if (!["audio", "video"].includes(callType)) {
    return res.status(400).json({ error: "Elige llamada de voz o videollamada." });
  }
  try {
    await pool.query(
      `UPDATE conversation_calls SET status = 'missed', ended_at = now()
       WHERE conversation_id = $1 AND status = 'ringing'
         AND created_at < now() - interval '45 seconds'`,
      [req.params.conversationId]
    );
    const members = await pool.query(
      `SELECT users.id FROM conversation_members
       JOIN users ON users.id = conversation_members.user_id
       WHERE conversation_members.conversation_id = $1`,
      [req.params.conversationId]
    );
    if (members.rowCount !== 2 || !members.rows.some((member) => member.id === req.user.id)) {
      return res.status(404).json({ error: "No se encontró una conversación privada válida." });
    }
    const blocked = await pool.query(
      `SELECT 1 FROM user_blocks
       JOIN conversation_members peer ON peer.conversation_id = $1 AND peer.user_id <> $2
       WHERE (user_blocks.blocker_id = $2 AND user_blocks.blocked_id = peer.user_id)
          OR (user_blocks.blocker_id = peer.user_id AND user_blocks.blocked_id = $2)
       LIMIT 1`,
      [req.params.conversationId, req.user.id]
    );
    if (blocked.rowCount > 0) return res.status(403).json({ error: "No se puede llamar a esta cuenta." });
    const existing = await pool.query(
      `SELECT id FROM conversation_calls
       WHERE conversation_id = $1 AND status IN ('ringing', 'active')
       ORDER BY created_at DESC LIMIT 1`,
      [req.params.conversationId]
    );
    if (existing.rowCount > 0) {
      return res.status(409).json({ error: "Ya hay una llamada activa en esta conversación." });
    }

    const id = crypto.randomUUID();
    const roomName = `nexa-call-${id}`;
    await pool.query(
      `INSERT INTO conversation_calls (id, conversation_id, initiator_id, room_name, call_type)
       VALUES ($1, $2, $3, $4, $5)`,
      [id, req.params.conversationId, req.user.id, roomName, callType]
    );
    const token = await createLiveKitToken(
      req.liveKitConfig,
      { room_name: roomName },
      req.user,
      "publisher"
    );
    const recipient = members.rows.find((member) => member.id !== req.user.id);
    if (recipient) {
      void sendPushNotification(recipient.id, "call", req.user.displayName, {
        conversationId: req.params.conversationId,
        callType,
      });
    }
    return res.status(201).json({ id, conversationId: req.params.conversationId, callType, status: "ringing", ...token });
  } catch (error) {
    if (error.code === "23505") {
      return res.status(409).json({ error: "Ya hay una llamada activa en esta conversación." });
    }
    console.error("No se pudo iniciar la llamada privada:", error);
    return res.status(500).json({ error: "No se pudo iniciar la llamada privada." });
  }
});

app.get("/api/private-calls/incoming", requireLiveKit, async (req, res) => {
  try {
    await pool.query(
      `UPDATE conversation_calls SET status = 'missed', ended_at = now()
       WHERE status = 'ringing' AND created_at < now() - interval '45 seconds'`
    );
    const result = await pool.query(
      `SELECT conversation_calls.id, conversation_calls.conversation_id,
              conversation_calls.initiator_id, conversation_calls.room_name,
              conversation_calls.call_type, conversation_calls.status,
              users.display_name AS caller_name
       FROM conversation_calls
       JOIN conversation_members ON conversation_members.conversation_id = conversation_calls.conversation_id
         AND conversation_members.user_id = $1
       JOIN users ON users.id = conversation_calls.initiator_id
       WHERE conversation_calls.status = 'ringing'
         AND conversation_calls.initiator_id <> $1
         AND conversation_calls.created_at > now() - interval '45 seconds'
         AND NOT EXISTS (
           SELECT 1 FROM user_blocks
           WHERE (user_blocks.blocker_id = $1 AND user_blocks.blocked_id = conversation_calls.initiator_id)
              OR (user_blocks.blocker_id = conversation_calls.initiator_id AND user_blocks.blocked_id = $1)
         )
       ORDER BY conversation_calls.created_at DESC
       LIMIT 5`,
      [req.user.id]
    );
    return res.json(result.rows.map((row) => ({
      id: row.id,
      conversationId: row.conversation_id,
      callType: row.call_type,
      callerName: row.caller_name,
      status: row.status,
    })));
  } catch (error) {
    console.error("No se pudieron consultar las llamadas entrantes:", error);
    return res.status(500).json({ error: "No se pudieron consultar las llamadas entrantes." });
  }
});

app.get("/api/private-calls/:callId", requireLiveKit, async (req, res) => {
  try {
    await pool.query(
      `UPDATE conversation_calls SET status = 'missed', ended_at = now()
       WHERE id = $1 AND status = 'ringing'
         AND created_at < now() - interval '45 seconds'`,
      [req.params.callId]
    );
    const result = await pool.query(
      `SELECT conversation_calls.id, conversation_calls.conversation_id,
              conversation_calls.initiator_id, conversation_calls.room_name,
              conversation_calls.call_type, conversation_calls.status,
              initiator.display_name AS initiator_name
       FROM conversation_calls
       JOIN conversation_members ON conversation_members.conversation_id = conversation_calls.conversation_id
         AND conversation_members.user_id = $2
       JOIN users initiator ON initiator.id = conversation_calls.initiator_id
       WHERE conversation_calls.id = $1
         AND NOT EXISTS (
           SELECT 1 FROM user_blocks
           JOIN conversation_members peer ON peer.conversation_id = conversation_calls.conversation_id
             AND peer.user_id <> $2
           WHERE (user_blocks.blocker_id = $2 AND user_blocks.blocked_id = peer.user_id)
              OR (user_blocks.blocker_id = peer.user_id AND user_blocks.blocked_id = $2)
         )`,
      [req.params.callId, req.user.id]
    );
    if (result.rowCount === 0) return res.status(404).json({ error: "Llamada no encontrada." });
    const call = result.rows[0];
    return res.json({
      id: call.id,
      conversationId: call.conversation_id,
      callType: call.call_type,
      status: call.status,
      initiatorId: call.initiator_id,
      initiatorName: call.initiator_name,
    });
  } catch (error) {
    console.error("No se pudo consultar la llamada:", error);
    return res.status(500).json({ error: "No se pudo consultar la llamada." });
  }
});

app.post("/api/private-calls/:callId/respond", requireLiveKit, async (req, res) => {
  const action = req.body?.action;
  if (!["accept", "decline"].includes(action)) {
    return res.status(400).json({ error: "Indica si aceptas o rechazas la llamada." });
  }
  try {
    const result = await pool.query(
      `UPDATE conversation_calls
       SET status = $3,
           answered_at = CASE WHEN $3 = 'active' THEN now() ELSE answered_at END,
           ended_at = CASE WHEN $3 = 'declined' THEN now() ELSE ended_at END
       WHERE id = $1 AND status = 'ringing' AND initiator_id <> $2
         AND created_at > now() - interval '45 seconds'
         AND NOT EXISTS (
           SELECT 1 FROM user_blocks
           JOIN conversation_members peer ON peer.conversation_id = conversation_calls.conversation_id
             AND peer.user_id <> $2
           WHERE (user_blocks.blocker_id = $2 AND user_blocks.blocked_id = peer.user_id)
              OR (user_blocks.blocker_id = peer.user_id AND user_blocks.blocked_id = $2)
         )
         AND EXISTS (
           SELECT 1 FROM conversation_members
           WHERE conversation_members.conversation_id = conversation_calls.conversation_id
             AND conversation_members.user_id = $2
         )
       RETURNING id, conversation_id, room_name, call_type, status`,
      [req.params.callId, req.user.id, action === "accept" ? "active" : "declined"]
    );
    if (result.rowCount === 0) return res.status(404).json({ error: "La llamada ya terminó o no está dirigida a ti." });
    const call = result.rows[0];
    if (action === "decline") return res.json({ id: call.id, status: call.status });
    const token = await createLiveKitToken(
      req.liveKitConfig,
      { room_name: call.room_name },
      req.user,
      "publisher"
    );
    return res.json({
      id: call.id,
      conversationId: call.conversation_id,
      callType: call.call_type,
      status: call.status,
      ...token,
    });
  } catch (error) {
    console.error("No se pudo responder la llamada:", error);
    return res.status(500).json({ error: "No se pudo responder la llamada." });
  }
});

app.patch("/api/private-calls/:callId/end", requireLiveKit, async (req, res) => {
  try {
    const result = await pool.query(
      `UPDATE conversation_calls
       SET status = 'ended', ended_at = COALESCE(ended_at, now())
       WHERE id = $1 AND status IN ('ringing', 'active')
         AND EXISTS (
           SELECT 1 FROM conversation_members
           WHERE conversation_members.conversation_id = conversation_calls.conversation_id
             AND conversation_members.user_id = $2
         )
       RETURNING id`,
      [req.params.callId, req.user.id]
    );
    if (result.rowCount === 0) return res.status(404).json({ error: "Llamada no encontrada o ya finalizada." });
    return res.json({ ended: true });
  } catch (error) {
    console.error("No se pudo finalizar la llamada:", error);
    return res.status(500).json({ error: "No se pudo finalizar la llamada." });
  }
});

app.get("/api/conversations/:conversationId/messages", requireAuth, async (req, res) => {
  if (!pool) return res.json([]);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(req.params.conversationId)) {
    return res.status(404).json({ error: "Conversación no encontrada." });
  }
  try {
    const membership = await pool.query(
      "SELECT 1 FROM conversation_members WHERE conversation_id = $1 AND user_id = $2",
      [req.params.conversationId, req.user.id]
    );
    if (membership.rowCount === 0) {
      return res.status(404).json({ error: "Conversación no encontrada." });
    }
    const blockedParticipant = await pool.query(
      `SELECT 1 FROM user_blocks
       JOIN conversation_members peer
         ON peer.conversation_id = $1 AND peer.user_id <> $2
       WHERE (user_blocks.blocker_id = $2 AND user_blocks.blocked_id = peer.user_id)
          OR (user_blocks.blocker_id = peer.user_id AND user_blocks.blocked_id = $2)`,
      [req.params.conversationId, req.user.id]
    );
    if (blockedParticipant.rowCount > 0) {
      return res.status(403).json({ error: "No se puede acceder a esta conversación." });
    }

    await pool.query(
      `INSERT INTO message_reads (message_id, user_id)
       SELECT id, $2 FROM messages
       WHERE conversation_id = $1 AND sender_id <> $2
       ON CONFLICT (message_id, user_id) DO NOTHING`,
      [req.params.conversationId, req.user.id]
    );
    await pool.query(
      `UPDATE messages SET read_at = COALESCE(read_at, now())
       WHERE conversation_id = $1 AND sender_id <> $2 AND read_at IS NULL`,
      [req.params.conversationId, req.user.id]
    );
    const result = await pool.query(
      `SELECT messages.id, messages.sender_id, users.display_name AS sender_name,
              messages.body, messages.created_at, messages.message_type,
              messages.media_items, messages.shared_contact,
              EXISTS (
                SELECT 1 FROM conversation_pins
                WHERE conversation_pins.conversation_id = messages.conversation_id
                  AND conversation_pins.message_id = messages.id
              ) AS is_pinned,
              COALESCE((
                SELECT json_agg(json_build_object(
                  'emoji', reaction_counts.emoji,
                  'count', reaction_counts.count,
                  'reactedByMe', reaction_counts.reacted_by_me
                ))
                FROM (
                  SELECT emoji, count(*)::int AS count,
                         bool_or(user_id = $2) AS reacted_by_me
                  FROM message_reactions
                  WHERE message_id = messages.id
                  GROUP BY emoji
                ) reaction_counts
              ), '[]'::json) AS reactions,
              COALESCE((
                SELECT json_agg(json_build_object(
                  'userId', readers.id,
                  'displayName', readers.display_name
                ))
                FROM message_reads
                JOIN users readers ON readers.id = message_reads.user_id
                WHERE message_reads.message_id = messages.id
                  AND message_reads.user_id <> messages.sender_id
              ), '[]'::json) AS read_by
       FROM messages
       JOIN users ON users.id = messages.sender_id
       WHERE messages.conversation_id = $1
       ORDER BY messages.created_at DESC
       LIMIT 100`,
      [req.params.conversationId, req.user.id]
    );
    return res.json(result.rows.reverse().map((row) => ({
      id: row.id,
      senderId: row.sender_id,
      senderName: row.sender_name,
      body: row.body,
      createdAt: row.created_at,
      messageType: row.message_type,
      mediaItems: row.media_items || [],
      sharedContact: row.shared_contact,
      pinned: row.is_pinned,
      reactions: row.reactions || [],
      readBy: row.read_by || [],
      isMine: row.sender_id === req.user.id,
    })));
  } catch (error) {
    console.error("No se pudieron cargar los mensajes:", error);
    return res.status(500).json({ error: "No se pudieron cargar los mensajes." });
  }
});

app.get("/api/conversations/:conversationId/pins", requireAuth, async (req, res) => {
  try {
    if (await hasBlockedConversationParticipant(pool, req.params.conversationId, req.user.id)) {
      return res.status(403).json({ error: "No se puede acceder a esta conversación." });
    }
    const result = await pool.query(
      `SELECT messages.id, messages.body, messages.message_type,
              messages.media_items, messages.created_at, users.display_name AS sender_name
       FROM conversation_pins
       JOIN messages ON messages.id = conversation_pins.message_id
       JOIN users ON users.id = messages.sender_id
       JOIN conversation_members ON conversation_members.conversation_id = $1
         AND conversation_members.user_id = $2
       WHERE conversation_pins.conversation_id = $1
       ORDER BY conversation_pins.created_at DESC`,
      [req.params.conversationId, req.user.id]
    );
    if (result.rowCount === 0) {
      const membership = await pool.query(
        "SELECT 1 FROM conversation_members WHERE conversation_id = $1 AND user_id = $2",
        [req.params.conversationId, req.user.id]
      );
      if (membership.rowCount === 0) return res.status(404).json({ error: "Conversación no encontrada." });
    }
    return res.json(result.rows.map((row) => ({
      id: row.id,
      body: row.body,
      messageType: row.message_type,
      mediaItems: row.media_items || [],
      createdAt: row.created_at,
      senderName: row.sender_name,
    })));
  } catch (error) {
    console.error("No se pudieron cargar los mensajes fijados:", error);
    return res.status(500).json({ error: "No se pudieron cargar los mensajes fijados." });
  }
});

app.post("/api/conversations/:conversationId/pins", requireAuth, async (req, res) => {
  const messageId = typeof req.body.messageId === "string" ? req.body.messageId : "";
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(messageId)) {
    return res.status(400).json({ error: "Indica un mensaje válido para fijar." });
  }
  try {
    const membership = await pool.query(
      "SELECT 1 FROM conversation_members WHERE conversation_id = $1 AND user_id = $2",
      [req.params.conversationId, req.user.id]
    );
    if (membership.rowCount === 0) return res.status(404).json({ error: "Conversación no encontrada." });
    if (await hasBlockedConversationParticipant(pool, req.params.conversationId, req.user.id)) {
      return res.status(403).json({ error: "No se puede acceder a esta conversación." });
    }
    const result = await pool.query(
      `INSERT INTO conversation_pins (conversation_id, message_id, pinned_by)
       SELECT $1, messages.id, $3 FROM messages
       WHERE messages.id = $2 AND messages.conversation_id = $1
       ON CONFLICT DO NOTHING`,
      [req.params.conversationId, messageId, req.user.id]
    );
    if (result.rowCount === 0) {
      const existing = await pool.query(
        "SELECT 1 FROM messages WHERE id = $1 AND conversation_id = $2",
        [messageId, req.params.conversationId]
      );
      if (existing.rowCount === 0) return res.status(404).json({ error: "Mensaje no encontrado." });
    }
    return res.json({ pinned: true });
  } catch (error) {
    console.error("No se pudo fijar el mensaje:", error);
    return res.status(500).json({ error: "No se pudo fijar el mensaje." });
  }
});

app.delete("/api/conversations/:conversationId/pins/:messageId", requireAuth, async (req, res) => {
  try {
    if (await hasBlockedConversationParticipant(pool, req.params.conversationId, req.user.id)) {
      return res.status(403).json({ error: "No se puede acceder a esta conversación." });
    }
    const result = await pool.query(
      `DELETE FROM conversation_pins
       USING conversation_members
       WHERE conversation_pins.conversation_id = $1
         AND conversation_pins.message_id = $2
         AND conversation_members.conversation_id = $1
         AND conversation_members.user_id = $3`,
      [req.params.conversationId, req.params.messageId, req.user.id]
    );
    if (result.rowCount === 0) return res.status(404).json({ error: "Mensaje fijado no encontrado." });
    return res.json({ pinned: false });
  } catch (error) {
    console.error("No se pudo quitar el mensaje fijado:", error);
    return res.status(500).json({ error: "No se pudo quitar el mensaje fijado." });
  }
});

app.post("/api/conversations/:conversationId/messages/:messageId/reactions", requireAuth, async (req, res) => {
  const allowedReactions = new Set(["👍", "❤️", "😂", "😮", "😢", "🙏"]);
  const emoji = typeof req.body.emoji === "string" ? req.body.emoji : "";
  if (!allowedReactions.has(emoji)) return res.status(400).json({ error: "Esa reacción no está disponible." });
  try {
    const membership = await pool.query(
      `SELECT 1 FROM conversation_members
       JOIN messages ON messages.conversation_id = conversation_members.conversation_id
       WHERE conversation_members.conversation_id = $1
         AND conversation_members.user_id = $2 AND messages.id = $3`,
      [req.params.conversationId, req.user.id, req.params.messageId]
    );
    if (membership.rowCount === 0) return res.status(404).json({ error: "Mensaje no encontrado." });
    if (await hasBlockedConversationParticipant(pool, req.params.conversationId, req.user.id)) {
      return res.status(403).json({ error: "No se puede acceder a esta conversación." });
    }
    const removed = await pool.query(
      `DELETE FROM message_reactions
       WHERE message_id = $1 AND user_id = $2 AND emoji = $3`,
      [req.params.messageId, req.user.id, emoji]
    );
    if (removed.rowCount > 0) return res.json({ reacted: false });
    await pool.query(
      `INSERT INTO message_reactions (message_id, user_id, emoji)
       VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
      [req.params.messageId, req.user.id, emoji]
    );
    return res.json({ reacted: true });
  } catch (error) {
    console.error("No se pudo actualizar la reacción del mensaje:", error);
    return res.status(500).json({ error: "No se pudo actualizar la reacción." });
  }
});

app.post("/api/conversations/:conversationId/typing", requireAuth, async (req, res) => {
  if (typeof req.body.typing !== "boolean") {
    return res.status(400).json({ error: "El estado de escritura no es válido." });
  }
  try {
    if (await hasBlockedConversationParticipant(pool, req.params.conversationId, req.user.id)) {
      return res.status(403).json({ error: "No se puede acceder a esta conversación." });
    }
    const result = await pool.query(
      `UPDATE conversation_members
       SET typing_until = CASE WHEN $3 THEN now() + interval '5 seconds' ELSE NULL END
       WHERE conversation_id = $1 AND user_id = $2`,
      [req.params.conversationId, req.user.id, req.body.typing]
    );
    if (result.rowCount === 0) return res.status(404).json({ error: "Conversación no encontrada." });
    return res.json({ typing: req.body.typing });
  } catch (error) {
    console.error("No se pudo actualizar el indicador de escritura:", error);
    return res.status(500).json({ error: "No se pudo actualizar el indicador de escritura." });
  }
});

app.get("/api/conversations/:conversationId/typing", requireAuth, async (req, res) => {
  try {
    const membership = await pool.query(
      "SELECT 1 FROM conversation_members WHERE conversation_id = $1 AND user_id = $2",
      [req.params.conversationId, req.user.id]
    );
    if (membership.rowCount === 0) return res.status(404).json({ error: "Conversación no encontrada." });
    const blocked = await pool.query(
      `SELECT 1 FROM user_blocks
       JOIN conversation_members peer ON peer.conversation_id = $1 AND peer.user_id <> $2
       WHERE (user_blocks.blocker_id = $2 AND user_blocks.blocked_id = peer.user_id)
          OR (user_blocks.blocker_id = peer.user_id AND user_blocks.blocked_id = $2)
       LIMIT 1`,
      [req.params.conversationId, req.user.id]
    );
    if (blocked.rowCount > 0) return res.status(403).json({ error: "No se puede acceder a esta conversación." });
    const result = await pool.query(
      `SELECT users.display_name
       FROM conversation_members
       JOIN users ON users.id = conversation_members.user_id
       WHERE conversation_members.conversation_id = $1
         AND conversation_members.user_id <> $2
         AND conversation_members.typing_until > now()`,
      [req.params.conversationId, req.user.id]
    );
    return res.json({ users: result.rows.map((row) => row.display_name) });
  } catch (error) {
    console.error("No se pudo consultar quién está escribiendo:", error);
    return res.status(500).json({ error: "No se pudo consultar el indicador de escritura." });
  }
});

app.post("/api/conversations/:conversationId/messages", requireAuth, receiveChatMedia, async (req, res) => {
  if (!pool) {
    await removeTemporaryFiles(req.files || []);
    return res.status(503).json({ error: "Configura PostgreSQL para enviar mensajes." });
  }
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(req.params.conversationId)) {
    await removeTemporaryFiles(req.files || []);
    return res.status(404).json({ error: "Conversación no encontrada." });
  }
  const body = typeof req.body?.body === "string" ? req.body.body.trim() : "";
  const requestedType = typeof req.body?.messageType === "string" ? req.body.messageType : "text";
  const contactName = typeof req.body?.contactName === "string" ? req.body.contactName.trim() : "";
  const files = req.files || [];
  if (body.length > 2000 || (!body && files.length === 0 && requestedType !== "contact")) {
    await removeTemporaryFiles(files);
    return res.status(400).json({ error: "Escribe un mensaje o adjunta un archivo; el texto admite hasta 2000 caracteres." });
  }
  if (requestedType === "contact" && (!contactName || contactName.length > 40)) {
    await removeTemporaryFiles(files);
    return res.status(400).json({ error: "Indica el nombre del contacto de Nexa que quieres compartir." });
  }

  let storedMedia = [];
  try {
    let sharedContact = null;
    if (requestedType === "contact") {
      const contact = await pool.query(
        "SELECT display_name FROM users WHERE lower(display_name) = lower($1)",
        [contactName]
      );
      if (contact.rowCount === 0) {
        await removeTemporaryFiles(files);
        return res.status(404).json({ error: "No encontramos ese contacto de Nexa." });
      }
      sharedContact = { displayName: contact.rows[0].display_name };
    }

    const participants = await pool.query(
      `SELECT users.id, users.display_name,
              conversation_members.is_muted,
              COALESCE(user_messaging_preferences.notifications_enabled, true) AS notifications_enabled
       FROM conversation_members
       JOIN users ON users.id = conversation_members.user_id
       LEFT JOIN user_messaging_preferences
         ON user_messaging_preferences.user_id = users.id
       WHERE conversation_members.conversation_id = $1`,
      [req.params.conversationId]
    );
    if (!participants.rows.some((participant) => participant.id === req.user.id)) {
      return res.status(404).json({ error: "Conversación no encontrada." });
    }
    const recipients = participants.rows.filter((participant) => participant.id !== req.user.id);
    const blocked = await pool.query(
      `SELECT 1 FROM user_blocks
       WHERE (blocker_id = $1 AND blocked_id = ANY($2::uuid[]))
          OR (blocked_id = $1 AND blocker_id = ANY($2::uuid[]))`,
      [req.user.id, recipients.map((recipient) => recipient.id)]
    );
    if (blocked.rowCount > 0) {
      return res.status(403).json({ error: "No se puede enviar este mensaje." });
    }

    storedMedia = files.length > 0 ? await storeMediaFiles(files) : [];
    const messageType = requestedType === "contact"
      ? "contact"
      : storedMedia.length > 0 && storedMedia.every((item) => item.mediaType.startsWith("audio/"))
        ? "audio"
        : storedMedia.length > 0 ? "media" : "text";
    const client = await pool.connect();
    let result;
    try {
      await client.query("BEGIN");
      result = await client.query(
        `INSERT INTO messages
           (id, conversation_id, sender_id, body, message_type, media_items, shared_contact)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb)
         RETURNING id, sender_id, body, created_at, message_type, media_items, shared_contact`,
        [
          crypto.randomUUID(),
          req.params.conversationId,
          req.user.id,
          body,
          messageType,
          JSON.stringify(storedMedia),
          sharedContact ? JSON.stringify(sharedContact) : null,
        ]
      );
      const message = result.rows[0];
      await client.query(
        `UPDATE conversation_members SET hidden_at = NULL
         WHERE conversation_id = $1`,
        [req.params.conversationId]
      );
      for (const recipient of recipients) {
        if (!recipient.notifications_enabled || recipient.is_muted) continue;
        await client.query(
          `INSERT INTO notifications (id, user_id, actor_id, kind, payload)
           VALUES ($1, $2, $3, 'message', $4::jsonb)`,
          [crypto.randomUUID(), recipient.id, req.user.id, JSON.stringify({
            conversationId: req.params.conversationId,
            messageId: message.id,
          })]
        );
      }
      await client.query("COMMIT");
    } catch (error) {
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        console.error("No se pudo revertir el mensaje:", rollbackError);
      }
      throw error;
    } finally {
      client.release();
    }
    recipients.filter((recipient) =>
      recipient.notifications_enabled && !recipient.is_muted
    ).forEach((recipient) => {
      void sendPushNotification(recipient.id, "message", req.user.displayName, {
        conversationId: req.params.conversationId,
      });
    });
    const message = result.rows[0];
    return res.status(201).json({
      id: message.id,
      senderId: message.sender_id,
      senderName: req.user.displayName,
      body: message.body,
      createdAt: message.created_at,
      messageType: message.message_type,
      mediaItems: message.media_items || [],
      sharedContact: message.shared_contact,
      pinned: false,
      reactions: [],
      readBy: [],
      isMine: true,
    });
  } catch (error) {
    console.error("No se pudo enviar el mensaje:", error);
    return res.status(error.statusCode || 500).json({
      error: error.statusCode ? error.message : "No se pudo enviar el mensaje.",
    });
  } finally {
    await removeTemporaryFiles(files);
  }
});

app.post("/api/profiles/:author/block", requireAuth, async (req, res) => {
  if (!pool) return res.status(503).json({ error: "Configura PostgreSQL para bloquear cuentas." });
  let client = null;
  let inTransaction = false;
  try {
    client = await pool.connect();
    const targetResult = await client.query(
      "SELECT id FROM users WHERE lower(display_name) = lower($1)",
      [req.params.author]
    );
    const target = targetResult.rows[0];
    if (!target) return res.status(404).json({ error: "No encontramos esa cuenta." });
    if (target.id === req.user.id) {
      return res.status(400).json({ error: "No puedes bloquear tu propia cuenta." });
    }

    await client.query("BEGIN");
    inTransaction = true;
    await client.query(
      "INSERT INTO user_blocks (blocker_id, blocked_id) VALUES ($1, $2) ON CONFLICT DO NOTHING",
      [req.user.id, target.id]
    );
    await client.query(
      `DELETE FROM user_follows
       WHERE (follower_id = $1 AND followed_id = $2)
          OR (follower_id = $2 AND followed_id = $1)`,
      [req.user.id, target.id]
    );
    await client.query(
      `DELETE FROM user_friendships
       WHERE user_low_id = LEAST($1::uuid, $2::uuid)
         AND user_high_id = GREATEST($1::uuid, $2::uuid)`,
      [req.user.id, target.id]
    );
    await client.query("COMMIT");
    inTransaction = false;
    return res.json({ blocked: true });
  } catch (error) {
    if (client && inTransaction) {
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        console.error("No se pudo revertir el bloqueo:", rollbackError);
      }
    }
    console.error("No se pudo bloquear la cuenta:", error);
    return res.status(500).json({ error: "No se pudo bloquear la cuenta." });
  } finally {
    if (client) client.release();
  }
});

app.delete("/api/profiles/:author/block", requireAuth, async (req, res) => {
  if (!pool) return res.status(503).json({ error: "Configura PostgreSQL para desbloquear cuentas." });
  try {
    await pool.query(
      `DELETE FROM user_blocks
       WHERE blocker_id = $1
         AND blocked_id = (SELECT id FROM users WHERE lower(display_name) = lower($2))`,
      [req.user.id, req.params.author]
    );
    return res.json({ blocked: false });
  } catch (error) {
    console.error("No se pudo desbloquear la cuenta:", error);
    return res.status(500).json({ error: "No se pudo desbloquear la cuenta." });
  }
});

app.post("/api/reports", requireAuth, async (req, res) => {
  if (!pool) return res.status(503).json({ error: "Configura PostgreSQL para enviar reportes." });
  const { targetType, targetId, reason } = req.body || {};
  const details = typeof req.body.details === "string" ? req.body.details.trim() : "";
  const validTypes = ["user", "thread", "post", "message"];
  const validReasons = ["spam", "harassment", "inappropriate", "impersonation", "other"];
  if (!validTypes.includes(targetType) || typeof targetId !== "string" || !targetId.trim()) {
    return res.status(400).json({ error: "El elemento que quieres reportar no es válido." });
  }
  if (!validReasons.includes(reason) || details.length > 1000) {
    return res.status(400).json({ error: "Selecciona un motivo y limita los detalles a 1000 caracteres." });
  }
  if (["user", "message"].includes(targetType) &&
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(targetId)) {
    return res.status(404).json({ error: "No encontramos el elemento reportado." });
  }

  try {
    let targetExists = false;
    if (targetType === "user") {
      const result = await pool.query("SELECT 1 FROM users WHERE id = $1", [targetId]);
      targetExists = result.rowCount > 0 && targetId !== req.user.id;
    } else if (targetType === "thread") {
      targetExists = state.threads.some((thread) => thread.id === targetId);
    } else if (targetType === "post") {
      targetExists = state.threads.some((thread) =>
        (thread.posts || []).some((post) => post.id === targetId)
      );
    } else {
      const result = await pool.query(
        `SELECT 1 FROM messages
         JOIN conversation_members
           ON conversation_members.conversation_id = messages.conversation_id
         WHERE messages.id = $1 AND conversation_members.user_id = $2
           AND messages.sender_id <> $2`,
        [targetId, req.user.id]
      );
      targetExists = result.rowCount > 0;
    }
    if (!targetExists) return res.status(404).json({ error: "No encontramos el elemento reportado." });

    const duplicate = await pool.query(
      `SELECT 1 FROM reports
       WHERE reporter_id = $1 AND target_type = $2 AND target_id = $3 AND status = 'open'`,
      [req.user.id, targetType, targetId.trim()]
    );
    if (duplicate.rowCount > 0) {
      return res.status(409).json({ error: "Ya enviaste un reporte abierto sobre este elemento." });
    }
    const result = await pool.query(
      `INSERT INTO reports (id, reporter_id, target_type, target_id, reason, details)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id, created_at`,
      [crypto.randomUUID(), req.user.id, targetType, targetId.trim(), reason, details]
    );
    return res.status(201).json({ id: result.rows[0].id, createdAt: result.rows[0].created_at });
  } catch (error) {
    console.error("No se pudo registrar el reporte:", error);
    return res.status(500).json({ error: "No se pudo registrar el reporte." });
  }
});

app.get("/api/moderation/reports", requireAuth, requireModerator, async (req, res) => {
  if (!pool) return res.status(503).json({ error: "Configura PostgreSQL para revisar reportes." });
  const status = typeof req.query.status === "string" ? req.query.status : "open";
  const validStatuses = ["all", "open", "reviewing", "resolved", "dismissed"];
  if (!validStatuses.includes(status)) {
    return res.status(400).json({ error: "El filtro de estado no es válido." });
  }

  try {
    const result = await pool.query(
      `SELECT reports.id, reports.target_type, reports.target_id, reports.reason,
              reports.details, reports.status, reports.created_at,
              reporter.display_name AS reporter_name,
              target_user.display_name AS target_user_name,
              target_message.body AS target_message_body
       FROM reports
       JOIN users reporter ON reporter.id = reports.reporter_id
       LEFT JOIN users target_user
         ON reports.target_type = 'user' AND target_user.id::text = reports.target_id
       LEFT JOIN messages target_message
         ON reports.target_type = 'message' AND target_message.id::text = reports.target_id
       WHERE $1 = 'all' OR reports.status = $1
       ORDER BY reports.created_at DESC
       LIMIT 100`,
      [status]
    );
    const items = result.rows.map((row) => {
      let targetSummary = "";
      if (row.target_type === "user") {
        targetSummary = row.target_user_name || "Cuenta no disponible";
      } else if (row.target_type === "message") {
        targetSummary = row.target_message_body || "Mensaje no disponible";
      } else {
        const thread = state.threads.find((item) =>
          row.target_type === "thread"
            ? item.id === row.target_id
            : (item.posts || []).some((post) => post.id === row.target_id)
        );
        if (row.target_type === "thread") {
          targetSummary = thread ? `${thread.title}: ${thread.body}` : "Hilo no disponible";
        } else {
          const post = thread?.posts?.find((item) => item.id === row.target_id);
          targetSummary = post ? `${thread.title}: ${post.body}` : "Aporte no disponible";
        }
      }

      return {
        id: row.id,
        targetType: row.target_type,
        targetId: row.target_id,
        targetSummary: targetSummary.slice(0, 800),
        reason: row.reason,
        details: row.details,
        status: row.status,
        reporterName: row.reporter_name,
        createdAt: row.created_at,
      };
    });
    return res.json(items);
  } catch (error) {
    console.error("No se pudieron cargar los reportes de moderación:", error);
    return res.status(500).json({ error: "No se pudieron cargar los reportes." });
  }
});

app.patch("/api/moderation/reports/:reportId", requireAuth, requireModerator, async (req, res) => {
  if (!pool) return res.status(503).json({ error: "Configura PostgreSQL para actualizar reportes." });
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(req.params.reportId)) {
    return res.status(404).json({ error: "Reporte no encontrado." });
  }
  const validStatuses = ["reviewing", "resolved", "dismissed"];
  const { status } = req.body || {};
  if (!validStatuses.includes(status)) {
    return res.status(400).json({ error: "El estado del reporte no es válido." });
  }

  try {
    const result = await pool.query(
      `UPDATE reports SET status = $1 WHERE id = $2 RETURNING id, status`,
      [status, req.params.reportId]
    );
    if (result.rowCount === 0) return res.status(404).json({ error: "Reporte no encontrado." });
    return res.json({ id: result.rows[0].id, status: result.rows[0].status });
  } catch (error) {
    console.error("No se pudo actualizar el reporte:", error);
    return res.status(500).json({ error: "No se pudo actualizar el reporte." });
  }
});

app.get("/", (_req, res) => res.sendFile(path.join(__dirname, "index.html")));
app.get("/index.html", (_req, res) => res.sendFile(path.join(__dirname, "index.html")));
app.get("/theme.js", (_req, res) => res.sendFile(path.join(__dirname, "theme.js")));
app.get("/app.js", (_req, res) => res.sendFile(path.join(__dirname, "app.js")));
app.get("/live-stream.js", (_req, res) => res.sendFile(path.join(__dirname, "live-stream.js")));
app.get("/seasonal-icons.js", (_req, res) => res.sendFile(path.join(__dirname, "seasonal-icons.js")));
app.get("/styles.css", (_req, res) => res.sendFile(path.join(__dirname, "styles.css")));
app.get("/nexa-neon.css", (_req, res) => res.sendFile(path.join(__dirname, "nexa-neon.css")));
app.get("/service-worker.js", (_req, res) => {
  res.set("Cache-Control", "no-cache");
  res.sendFile(path.join(__dirname, "service-worker.js"));
});
app.get("/favicon.svg", (_req, res) => res.sendFile(path.join(__dirname, "favicon.svg")));
app.get("/favicon-32.png", (_req, res) => res.sendFile(path.join(__dirname, "favicon-32.png")));
app.get("/apple-touch-icon.png", (_req, res) => res.sendFile(path.join(__dirname, "apple-touch-icon.png")));
app.get("/icon-192.png", (_req, res) => res.sendFile(path.join(__dirname, "icon-192.png")));
app.get("/icon-512.png", (_req, res) => res.sendFile(path.join(__dirname, "icon-512.png")));
app.get("/site.webmanifest", (req, res) => {
  const requestedSeason = typeof req.query.season === "string" ? req.query.season : "";
  const season = Object.prototype.hasOwnProperty.call(SEASON_THEME_COLORS, requestedSeason)
    ? requestedSeason
    : getSeasonForDate();
  const version = "seasonal-icons-v1";

  res.set("Cache-Control", "no-store");
  res.type("application/manifest+json").send(JSON.stringify({
    name: "Nexa — Comunidad en movimiento",
    short_name: "Nexa",
    description: "Conoce personas, comparte ideas y participa en directo.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#f3f5f2",
    theme_color: SEASON_THEME_COLORS[season],
    icons: [192, 512].map((size) => ({
      src: `/seasonal-icons/nexa-${season}-${size}.png?v=${version}`,
      sizes: `${size}x${size}`,
      type: "image/png",
      purpose: "any",
    })),
  }));
});
app.use(
  "/vendor/livekit",
  express.static(path.join(__dirname, "node_modules", "livekit-client", "dist"), { maxAge: "1d" })
);

async function startServer() {
  try {
    state = await initializeDatabase(state);
  } catch (error) {
    console.error("No se pudo inicializar PostgreSQL:", error);
    if (pool) await pool.end();
    process.exitCode = 1;
    return;
  }

  app.listen(PORT, () => {
    console.log(`Servidor corriendo en puerto ${PORT}${pool ? " con PostgreSQL" : " en modo demo"}`);
  });
}

startServer();