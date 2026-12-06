const DEFAULT_API_BASE_URL = "https://app-nrq8.onrender.com";
const API_BASE_URL =
  new URLSearchParams(window.location.search).get("api") ||
  (window.location.protocol === "file:"
    ? "http://localhost:3000"
    : ["localhost", "127.0.0.1"].includes(window.location.hostname) ||
      window.location.origin === DEFAULT_API_BASE_URL
      ? ""
      : DEFAULT_API_BASE_URL);
const SAVED_THREADS_KEY = "el-hilo-vivo:saved-threads";

function readSavedThreads() {
  try {
    const stored = JSON.parse(localStorage.getItem(SAVED_THREADS_KEY) || "[]");
    return new Set(Array.isArray(stored) ? stored.filter((id) => typeof id === "string") : []);
  } catch (error) {
    console.error("No se pudieron leer los hilos guardados:", error);
    return new Set();
  }
}

const state = {
  currentFeed: "circle", // "circle" | "explore"
  activeCircleId: null,
  selectedFormat: "clip",
  selectedReplyFormat: "clip",
  replyingThreadId: null,
  circles: [],
  threads: [],
  isLoading: false,
  loadError: null,
  searchQuery: "",
  formatFilter: "all",
  savedThreadIds: readSavedThreads(),
  authEnabled: false,
  currentUser: null,
  authMode: "login",
};

const FORMAT_LABELS = {
  clip: "⚡ Clip Corto",
  gallery: "🖼️ Galería / Historia",
  long_video: "🎬 Video Largo",
};

// Referencias DOM
const circlesListEl = document.getElementById("circles-list");
const activeCircleHeaderEl = document.getElementById("active-circle-header");
const feedContainerEl = document.getElementById("feed-container");
const replyModalEl = document.getElementById("reply-modal");
const profileModalEl = document.getElementById("profile-modal");
const profileContentEl = document.getElementById("profile-content");
const authModalEl = document.getElementById("auth-modal");
const authFormEl = document.getElementById("auth-form");
const threadFilesInput = document.getElementById("thread-files");
const replyFilesInput = document.getElementById("reply-files");

// Helper para peticiones HTTP al backend
async function apiRequest(path, options = {}) {
  const headers = options.body instanceof FormData
    ? { ...(options.headers || {}) }
    : { "Content-Type": "application/json", ...(options.headers || {}) };
  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...options,
    credentials: "include",
    headers,
  });

  if (!response.ok) {
    let errorMessage = `Error HTTP ${response.status}`;
    try {
      const errData = await response.json();
      if (errData.error) errorMessage = errData.error;
    } catch (_) {
      // Ignorar si no viene JSON
    }
    throw new Error(errorMessage);
  }

  return response.json();
}

function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[character]);
}

function createRequestBody(fields, files) {
  if (files.length === 0) return JSON.stringify(fields);

  const formData = new FormData();
  Object.entries(fields).forEach(([key, value]) => formData.append(key, value));
  files.forEach((file) => formData.append("media", file));
  return formData;
}

function updateAccountButton() {
  const button = document.getElementById("btn-my-profile");
  const avatar = button.querySelector(".my-profile-avatar");
  const label = button.querySelector(".account-label");
  const name = state.currentUser?.displayName || "";
  avatar.textContent = name ? getProfileInitials(name) : state.authEnabled ? "↗" : "T";
  label.textContent = name ? "Mi perfil" : state.authEnabled ? "Entrar" : "Mi perfil";
  button.setAttribute(
    "aria-label",
    name || !state.authEnabled ? "Abrir mi perfil" : "Iniciar sesión o crear cuenta"
  );
}

function openAuthModal(mode = "login") {
  state.authMode = mode;
  document.getElementById("auth-display-name").hidden = mode !== "register";
  document.getElementById("auth-display-name").required = mode === "register";
  document.getElementById("auth-display-name-label").hidden = mode !== "register";
  document.getElementById("auth-password").autocomplete =
    mode === "register" ? "new-password" : "current-password";
  document.getElementById("auth-submit").textContent =
    mode === "register" ? "Crear cuenta" : "Iniciar sesión";
  document.getElementById("auth-switch").textContent =
    mode === "register" ? "Ya tengo cuenta" : "Crear cuenta nueva";
  document.getElementById("auth-modal-title").textContent =
    mode === "register" ? "Únete a El Hilo Vivo" : "Qué bueno verte";
  document.getElementById("auth-message").textContent = "";
  authModalEl.classList.remove("hidden");
}

function closeAuthModal() {
  authModalEl.classList.add("hidden");
  authFormEl.reset();
}

function requireSignedIn() {
  if (!state.authEnabled || state.currentUser) return true;
  openAuthModal("login");
  return false;
}

