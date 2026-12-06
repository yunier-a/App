const express = require("express");
const cors = require("cors");
const multer = require("multer");
const cloudinary = require("cloudinary").v2;
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { pool, initializeDatabase, persistState } = require("./database");

const app = express();
const PORT = process.env.PORT || 3000;
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const UPLOAD_DIR = process.env.UPLOAD_DIR || path.join(__dirname, "uploads");
const TEMP_UPLOAD_DIR = path.join(os.tmpdir(), "el-hilo-vivo-uploads");
const MEDIA_EXTENSIONS = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/avif": "avif",
  "video/mp4": "mp4",
  "video/webm": "webm",
  "video/quicktime": "mov",
};

fs.mkdirSync(UPLOAD_DIR, { recursive: true });
fs.mkdirSync(TEMP_UPLOAD_DIR, { recursive: true });
cloudinary.config();
app.set("trust proxy", 1);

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
    if (MEDIA_EXTENSIONS[file.mimetype]) {
      callback(null, true);
      return;
    }

    callback(new Error("Formato no compatible. Usa JPG, PNG, GIF, WEBP, AVIF, MP4, WEBM o MOV."));
  },
});

const allowedOrigins = new Set(
  (process.env.FRONTEND_ORIGINS || "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean)
);

app.use(cors({
  origin(origin, callback) {
    callback(null, Boolean(origin && allowedOrigins.has(origin)));
  },
  credentials: true,
}));
app.use(express.json());
app.use("/uploads", express.static(UPLOAD_DIR, { maxAge: "1d" }));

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
      `SELECT users.id, users.display_name, users.email, users.bio, user_sessions.token_hash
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
  if (!origin || (origin !== ownOrigin && !allowedOrigins.has(origin))) {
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
        const uploaded = await cloudinary.uploader.upload(file.path, {
          folder: "el-hilo-vivo",
          resource_type: "auto",
        });
        storedItems.push({
          ...details,
          url: uploaded.secure_url,
          storage: "cloudinary",
          publicId: uploaded.public_id,
          resourceType: file.mimetype.startsWith("video/") ? "video" : "image",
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

// Estado inicial en memoria (fácil de reemplazar luego por PostgreSQL/MongoDB)
let state = {
  profiles: [
    { author: "Yunier M.", bio: "Comparte aprendizajes sobre producción de audio y video." },
    { author: "Carlos R.", bio: "Aporta ideas visuales y consejos prácticos a la comunidad." },
    { author: "Elena Dev", bio: "Conversaciones sobre desarrollo de software y herramientas digitales." },
    { author: "Homero Live", bio: "Sketches, humor y momentos detrás de cámara." },
    { author: "Tú", bio: "" },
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
       RETURNING id, display_name, email, bio`,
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
      "SELECT id, display_name, email, bio, password_hash FROM users WHERE email = $1",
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

app.patch("/api/profiles/me", requireAuth, async (req, res) => {
  if (!pool) {
    return res.status(503).json({ error: "Configura DATABASE_URL para editar perfiles." });
  }

  const displayName = typeof req.body.displayName === "string" ? req.body.displayName.trim() : "";
  const bio = typeof req.body.bio === "string" ? req.body.bio.trim() : "";
  if (displayName.length < 2 || displayName.length > 40) {
    return res.status(400).json({ error: "El nombre debe tener entre 2 y 40 caracteres." });
  }
  if (bio.length > 280) {
    return res.status(400).json({ error: "La biografía no puede superar los 280 caracteres." });
  }

  try {
    const result = await pool.query(
      `UPDATE users SET display_name = $1, bio = $2
       WHERE id = $3
       RETURNING id, display_name, email, bio`,
      [displayName, bio, req.user.id]
    );
    const oldName = req.user.displayName;
    state.profiles = state.profiles.filter((profile) => profile.author !== oldName);
    state.profiles.push({ author: displayName, bio });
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

app.get("/api/profiles", async (req, res) => {
  let author = typeof req.query.author === "string" ? req.query.author : "";
  let profile = state.profiles.find((item) => item.author === author);
  let profileUser = null;

  if (pool) {
    try {
      const result = await pool.query(
        "SELECT id, display_name, bio FROM users WHERE lower(display_name) = lower($1)",
        [author]
      );
      profileUser = result.rows[0] || null;
      if (profileUser) {
        author = profileUser.display_name;
        profile = { author: profileUser.display_name, bio: profileUser.bio };
      }
    } catch (error) {
      console.error("No se pudo consultar el perfil:", error);
      return res.status(500).json({ error: "No se pudo cargar el perfil solicitado." });
    }
  }

  const activity = [];

  state.threads.forEach((thread) => {
    const circle = state.circles.find((item) => item.id === thread.circleId);
    if (thread.author === author) {
      activity.push({
        kind: "thread",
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
      if (post.author === author) {
        activity.push({
          kind: "reply",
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

  if (!profile && activity.length === 0) {
    return res.status(404).json({ error: "No encontramos el perfil solicitado." });
  }

  const circles = [...new Set(activity.map((item) => item.circleName))];
  const formats = [...new Set(activity.map((item) => item.format))];

  const response = {
    author,
    bio: profile ? profile.bio : "",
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
  };
  response.followable = Boolean(
    profileUser && req.user && profileUser.id !== req.user.id
  );

  if (pool && profileUser) {
    try {
      const counts = await pool.query(
        `SELECT
           (SELECT count(*) FROM user_follows WHERE followed_id = $1) AS followers,
           (SELECT count(*) FROM user_follows WHERE follower_id = $1) AS following`,
        [profileUser.id]
      );
      response.followerCount = Number(counts.rows[0].followers);
      response.followingCount = Number(counts.rows[0].following);
      response.isFollowing = Boolean(req.user && await pool.query(
        "SELECT 1 FROM user_follows WHERE follower_id = $1 AND followed_id = $2",
        [req.user.id, profileUser.id]
      ).then((result) => result.rowCount));
    } catch (error) {
      console.error("No se pudieron cargar las relaciones del perfil:", error);
      return res.status(500).json({ error: "No se pudieron cargar las relaciones del perfil." });
    }
  }

  return res.json(response);
});

app.post("/api/profiles/:author/follow", requireAuth, async (req, res) => {
  if (!pool) return res.status(503).json({ error: "Configura DATABASE_URL para activar los seguimientos." });
  try {
    const targetResult = await pool.query(
      "SELECT id FROM users WHERE lower(display_name) = lower($1)",
      [req.params.author]
    );
    const target = targetResult.rows[0];
    if (!target) return res.status(404).json({ error: "No encontramos esa cuenta." });
    if (target.id === req.user.id) return res.status(400).json({ error: "No puedes seguir tu propia cuenta." });
    await pool.query(
      "INSERT INTO user_follows (follower_id, followed_id) VALUES ($1, $2) ON CONFLICT DO NOTHING",
      [req.user.id, target.id]
    );
    return res.json({ following: true });
  } catch (error) {
    console.error("No se pudo seguir la cuenta:", error);
    return res.status(500).json({ error: "No se pudo seguir la cuenta." });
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

// Crear círculo
app.post("/api/circles", requireAuth, async (req, res) => {
  const { name, description } = req.body || {};
  if (!name || !name.trim()) {
    return res.status(400).json({ error: "El nombre del círculo es obligatorio." });
  }

  const newCircle = {
    id: `c${Date.now()}`,
    name: name.trim(),
    description: (description || "Espacio comunitario").trim(),
  };

  state.circles.push(newCircle);
  try {
    await persistState(state);
    if (pool && req.user) {
      await pool.query(
        "INSERT INTO circle_memberships (user_id, circle_id) VALUES ($1, $2) ON CONFLICT DO NOTHING",
        [req.user.id, newCircle.id]
      );
    }
  } catch (error) {
    console.error("No se pudo guardar el círculo:", error);
    return res.status(500).json({ error: "No se pudo guardar el círculo." });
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
app.get("/api/threads", (req, res) => {
  const feed = req.query.feed === "explore" ? "explore" : "circle";
  const circleId = req.query.circleId;

  const filtered =
    feed === "explore"
      ? state.threads
      : circleId
        ? state.threads.filter((t) => t.circleId === circleId)
        : state.threads;

  res.json(filtered);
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
    return res.status(error.statusCode || 502).json({ error: error.message || "No se pudieron guardar los archivos." });
  } finally {
    await removeTemporaryFiles(files);
  }

  const newThread = {
    id: `t${Date.now()}`,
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
    return res.status(error.statusCode || 502).json({ error: error.message || "No se pudieron guardar los archivos." });
  } finally {
    await removeTemporaryFiles(files);
  }

  const newPost = {
    id: `p${Date.now()}`,
    author: pool ? req.user.displayName : typeof author === "string" && author.trim() ? author.trim() : "Tú",
    format: chosenFormat,
    body: cleanBody,
    mediaItems,
    createdAt: new Date().toISOString(),
  };

  thread.posts.push(newPost);
  try {
    await persistState(state);
  } catch (error) {
    console.error("No se pudo guardar la respuesta:", error);
    return res.status(500).json({ error: "No se pudo guardar la respuesta." });
  }
  return res.status(201).json(newPost);
});

// Registrar reacción con intención (insight | bookmark)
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

  thread.reactions[type] += 1;
  try {
    await persistState(state);
  } catch (error) {
    console.error("No se pudo guardar la reacción:", error);
    return res.status(500).json({ error: "No se pudo guardar la reacción." });
  }
  return res.json(thread.reactions);
});

app.get("/", (_req, res) => res.sendFile(path.join(__dirname, "index.html")));
app.get("/index.html", (_req, res) => res.sendFile(path.join(__dirname, "index.html")));
app.get("/app.js", (_req, res) => res.sendFile(path.join(__dirname, "app.js")));
app.get("/styles.css", (_req, res) => res.sendFile(path.join(__dirname, "styles.css")));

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