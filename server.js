const express = require("express");
const cors = require("cors");

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());

// Estado inicial en memoria (fácil de reemplazar luego por PostgreSQL/MongoDB)
const state = {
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
  res.json({ status: "ok", service: "hilo-vivo-backend" });
});

// Listar círculos
app.get("/api/circles", (_req, res) => {
  res.json(state.circles);
});

// Crear círculo
app.post("/api/circles", (req, res) => {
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
  return res.status(201).json(newCircle);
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
app.post("/api/threads", (req, res) => {
  const { circleId, author, title, format, body, mediaLabel } = req.body || {};
  const validFormats = ["clip", "gallery", "long_video"];

  if (!circleId || !title || !body) {
    return res
      .status(400)
      .json({ error: "circleId, title y body son obligatorios." });
  }

  const circleExists = state.circles.some((c) => c.id === circleId);
  if (!circleExists) {
    return res.status(404).json({ error: "El círculo indicado no existe." });
  }

  const chosenFormat = validFormats.includes(format) ? format : "clip";

  const newThread = {
    id: `t${Date.now()}`,
    circleId,
    author: (author || "Tú").trim(),
    title: title.trim(),
    format: chosenFormat,
    body: body.trim(),
    mediaLabel: (mediaLabel || `${chosenFormat} • Contenido adjunto`).trim(),
    createdAt: new Date().toISOString(),
    reactions: { insight: 1, bookmark: 0 },
    posts: [],
  };

  state.threads.unshift(newThread);
  return res.status(201).json(newThread);
});

// Añadir aporte / respuesta a un hilo
app.post("/api/threads/:id/posts", (req, res) => {
  const thread = state.threads.find((t) => t.id === req.params.id);
  if (!thread) {
    return res.status(404).json({ error: "Hilo no encontrado." });
  }

  const { author, format, body } = req.body || {};
  const validFormats = ["clip", "gallery", "long_video"];

  if (!body || !body.trim()) {
    return res.status(400).json({ error: "El contenido del aporte es obligatorio." });
  }

  const newPost = {
    id: `p${Date.now()}`,
    author: (author || "Tú").trim(),
    format: validFormats.includes(format) ? format : "clip",
    body: body.trim(),
  };

  thread.posts.push(newPost);
  return res.status(201).json(newPost);
});

// Registrar reacción con intención (insight | bookmark)
app.post("/api/threads/:id/reactions", (req, res) => {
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
  return res.json(thread.reactions);
});

app.listen(PORT, () => {
  console.log(`Servidor corriendo en puerto ${PORT}`);
});