async function loadSavedThreads() {
  if (!state.authEnabled || !state.currentUser) return;
  try {
    const savedIds = await apiRequest("/api/saved-threads");
    state.savedThreadIds = new Set(savedIds);
    renderFeed();
  } catch (error) {
    console.error("No se pudieron sincronizar los guardados:", error);
  }
}

function configureMediaInput(input, help, format) {
  const isGallery = format === "gallery";
  input.multiple = isGallery;
  input.accept = isGallery
    ? "image/jpeg,image/png,image/webp,image/gif,image/avif,video/mp4,video/webm,video/quicktime"
    : "video/mp4,video/webm,video/quicktime";
  help.textContent = isGallery
    ? "JPG, PNG, WEBP, GIF, AVIF o video · hasta 10 archivos de 50 MB"
    : "MP4, WEBM o MOV · hasta 50 MB";
}

function renderFileSelection(input, container) {
  const files = Array.from(input.files || []);
  container.replaceChildren();
  container.hidden = files.length === 0;
  if (files.length === 0) return;

  const list = document.createElement("div");
  list.className = "selected-file-list";
  files.forEach((file) => {
    const item = document.createElement("span");
    item.className = "selected-file";
    item.textContent = `${file.name} · ${(file.size / (1024 * 1024)).toFixed(1)} MB`;
    list.appendChild(item);
  });

  const clearButton = document.createElement("button");
  clearButton.type = "button";
  clearButton.className = "clear-files-button";
  clearButton.textContent = "Quitar";
  clearButton.onclick = () => {
    input.value = "";
    renderFileSelection(input, container);
  };
  container.append(list, clearButton);
}

function renderMediaItems(items) {
  return items.map((item) => {
    const url = /^https?:\/\//i.test(item.url) ? item.url : `${API_BASE_URL}${item.url}`;
    const safeURL = escapeHTML(url);
    if (item.mediaType.startsWith("video/")) {
      return `<video controls playsinline preload="metadata"><source src="${safeURL}" type="${escapeHTML(item.mediaType)}">Tu navegador no puede reproducir este video.</video>`;
    }

    return `<img src="${safeURL}" alt="Contenido compartido por la comunidad" loading="lazy" />`;
  }).join("");
}

// Cargar círculos desde el backend
async function loadCircles() {
  const circles = await apiRequest("/api/circles");
  state.circles = circles;

  if (!state.activeCircleId && circles.length > 0) {
    state.activeCircleId = circles[0].id;
  }
}

// Cargar hilos según el feed activo ("circle" o "explore")
async function loadThreads() {
  state.isLoading = true;
  state.loadError = null;
  renderFeed();

  try {
    const requestedFeed = state.currentFeed === "circle" ? "circle" : "explore";
    const params = new URLSearchParams({ feed: requestedFeed });
    if (state.currentFeed === "circle" && state.activeCircleId) {
      params.set("circleId", state.activeCircleId);
    }

    const threads = await apiRequest(`/api/threads?${params.toString()}`);
    state.threads = threads;
  } catch (err) {
    console.error("Error cargando hilos:", err);
    state.loadError = `No se pudo conectar con el backend (${err.message}). Revisa la URL de Render o espera unos segundos si el servicio estaba dormido.`;
  } finally {
    state.isLoading = false;
    renderFeed();
  }
}

// Renderizar barra lateral de Círculos
function renderCircles() {
  circlesListEl.innerHTML = "";
  const circleCount = String(state.circles.length).padStart(2, "0");
  document.getElementById("circles-count").textContent = circleCount;
  document.getElementById("stat-circle-count").textContent = circleCount;
  state.circles.forEach((circle) => {
    const btn = document.createElement("button");
    btn.className = `circle-item ${circle.id === state.activeCircleId ? "active" : ""}`;
    btn.innerHTML = `
      <strong>${escapeHTML(circle.name)}</strong>
      <small>${escapeHTML(circle.description)}</small>
    `;
    btn.onclick = async () => {
      state.activeCircleId = circle.id;
      state.currentFeed = "circle";
      updateTabUI();
      renderCircles();
      await loadThreads();
    };
    circlesListEl.appendChild(btn);
  });

  const activeCircle = state.circles.find((c) => c.id === state.activeCircleId);
  activeCircleHeaderEl.textContent =
    state.currentFeed === "circle"
      ? `Círculo activo: ${activeCircle ? activeCircle.name : ""}`
      : state.currentFeed === "saved"
        ? "Tus publicaciones guardadas"
        : "Explorando hilos vivos de toda la red";
  updateDashboardMetrics();
}

function updateDashboardMetrics() {
  const activeCircle = state.circles.find((circle) => circle.id === state.activeCircleId);
  const circleThreads = state.threads.filter((thread) => thread.circleId === state.activeCircleId);
  const replyCount = circleThreads.reduce((total, thread) => total + (thread.posts || []).length, 0);
  const visibleThreads = state.currentFeed === "saved"
    ? state.threads.filter((thread) => state.savedThreadIds.has(thread.id))
    : state.threads;
  const contributionCount = visibleThreads.reduce(
    (total, thread) => total + 1 + (thread.posts || []).length,
    0
  );

  document.getElementById("stat-thread-count").textContent = visibleThreads.length;
  document.getElementById("stat-post-count").textContent = contributionCount;
  document.getElementById("stat-thread-context").textContent =
    state.currentFeed === "circle"
      ? "en este espacio"
      : state.currentFeed === "saved"
        ? "guardados por ti"
        : "en toda la red";
  document.getElementById("rail-circle-name").textContent = activeCircle?.name || "Explora la comunidad";
  document.getElementById("rail-circle-description").textContent =
    activeCircle?.description || "Descubre ideas y conversaciones de todos los círculos.";
  document.getElementById("rail-thread-count").textContent = circleThreads.length;
  document.getElementById("rail-reply-count").textContent = replyCount;
  document.getElementById("feed-summary").textContent =
    state.currentFeed === "circle"
      ? "Ideas que la comunidad está haciendo crecer."
      : state.currentFeed === "saved"
        ? "Hilos que guardaste para volver a ellos."
        : "Conversaciones recientes de todos los círculos.";
}

// Renderizar Feed
function renderFeed() {
  updateDashboardMetrics();

  if (state.isLoading) {
    feedContainerEl.innerHTML = `
      <div class="feed-message-card loading-card">
        <span class="loading-indicator" aria-hidden="true"></span>
        <div><strong>Buscando conversaciones</strong><p>Estamos cargando los hilos de la comunidad.</p></div>
      </div>
    `;
    return;
  }

  feedContainerEl.innerHTML = "";

  if (state.loadError) {
    feedContainerEl.innerHTML = `
      <div class="feed-message-card error-card">
        <span class="message-icon">!</span>
        <div><strong>No pudimos cargar el feed</strong><p>${state.loadError}</p></div>
      </div>
    `;
    return;
  }

  if (!state.threads || state.threads.length === 0) {
    feedContainerEl.innerHTML = `
      <div class="feed-message-card empty-card">
        <span class="message-icon">✳</span>
        <div><strong>${state.currentFeed === "saved" ? "Aún no tienes guardados" : "Este hilo empieza contigo"}</strong><p>${state.currentFeed === "saved" ? "Guarda publicaciones interesantes para encontrarlas aquí." : "Aún no hay publicaciones aquí. Comparte una idea para abrir la conversación."}</p></div>
      </div>
    `;
    return;
  }

  const query = state.searchQuery.trim().toLocaleLowerCase("es");
  const filteredThreads = state.threads.filter((thread) => {
    if (state.currentFeed === "saved" && !state.savedThreadIds.has(thread.id)) return false;
    if (state.formatFilter !== "all" && thread.format !== state.formatFilter) return false;

    const circle = state.circles.find((item) => item.id === thread.circleId);
    const searchableText = [
      thread.title,
      thread.body,
      thread.author,
      thread.mediaLabel,
      circle?.name,
      ...(thread.posts || []).map((post) => `${post.author} ${post.body}`),
    ]
      .filter(Boolean)
      .join(" ")
      .toLocaleLowerCase("es");

    return searchableText.includes(query);
  });

  if (filteredThreads.length === 0) {
    const emptyTitle = state.currentFeed === "saved" && state.savedThreadIds.size === 0
      ? "Aún no tienes hilos guardados"
      : "No encontramos hilos con estos filtros";
    const emptyBody = state.currentFeed === "saved" && state.savedThreadIds.size === 0
      ? "Usa Guardar en una publicación para añadirla a esta lista."
      : "Prueba con otro término o cambia el formato seleccionado.";
    feedContainerEl.innerHTML = `
      <div class="feed-message-card empty-card">
        <span class="message-icon">⌕</span>
        <div><strong>${emptyTitle}</strong><p>${emptyBody}</p></div>
      </div>
    `;
    return;
  }

  filteredThreads.forEach((thread) => {
    const circle = state.circles.find((c) => c.id === thread.circleId);
    const card = document.createElement("article");
    card.className = `thread-card thread-format-${thread.format}`;
    card.id = `thread-${thread.id}`;
    card.dataset.threadId = thread.id;

    const posts = thread.posts || [];
    const evolutionHTML =
      posts.length > 0
        ? `
        <div class="thread-evolution">
          ${posts
            .map(
              (post) => {
                const postMediaHTML = renderMediaItems(post.mediaItems || []);
                return `
              <div class="sub-post">
                <div class="sub-post-header">
                  <span>
                    <button class="profile-link" type="button" data-profile="${escapeHTML(post.author)}">${escapeHTML(post.author)}</button>
                    • ${escapeHTML(FORMAT_LABELS[post.format] || post.format)}
                  </span>
                </div>
                ${post.body ? `<div>${escapeHTML(post.body)}</div>` : ""}
                ${postMediaHTML ? `<div class="media-gallery">${postMediaHTML}</div>` : ""}
              </div>
            `;
              }
            )
            .join("")}
        </div>
      `
        : "";

    const insightCount = thread.reactions?.insight ?? 0;
    const bookmarkCount = thread.reactions?.bookmark ?? 0;
    const isSaved = state.savedThreadIds.has(thread.id);
    const threadMediaHTML = renderMediaItems(thread.mediaItems || []);
    const mediaCaption = thread.mediaLabel ? `<span class="media-caption">${escapeHTML(thread.mediaLabel)}</span>` : "";

    card.innerHTML = `
      <div class="thread-meta">
        <span>
          <button class="profile-link thread-author" type="button" data-profile="${escapeHTML(thread.author)}">${escapeHTML(thread.author)}</button>
          en <em>${escapeHTML(circle ? circle.name : "Comunidad")}</em>
        </span>
        <span class="format-pill">${escapeHTML(FORMAT_LABELS[thread.format] || thread.format)}</span>
      </div>

      <h2 class="thread-title">${escapeHTML(thread.title)}</h2>
      ${thread.body ? `<p class="thread-body">${escapeHTML(thread.body)}</p>` : ""}

      <div class="media-preview ${thread.format} ${threadMediaHTML ? "has-media" : ""}">
        ${threadMediaHTML ? `<div class="media-gallery">${threadMediaHTML}</div>${mediaCaption}` : mediaCaption}
      </div>

      ${evolutionHTML}

      <div class="thread-actions">
        <button class="action-btn" data-action="insight" data-id="${escapeHTML(thread.id)}">
          💡 Aporta valor (${insightCount})
        </button>
        <button class="action-btn" data-action="bookmark" data-id="${escapeHTML(thread.id)}">
          ${isSaved ? "🔖 Guardado" : `🔖 Guardar (${bookmarkCount})`}
        </button>
        <button class="action-btn" data-action="share" data-id="${escapeHTML(thread.id)}">
          ↗ Compartir
        </button>
        <button class="action-btn" data-action="evolve" data-id="${escapeHTML(thread.id)}">
          🧵 Profundizar / Responder en hilo
        </button>
      </div>
    `;

    feedContainerEl.appendChild(card);
  });

  document.querySelectorAll(".action-btn").forEach((btn) => {
    btn.onclick = async () => {
      const id = btn.dataset.id;
      const action = btn.dataset.action;
      const thread = state.threads.find((t) => t.id === id);
      if (!thread) return;

      if (action === "bookmark") {
        await toggleSavedThread(id);
        return;
      }

      if (action === "share") {
        shareThread(thread);
        return;
      }

      if (action === "insight") {
        if (!requireSignedIn()) return;
        try {
          const updatedReactions = await apiRequest(`/api/threads/${id}/reactions`, {
            method: "POST",
            body: JSON.stringify({ type: action }),
          });
          thread.reactions = updatedReactions;
          renderFeed();
        } catch (err) {
          alert(`No se pudo registrar la reacción: ${err.message}`);
        }
      } else if (action === "evolve") {
        openReplyModal(thread);
      }
    };
  });

  document.querySelectorAll(".profile-link").forEach((btn) => {
    btn.onclick = () => openProfile(btn.dataset.profile);
  });
}

function getProfileInitials(name) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0].toLocaleUpperCase("es"))
    .join("");
}

function renderProfile(profile) {
  const bio = profile.bio || (
    profile.isCurrentUser
      ? "Aún no has añadido una biografía."
      : "Este usuario todavía no ha añadido una biografía."
  );
  const circlesHTML = profile.circles.length
    ? profile.circles.map((circle) => `<span class="profile-tag">${escapeHTML(circle)}</span>`).join("")
    : '<span class="profile-muted">Aún no participa en círculos.</span>';
  const formatsHTML = profile.formats.length
    ? profile.formats
      .map((format) => `<span class="profile-tag format-tag">${escapeHTML(FORMAT_LABELS[format] || format)}</span>`)
      .join("")
    : '<span class="profile-muted">Sin formatos publicados todavía.</span>';
  const activityHTML = profile.activity.length
    ? profile.activity.map((item) => {
      const date = item.createdAt
        ? new Date(item.createdAt).toLocaleDateString("es", { day: "numeric", month: "short", year: "numeric" })
        : "";
      const mediaHTML = renderMediaItems(item.mediaItems || []);
      return `
        <article class="profile-activity-card">
          <div class="profile-activity-meta">
            <span>${item.kind === "thread" ? "Inició un hilo" : "Aportó a un hilo"}</span>
            <span>${escapeHTML(date)}</span>
          </div>
          <h4>${escapeHTML(item.threadTitle)}</h4>
          ${item.kind === "reply" ? `<p class="profile-thread-context">En ${escapeHTML(item.circleName)}</p>` : ""}
          ${item.body ? `<p class="profile-activity-body">${escapeHTML(item.body)}</p>` : ""}
          ${mediaHTML ? `<div class="media-gallery profile-media-gallery">${mediaHTML}</div>` : ""}
          ${item.mediaLabel ? `<span class="media-caption">${escapeHTML(item.mediaLabel)}</span>` : ""}
          <div class="profile-activity-footer">
            <span class="format-pill">${escapeHTML(FORMAT_LABELS[item.format] || item.format)}</span>
            <span>${escapeHTML(item.circleName)}</span>
          </div>
        </article>
      `;
    }).join("")
    : '<div class="profile-empty">Todavía no hay actividad para mostrar.</div>';
  const actionHTML = profile.isCurrentUser && state.authEnabled
    ? `<div class="profile-actions">
        <button id="btn-edit-profile" class="btn-primary" type="button">Editar perfil</button>
        <button id="btn-logout" class="btn-outline" type="button">Cerrar sesión</button>
      </div>`
    : profile.followable
      ? `<div class="profile-actions">
          <button id="btn-follow-profile" class="btn-primary" type="button">${profile.isFollowing ? "Dejar de seguir" : "Seguir"}</button>
        </div>`
      : "";

  profileContentEl.innerHTML = `
    <div class="profile-cover"></div>
    <section class="profile-identity">
      <div class="profile-avatar">${escapeHTML(getProfileInitials(profile.author))}</div>
      <div class="profile-identity-copy">
        <p class="profile-eyebrow">${profile.isCurrentUser ? "TU PERFIL" : "PERFIL DE LA COMUNIDAD"}</p>
        <h3>${escapeHTML(profile.author)}</h3>
        <p class="profile-bio">${escapeHTML(bio)}</p>
      </div>
    </section>
    ${actionHTML}

    <section class="profile-stats" aria-label="Actividad del perfil">
      <div><strong>${profile.threadCount}</strong><span>Hilos iniciados</span></div>
      <div><strong>${profile.replyCount}</strong><span>Aportes a hilos</span></div>
      <div><strong>${profile.circles.length}</strong><span>Círculos</span></div>
      ${profile.followerCount !== undefined
        ? `<div><strong>${profile.followerCount}</strong><span>Seguidores</span></div>
           <div><strong>${profile.followingCount}</strong><span>Siguiendo</span></div>`
        : ""}
    </section>

    <div class="profile-info-grid">
      <section class="profile-info-card">
        <p class="profile-section-kicker">COMUNIDADES</p>
        <div class="profile-tags">${circlesHTML}</div>
      </section>
      <section class="profile-info-card">
        <p class="profile-section-kicker">FORMATOS QUE COMPARTE</p>
        <div class="profile-tags">${formatsHTML}</div>
      </section>
    </div>

    <section class="profile-activity">
      <div class="profile-section-heading">
        <div><p class="profile-section-kicker">SU RECORRIDO</p><h3>Actividad reciente</h3></div>
        <span>${profile.activity.length} aportes</span>
      </div>
      <div class="profile-activity-list">${activityHTML}</div>
    </section>
  `;

  const editButton = document.getElementById("btn-edit-profile");
  if (editButton) editButton.onclick = () => openProfileEditor(profile);
  const logoutButton = document.getElementById("btn-logout");
  if (logoutButton) logoutButton.onclick = logout;
  const followButton = document.getElementById("btn-follow-profile");
  if (followButton) {
    followButton.onclick = async () => {
      try {
        await apiRequest(`/api/profiles/${encodeURIComponent(profile.author)}/follow`, {
          method: profile.isFollowing ? "DELETE" : "POST",
        });
        await openProfile(profile.author);
      } catch (error) {
        alert(`No se pudo actualizar el seguimiento: ${error.message}`);
      }
    };
  }
}

function openProfileEditor(profile) {
  profileContentEl.innerHTML = `
    <form id="edit-profile-form" class="profile-edit-form">
      <label for="edit-profile-name">Nombre</label>
      <input id="edit-profile-name" class="input-field" maxlength="40" minlength="2" required value="${escapeHTML(state.currentUser.displayName)}" />
      <label for="edit-profile-bio">Biografía</label>
      <textarea id="edit-profile-bio" class="textarea-field" maxlength="280" rows="4" placeholder="Cuéntale a la comunidad qué te interesa...">${escapeHTML(profile.bio || "")}</textarea>
      <p class="profile-edit-hint">Hasta 280 caracteres. Tu nombre aparecerá junto a tus publicaciones.</p>
      <div class="profile-actions">
        <button class="btn-primary" type="submit">Guardar cambios</button>
        <button id="btn-cancel-profile-edit" class="btn-outline" type="button">Cancelar</button>
      </div>
      <p id="profile-edit-error" class="auth-message" role="alert"></p>
    </form>
  `;
  document.getElementById("btn-cancel-profile-edit").onclick = () => renderProfile(profile);
  document.getElementById("edit-profile-form").onsubmit = async (event) => {
    event.preventDefault();
    const errorEl = document.getElementById("profile-edit-error");
    try {
      const result = await apiRequest("/api/profiles/me", {
        method: "PATCH",
        body: JSON.stringify({
          displayName: document.getElementById("edit-profile-name").value,
          bio: document.getElementById("edit-profile-bio").value,
        }),
      });
      state.currentUser = result.user;
      updateAccountButton();
      await openProfile(result.user.displayName);
      await loadThreads();
    } catch (error) {
      errorEl.textContent = error.message;
    }
  };
}

async function openProfile(author) {
  profileModalEl.classList.remove("hidden");
  profileContentEl.innerHTML = `
    <div class="profile-loading"><span class="loading-indicator" aria-hidden="true"></span> Cargando perfil...</div>
  `;

  try {
    const profile = await apiRequest(`/api/profiles?author=${encodeURIComponent(author)}`);
    renderProfile(profile);
  } catch (error) {
    profileContentEl.innerHTML = `
      <div class="feed-message-card error-card">
        <span class="message-icon">!</span>
        <div><strong>No pudimos cargar el perfil</strong><p>${escapeHTML(error.message)}</p></div>
      </div>
    `;
  }
}

function closeProfile() {
  profileModalEl.classList.add("hidden");
}

async function toggleSavedThread(threadId) {
  const updatedSavedThreads = new Set(state.savedThreadIds);
  const wasSaved = updatedSavedThreads.has(threadId);

  if (state.authEnabled && !requireSignedIn()) return;

  try {
    if (state.authEnabled) {
      await apiRequest(`/api/saved-threads/${encodeURIComponent(threadId)}`, {
        method: wasSaved ? "DELETE" : "PUT",
      });
    }

    if (wasSaved) {
      updatedSavedThreads.delete(threadId);
    } else {
      updatedSavedThreads.add(threadId);
    }

    if (!state.authEnabled) {
      localStorage.setItem(SAVED_THREADS_KEY, JSON.stringify([...updatedSavedThreads]));
    }
    state.savedThreadIds = updatedSavedThreads;
    renderFeed();
  } catch (error) {
    console.error("No se pudo guardar la publicación:", error);
    alert(`No se pudo actualizar Guardados: ${error.message}`);
  }
}

async function shareThread(thread) {
  const shareURL = new URL(window.location.href);
  shareURL.searchParams.set("thread", thread.id);
  const shareData = {
    title: thread.title,
    text: thread.body,
    url: shareURL.toString(),
  };

  try {
    if (navigator.share) {
      await navigator.share(shareData);
    } else if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(shareData.url);
      alert("Enlace copiado. Ya puedes compartir este hilo.");
    } else {
      window.prompt("Copia el enlace para compartir este hilo:", shareData.url);
    }
  } catch (error) {
    if (error.name !== "AbortError") {
      console.error("No se pudo compartir el hilo:", error);
      alert("No se pudo compartir el hilo desde este navegador.");
    }
  }
}

document.getElementById("btn-close-profile").onclick = closeProfile;
document.getElementById("btn-my-profile").onclick = () => {
  if (state.currentUser) openProfile(state.currentUser.displayName);
  else if (state.authEnabled) openAuthModal("login");
  else openProfile("Tú");
};
document.getElementById("btn-close-auth").onclick = closeAuthModal;
document.getElementById("auth-switch").onclick = () => {
  openAuthModal(state.authMode === "login" ? "register" : "login");
};
authModalEl.addEventListener("click", (event) => {
  if (event.target === authModalEl) closeAuthModal();
});
authFormEl.onsubmit = async (event) => {
  event.preventDefault();
  const messageEl = document.getElementById("auth-message");
  const payload = {
    email: document.getElementById("auth-email").value,
    password: document.getElementById("auth-password").value,
  };
  if (state.authMode === "register") {
    payload.displayName = document.getElementById("auth-display-name").value;
  }

  try {
    const endpoint = state.authMode === "register" ? "/api/auth/register" : "/api/auth/login";
    const result = await apiRequest(endpoint, {
      method: "POST",
      body: JSON.stringify(payload),
    });
    state.authEnabled = true;
    state.currentUser = result.user;
    state.savedThreadIds.clear();
    closeAuthModal();
    updateAccountButton();
    await loadSavedThreads();
    await loadThreads();
  } catch (error) {
    messageEl.textContent = error.message;
  }
};
profileModalEl.addEventListener("click", (event) => {
  if (event.target === profileModalEl) closeProfile();
});

async function logout() {
  try {
    await apiRequest("/api/auth/logout", { method: "POST" });
    state.currentUser = null;
    state.savedThreadIds.clear();
    updateAccountButton();
    closeProfile();
    await loadThreads();
  } catch (error) {
    alert(`No se pudo cerrar sesión: ${error.message}`);
  }
}

// Publicar nuevo Hilo Vivo en el backend
document.getElementById("btn-publish").onclick = async () => {
  if (!requireSignedIn()) return;
  const titleEl = document.getElementById("thread-title");
  const bodyEl = document.getElementById("thread-body");
  const mediaEl = document.getElementById("thread-media");

  const title = titleEl.value.trim();
  const body = bodyEl.value.trim();
  const files = Array.from(threadFilesInput.files || []);
  if (!title || !body) {
    alert("Escribe un título y una descripción para iniciar el hilo.");
    return;
  }

  if (!validateSelectedFiles(files)) return;

  if (!state.activeCircleId) {
    alert("Selecciona o crea un círculo primero.");
    return;
  }

  try {
    await apiRequest("/api/threads", {
      method: "POST",
      body: createRequestBody({
        circleId: state.activeCircleId,
        title,
        format: state.selectedFormat,
        body,
        mediaLabel: mediaEl.value.trim() || (files.length ? "" : `${FORMAT_LABELS[state.selectedFormat]} • Contenido adjunto`),
      }, files),
    });

    titleEl.value = "";
    bodyEl.value = "";
    mediaEl.value = "";
    threadFilesInput.value = "";
    renderFileSelection(threadFilesInput, document.getElementById("thread-file-selection"));
    await loadThreads();
  } catch (err) {
    alert(`Error al publicar el hilo: ${err.message}`);
  }
};

function validateSelectedFiles(files) {
  if (files.length > 10) {
    alert("Puedes adjuntar hasta 10 archivos en una publicación.");
    return false;
  }

  if (files.some((file) => file.size > 50 * 1024 * 1024)) {
    alert("Cada archivo debe pesar 50 MB o menos.");
    return false;
  }

  return true;
}

configureMediaInput(
  threadFilesInput,
  document.getElementById("thread-files-help"),
  state.selectedFormat
);
threadFilesInput.addEventListener("change", () => {
  renderFileSelection(threadFilesInput, document.getElementById("thread-file-selection"));
});

// Selector de formato
document.querySelectorAll(".format-chip").forEach((chip) => {
  chip.onclick = () => {
    document.querySelectorAll(".format-chip").forEach((c) => c.classList.remove("active"));
    chip.classList.add("active");
    state.selectedFormat = chip.dataset.format;
    configureMediaInput(
      threadFilesInput,
      document.getElementById("thread-files-help"),
      state.selectedFormat
    );
    const selectedFiles = Array.from(threadFilesInput.files || []);
    if (state.selectedFormat !== "gallery" &&
        (selectedFiles.length > 1 || selectedFiles.some((file) => !file.type.startsWith("video/")))) {
      threadFilesInput.value = "";
      renderFileSelection(threadFilesInput, document.getElementById("thread-file-selection"));
    }
  };
});

// Selector de pestañas Mi Círculo / Explorar
function updateTabUI() {
  document.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.feed === state.currentFeed);
  });
}

document.querySelectorAll(".tab-btn").forEach((btn) => {
  btn.onclick = async () => {
    state.currentFeed = btn.dataset.feed;
    updateTabUI();
    renderCircles();
    await loadThreads();
  };
});

const feedSearchEl = document.getElementById("feed-search");
feedSearchEl.addEventListener("input", () => {
  state.searchQuery = feedSearchEl.value;
  renderFeed();
});

const feedFormatFilterEl = document.getElementById("feed-format-filter");
feedFormatFilterEl.addEventListener("change", () => {
  state.formatFilter = feedFormatFilterEl.value;
  renderFeed();
});

document.addEventListener("keydown", (event) => {
  const target = event.target;
  const isEditing = target instanceof HTMLElement &&
    (target.isContentEditable || ["INPUT", "TEXTAREA"].includes(target.tagName));

  if (event.key === "/" && !isEditing) {
    event.preventDefault();
    feedSearchEl.focus();
  } else if (event.key === "Escape" && !profileModalEl.classList.contains("hidden")) {
    closeProfile();
  } else if (event.key === "Escape" && document.activeElement === feedSearchEl) {
    feedSearchEl.value = "";
    state.searchQuery = "";
    renderFeed();
  }
});

// Crear nuevo Círculo en el backend
document.getElementById("btn-new-circle").onclick = async () => {
  if (!requireSignedIn()) return;
  const name = prompt("Nombre del nuevo Círculo comunitario:");
  if (!name || !name.trim()) return;
  const description = prompt("Descripción breve del círculo:") || "Espacio comunitario";

  try {
    const created = await apiRequest("/api/circles", {
      method: "POST",
      body: JSON.stringify({
        name: name.trim(),
        description: description.trim(),
      }),
    });

    state.activeCircleId = created.id;
    state.currentFeed = "circle";
    updateTabUI();
    await loadCircles();
    renderCircles();
    await loadThreads();
  } catch (err) {
    alert(`Error al crear el círculo: ${err.message}`);
  }
};

// Modal para continuar / evolucionar un hilo
function openReplyModal(thread) {
  state.replyingThreadId = thread.id;
  document.getElementById("modal-thread-title").textContent = `Evolucionar: "${thread.title}"`;
  document.getElementById("reply-body").value = "";
  replyFilesInput.value = "";
  renderFileSelection(replyFilesInput, document.getElementById("reply-file-selection"));
  replyModalEl.classList.remove("hidden");
}

document.getElementById("btn-close-modal").onclick = () => {
  replyModalEl.classList.add("hidden");
  replyFilesInput.value = "";
  renderFileSelection(replyFilesInput, document.getElementById("reply-file-selection"));
};

document.querySelectorAll(".reply-format-chip").forEach((chip) => {
  chip.onclick = () => {
    document.querySelectorAll(".reply-format-chip").forEach((c) => c.classList.remove("active"));
    chip.classList.add("active");
    state.selectedReplyFormat = chip.dataset.format;
    configureMediaInput(
      replyFilesInput,
      document.getElementById("reply-files-help"),
      state.selectedReplyFormat
    );
    const selectedFiles = Array.from(replyFilesInput.files || []);
    if (state.selectedReplyFormat !== "gallery" &&
        (selectedFiles.length > 1 || selectedFiles.some((file) => !file.type.startsWith("video/")))) {
      replyFilesInput.value = "";
      renderFileSelection(replyFilesInput, document.getElementById("reply-file-selection"));
    }
  };
});

configureMediaInput(
  replyFilesInput,
  document.getElementById("reply-files-help"),
  state.selectedReplyFormat
);
replyFilesInput.addEventListener("change", () => {
  renderFileSelection(replyFilesInput, document.getElementById("reply-file-selection"));
});

document.getElementById("btn-submit-reply").onclick = async () => {
  if (!requireSignedIn()) return;
  const body = document.getElementById("reply-body").value.trim();
  const files = Array.from(replyFilesInput.files || []);
  if (!state.replyingThreadId) return;
  if (!body && files.length === 0) {
    alert("Escribe un aporte o adjunta un archivo.");
    return;
  }
  if (!validateSelectedFiles(files)) return;

  try {
    await apiRequest(`/api/threads/${state.replyingThreadId}/posts`, {
      method: "POST",
      body: createRequestBody({
        format: state.selectedReplyFormat,
        body,
      }, files),
    });

    replyModalEl.classList.add("hidden");
    replyFilesInput.value = "";
    renderFileSelection(replyFilesInput, document.getElementById("reply-file-selection"));
    await loadThreads();
  } catch (err) {
    alert(`Error al añadir al hilo: ${err.message}`);
  }
};

// Inicialización
async function init() {
  try {
    const account = await apiRequest("/api/auth/me");
    state.authEnabled = account.enabled;
    state.currentUser = account.user;
    updateAccountButton();
    if (state.authEnabled && state.currentUser) {
      await loadSavedThreads();
    } else if (state.authEnabled) {
      state.savedThreadIds.clear();
    }

    const sharedThreadId = new URLSearchParams(window.location.search).get("thread");
    if (sharedThreadId) {
      state.currentFeed = "explore";
      updateTabUI();
    }

    await loadCircles();
    renderCircles();
    await loadThreads();
    if (sharedThreadId) {
      const sharedThread = document.getElementById(`thread-${sharedThreadId}`);
      if (sharedThread) {
        sharedThread.classList.add("shared-highlight");
        sharedThread.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    }
  } catch (err) {
    console.error("Error inicializando app:", err);
    activeCircleHeaderEl.textContent = "Sin conexión con el backend";
    feedContainerEl.innerHTML = `
      <div class="thread-card">
        <p class="thread-body">Revisa que <code>API_BASE_URL</code> apunte a tu URL de Render y que <code>/health</code> responda correctamente.</p>
      </div>
    `;
  }
}

init();