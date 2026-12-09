const DEFAULT_API_BASE_URL = "https://app-nrq8.onrender.com";
const API_BASE_URL =
  new URLSearchParams(window.location.search).get("api") ||
  window.API_BASE_URL ||
  (window.location.hostname === "app-assets.androidplatform.net" || window.location.protocol === "file:"
    ? DEFAULT_API_BASE_URL
    : (window.location.protocol === "http:" || window.location.protocol === "https:")
      ? ""
      : DEFAULT_API_BASE_URL);
window.API_BASE_URL = API_BASE_URL;
const SAVED_THREADS_KEY = "el-hilo-vivo:saved-threads";
const LIKED_THREADS_KEY = "nexa:liked-threads";
const PROFILE_IMAGE_MAX_BYTES = 5 * 1024 * 1024;
const PROFILE_IMAGE_ACCEPT = "image/jpeg,image/png,image/webp,image/gif,image/avif";

function readSavedThreads() {
  try {
    const stored = JSON.parse(localStorage.getItem(SAVED_THREADS_KEY) || "[]");
    return new Set(Array.isArray(stored) ? stored.filter((id) => typeof id === "string") : []);
  } catch (error) {
    console.error("No se pudieron leer los hilos guardados:", error);
    return new Set();
  }
}

function readLikedThreads() {
  try {
    const stored = JSON.parse(localStorage.getItem(LIKED_THREADS_KEY) || "[]");
    return new Set(Array.isArray(stored) ? stored.filter((id) => typeof id === "string") : []);
  } catch (error) {
    console.error("No se pudieron leer los me gusta:", error);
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
  stories: [],
  storyGroups: [],
  activeStoryGroupIndex: 0,
  activeStoryIndex: 0,
  isLoading: false,
  loadError: null,
  searchQuery: "",
  formatFilter: "all",
  savedThreadIds: readSavedThreads(),
  likedThreadIds: readLikedThreads(),
  authEnabled: false,
  currentUser: null,
  authMode: "login",
  pushPublicKey: "",
  pushConfigurationError: "",
  activeConversationId: null,
  activeConversationUpdatedAt: null,
  activeConversation: null,
  selectedMessageId: null,
  conversationListFilter: "all",
  messagingPreferences: {
    allowFrom: "everyone",
    notificationsEnabled: true,
    soundEnabled: true,
  },
  privateCallsEnabled: false,
  activeReport: null,
  seenMessageNotificationIds: new Set(),
  messageNotificationOwnerId: null,
};

const FORMAT_LABELS = {
  clip: "⚡ Clip Corto",
  gallery: "🖼️ Galería / Historia",
  long_video: "🎬 Video Largo",
};
const PUSH_PERMISSION_ATTEMPTED_KEY = "nexa:push-permission-attempted";

// Referencias DOM
const circlesListEl = document.getElementById("circles-list");
const appShellEl = document.querySelector(".app-shell");
const activeCircleHeaderEl = document.getElementById("active-circle-header");
const feedContainerEl = document.getElementById("feed-container");
const storiesListEl = document.getElementById("stories-list");
const storiesStatusEl = document.getElementById("stories-status");
const createPostModalEl = document.getElementById("create-post-modal");
const storyCreateModalEl = document.getElementById("story-create-modal");
const storyViewerModalEl = document.getElementById("story-viewer-modal");
const storyMediaInput = document.getElementById("story-media");
const storyCreateFormEl = document.getElementById("story-create-form");
const storyViewerContentEl = document.getElementById("story-viewer-content");
const storyViewerProgressEl = document.getElementById("story-viewer-progress");
const storyViewerAuthorEl = document.getElementById("story-viewer-author");
const storyViewerTimeEl = document.getElementById("story-viewer-time");
const replyModalEl = document.getElementById("reply-modal");
const profileModalEl = document.getElementById("profile-modal");
const profileContentEl = document.getElementById("profile-content");
const settingsModalEl = document.getElementById("settings-modal");
const creatorDashboardModalEl = document.getElementById("creator-dashboard-modal");
const authModalEl = document.getElementById("auth-modal");
const authFormEl = document.getElementById("auth-form");
const messagesModalEl = document.getElementById("messages-modal");
const messagesDialogEl = document.querySelector(".messages-dialog");
const conversationHeadingContentEl = document.getElementById("conversation-heading-content");
const communitiesModalEl = document.getElementById("communities-modal");
const communitiesModalListEl = document.getElementById("communities-modal-list");
const createCommunityFormEl = document.getElementById("create-community-form");
const notificationsModalEl = document.getElementById("notifications-modal");
const reportModalEl = document.getElementById("report-modal");
const messageToastRegionEl = document.getElementById("message-toast-region");
const threadFilesInput = document.getElementById("thread-files");
const replyFilesInput = document.getElementById("reply-files");

function getUploadedVideos(node) {
  if (!(node instanceof Element)) return [];
  const videos = Array.from(node.querySelectorAll("video[data-autoplay]"));
  if (node.matches("video[data-autoplay]")) videos.unshift(node);
  return videos;
}

const registeredUploadedVideos = new WeakSet();
const uploadedVideoWatchTrackers = new WeakMap();
const uploadedVideoObserver = "IntersectionObserver" in window
  ? new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      const video = entry.target;
      if (!entry.isIntersecting || entry.intersectionRatio < 0.35) {
        video.dataset.monetizationVisible = "false";
        video.pause();
        return;
      }

      video.dataset.monetizationVisible = "true";
      document.querySelectorAll("video[data-autoplay]").forEach((otherVideo) => {
        if (otherVideo !== video) otherVideo.pause();
      });

      const playRequest = video.play();
      if (playRequest) {
        playRequest.catch((error) => {
          if (error.name !== "AbortError") {
            console.warn("No se pudo iniciar automáticamente el video:", error);
          }
        });
      }
    });
  }, { threshold: 0.35 })
  : null;

async function reportCreatorVideoWatch(video, tracker, force = false) {
  if (!state.authEnabled || !state.currentUser || !video.dataset.creatorThreadId) return;
  const watchedSeconds = Math.floor(tracker.watchedSeconds);
  if (watchedSeconds <= tracker.reportedSeconds ||
      (!force && watchedSeconds - tracker.reportedSeconds < 5) ||
      tracker.reporting) {
    return;
  }
  const durationSeconds = Math.ceil(video.duration);
  if (!Number.isFinite(durationSeconds) || durationSeconds < 1 || durationSeconds > 14400) return;

  tracker.reporting = true;
  try {
    await apiRequest("/api/creator/metrics/video-watch", {
      method: "POST",
      body: JSON.stringify({
        threadId: video.dataset.creatorThreadId,
        postId: video.dataset.creatorPostId || "",
        sessionId: tracker.sessionId,
        durationSeconds,
        watchedSeconds,
      }),
    });
    tracker.reportedSeconds = watchedSeconds;
  } catch (error) {
    console.warn("No se pudo registrar el tiempo de reproducción:", error);
  } finally {
    tracker.reporting = false;
  }
}

function registerUploadedVideo(video) {
  if (registeredUploadedVideos.has(video)) return;
  registeredUploadedVideos.add(video);
  video.muted = true;
  video.playsInline = true;
  video.dataset.monetizationVisible = "false";
  if (video.dataset.creatorThreadId) {
    const tracker = {
      sessionId: crypto.randomUUID(),
      watchedSeconds: 0,
      lastProgressAt: null,
      reportedSeconds: 0,
      reporting: false,
    };
    uploadedVideoWatchTrackers.set(video, tracker);
    video.addEventListener("play", () => {
      tracker.lastProgressAt = performance.now();
    });
    video.addEventListener("timeupdate", () => {
      const now = performance.now();
      if (video.paused || document.visibilityState !== "visible" ||
          video.dataset.monetizationVisible !== "true" ||
          !state.authEnabled || !state.currentUser) {
        tracker.lastProgressAt = null;
        return;
      }
      if (tracker.lastProgressAt !== null) {
        tracker.watchedSeconds += Math.min(1, Math.max(0, (now - tracker.lastProgressAt) / 1000));
      }
      tracker.lastProgressAt = now;
      void reportCreatorVideoWatch(video, tracker);
    });
    video.addEventListener("pause", () => {
      tracker.lastProgressAt = null;
      void reportCreatorVideoWatch(video, tracker, true);
    });
  }

  if (uploadedVideoObserver) {
    uploadedVideoObserver.observe(video);
  } else {
    video.autoplay = true;
  }
}

const uploadedVideoContentObserver = new MutationObserver((records) => {
  records.forEach((record) => {
    record.addedNodes.forEach((node) => {
      getUploadedVideos(node).forEach(registerUploadedVideo);
    });
    record.removedNodes.forEach((node) => {
      getUploadedVideos(node).forEach((video) => {
        video.pause();
        uploadedVideoObserver?.unobserve(video);
        registeredUploadedVideos.delete(video);
      });
    });
  });
});

[feedContainerEl, profileContentEl].forEach((container) => {
  if (!container) return;
  uploadedVideoContentObserver.observe(container, { childList: true, subtree: true });
  getUploadedVideos(container).forEach(registerUploadedVideo);
});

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
  document.getElementById("btn-moderation").hidden = !state.currentUser?.isModerator;
  if (name && state.currentUser.avatarUrl) {
    const image = document.createElement("img");
    image.src = state.currentUser.avatarUrl;
    image.alt = "";
    avatar.replaceChildren(image);
  } else {
    avatar.textContent = name ? getProfileInitials(name) : state.authEnabled ? "↗" : "T";
  }
  label.textContent = name ? "Mi perfil" : state.authEnabled ? "Entrar" : "Mi perfil";
  button.setAttribute(
    "aria-label",
    name || !state.authEnabled ? "Abrir mi perfil" : "Iniciar sesión o crear cuenta"
  );
}

function openAuthModal(mode = "login") {
  state.authMode = mode;
  if (state.authEnabled && !state.pushPublicKey) void loadPushPublicKey();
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
    mode === "register" ? "Únete a Nexus" : "Qué bueno verte";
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

function requireSocialAccount() {
  if (!state.authEnabled) {
    alert("Configura PostgreSQL en el servidor para activar esta función.");
    return false;
  }
  return requireSignedIn();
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

function renderMediaItems(items, threadId = "", postId = "") {
  return items.map((item) => {
    const url = /^https?:\/\//i.test(item.url) ? item.url : `${API_BASE_URL}${item.url}`;
    const safeURL = escapeHTML(url);
    if (item.mediaType.startsWith("video/")) {
      const creatorThreadAttribute = threadId
        ? `data-creator-thread-id="${escapeHTML(threadId)}" data-creator-post-id="${escapeHTML(postId)}"`
        : "";
      return `<video controls muted playsinline preload="metadata" data-autoplay="visible" ${creatorThreadAttribute}><source src="${safeURL}" type="${escapeHTML(item.mediaType)}">Tu navegador no puede reproducir este video.</video>`;
    }

    return `<img src="${safeURL}" alt="Contenido compartido por la comunidad" loading="lazy" />`;
  }).join("");
}

// Cargar círculos desde el backend
async function loadCircles() {
  const circles = await apiRequest("/api/circles");
  state.circles = circles;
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
    if (!state.authEnabled) {
      threads.forEach((thread) => {
        if (!state.likedThreadIds.has(thread.id)) return;
        thread.likedByMe = true;
        thread.reactions = thread.reactions || {};
        thread.reactions.insight = (thread.reactions.insight ?? 0) + 1;
      });
    }
    state.threads = threads;
  } catch (err) {
    console.error("Error cargando hilos:", err);
    state.loadError = `No se pudo conectar con el backend (${err.message}). Revisa la URL de Render o espera unos segundos si el servicio estaba dormido.`;
  } finally {
    state.isLoading = false;
    renderFeed();
  }
}

async function loadStories() {
  try {
    const stories = await apiRequest("/api/stories");
    if (!Array.isArray(stories)) {
      throw new Error("La respuesta de estados no tiene un formato válido.");
    }
    state.stories = stories;
    renderStories();
    storiesStatusEl.textContent = "";
  } catch (error) {
    console.error("No se pudieron cargar los estados:", error);
    storiesStatusEl.textContent = "No se pudieron actualizar los estados.";
    if (state.stories.length === 0) {
      storiesListEl.innerHTML = `<p class="social-empty">No se pudieron cargar los estados. Inténtalo de nuevo más tarde.</p>`;
    }
  }
}

function getStoryAvatarMarkup(name, avatarUrl) {
  const contents = avatarUrl
    ? `<img src="${escapeHTML(avatarUrl)}" alt="" loading="lazy" />`
    : escapeHTML(getProfileInitials(name));
  return `<span class="story-avatar" aria-hidden="true">${contents}</span>`;
}

function renderStories() {
  const groups = [];
  const groupMap = new Map();
  state.stories.forEach((story) => {
    const key = story.authorUserId || story.author;
    let group = groupMap.get(key);
    if (!group) {
      group = { author: story.author, isOwn: false, stories: [] };
      groupMap.set(key, group);
      groups.push(group);
    }
    group.isOwn = group.isOwn || Boolean(story.isOwn);
    group.stories.push(story);
  });

  const ownGroupIndex = groups.findIndex((group) => group.isOwn);
  if (ownGroupIndex > 0) groups.unshift(groups.splice(ownGroupIndex, 1)[0]);
  state.storyGroups = groups;

  const ownGroup = groups.find((group) => group.isOwn);
  const ownStory = ownGroup?.stories[0];
  const ownAvatar = ownStory?.authorAvatarUrl || state.currentUser?.avatarUrl || "";
  const ownTile = ownGroup
    ? `<div class="story-tile">
        <button class="story-bubble-button ${ownGroup.stories.every((story) => story.seen) ? "seen" : ""}" type="button" data-story-group="0" aria-label="Ver tu estado">
          ${getStoryAvatarMarkup(state.currentUser?.displayName || "Tú", ownAvatar)}
        </button>
        <span class="story-label">Tu estado</span>
        <button class="story-add-button" type="button" data-create-story="true" aria-label="Añadir otro estado">+</button>
      </div>`
    : `<div class="story-tile">
        <button class="story-bubble-button seen" type="button" data-create-story="true" aria-label="Añadir tu primer estado">
          ${getStoryAvatarMarkup(state.currentUser?.displayName || "Tú", ownAvatar)}
        </button>
        <span class="story-label">Tu estado</span>
        <button class="story-add-button" type="button" data-create-story="true" aria-label="Añadir estado">+</button>
      </div>`;

  const otherTiles = groups.map((group, index) => {
    if (group.isOwn) return "";
    const firstStory = group.stories[0];
    const unseen = group.stories.some((story) => !story.seen);
    return `<div class="story-tile">
      <button class="story-bubble-button ${unseen ? "" : "seen"}" type="button" data-story-group="${index}" aria-label="Ver estado de ${escapeHTML(group.author)}">
        ${getStoryAvatarMarkup(group.author, firstStory.authorAvatarUrl)}
      </button>
      <span class="story-label">${escapeHTML(group.author)}</span>
    </div>`;
  }).join("");

  storiesListEl.innerHTML = `${ownTile}${otherTiles}`;
}

let storyCreateReturnFocus = null;

function openStoryCreateModal(trigger) {
  if (!requireSignedIn()) return;
  storyCreateReturnFocus = trigger instanceof HTMLElement ? trigger : null;
  document.getElementById("story-create-message").textContent = "";
  storyCreateModalEl.classList.remove("hidden");
  document.getElementById("story-text").focus();
}

function closeStoryCreateModal() {
  storyCreateModalEl.classList.add("hidden");
  if (storyCreateReturnFocus?.isConnected) storyCreateReturnFocus.focus();
  storyCreateReturnFocus = null;
}

let storyReturnFocus = null;

function openStoryViewer(groupIndex, trigger) {
  if (!state.storyGroups[groupIndex]) return;
  state.activeStoryGroupIndex = groupIndex;
  state.activeStoryIndex = 0;
  storyReturnFocus = trigger instanceof HTMLElement ? trigger : null;
  storyViewerModalEl.classList.remove("hidden");
  renderStoryViewer();
}

function closeStoryViewer() {
  storyViewerModalEl.classList.add("hidden");
  if (storyReturnFocus?.isConnected) storyReturnFocus.focus();
  storyReturnFocus = null;
}

function renderStoryViewer() {
  const group = state.storyGroups[state.activeStoryGroupIndex];
  const story = group?.stories[state.activeStoryIndex];
  if (!group || !story) {
    closeStoryViewer();
    return;
  }

  const avatar = getStoryAvatarMarkup(group.author, story.authorAvatarUrl);
  storyViewerAuthorEl.innerHTML = `${avatar}<span>${escapeHTML(group.author)}</span>`;
  const createdAt = new Date(story.createdAt);
  storyViewerTimeEl.textContent = Number.isNaN(createdAt.getTime())
    ? ""
    : new Intl.DateTimeFormat("es", { hour: "2-digit", minute: "2-digit" }).format(createdAt);
  storyViewerProgressEl.innerHTML = group.stories.map((_item, index) =>
    `<span class="story-progress-segment ${index < state.activeStoryIndex ? "is-seen" : index === state.activeStoryIndex ? "is-current" : ""}"></span>`
  ).join("");

  const mediaItems = Array.isArray(story.mediaItems) ? story.mediaItems : [];
  const mediaMarkup = mediaItems.length
    ? `<div class="story-viewer-media">${renderMediaItems(mediaItems)}</div>`
    : "";
  const bodyMarkup = story.body
    ? `<p class="story-viewer-copy">${escapeHTML(story.body)}</p>`
    : "";
  storyViewerContentEl.innerHTML = `${mediaMarkup}${bodyMarkup}`;
  document.getElementById("btn-story-previous").disabled =
    state.activeStoryGroupIndex === 0 && state.activeStoryIndex === 0;
  document.getElementById("btn-story-next").disabled =
    state.activeStoryGroupIndex === state.storyGroups.length - 1 &&
    state.activeStoryIndex === group.stories.length - 1;

  if (!story.isOwn && !story.seen) {
    story.seen = true;
    if (group.stories.every((item) => item.seen)) {
      storiesListEl.querySelector(`[data-story-group="${state.activeStoryGroupIndex}"]`)
        ?.classList.add("seen");
    }
    if (!state.authEnabled || state.currentUser) {
      apiRequest(`/api/stories/${encodeURIComponent(story.id)}/views`, { method: "POST" })
        .catch((error) => {
          console.error("No se pudo guardar la visualización del estado:", error);
          storiesStatusEl.textContent = "No se pudo guardar que viste este estado.";
        });
    }
  }
}

function moveStory(direction) {
  const group = state.storyGroups[state.activeStoryGroupIndex];
  if (!group) return;

  if (direction > 0) {
    if (state.activeStoryIndex < group.stories.length - 1) {
      state.activeStoryIndex += 1;
    } else if (state.activeStoryGroupIndex < state.storyGroups.length - 1) {
      state.activeStoryGroupIndex += 1;
      state.activeStoryIndex = 0;
    } else {
      closeStoryViewer();
      return;
    }
  } else if (state.activeStoryIndex > 0) {
    state.activeStoryIndex -= 1;
  } else if (state.activeStoryGroupIndex > 0) {
    state.activeStoryGroupIndex -= 1;
    state.activeStoryIndex = state.storyGroups[state.activeStoryGroupIndex].stories.length - 1;
  } else {
    return;
  }

  renderStoryViewer();
}

// Renderizar barra lateral de Círculos
function renderCircles() {
  circlesListEl.innerHTML = "";
  const circleCount = String(state.circles.length).padStart(2, "0");
  document.getElementById("circles-count").textContent = circleCount;
  document.getElementById("stat-circle-count").textContent = circleCount;
  document.getElementById("circle-empty-state").hidden = state.circles.length > 0;
  state.circles.forEach((circle) => {
    const btn = document.createElement("button");
    btn.className = `circle-item ${circle.id === state.activeCircleId ? "active" : ""}`;
    btn.type = "button";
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
  communitiesModalListEl.innerHTML = state.circles.length
    ? state.circles.map((circle) => `
      <button class="community-picker-option ${circle.id === state.activeCircleId ? "is-active" : ""}" type="button" data-community-id="${escapeHTML(circle.id)}">
        <span class="community-picker-mark" aria-hidden="true">✦</span>
        <span><strong>${escapeHTML(circle.name)}</strong><small>${escapeHTML(circle.description)}</small></span>
      </button>
    `).join("")
    : '<p class="community-picker-empty">Todavía no hay comunidades. Crea la primera y dale forma con tus ideas.</p>';

  const activeCircle = state.circles.find((c) => c.id === state.activeCircleId);
  activeCircleHeaderEl.textContent =
    state.currentFeed === "circle"
      ? activeCircle ? `Comunidad activa: ${activeCircle.name}` : "Para ti"
      : state.currentFeed === "saved"
        ? "Tus publicaciones guardadas"
        : "Explorando publicaciones de toda la red";
  updateDashboardMetrics();
}

function openCommunitiesModal() {
  renderCircles();
  document.getElementById("community-create-message").textContent = "";
  communitiesModalEl.classList.remove("hidden");
  document.getElementById("community-name").focus();
}

function closeCommunitiesModal() {
  communitiesModalEl.classList.add("hidden");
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
  document.getElementById("rail-circle-name").textContent = activeCircle?.name || "Tu comunidad";
  document.getElementById("rail-circle-description").textContent =
    activeCircle?.description || "Las comunidades aparecerán aquí cuando las crees o te unas.";
  document.getElementById("rail-thread-count").textContent = circleThreads.length;
  document.getElementById("rail-reply-count").textContent = replyCount;
  document.getElementById("feed-heading-title").textContent =
    state.currentFeed === "circle"
      ? activeCircle?.name || "Para ti"
      : state.currentFeed === "saved"
        ? "Guardados"
        : "Explorar";
  document.getElementById("feed-summary").textContent =
    state.currentFeed === "circle"
        ? activeCircle
          ? `Publicaciones de ${activeCircle.name}.`
          : "Ideas y momentos recientes de toda la comunidad."
      : state.currentFeed === "saved"
        ? "Hilos que guardaste para volver a ellos."
          : "Descubre publicaciones y personas nuevas.";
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
        <span class="message-icon" aria-hidden="true">✦</span>
        <div>
          <strong>${state.currentFeed === "saved" ? "Aún no tienes guardados" : state.circles.length ? "Tu feed empieza aquí" : "La comunidad empieza contigo"}</strong>
          <p>${state.currentFeed === "saved"
    ? "Guarda publicaciones interesantes para encontrarlas aquí."
    : state.circles.length
      ? "Cuando publiques, tus ideas aparecerán aquí."
      : "Todavía no hay publicaciones. Crea una comunidad para iniciar conversaciones y descubrir ideas."}</p>
          ${state.currentFeed !== "saved" && !state.circles.length
    ? '<button class="empty-state-create" type="button" data-create-community>Crear comunidad</button>'
    : ""}
        </div>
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
                const postMediaHTML = renderMediaItems(post.mediaItems || [], thread.id, post.id);
                return `
              <div class="sub-post">
                <div class="sub-post-header">
                  <span>
                    <button class="profile-link" type="button" data-profile="${escapeHTML(post.author)}">${escapeHTML(post.author)}</button>
                    • ${escapeHTML(FORMAT_LABELS[post.format] || post.format)}
                  </span>
                  <button class="report-inline" type="button" data-report-type="post" data-report-id="${escapeHTML(post.id)}" aria-label="Reportar aporte">⚑</button>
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
    const isLiked = state.authEnabled
      ? Boolean(thread.likedByMe)
      : state.likedThreadIds.has(thread.id);
    const isSaved = state.savedThreadIds.has(thread.id);
    const threadMediaHTML = renderMediaItems(thread.mediaItems || [], thread.id);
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
        <button class="action-btn ${isLiked ? "is-liked" : ""}" data-action="insight" data-id="${escapeHTML(thread.id)}" aria-pressed="${isLiked}">
          ❤️ Me gusta (${insightCount})
        </button>
        <button class="action-btn" data-action="bookmark" data-id="${escapeHTML(thread.id)}">
          ${isSaved ? "🔖 Guardado" : `🔖 Guardar (${bookmarkCount})`}
        </button>
        <button class="action-btn" data-action="share" data-id="${escapeHTML(thread.id)}">
          ↗ Compartir
        </button>
        <button class="action-btn" data-action="report" data-id="${escapeHTML(thread.id)}">
          ⚑ Reportar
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

      if (action === "report") {
        openReportForm("thread", id, "este hilo");
        return;
      }

      if (action === "insight") {
        if (!state.authEnabled) {
          const updatedLikedThreads = new Set(state.likedThreadIds);
          const wasLiked = updatedLikedThreads.has(id);
          if (wasLiked) updatedLikedThreads.delete(id);
          else updatedLikedThreads.add(id);

          try {
            localStorage.setItem(LIKED_THREADS_KEY, JSON.stringify([...updatedLikedThreads]));
          } catch (err) {
            alert(`No se pudo guardar el me gusta: ${err.message}`);
            return;
          }

          state.likedThreadIds = updatedLikedThreads;
          thread.likedByMe = !wasLiked;
          thread.reactions = {
            ...thread.reactions,
            insight: Math.max(0, (thread.reactions?.insight ?? 0) + (wasLiked ? -1 : 1)),
          };
          renderFeed();
          return;
        }
        if (!requireSignedIn()) return;
        try {
          const updatedReactions = await apiRequest(`/api/threads/${id}/reactions`, {
            method: "POST",
            body: JSON.stringify({ type: action }),
          });
          thread.reactions = updatedReactions;
          if (typeof updatedReactions.liked === "boolean") {
            thread.likedByMe = updatedReactions.liked;
          }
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
  document.querySelectorAll(".report-inline").forEach((btn) => {
    btn.onclick = () => openReportForm("post", btn.dataset.reportId, "este aporte");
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
      const mediaHTML = renderMediaItems(item.mediaItems || [], item.threadId, item.postId);
      return `
        <article class="profile-activity-card" data-profile-kind="${escapeHTML(item.kind)}" data-profile-format="${escapeHTML(item.format)}">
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
  const friendshipStatus = profile.friendshipStatus || "none";
  const creatorModeEnabled = Boolean(
    profile.isCurrentUser && state.currentUser?.creatorModeEnabled
  );
  const creatorModeSettingsHTML = profile.isCurrentUser && state.authEnabled
    ? `
      <section class="creator-mode-settings">
        <div>
          <strong>${creatorModeEnabled ? "Modo creador activado" : "Perfil normal"}</strong>
          <p>${creatorModeEnabled
            ? "Tienes acceso a estadísticas para seguir tu crecimiento. Puedes volver al perfil normal cuando quieras."
            : "Comparte fotos, videos, conversa y haz directos. Activa el modo creador si quieres consultar estadísticas y enfocarte en crecer."}
            La monetización no está activa; si se ofrece en el futuro, dependerá de requisitos que Nexus publique.</p>
        </div>
        <button id="btn-toggle-creator-mode" class="btn-outline" type="button">
          ${creatorModeEnabled ? "Volver al perfil normal" : "Activar modo creador"}
        </button>
      </section>
    `
    : "";
  const friendActions = {
    none: '<button class="btn-outline" type="button" data-friend-action="send">Agregar amigo</button>',
    request_sent: '<button class="btn-outline" type="button" data-friend-action="cancel">Cancelar solicitud</button>',
    request_received: `
      <button class="btn-primary" type="button" data-friend-action="accept">Aceptar solicitud</button>
      <button class="btn-outline" type="button" data-friend-action="reject">Rechazar</button>
    `,
    friends: `
      <span class="profile-friend-status">Amigos</span>
      <button class="btn-outline" type="button" data-friend-action="remove">Eliminar amigo</button>
    `,
  };
  let actionHTML = "";
  if (profile.isCurrentUser && state.authEnabled) {
    actionHTML = `<div class="profile-actions">
      ${creatorModeEnabled
        ? '<button id="btn-creator-dashboard" class="btn-outline" type="button">Panel de creador</button>'
        : ""}
      <button id="btn-edit-profile" class="btn-primary" type="button">Editar perfil</button>
      <button id="btn-logout" class="btn-outline" type="button">Cerrar sesión</button>
    </div>`;
  } else if (profile.userId && state.currentUser) {
    actionHTML = `<div class="profile-actions">
      ${profile.followable ? `<button id="btn-follow-profile" class="btn-primary" type="button">${profile.isFollowing ? "Dejar de seguir" : "Seguir"}</button>` : ""}
      ${profile.canMessage ? friendActions[friendshipStatus] || friendActions.none : ""}
      ${profile.canMessage ? '<button id="btn-message-profile" class="btn-outline" type="button">Enviar mensaje</button>' : ""}
      <button id="btn-block-profile" class="btn-outline" type="button">${profile.isBlocked ? "Desbloquear" : "Bloquear"}</button>
      <button id="btn-report-profile" class="report-link" type="button">Reportar cuenta</button>
    </div>`;
  }

  profileContentEl.innerHTML = `
    <div class="profile-cover ${profile.bannerUrl ? "has-banner" : ""}">${profile.bannerUrl
      ? `<img src="${escapeHTML(profile.bannerUrl)}" alt="Foto de portada de ${escapeHTML(profile.author)}">`
      : ""}</div>
    <section class="profile-identity">
      <div class="profile-avatar">${profile.avatarUrl
        ? `<img src="${escapeHTML(profile.avatarUrl)}" alt="Foto de perfil de ${escapeHTML(profile.author)}">`
        : escapeHTML(getProfileInitials(profile.author))}</div>
      <div class="profile-identity-copy">
        <p class="profile-eyebrow">${profile.isCurrentUser ? "TU PERFIL" : "PERFIL DE LA COMUNIDAD"}</p>
        <h3>${escapeHTML(profile.author)}</h3>
        <p class="profile-bio">${escapeHTML(bio)}</p>
      </div>
    </section>
    ${creatorModeSettingsHTML}
    ${actionHTML}

    <section class="profile-stats" aria-label="Actividad del perfil">
      <div><strong>${profile.threadCount}</strong><span>Publicaciones</span></div>
      <div><strong>${profile.followerCount ?? 0}</strong><span>Seguidores</span></div>
      <div><strong>${profile.followingCount ?? 0}</strong><span>Siguiendo</span></div>
    </section>

    <nav class="profile-tabs" role="tablist" aria-label="Contenido del perfil">
      <button type="button" class="is-active" data-profile-tab="posts" role="tab" aria-selected="true">Publicaciones</button>
      <button type="button" data-profile-tab="videos" role="tab" aria-selected="false">Videos</button>
      <button type="button" data-profile-tab="communities" role="tab" aria-selected="false">Comunidades</button>
    </nav>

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
      <p class="profile-empty profile-filter-empty" hidden></p>
    </section>
  `;
  document.getElementById("profile-modal-heading").textContent = profile.author;

  profileContentEl.querySelectorAll("[data-profile-tab]").forEach((button) => {
    button.addEventListener("click", () => {
      const selectedTab = button.dataset.profileTab;
      profileContentEl.querySelectorAll("[data-profile-tab]").forEach((tab) => {
        const selected = tab === button;
        tab.classList.toggle("is-active", selected);
        tab.setAttribute("aria-selected", String(selected));
      });

      const infoGrid = profileContentEl.querySelector(".profile-info-grid");
      const activitySection = profileContentEl.querySelector(".profile-activity");
      const isCommunitiesTab = selectedTab === "communities";
      infoGrid.hidden = !isCommunitiesTab;
      activitySection.hidden = isCommunitiesTab;
      const emptyState = activitySection.querySelector(".profile-filter-empty");
      let visibleCount = 0;
      activitySection.querySelectorAll(".profile-activity-card").forEach((card) => {
        const matches = selectedTab === "posts"
          ? card.dataset.profileKind === "thread"
          : card.dataset.profileKind === "thread" &&
            ["clip", "long_video"].includes(card.dataset.profileFormat);
        card.hidden = !matches;
        if (matches) visibleCount += 1;
      });
      emptyState.hidden = visibleCount > 0 || profile.activity.length === 0;
      emptyState.textContent = selectedTab === "videos"
        ? "Todavía no hay videos publicados."
        : "Todavía no hay publicaciones.";
    });
  });
  profileContentEl.querySelector('[data-profile-tab="posts"]').click();

  const editButton = document.getElementById("btn-edit-profile");
  if (editButton) editButton.onclick = () => openProfileEditor(profile);
  const creatorDashboardButton = document.getElementById("btn-creator-dashboard");
  if (creatorDashboardButton) creatorDashboardButton.onclick = openCreatorDashboard;
  const creatorModeButton = document.getElementById("btn-toggle-creator-mode");
  if (creatorModeButton) {
    creatorModeButton.onclick = () => toggleCreatorMode(profile, creatorModeButton);
  }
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
  profileContentEl.querySelectorAll("[data-friend-action]").forEach((button) => {
    button.onclick = async () => {
      const action = button.dataset.friendAction;
      const endpoint = `/api/profiles/${encodeURIComponent(profile.author)}`;
      const request = action === "send"
        ? { path: `${endpoint}/friend-request`, method: "POST" }
        : action === "cancel" || action === "reject"
          ? { path: `${endpoint}/friend-request`, method: "DELETE" }
          : action === "accept"
            ? { path: `${endpoint}/friend-request`, method: "PATCH" }
            : { path: `${endpoint}/friendship`, method: "DELETE" };
      button.disabled = true;
      try {
        await apiRequest(request.path, { method: request.method });
        await openProfile(profile.author);
        try {
          await loadNotifications(false);
        } catch (error) {
          console.error("No se pudo actualizar el contador de notificaciones:", error);
        }
      } catch (error) {
        alert(`No se pudo actualizar la amistad: ${error.message}`);
        button.disabled = false;
      }
    };
  });
  const messageButton = document.getElementById("btn-message-profile");
  if (messageButton) messageButton.onclick = () => openMessages(profile.author);
  const blockButton = document.getElementById("btn-block-profile");
  if (blockButton) blockButton.onclick = () => toggleProfileBlock(profile);
  const reportButton = document.getElementById("btn-report-profile");
  if (reportButton) {
    reportButton.onclick = () => openReportForm("user", profile.userId, "esta cuenta");
  }
}

async function toggleCreatorMode(profile, button) {
  if (!requireSocialAccount()) return;
  button.disabled = true;
  const enabled = !state.currentUser?.creatorModeEnabled;
  try {
    const result = await apiRequest("/api/profiles/me/creator-mode", {
      method: "PATCH",
      body: JSON.stringify({ enabled }),
    });
    state.currentUser = { ...state.currentUser, creatorModeEnabled: result.creatorModeEnabled };
    await openProfile(profile.author);
  } catch (error) {
    alert(`No se pudo cambiar el tipo de perfil: ${error.message}`);
    button.disabled = false;
  }
}

function openProfileEditor(profile) {
  profileContentEl.innerHTML = `
    <form id="edit-profile-form" class="profile-edit-form">
      <div class="profile-image-edit-grid">
        <label class="profile-image-option" for="edit-avatar-file">
          <span>Foto de perfil</span>
          <span class="profile-avatar-preview">
            <img id="edit-avatar-preview" class="profile-photo-preview" src="${escapeHTML(profile.avatarUrl || "")}" alt="" ${profile.avatarUrl ? "" : "hidden"} />
            <span id="edit-avatar-placeholder" class="profile-image-placeholder" ${profile.avatarUrl ? "hidden" : ""}>${escapeHTML(getProfileInitials(profile.author))}</span>
          </span>
          <input id="edit-avatar-file" class="profile-image-input" type="file" accept="${PROFILE_IMAGE_ACCEPT}" />
          <small>JPG, PNG, WEBP, GIF o AVIF · máximo 5 MB</small>
        </label>
        <label class="profile-image-option" for="edit-banner-file">
          <span>Foto de portada</span>
          <span class="profile-banner-preview">
            <img id="edit-banner-preview" class="profile-photo-preview" src="${escapeHTML(profile.bannerUrl || "")}" alt="" ${profile.bannerUrl ? "" : "hidden"} />
            <span id="edit-banner-placeholder" class="profile-image-placeholder" ${profile.bannerUrl ? "hidden" : ""}>Vista previa de portada</span>
          </span>
          <input id="edit-banner-file" class="profile-image-input" type="file" accept="${PROFILE_IMAGE_ACCEPT}" />
          <small>JPG, PNG, WEBP, GIF o AVIF · máximo 5 MB</small>
        </label>
      </div>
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
  const bindImagePreview = (inputId, previewId, placeholderId) => {
    const input = document.getElementById(inputId);
    const preview = document.getElementById(previewId);
    const placeholder = document.getElementById(placeholderId);
    input.addEventListener("change", () => {
      const file = input.files[0];
      if (!file) return;
      if (!file.type.startsWith("image/") || file.size > PROFILE_IMAGE_MAX_BYTES) {
        input.value = "";
        document.getElementById("profile-edit-error").textContent =
          "Elige una imagen válida de 5 MB o menos.";
        return;
      }
      const previousPreview = preview.dataset.objectUrl;
      if (previousPreview) URL.revokeObjectURL(previousPreview);
      const objectUrl = URL.createObjectURL(file);
      preview.dataset.objectUrl = objectUrl;
      preview.src = objectUrl;
      preview.hidden = false;
      placeholder.hidden = true;
      document.getElementById("profile-edit-error").textContent = "";
    });
  };
  bindImagePreview("edit-avatar-file", "edit-avatar-preview", "edit-avatar-placeholder");
  bindImagePreview("edit-banner-file", "edit-banner-preview", "edit-banner-placeholder");
  document.getElementById("btn-cancel-profile-edit").onclick = () => renderProfile(profile);
  document.getElementById("edit-profile-form").onsubmit = async (event) => {
    event.preventDefault();
    const errorEl = document.getElementById("profile-edit-error");
    const avatarFile = document.getElementById("edit-avatar-file").files[0];
    const bannerFile = document.getElementById("edit-banner-file").files[0];
    if ([avatarFile, bannerFile].some((file) => file && file.size > PROFILE_IMAGE_MAX_BYTES)) {
      errorEl.textContent = "Cada imagen debe pesar 5 MB o menos.";
      return;
    }

    const formData = new FormData();
    formData.append("displayName", document.getElementById("edit-profile-name").value);
    formData.append("bio", document.getElementById("edit-profile-bio").value);
    if (avatarFile) formData.append("avatar", avatarFile);
    if (bannerFile) formData.append("banner", bannerFile);
    const submitButton = event.currentTarget.querySelector('button[type="submit"]');
    submitButton.disabled = true;
    try {
      const result = await apiRequest("/api/profiles/me", {
        method: "PATCH",
        body: formData,
      });
      state.currentUser = result.user;
      updateAccountButton();
      await openProfile(result.user.displayName);
      await loadThreads();
    } catch (error) {
      errorEl.textContent = error.message;
    } finally {
      submitButton.disabled = false;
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

function renderCreatorDashboard(summary) {
  const content = document.getElementById("creator-dashboard-content");
  const totals = summary.totals;
  const recent = summary.last30Days;
  const metrics = [
    { label: "Seguidores", total: totals.followers, recent: recent.newFollowers, change: "nuevos" },
    { label: "Hilos publicados", total: totals.threads, recent: recent.threads, change: "publicados" },
    { label: "Me gusta recibidos", total: totals.likes, recent: recent.likes, change: "en el período" },
    { label: "Respuestas recibidas", total: totals.replies, recent: recent.replies, change: "en el período" },
    {
      label: "Reproducciones válidas",
      total: recent.qualifiedVideoViews,
      detail: `En los últimos ${summary.periodDays} días`,
    },
    {
      label: "Horas de reproducción",
      total: recent.videoWatchHours,
      detail: `En los últimos ${summary.periodDays} días`,
      format: (value) => new Intl.NumberFormat("es", { maximumFractionDigits: 1 }).format(value),
    },
  ];
  const metricCards = metrics.map((metric) => `
    <article class="creator-metric-card">
      <span>${escapeHTML(metric.label)}</span>
      <strong>${metric.format ? metric.format(metric.total) : new Intl.NumberFormat("es").format(metric.total)}</strong>
      <small>${metric.detail
        ? escapeHTML(metric.detail)
        : `+${new Intl.NumberFormat("es").format(metric.recent)} ${escapeHTML(metric.change)} en ${summary.periodDays} días`}</small>
    </article>
  `).join("");
  const topThreads = summary.topThreads.length
    ? summary.topThreads.map((thread, index) => `
      <article class="creator-top-thread">
        <span class="creator-top-rank">${index + 1}</span>
        <div class="creator-top-copy">
          <strong>${escapeHTML(thread.title || "Hilo sin título")}</strong>
          <small>${new Intl.NumberFormat("es").format(thread.likes)} me gusta · ${new Intl.NumberFormat("es").format(thread.replies)} respuestas</small>
        </div>
        <span class="creator-top-total">${new Intl.NumberFormat("es").format(thread.interactions)}<small>interacciones</small></span>
      </article>
    `).join("")
    : '<p class="social-empty">Cuando publiques hilos, aquí verás cuáles generan más conversación.</p>';
  const audienceCard = `
    <article class="creator-metric-card">
      <span>Seguidores</span>
      <strong>${new Intl.NumberFormat("es").format(totals.followers)}</strong>
      <small>+${new Intl.NumberFormat("es").format(recent.newFollowers)} en ${summary.periodDays} días</small>
    </article>
  `;

  content.innerHTML = `
    <section class="creator-dashboard-panel" data-creator-panel="overview">
      <section class="creator-metric-grid" aria-label="Resumen de actividad">
        ${metricCards}
      </section>
      <section class="creator-top-section">
        <div class="creator-section-heading">
          <div><p class="social-kicker">LO QUE CONECTA</p><h3>Hilos con más interacciones</h3></div>
          <span>Top ${summary.topThreads.length}</span>
        </div>
        <div class="creator-top-list">${topThreads}</div>
      </section>
      <p class="creator-metrics-note">Las métricas reflejan la actividad real de tu cuenta. Nexus todavía no ofrece pagos ni declara elegibilidad para monetización.</p>
    </section>
    <section class="creator-dashboard-panel" data-creator-panel="earnings" hidden>
      <article class="creator-unavailable-panel">
        <span class="creator-unavailable-icon" aria-hidden="true">✧</span>
        <h3>Monetización no disponible</h3>
        <p>Nexus aún no procesa pagos, propinas ni acuerdos comerciales. No mostramos ingresos estimados ni cifras simuladas.</p>
      </article>
    </section>
    <section class="creator-dashboard-panel" data-creator-panel="audience" hidden>
      <section class="creator-audience-summary">
        <p class="social-kicker">AUDIENCIA</p>
        ${audienceCard}
        <p>La cifra corresponde a seguidores registrados; Nexus no inventa reproducciones ni tendencias temporales.</p>
      </section>
    </section>
  `;
}

async function loadCreatorDashboard() {
  const content = document.getElementById("creator-dashboard-content");
  const refreshButton = document.getElementById("btn-refresh-creator-dashboard");
  refreshButton.disabled = true;
  content.innerHTML = '<p class="social-empty">Cargando tus estadísticas...</p>';
  try {
    const summary = await apiRequest("/api/creator/dashboard");
    renderCreatorDashboard(summary);
  } catch (error) {
    content.innerHTML = `<p class="social-error">${escapeHTML(error.message)}</p>`;
  } finally {
    refreshButton.disabled = false;
  }
}

async function openCreatorDashboard() {
  if (!requireSocialAccount() || !state.currentUser?.creatorModeEnabled) return;
  profileModalEl.classList.add("hidden");
  creatorDashboardModalEl.classList.remove("hidden");
  document.querySelector('.creator-dashboard-tabs [data-creator-view="overview"]').click();
  await loadCreatorDashboard();
}

let peopleSearchTimer = null;
let peopleSearchRequest = 0;

function renderPeopleSearchResults(users) {
  const results = document.getElementById("people-search-results");
  if (users.length === 0) {
    results.innerHTML = '<p class="people-search-empty">No encontramos personas con ese nombre.</p>';
    return;
  }

  results.innerHTML = users.map((user) => {
    const avatarUrl = /^https?:\/\//i.test(user.avatarUrl || "")
      ? escapeHTML(user.avatarUrl)
      : "";
    const avatar = avatarUrl
      ? `<img src="${avatarUrl}" alt="" loading="lazy" />`
      : escapeHTML(getProfileInitials(user.displayName));
    return `
      <button class="people-search-result" type="button" data-profile="${escapeHTML(user.displayName)}">
        <span class="people-result-avatar">${avatar}</span>
        <span class="people-result-copy">
          <strong>${escapeHTML(user.displayName)}</strong>
          <small>${escapeHTML(user.bio || "Conoce su perfil y actividad")}</small>
        </span>
        <span class="people-result-link">Ver perfil</span>
      </button>
    `;
  }).join("");

  results.querySelectorAll(".people-search-result").forEach((button) => {
    button.onclick = () => {
      const author = button.dataset.profile;
      results.hidden = true;
      document.getElementById("people-search-input").value = "";
      openProfile(author);
    };
  });
}

async function searchPeople() {
  const input = document.getElementById("people-search-input");
  const results = document.getElementById("people-search-results");
  const query = input.value.trim();
  const requestId = ++peopleSearchRequest;
  if (query.length < 2) {
    results.hidden = true;
    results.replaceChildren();
    return;
  }

  results.hidden = false;
  results.innerHTML = '<p class="people-search-empty">Buscando personas...</p>';
  try {
    const users = await apiRequest(`/api/users/search?q=${encodeURIComponent(query)}`);
    if (requestId !== peopleSearchRequest) return;
    renderPeopleSearchResults(users);
  } catch (error) {
    if (requestId !== peopleSearchRequest) return;
    results.innerHTML = `<p class="people-search-empty is-error">${escapeHTML(error.message)}</p>`;
  }
}

const peopleSearchForm = document.getElementById("people-search-form");
const peopleSearchInput = document.getElementById("people-search-input");
peopleSearchForm.addEventListener("submit", (event) => {
  event.preventDefault();
  if (peopleSearchTimer !== null) window.clearTimeout(peopleSearchTimer);
  searchPeople();
});
peopleSearchInput.addEventListener("input", () => {
  if (peopleSearchTimer !== null) window.clearTimeout(peopleSearchTimer);
  peopleSearchRequest += 1;
  peopleSearchTimer = window.setTimeout(searchPeople, 250);
});

function closeProfile() {
  profileModalEl.classList.add("hidden");
}

function updateNotificationBadge(count) {
  const badge = document.getElementById("notifications-badge");
  badge.textContent = count > 99 ? "99+" : String(count);
  badge.hidden = count < 1;
}

function updateMessagesBadge(count) {
  const badge = document.getElementById("messages-badge");
  const button = document.getElementById("btn-messages");
  if (!badge || !button) return;
  const unread = Number(count) || 0;
  badge.textContent = unread > 99 ? "99+" : String(unread);
  badge.hidden = unread < 1;
  button.setAttribute(
    "aria-label",
    unread > 0 ? `Abrir mensajes, ${unread} sin leer` : "Abrir mensajes"
  );
}

function countUnreadMessages(conversations) {
  return conversations.reduce(
    (total, conversation) => total + Number(conversation.unreadCount || 0),
    0
  );
}

function dismissMessageToast(toast) {
  toast.classList.add("is-dismissed");
  window.setTimeout(() => toast.remove(), 180);
}

function showIncomingMessageToast(notification) {
  if (!messageToastRegionEl) return;
  const authorName = notification.actorName || "Alguien";
  const toast = document.createElement("article");
  toast.className = "message-toast";
  toast.setAttribute("role", "status");

  const openButton = document.createElement("button");
  openButton.type = "button";
  openButton.className = "message-toast-open";
  openButton.setAttribute(
    "aria-label",
    `Mensaje nuevo de ${authorName}: ${notification.preview || "Tienes un mensaje nuevo"}. Abrir conversación`
  );

  const avatar = document.createElement("span");
  avatar.className = "message-toast-avatar";
  const initials = document.createElement("span");
  initials.className = "message-toast-initials";
  initials.textContent = getProfileInitials(authorName);
  avatar.appendChild(initials);

  if (notification.actorAvatarUrl) {
    const avatarUrl = /^https?:\/\//i.test(notification.actorAvatarUrl)
      ? notification.actorAvatarUrl
      : `${API_BASE_URL}${notification.actorAvatarUrl}`;
    const image = document.createElement("img");
    image.src = avatarUrl;
    image.alt = "";
    image.addEventListener("error", () => image.remove(), { once: true });
    avatar.appendChild(image);
  }

  const copy = document.createElement("span");
  copy.className = "message-toast-copy";
  const title = document.createElement("strong");
  title.textContent = `${authorName} te escribió`;
  const preview = document.createElement("span");
  preview.className = "message-toast-preview";
  preview.textContent = notification.preview || "Tienes un mensaje nuevo";
  copy.append(title, preview);
  openButton.append(avatar, copy);
  openButton.addEventListener("click", () => {
    dismissMessageToast(toast);
    if (notification.payload?.conversationId) {
      openMessages("", notification.payload.conversationId);
    }
  });

  const closeButton = document.createElement("button");
  closeButton.type = "button";
  closeButton.className = "message-toast-dismiss";
  closeButton.setAttribute("aria-label", `Cerrar mensaje de ${authorName}`);
  closeButton.textContent = "×";
  closeButton.addEventListener("click", () => dismissMessageToast(toast));

  toast.append(openButton, closeButton);
  messageToastRegionEl.appendChild(toast);
  while (messageToastRegionEl.children.length > 3) {
    messageToastRegionEl.firstElementChild.remove();
  }
  window.setTimeout(() => {
    if (toast.isConnected) dismissMessageToast(toast);
  }, 7000);
}

function urlBase64ToUint8Array(value) {
  const padding = "=".repeat((4 - value.length % 4) % 4);
  const base64 = (value + padding).replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(window.atob(base64), (character) => character.charCodeAt(0));
}

async function loadPushPublicKey() {
  if (state.pushPublicKey) return state.pushPublicKey;
  try {
    const result = await apiRequest("/api/push/vapid-public-key");
    if (typeof result.publicKey !== "string" || !result.publicKey) {
      throw new Error("El servidor no devolvió una clave pública VAPID válida.");
    }
    state.pushPublicKey = result.publicKey;
    state.pushConfigurationError = "";
    return state.pushPublicKey;
  } catch (error) {
    state.pushConfigurationError = error.message;
    return "";
  }
}

function requestPushPermissionFromGesture() {
  if (!window.isSecureContext || !("serviceWorker" in navigator) ||
      !("PushManager" in window) || !("Notification" in window)) {
    return null;
  }
  if (Notification.permission !== "default") {
    return Promise.resolve(Notification.permission);
  }

  try {
    if (localStorage.getItem(PUSH_PERMISSION_ATTEMPTED_KEY) === "true") {
      return Promise.resolve("default");
    }
    localStorage.setItem(PUSH_PERMISSION_ATTEMPTED_KEY, "true");
  } catch (error) {
    console.warn("No se pudo recordar la solicitud de permiso push:", error);
  }

  try {
    return Notification.requestPermission().catch((error) => {
      console.warn("No se pudo solicitar permiso para notificaciones:", error);
      return "default";
    });
  } catch (error) {
    console.warn("No se pudo solicitar permiso para notificaciones:", error);
    return Promise.resolve("default");
  }
}

async function registerPushSubscription() {
  const status = document.getElementById("push-notification-status");
  status.classList.remove("is-error");
  if (!window.isSecureContext || !("serviceWorker" in navigator) ||
      !("PushManager" in window) || !("Notification" in window)) {
    status.textContent = "Las notificaciones requieren un navegador compatible y una conexión HTTPS.";
    return false;
  }
  if (Notification.permission !== "granted") {
    status.textContent = Notification.permission === "denied"
      ? "Las notificaciones están bloqueadas. Permítelas en la configuración del navegador."
      : "El navegador todavía no ha concedido permiso para las notificaciones.";
    return false;
  }

  try {
    const publicKey = state.pushPublicKey || await loadPushPublicKey();
    if (!publicKey) {
      throw new Error(state.pushConfigurationError || "Push no está configurado en el servidor.");
    }
    await navigator.serviceWorker.register("/service-worker.js");
    const registration = await navigator.serviceWorker.ready;
    let subscription = await registration.pushManager.getSubscription();
    if (!subscription) {
      subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey),
      });
    }
    await apiRequest("/api/push/subscriptions", {
      method: "POST",
      body: JSON.stringify({ subscription: subscription.toJSON() }),
    });
    status.textContent = "Los avisos de Nexus están activos en este dispositivo.";
    return true;
  } catch (error) {
    status.textContent = error.message;
    status.classList.add("is-error");
    console.error("No se pudo registrar la suscripción push:", error);
    return false;
  }
}

async function refreshPushNotificationControls() {
  const status = document.getElementById("push-notification-status");
  status.classList.remove("is-error");
  if (!window.isSecureContext || !("serviceWorker" in navigator) ||
      !("PushManager" in window) || !("Notification" in window)) {
    status.textContent = "Las notificaciones requieren un navegador compatible y una conexión HTTPS.";
    return;
  }
  if (Notification.permission === "denied") {
    status.textContent = "Las notificaciones están bloqueadas. Permítelas en la configuración del navegador.";
    return;
  }

  try {
    const registration = await navigator.serviceWorker.getRegistration();
    const subscription = registration ? await registration.pushManager.getSubscription() : null;
    if (subscription && Notification.permission === "granted") {
      status.textContent = "Los avisos de Nexus están activos en este dispositivo.";
      return;
    }
    if (Notification.permission === "granted") {
      await registerPushSubscription();
      return;
    }
    const publicKey = state.pushPublicKey || await loadPushPublicKey();
    if (!publicKey) {
      throw new Error(state.pushConfigurationError || "Push no está configurado en el servidor.");
    }
    status.textContent = "Al iniciar sesión, el navegador te pedirá permiso una sola vez para activar los avisos en este dispositivo.";
  } catch (error) {
    status.textContent = error.message;
    status.classList.add("is-error");
    console.error("No se pudo comprobar la suscripción push:", error);
  }
}

function showNewMessageNotifications(items) {
  const ownerId = state.currentUser?.id;
  if (!ownerId) return;

  const messageNotifications = items.filter((item) => item.kind === "message");
  if (state.messageNotificationOwnerId !== ownerId) {
    state.messageNotificationOwnerId = ownerId;
    state.seenMessageNotificationIds = new Set(messageNotifications.map((item) => item.id));
    return;
  }

  messageNotifications.slice().reverse().forEach((notification) => {
    if (state.seenMessageNotificationIds.has(notification.id)) return;
    state.seenMessageNotificationIds.add(notification.id);
    const viewingConversation = !messagesModalEl.classList.contains("hidden") &&
      notification.payload?.conversationId === state.activeConversationId;
    if (!notification.readAt && !viewingConversation && state.messagingPreferences.notificationsEnabled) {
      playMessageNotificationSound();
      showIncomingMessageToast(notification);
    }
  });

  if (state.seenMessageNotificationIds.size > 200) {
    state.seenMessageNotificationIds = new Set(
      Array.from(state.seenMessageNotificationIds).slice(-100)
    );
  }
}

let currentConversations = [];
let typingPollingTimer = null;
let typingUpdateTimer = null;
let typingIdleTimer = null;
let voiceRecorder = null;
let voiceRecorderChunks = [];
let discardVoiceRecording = false;
let isCurrentlyTyping = false;
let privateCallRoom = null;
let privateCallId = null;
let privateCallStatusTimer = null;
let privateCallClockTimer = null;
let privateCallStartedAt = 0;
let privateCallIncomingTimer = null;
let incomingCallIds = new Set();
let privateCallMicEnabled = true;
let privateCallCameraEnabled = true;
let isEndingPrivateCall = false;

function renderConversationList(conversations) {
  currentConversations = conversations;
  const list = document.getElementById("conversation-list");
  document.getElementById("conversation-count").textContent = String(conversations.length);
  list.replaceChildren();

  if (conversations.length === 0) {
    list.innerHTML = '<p class="social-empty">Inicia una conversación desde el perfil de alguien.</p>';
    return;
  }

  const query = document.getElementById("conversation-search-input").value.trim().toLocaleLowerCase();
  const conversationsInSection = state.conversationListFilter === "restricted"
    ? conversations.filter((conversation) => conversation.restricted)
    : conversations;
  const filteredConversations = conversationsInSection.filter((conversation) => {
    const title = conversation.isGroup
      ? conversation.title || (conversation.members || []).map((member) => member.displayName).join(", ")
      : conversation.otherUserName;
    return `${title} ${conversation.latestBody || ""}`.toLocaleLowerCase().includes(query);
  });
  if (filteredConversations.length === 0) {
    list.innerHTML = state.conversationListFilter === "restricted"
      ? '<p class="social-empty">No tienes solicitudes pendientes.</p>'
      : '<p class="social-empty">No se encontraron conversaciones.</p>';
    return;
  }

  const mainConversations = filteredConversations.filter((conversation) => !conversation.restricted);
  const restrictedConversations = filteredConversations.filter((conversation) => conversation.restricted);

  const appendSection = (items, title = "") => {
    if (items.length === 0) return;
    if (title) {
      const heading = document.createElement("p");
      heading.className = "conversation-list-section-title";
      heading.textContent = title;
      list.appendChild(heading);
    }

    items.forEach((conversation) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = `conversation-item ${conversation.id === state.activeConversationId ? "active" : ""}`;
      const title = conversation.isGroup
        ? conversation.title || (conversation.members || []).map((member) => member.displayName).join(", ")
        : conversation.otherUserName;
      button.innerHTML = `
        <span class="conversation-avatar">${escapeHTML(getProfileInitials(title))}</span>
        <span class="conversation-copy">
          <strong>${escapeHTML(title)}</strong>
          <small>${escapeHTML(conversation.latestBody || (conversation.isGroup ? "Grupo creado" : "Empieza la conversación"))}</small>
        </span>
        ${conversation.muted ? '<span class="conversation-muted" aria-label="Silenciado">🔕</span>' : ""}
        ${conversation.unreadCount ? `<span class="conversation-unread">${conversation.unreadCount}</span>` : ""}
      `;
      button.onclick = () => selectConversation(conversation);
      list.appendChild(button);
    });
  };
  if (state.conversationListFilter === "restricted") {
    appendSection(restrictedConversations);
  } else {
    appendSection(mainConversations);
    appendSection(restrictedConversations, "Solicitudes");
  }
}

document.getElementById("conversation-search-input").addEventListener("input", () => {
  renderConversationList(currentConversations);
});

document.querySelectorAll("[data-conversation-filter]").forEach((button) => {
  button.onclick = () => {
    state.conversationListFilter = button.dataset.conversationFilter;
    document.querySelectorAll("[data-conversation-filter]").forEach((tab) => {
      const active = tab === button;
      tab.classList.toggle("is-active", active);
      tab.setAttribute("aria-pressed", String(active));
    });
    renderConversationList(currentConversations);
  };
});

async function loadConversations() {
  const conversations = await apiRequest("/api/conversations");
  updateMessagesBadge(countUnreadMessages(conversations));
  renderConversationList(conversations);
  return conversations;
}

async function loadMessagingPreferences() {
  const preferences = await apiRequest("/api/messaging/preferences");
  state.messagingPreferences = preferences;
  document.getElementById("message-permission-select").value = preferences.allowFrom;
  document.getElementById("message-notifications-toggle").checked = preferences.notificationsEnabled;
  document.getElementById("message-sound-toggle").checked = preferences.soundEnabled;
}

let messagingSyncToken = 0;

async function syncMessageInbox() {
  if (!state.authEnabled || !state.currentUser) {
    updateMessagesBadge(0);
    return;
  }

  const token = ++messagingSyncToken;
  const conversations = await apiRequest("/api/conversations");
  if (token !== messagingSyncToken) return;

  updateMessagesBadge(countUnreadMessages(conversations));
  const modalOpen = !messagesModalEl.classList.contains("hidden");
  if (!modalOpen) return;

  const active = conversations.find((item) => item.id === state.activeConversationId);
  const hasNewerMessages = Boolean(
    active?.updatedAt && active.updatedAt !== state.activeConversationUpdatedAt
  );
  renderConversationList(conversations);
  if (!hasNewerMessages) {
    if (active) state.activeConversationUpdatedAt = active.updatedAt || null;
    if (active) await loadMessages(active.id);
    return;
  }

  state.activeConversationUpdatedAt = active.updatedAt;
  await loadMessages(active.id);
  if (token !== messagingSyncToken) return;

  try {
    await apiRequest("/api/notifications/read", {
      method: "PATCH",
      body: JSON.stringify({ conversationId: active.id }),
    });
    await loadNotifications(false);
  } catch (error) {
    console.error("No se pudieron actualizar las notificaciones de mensajes:", error);
  }

  const refreshed = await apiRequest("/api/conversations");
  if (token !== messagingSyncToken) return;
  updateMessagesBadge(countUnreadMessages(refreshed));
  renderConversationList(refreshed);
  const refreshedActive = refreshed.find((item) => item.id === state.activeConversationId);
  if (refreshedActive) state.activeConversationUpdatedAt = refreshedActive.updatedAt || null;
}

async function selectConversation(conversation) {
  messagingSyncToken += 1;
  if (voiceRecorder?.state === "recording") {
    discardVoiceRecording = true;
    voiceRecorder.stop();
  }
  if (state.activeConversationId && isCurrentlyTyping) {
    await setTypingStatus(false);
  }
  isCurrentlyTyping = false;
  window.clearTimeout(typingUpdateTimer);
  window.clearTimeout(typingIdleTimer);
  state.activeConversationId = conversation.id;
  state.activeConversation = conversation;
  state.activeConversationUpdatedAt = conversation.updatedAt || null;
  state.selectedMessageId = null;
  document.getElementById("message-action-toolbar").hidden = false;
  document.getElementById("selected-message-emoji-picker").hidden = true;
  messagesDialogEl.classList.add("has-active-conversation");
  const title = conversation.isGroup
    ? conversation.title || (conversation.members || []).map((member) => member.displayName).join(", ")
    : conversation.otherUserName;
  conversationHeadingContentEl.innerHTML = `
    <span class="conversation-avatar">${escapeHTML(getProfileInitials(title))}</span>
    <div><strong>${escapeHTML(title)}</strong><small>${conversation.isGroup ? `${(conversation.members || []).length} integrantes` : "Conversación privada"}</small></div>
  `;
  const actions = document.querySelector(".conversation-actions");
  actions.hidden = false;
  const moreMenu = document.getElementById("conversation-more-menu");
  moreMenu.hidden = true;
  document.getElementById("btn-conversation-more").setAttribute("aria-expanded", "false");
  document.querySelector("#btn-toggle-mute-chat .conversation-menu-copy strong").textContent =
    conversation.muted ? "Activar avisos" : "Silenciar avisos";
  document.querySelector("#btn-toggle-mute-chat .conversation-menu-copy small").textContent =
    conversation.muted ? "Volver a recibir avisos de este chat" : "Dejar de recibir avisos de este chat";
  document.querySelector("#btn-toggle-mute-chat .icon-3d").textContent =
    conversation.muted ? "🔔" : "🔕";
  document.querySelector("#btn-toggle-restrict-chat .conversation-menu-copy strong").textContent =
    conversation.restricted ? "Quitar restricción" : "Restringir conversación";
  document.querySelector("#btn-toggle-restrict-chat .conversation-menu-copy small").textContent =
    conversation.restricted ? "Restaurar el contacto normal" : "Limitar el contacto y pausar avisos";
  document.querySelector("#btn-toggle-restrict-chat .icon-3d").textContent =
    conversation.restricted ? "↩️" : "⏳";
  document.getElementById("btn-block-chat").hidden = conversation.isGroup;
  document.getElementById("btn-report-chat").hidden = conversation.isGroup;
  document.getElementById("conversation-call-actions").hidden = conversation.isGroup;
  document.getElementById("message-form").hidden = false;
  await loadPinnedMessages(conversation.id);
  await loadMessages(conversation.id);
  startTypingPolling(conversation.id);
  const conversations = await loadConversations();
  const active = conversations.find((item) => item.id === conversation.id);
  if (active) state.activeConversationUpdatedAt = active.updatedAt || null;
  try {
    await apiRequest("/api/notifications/read", {
      method: "PATCH",
      body: JSON.stringify({ conversationId: conversation.id }),
    });
    await loadNotifications(false);
  } catch (error) {
    console.error("No se pudieron actualizar las notificaciones de mensajes:", error);
  }
}

function getSafeChatMediaURL(value) {
  if (typeof value !== "string" || !value.trim()) return "";
  try {
    const url = new URL(value, window.location.origin);
    return url.protocol === "https:" || url.origin === window.location.origin ? url.href : "";
  } catch (error) {
    return "";
  }
}

function renderChatMedia(items) {
  return (items || []).map((item) => {
    const url = getSafeChatMediaURL(item.url);
    if (!url) return "";
    const safeURL = escapeHTML(url);
    const mediaType = escapeHTML(item.mediaType || "");
    const filename = escapeHTML(item.originalName || "Archivo adjunto");
    if (item.mediaType?.startsWith("image/")) {
      return `<a class="chat-media-link" href="${safeURL}" target="_blank" rel="noopener noreferrer"><img class="chat-image" src="${safeURL}" alt="${filename}" loading="lazy" /></a>`;
    }
    if (item.mediaType?.startsWith("video/")) {
      return `<video class="chat-video" controls playsinline preload="metadata"><source src="${safeURL}" type="${mediaType}">No se puede reproducir este video.</video>`;
    }
    if (item.mediaType?.startsWith("audio/")) {
      return `<audio class="chat-audio" controls preload="metadata"><source src="${safeURL}" type="${mediaType}">No se puede reproducir este audio.</audio>`;
    }
    return `<a class="chat-file-link" href="${safeURL}" target="_blank" rel="noopener noreferrer" download="${filename}">📎 ${filename}</a>`;
  }).join("");
}

function linkifyChatText(value) {
  const escaped = escapeHTML(value);
  return escaped.replace(/https?:\/\/[^\s<]+/gi, (url) =>
    `<a href="${url}" target="_blank" rel="noopener noreferrer">${url}</a>`
  );
}

async function loadPinnedMessages(conversationId) {
  const container = document.getElementById("pinned-messages");
  try {
    const pins = await apiRequest(`/api/conversations/${encodeURIComponent(conversationId)}/pins`);
    container.hidden = pins.length === 0;
    container.innerHTML = pins.map((pin) => `
      <button class="pinned-message-jump" type="button" data-pinned-message="${escapeHTML(pin.id)}">
        📌 ${escapeHTML(pin.senderName)}: ${escapeHTML(pin.body || pin.mediaItems?.[0]?.originalName || "Archivo adjunto")}
      </button>
      <button class="pinned-message-remove" type="button" data-unpin-message="${escapeHTML(pin.id)}" aria-label="Desfijar mensaje">✕</button>
    `).join("");
    container.querySelectorAll(".pinned-message-jump").forEach((button) => {
      button.onclick = () => document.getElementById(`message-${button.dataset.pinnedMessage}`)?.scrollIntoView({
        behavior: "smooth",
        block: "center",
      });
    });
    container.querySelectorAll(".pinned-message-remove").forEach((button) => {
      button.onclick = () => void unpinMessage(button.dataset.unpinMessage);
    });
  } catch (error) {
    console.error("No se pudieron cargar los mensajes fijados:", error);
    container.hidden = false;
    container.textContent = "No se pudieron cargar los mensajes fijados.";
  }
}

async function pinMessage(messageId) {
  try {
    await apiRequest(`/api/conversations/${encodeURIComponent(state.activeConversationId)}/pins`, {
      method: "POST",
      body: JSON.stringify({ messageId }),
    });
    await loadMessages(state.activeConversationId);
    await loadPinnedMessages(state.activeConversationId);
  } catch (error) {
    alert(`No se pudo fijar el mensaje: ${error.message}`);
  }
}

async function unpinMessage(messageId) {
  try {
    await apiRequest(
      `/api/conversations/${encodeURIComponent(state.activeConversationId)}/pins/${encodeURIComponent(messageId)}`,
      { method: "DELETE" }
    );
    await loadMessages(state.activeConversationId);
    await loadPinnedMessages(state.activeConversationId);
  } catch (error) {
    alert(`No se pudo desfijar el mensaje: ${error.message}`);
  }
}

async function toggleMessageReaction(messageId, emoji) {
  try {
    await apiRequest(
      `/api/conversations/${encodeURIComponent(state.activeConversationId)}/messages/${encodeURIComponent(messageId)}/reactions`,
      { method: "POST", body: JSON.stringify({ emoji }) }
    );
    await loadMessages(state.activeConversationId);
  } catch (error) {
    alert(`No se pudo guardar la reacción: ${error.message}`);
  }
}

async function loadTypingStatus(conversationId) {
  try {
    const result = await apiRequest(`/api/conversations/${encodeURIComponent(conversationId)}/typing`);
    const indicator = document.getElementById("conversation-typing");
    indicator.hidden = result.users.length === 0;
    indicator.textContent = result.users.length > 0
      ? `${result.users.join(", ")} ${result.users.length === 1 ? "está" : "están"} escribiendo…`
      : "";
  } catch (error) {
    console.error("No se pudo actualizar el indicador de escritura:", error);
  }
}

function startTypingPolling(conversationId) {
  window.clearInterval(typingPollingTimer);
  typingPollingTimer = window.setInterval(() => {
    if (state.activeConversationId !== conversationId ||
        messagesModalEl.classList.contains("hidden") ||
        document.visibilityState === "hidden") return;
    if (isCurrentlyTyping && document.getElementById("message-body").value.trim()) {
      void setTypingStatus(true, true);
    }
    void loadTypingStatus(conversationId);
  }, 1800);
}

async function setTypingStatus(typing, refresh = false) {
  const conversationId = state.activeConversationId;
  if (!conversationId || (isCurrentlyTyping === typing && !refresh)) return;
  isCurrentlyTyping = typing;
  try {
    await apiRequest(`/api/conversations/${encodeURIComponent(conversationId)}/typing`, {
      method: "POST",
      body: JSON.stringify({ typing }),
    });
  } catch (error) {
    console.error("No se pudo actualizar el estado de escritura:", error);
  }
}

function selectMessage(messageElement) {
  const toolbar = document.getElementById("message-action-toolbar");
  const picker = document.getElementById("selected-message-emoji-picker");
  document.querySelectorAll(".message-bubble.is-selected").forEach((message) => {
    message.classList.remove("is-selected");
    message.removeAttribute("aria-current");
  });
  if (!messageElement) {
    state.selectedMessageId = null;
    toolbar.hidden = !state.activeConversationId;
    picker.hidden = true;
    document.getElementById("selected-message-summary").textContent =
      "Selecciona un mensaje para fijarlo o reaccionar.";
    document.getElementById("btn-pin-selected-message").disabled = true;
    document.getElementById("btn-like-selected-message").disabled = true;
    document.getElementById("btn-react-selected-message").disabled = true;
    return;
  }

  state.selectedMessageId = messageElement.dataset.messageId;
  messageElement.classList.add("is-selected");
  messageElement.setAttribute("aria-current", "true");
  toolbar.hidden = false;
  picker.hidden = true;
  const sender = messageElement.querySelector("small")?.textContent.split(" · ")[0] || "Mensaje";
  const body = messageElement.querySelector("p")?.textContent.trim();
  document.getElementById("selected-message-summary").textContent =
    `${sender}: ${body ? body.slice(0, 90) : "contenido multimedia"}`;
  const pinned = messageElement.dataset.isPinned === "true";
  document.getElementById("btn-pin-selected-label").textContent =
    pinned ? "Quitar fijado" : "Fijar mensaje";
  document.getElementById("btn-pin-selected-message").setAttribute(
    "aria-label",
    pinned ? "Quitar fijado al mensaje seleccionado" : "Fijar mensaje seleccionado"
  );
  document.getElementById("btn-pin-selected-message").disabled = false;
  document.getElementById("btn-like-selected-message").disabled = false;
  document.getElementById("btn-react-selected-message").disabled = false;
}

async function loadMessages(conversationId) {
  const messagesList = document.getElementById("messages-list");
  const distanceFromBottom = messagesList.scrollHeight - messagesList.scrollTop - messagesList.clientHeight;
  const stickToBottom = distanceFromBottom < 80;
  const previousScroll = messagesList.scrollTop;
  if (!messagesList.querySelector(".message-bubble")) {
    messagesList.innerHTML = '<p class="social-empty">Cargando mensajes...</p>';
  }
  try {
    const messages = await apiRequest(
      `/api/conversations/${encodeURIComponent(conversationId)}/messages`
    );
    if (state.activeConversationId !== conversationId) return;
    if (messages.length === 0) {
      messagesList.innerHTML = '<p class="social-empty">Saluda y empieza la conversación.</p>';
      selectMessage(null);
      return;
    }

    messagesList.innerHTML = messages.map((message) => {
      const time = new Date(message.createdAt).toLocaleString("es", {
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
      });
      const receipt = message.isMine
        ? message.readBy?.length
          ? state.activeConversation?.isGroup
            ? `Leído por ${message.readBy.length}`
            : "Leído"
          : "Enviado"
        : "";
      const reactions = (message.reactions || []).map((reaction) =>
        `<span class="message-reaction${reaction.reactedByMe ? " is-selected" : ""}">${escapeHTML(reaction.emoji)} ${reaction.count}</span>`
      ).join("");
      const senderName = message.isMine ? "Tú" : message.senderName;
      return `
        <article id="message-${escapeHTML(message.id)}" class="message-bubble ${message.isMine ? "mine" : ""}" data-message-id="${escapeHTML(message.id)}" data-is-pinned="${Boolean(message.pinned)}" tabindex="0" aria-label="Mensaje de ${escapeHTML(senderName)}. Selecciona para abrir sus acciones.">
          ${message.body ? `<p>${linkifyChatText(message.body)}</p>` : ""}
          ${message.sharedContact ? `<div class="shared-contact-card"><span aria-hidden="true">♙</span><button class="shared-contact-link" type="button" data-shared-contact="${escapeHTML(message.sharedContact.displayName)}">${escapeHTML(message.sharedContact.displayName)}</button><small>Contacto de Nexus</small></div>` : ""}
          ${renderChatMedia(message.mediaItems)}
          <small>${escapeHTML(senderName)} · ${escapeHTML(time)}${receipt ? ` · ${escapeHTML(receipt)}` : ""}</small>
          ${reactions ? `<div class="message-reactions" aria-label="Reacciones recibidas">${reactions}</div>` : ""}
          ${message.isMine ? "" : `<button class="report-inline btn-message-report" type="button" data-report-id="${escapeHTML(message.id)}">Reportar mensaje</button>`}
        </article>
      `;
    }).join("");
    messagesList.querySelectorAll(".btn-message-report").forEach((button) => {
      button.onclick = () => openReportForm("message", button.dataset.reportId, "este mensaje");
    });
    messagesList.querySelectorAll("[data-shared-contact]").forEach((button) => {
      button.onclick = () => void openProfile(button.dataset.sharedContact);
    });
    messagesList.querySelectorAll(".message-bubble").forEach((messageElement) => {
      messageElement.addEventListener("click", (event) => {
        if (event.target.closest("button, a, input, video, audio")) return;
        selectMessage(messageElement);
      });
      messageElement.addEventListener("keydown", (event) => {
        if (event.target !== messageElement || (event.key !== "Enter" && event.key !== " ")) return;
        event.preventDefault();
        selectMessage(messageElement);
      });
    });
    const emojiOptions = ["👍", "❤️", "😂", "😮", "😢", "🙏"].map((emoji) =>
      `<button type="button" class="message-emoji-option" data-emoji="${emoji}">${emoji}</button>`
    ).join("");
    document.getElementById("message-emoji-picker").innerHTML = emojiOptions;
    document.getElementById("selected-message-emoji-picker").innerHTML = emojiOptions;
    const selectedMessage = state.selectedMessageId
      ? document.getElementById(`message-${state.selectedMessageId}`)
      : null;
    selectMessage(selectedMessage);
    messagesList.scrollTop = stickToBottom ? messagesList.scrollHeight : previousScroll;
  } catch (error) {
    messagesList.innerHTML = `<p class="social-error">${escapeHTML(error.message)}</p>`;
  }
}

function toggleGroupComposer(forceOpen) {
  const panel = document.getElementById("create-group-panel");
  const settings = document.getElementById("messaging-settings-panel");
  const shouldOpen = typeof forceOpen === "boolean" ? forceOpen : panel.hidden;
  panel.hidden = !shouldOpen;
  settings.hidden = true;
  document.getElementById("btn-messaging-settings").setAttribute("aria-expanded", "false");
  document.getElementById("btn-new-group").setAttribute("aria-expanded", String(shouldOpen));
  if (shouldOpen) document.getElementById("group-title").focus();
}

async function createGroupChat(event) {
  event.preventDefault();
  const titleInput = document.getElementById("group-title");
  const membersInput = document.getElementById("group-members");
  const message = document.getElementById("group-create-message");
  const submitButton = event.currentTarget.querySelector('button[type="submit"]');
  const title = titleInput.value.trim();
  const memberNames = membersInput.value.split(",").map((name) => name.trim()).filter(Boolean);
  message.textContent = "";
  message.classList.remove("is-error");
  submitButton.disabled = true;
  try {
    const group = await apiRequest("/api/conversations/groups", {
      method: "POST",
      body: JSON.stringify({ title, memberNames }),
    });
    const conversations = await loadConversations();
    const created = conversations.find((item) => item.id === group.id) || {
      ...group,
      members: group.members.map((member) => ({
        id: member.id,
        displayName: member.displayName || member.display_name,
      })),
      isGroup: true,
      restricted: false,
      muted: false,
      unreadCount: 0,
    };
    titleInput.value = "";
    membersInput.value = "";
    toggleGroupComposer(false);
    await selectConversation(created);
  } catch (error) {
    message.textContent = error.message;
    message.classList.add("is-error");
  } finally {
    submitButton.disabled = false;
  }
}

async function updateConversationSettings(values) {
  if (!state.activeConversationId) return;
  try {
    await apiRequest(
      `/api/conversations/${encodeURIComponent(state.activeConversationId)}/settings`,
      { method: "PATCH", body: JSON.stringify(values) }
    );
    const conversations = await loadConversations();
    const active = conversations.find((item) => item.id === state.activeConversationId);
    if (active) await selectConversation(active);
  } catch (error) {
    alert(`No se pudo actualizar el chat: ${error.message}`);
  }
}

async function shareContact() {
  const contactName = window.prompt("Nombre exacto del contacto de Nexus:");
  if (!contactName?.trim() || !state.activeConversationId) return;
  try {
    await apiRequest(`/api/conversations/${encodeURIComponent(state.activeConversationId)}/messages`, {
      method: "POST",
      body: JSON.stringify({ messageType: "contact", contactName: contactName.trim() }),
    });
    await loadMessages(state.activeConversationId);
    await loadConversations();
  } catch (error) {
    alert(`No se pudo compartir el contacto: ${error.message}`);
  }
}

function showMessageAttachmentPreview(files) {
  const preview = document.getElementById("message-attachment-preview");
  preview.hidden = files.length === 0;
  preview.textContent = files.map((file) => `${file.name} (${Math.ceil(file.size / 1024)} KB)`).join(" · ");
}

async function sendConversationMessage({ body = "", files = [], messageType = "text", contactName = "" } = {}) {
  if (!state.activeConversationId) return;
  const trimmedBody = body.trim();
  if (!trimmedBody && files.length === 0 && messageType !== "contact") return;
  await apiRequest(
    `/api/conversations/${encodeURIComponent(state.activeConversationId)}/messages`,
    {
      method: "POST",
      body: createRequestBody({ body: trimmedBody, messageType, contactName }, files),
    }
  );
  await setTypingStatus(false);
  await loadMessages(state.activeConversationId);
  const conversations = await loadConversations();
  const active = conversations.find((item) => item.id === state.activeConversationId);
  state.activeConversationUpdatedAt = active?.updatedAt || null;
  try {
    await loadNotifications(false);
  } catch (error) {
    console.error("No se pudo actualizar el contador de notificaciones:", error);
  }
}

async function playMessageNotificationSound() {
  if (!state.messagingPreferences.soundEnabled || document.visibilityState === "hidden") return;
  try {
    const AudioContextConstructor = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextConstructor) return;
    const context = new AudioContextConstructor();
    await context.resume();
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = "sine";
    oscillator.frequency.value = 740;
    gain.gain.setValueAtTime(0.08, context.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, context.currentTime + 0.18);
    oscillator.connect(gain);
    gain.connect(context.destination);
    oscillator.start();
    oscillator.stop(context.currentTime + 0.18);
    oscillator.onended = () => void context.close();
  } catch (error) {
    console.error("No se pudo reproducir el sonido de notificación:", error);
  }
}

async function connectPrivateCall(call, isVideo) {
  const modal = document.getElementById("private-call-modal");
  const status = document.getElementById("private-call-status");
  const title = document.getElementById("private-call-title");
  const remoteVideo = document.getElementById("private-call-remote-video");
  const localVideo = document.getElementById("private-call-local-video");
  const audioContainer = document.getElementById("private-call-audio");
  const callTypeLabel = isVideo ? "Videollamada" : "Llamada de voz";
  const peerName = state.activeConversation?.isGroup
    ? state.activeConversation.title || "Llamada grupal"
    : state.activeConversation?.otherUserName || callTypeLabel;
  privateCallId = call.id;
  privateCallMicEnabled = true;
  privateCallCameraEnabled = Boolean(isVideo);
  isEndingPrivateCall = false;
  title.textContent = peerName;
  document.getElementById("private-call-peer-name").textContent = peerName;
  document.getElementById("private-call-avatar").textContent = getProfileInitials(peerName);
  status.textContent = call.status === "ringing" ? "Llamando…" : "Conectando…";
  modal.classList.toggle("is-audio-call", !isVideo);
  remoteVideo.replaceChildren();
  localVideo.replaceChildren();
  audioContainer.replaceChildren();
  localVideo.hidden = !isVideo;
  remoteVideo.hidden = !isVideo;
  document.getElementById("btn-private-call-camera").hidden = !isVideo;
  document.querySelector("#btn-private-call-mute small").textContent = "Silenciar";
  document.querySelector("#btn-private-call-camera small").textContent = "Video";
  privateCallStartedAt = Date.now();
  const duration = document.getElementById("private-call-duration");
  const updateDuration = () => {
    const elapsed = Math.floor((Date.now() - privateCallStartedAt) / 1000);
    duration.textContent = `${String(Math.floor(elapsed / 60)).padStart(2, "0")}:${String(elapsed % 60).padStart(2, "0")}`;
  };
  updateDuration();
  window.clearInterval(privateCallClockTimer);
  privateCallClockTimer = window.setInterval(updateDuration, 1000);
  modal.classList.remove("hidden");

  try {
    const livekitBase = API_BASE_URL || DEFAULT_API_BASE_URL;
    const { Room, RoomEvent, Track } = await import(
      `${livekitBase.replace(/\/+$/, "")}/vendor/livekit/livekit-client.esm.mjs`
    );
    const room = new Room();
    privateCallRoom = room;
    room.on(RoomEvent.TrackSubscribed, (track) => {
      if (track.kind === Track.Kind.Video && isVideo) {
        track.attach(remoteVideo);
      } else if (track.kind === Track.Kind.Audio) {
        audioContainer.appendChild(track.attach());
      }
    });
    room.on(RoomEvent.Disconnected, () => {
      if (privateCallRoom === room && !isEndingPrivateCall) {
        status.textContent = "La conexión se interrumpió.";
      }
    });
    await room.connect(call.wsUrl, call.token);
    await room.localParticipant.setMicrophoneEnabled(true);
    if (isVideo) {
      await room.localParticipant.setCameraEnabled(true);
      const localVideoPublication = Array.from(room.localParticipant.videoTrackPublications.values())[0];
      localVideoPublication?.track?.attach(localVideo);
    }
    status.textContent = "Conectado";
    window.clearInterval(privateCallStatusTimer);
    privateCallStatusTimer = window.setInterval(() => void pollPrivateCallStatus(call.id), 2500);
  } catch (error) {
    await finishPrivateCall(false);
    alert(`No se pudo conectar la llamada: ${error.message}`);
  }
}

async function pollPrivateCallStatus(callId) {
  if (!callId || callId !== privateCallId) return;
  try {
    const call = await apiRequest(`/api/private-calls/${encodeURIComponent(callId)}`);
    const status = document.getElementById("private-call-status");
    if (call.status === "active") {
      status.textContent = "Conectado";
      return;
    }
    if (call.status === "declined") {
      status.textContent = "La llamada fue rechazada.";
      await finishPrivateCall(false);
    } else if (["ended", "missed"].includes(call.status)) {
      status.textContent = call.status === "missed" ? "No hubo respuesta." : "Llamada finalizada.";
      await finishPrivateCall(false);
    }
  } catch (error) {
    console.error("No se pudo consultar el estado de la llamada:", error);
  }
}

async function finishPrivateCall(notifyServer = true) {
  if (isEndingPrivateCall) return;
  isEndingPrivateCall = true;
  window.clearInterval(privateCallStatusTimer);
  window.clearInterval(privateCallClockTimer);
  privateCallStartedAt = 0;
  const callId = privateCallId;
  privateCallId = null;
  if (notifyServer && callId) {
    try {
      await apiRequest(`/api/private-calls/${encodeURIComponent(callId)}/end`, { method: "PATCH" });
    } catch (error) {
      alert(`No se pudo finalizar la llamada en el servidor: ${error.message}`);
    }
  }
  if (privateCallRoom) {
    await privateCallRoom.disconnect();
    privateCallRoom = null;
  }
  document.getElementById("private-call-remote-video").replaceChildren();
  document.getElementById("private-call-local-video").replaceChildren();
  document.getElementById("private-call-audio").replaceChildren();
  document.getElementById("private-call-modal").classList.add("hidden");
  document.getElementById("private-call-modal").classList.remove("is-audio-call");
  isEndingPrivateCall = false;
}

async function startPrivateCall(callType) {
  const conversationId = state.activeConversationId;
  if (!conversationId || !state.privateCallsEnabled) {
    alert("Las llamadas requieren PostgreSQL y credenciales LiveKit configuradas en el servidor.");
    return;
  }
  try {
    const call = await apiRequest(`/api/conversations/${encodeURIComponent(conversationId)}/calls`, {
      method: "POST",
      body: JSON.stringify({ callType }),
    });
    await connectPrivateCall(call, callType === "video");
  } catch (error) {
    alert(`No se pudo iniciar la llamada: ${error.message}`);
  }
}

async function checkIncomingCalls() {
  if (!state.privateCallsEnabled || !state.currentUser || privateCallId) return;
  try {
    const calls = await apiRequest("/api/private-calls/incoming");
    for (const call of calls) {
      if (incomingCallIds.has(call.id)) continue;
      incomingCallIds.add(call.id);
      const kind = call.callType === "video" ? "videollamada" : "llamada de voz";
      const accepted = window.confirm(`${call.callerName} te está llamando (${kind}). ¿Aceptar?`);
      const response = await apiRequest(`/api/private-calls/${encodeURIComponent(call.id)}/respond`, {
        method: "POST",
        body: JSON.stringify({ action: accepted ? "accept" : "decline" }),
      });
      if (accepted) await connectPrivateCall(response, call.callType === "video");
      break;
    }
  } catch (error) {
    console.error("No se pudieron revisar las llamadas entrantes:", error);
  }
}

async function checkPrivateCallsAvailability() {
  try {
    const result = await apiRequest("/api/private-calls/availability");
    state.privateCallsEnabled = result.enabled;
    if (result.enabled && state.currentUser && !privateCallIncomingTimer) {
      privateCallIncomingTimer = window.setInterval(() => void checkIncomingCalls(), 4000);
    }
  } catch (error) {
    console.error("No se pudo consultar la disponibilidad de llamadas:", error);
  }
}

async function openMessages(recipientName = "", conversationId = "") {
  if (!requireSocialAccount()) return;
  messagesModalEl.classList.remove("hidden");
  document.getElementById("conversation-list").innerHTML =
    '<p class="social-empty">Cargando conversaciones...</p>';
  try {
    await loadMessagingPreferences();
    if (recipientName) {
      const conversation = await apiRequest("/api/conversations", {
        method: "POST",
        body: JSON.stringify({ recipientName }),
      });
      conversationId = conversation.id;
    }
    const conversations = await loadConversations();
    const selected = conversations.find((item) => item.id === conversationId) ||
      conversations.find((item) => item.id === state.activeConversationId) ||
      conversations[0];
    if (selected) {
      await selectConversation(selected);
    } else {
      state.activeConversationId = null;
      state.activeConversation = null;
      state.activeConversationUpdatedAt = null;
      document.querySelector(".conversation-actions").hidden = true;
      messagesDialogEl.classList.remove("has-active-conversation");
      conversationHeadingContentEl.innerHTML = `
        <span class="conversation-empty-avatar" aria-hidden="true">✦</span>
        <div><strong>Elige una conversación</strong><small>Tus mensajes aparecerán aquí.</small></div>
      `;
      document.getElementById("messages-list").innerHTML =
        '<p class="social-empty">Tus mensajes aparecerán aquí.</p>';
      document.getElementById("message-form").hidden = true;
      document.getElementById("pinned-messages").hidden = true;
    }
  } catch (error) {
    state.activeConversationUpdatedAt = null;
    messagesDialogEl.classList.remove("has-active-conversation");
    document.getElementById("conversation-list").innerHTML =
      `<p class="social-error">${escapeHTML(error.message)}</p>`;
  }
}

async function loadNotifications(render = true) {
  if (!state.authEnabled || !state.currentUser) {
    updateNotificationBadge(0);
    return;
  }
  const result = await apiRequest("/api/notifications");
  updateNotificationBadge(result.unreadCount);
  showNewMessageNotifications(result.items);
  if (!render) return;

  const list = document.getElementById("notifications-list");
  list.replaceChildren();
  const activeFilter = document.querySelector(".notification-filter.is-active")?.dataset.notificationFilter || "all";
  const visibleItems = activeFilter === "follows"
    ? result.items.filter((notification) => notification.kind === "follow")
    : result.items;
  if (visibleItems.length === 0) {
    list.innerHTML = activeFilter === "follows"
      ? '<p class="social-empty">Todavía no tienes notificaciones de seguidores.</p>'
      : '<p class="social-empty">Todavía no tienes notificaciones.</p>';
    return;
  }

  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);
  const weekStart = new Date(todayStart);
  weekStart.setDate(weekStart.getDate() - ((weekStart.getDay() + 6) % 7));
  const groups = [
    { label: "Hoy", items: [] },
    { label: "Esta semana", items: [] },
    { label: "Anteriores", items: [] },
  ];
  visibleItems.forEach((notification) => {
    const createdAt = Date.parse(notification.createdAt);
    const groupIndex = createdAt >= todayStart.getTime()
      ? 0
      : createdAt >= weekStart.getTime() ? 1 : 2;
    groups[groupIndex].items.push(notification);
  });

  groups.forEach((group) => {
    if (group.items.length === 0) return;
    const heading = document.createElement("h3");
    heading.className = "notification-period-heading";
    heading.textContent = group.label;
    list.appendChild(heading);
    group.items.forEach((notification) => {
      const item = document.createElement("button");
      item.type = "button";
      item.className = `notification-item ${notification.readAt ? "" : "unread"}`;
      const messages = {
        follow: "empezó a seguirte",
        message: "te envió un mensaje",
        reply: "respondió a uno de tus hilos",
        like: "indicó que le gusta tu hilo",
        friend_request: "te envió una solicitud de amistad",
        friend_accepted: "aceptó tu solicitud de amistad",
      };
      const notificationMessage = notification.kind === "live"
        ? ` está en vivo: <strong>${escapeHTML(notification.payload?.title || "un directo")}</strong>`
        : ` ${escapeHTML(messages[notification.kind] || "interactuó contigo")}`;
      item.innerHTML = `
        <span class="notification-mark">${notification.kind === "message" ? "✉" : notification.kind === "live" ? "●" : "✳"}</span>
        <span><strong>${escapeHTML(notification.actorName)}</strong>${notificationMessage}
          <small>${escapeHTML(new Date(notification.createdAt).toLocaleString("es", { dateStyle: "medium", timeStyle: "short" }))}</small>
        </span>
      `;
      item.onclick = async () => {
        try {
          await apiRequest("/api/notifications/read", {
            method: "PATCH",
            body: JSON.stringify({ notificationId: notification.id }),
          });
          await loadNotifications(false);
        } catch (error) {
          console.error("No se pudo marcar la notificación como leída:", error);
        }
        if (notification.kind === "message" && notification.payload?.conversationId) {
          notificationsModalEl.classList.add("hidden");
          await openMessages("", notification.payload.conversationId);
        } else if (notification.kind === "friend_request" || notification.kind === "friend_accepted") {
          notificationsModalEl.classList.add("hidden");
          await openProfile(notification.actorName);
        } else if ((notification.kind === "reply" || notification.kind === "like") &&
            notification.payload?.threadId) {
          notificationsModalEl.classList.add("hidden");
          state.currentFeed = "explore";
          state.searchQuery = "";
          state.formatFilter = "all";
          document.getElementById("feed-search").value = "";
          document.getElementById("feed-format-filter").value = "all";
          updateTabUI();
          await loadThreads();
          const thread = document.getElementById(`thread-${notification.payload.threadId}`);
          if (thread) thread.scrollIntoView({ behavior: "smooth", block: "center" });
        } else if (notification.kind === "live" && notification.payload?.streamId) {
          notificationsModalEl.classList.add("hidden");
          window.dispatchEvent(new CustomEvent("hilo:open-live-stream", {
            detail: { streamId: notification.payload.streamId },
          }));
        }
      };
      list.appendChild(item);
    });
  });
}

async function openNotifications() {
  if (!requireSocialAccount()) return;
  notificationsModalEl.classList.remove("hidden");
  await refreshPushNotificationControls();
  document.getElementById("notifications-list").innerHTML =
    '<p class="social-empty">Cargando notificaciones...</p>';
  try {
    await loadNotifications();
  } catch (error) {
    document.getElementById("notifications-list").innerHTML =
      `<p class="social-error">${escapeHTML(error.message)}</p>`;
  }
}

async function loadModerationReports() {
  const list = document.getElementById("moderation-reports-list");
  const status = document.getElementById("moderation-status-filter").value;
  list.innerHTML = '<p class="social-empty">Cargando reportes...</p>';
  try {
    const reports = await apiRequest(
      `/api/moderation/reports?status=${encodeURIComponent(status)}`
    );
    if (reports.length === 0) {
      list.innerHTML = '<p class="social-empty">No hay reportes en este estado.</p>';
      return;
    }

    const reasonLabels = {
      spam: "Spam o contenido engañoso",
      harassment: "Acoso o comportamiento abusivo",
      inappropriate: "Contenido inapropiado",
      impersonation: "Suplantación de identidad",
      other: "Otro",
    };
    const typeLabels = {
      user: "Cuenta",
      thread: "Hilo",
      post: "Aporte",
      message: "Mensaje",
    };
    const statusLabels = {
      open: "Pendiente",
      reviewing: "En revisión",
      resolved: "Resuelto",
      dismissed: "Descartado",
    };
    list.innerHTML = reports.map((report) => `
      <article class="moderation-report">
        <div class="moderation-report-heading">
          <strong>${escapeHTML(typeLabels[report.targetType] || "Contenido")} · ${escapeHTML(statusLabels[report.status] || report.status)}</strong>
          <span>${escapeHTML(reasonLabels[report.reason] || report.reason)}</span>
        </div>
        <p class="moderation-report-target">${escapeHTML(report.targetSummary)}</p>
        ${report.details ? `<p class="moderation-report-details">${escapeHTML(report.details)}</p>` : ""}
        <div class="moderation-report-meta">
          <span>Reportado por ${escapeHTML(report.reporterName)}</span>
          <span>${escapeHTML(new Date(report.createdAt).toLocaleString("es", { dateStyle: "medium", timeStyle: "short" }))}</span>
          <span>ID: ${escapeHTML(report.targetId)}</span>
        </div>
        <div class="moderation-report-actions">
          <button type="button" data-status="reviewing" ${report.status === "reviewing" ? "disabled" : ""}>En revisión</button>
          <button type="button" data-status="resolved" ${report.status === "resolved" ? "disabled" : ""}>Resolver</button>
          <button type="button" data-status="dismissed" ${report.status === "dismissed" ? "disabled" : ""}>Descartar</button>
        </div>
      </article>
    `).join("");
    list.querySelectorAll(".moderation-report").forEach((article, index) => {
      article.querySelectorAll("button[data-status]").forEach((button) => {
        button.onclick = async () => {
          button.disabled = true;
          try {
            await apiRequest(`/api/moderation/reports/${encodeURIComponent(reports[index].id)}`, {
              method: "PATCH",
              body: JSON.stringify({ status: button.dataset.status }),
            });
            await loadModerationReports();
          } catch (error) {
            button.disabled = false;
            alert(`No se pudo actualizar el reporte: ${error.message}`);
          }
        };
      });
    });
  } catch (error) {
    list.innerHTML = `<p class="social-error">${escapeHTML(error.message)}</p>`;
  }
}

async function openModeration() {
  if (!requireSocialAccount() || !state.currentUser?.isModerator) return;
  document.getElementById("moderation-modal").classList.remove("hidden");
  await loadModerationReports();
}

function openReportForm(targetType, targetId, description) {
  if (!requireSocialAccount()) return;
  state.activeReport = { targetType, targetId };
  document.getElementById("report-modal-title").textContent = `Reportar ${description}`;
  document.getElementById("report-message").textContent = "";
  document.getElementById("report-reason").value = "";
  document.getElementById("report-details").value = "";
  document.getElementById("report-submit").disabled = false;
  reportModalEl.classList.remove("hidden");
}

async function toggleProfileBlock(profile) {
  if (!requireSocialAccount()) return;
  const action = profile.isBlocked ? "desbloquear" : "bloquear";
  if (!window.confirm(`¿Quieres ${action} a ${profile.author}?`)) return;
  try {
    await apiRequest(
      `/api/profiles/${encodeURIComponent(profile.author)}/block`,
      { method: profile.isBlocked ? "DELETE" : "POST" }
    );
    await openProfile(profile.author);
    await loadThreads();
  } catch (error) {
    alert(`No se pudo ${action} la cuenta: ${error.message}`);
  }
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
function openSettings() {
  profileModalEl.classList.add("hidden");
  settingsModalEl.classList.remove("hidden");
  document.getElementById("settings-theme-select").focus();
}

function closeSettings() {
  settingsModalEl.classList.add("hidden");
}

document.getElementById("btn-profile-settings").onclick = openSettings;
document.getElementById("btn-close-settings").onclick = closeSettings;
document.getElementById("btn-settings-profile").onclick = () => {
  closeSettings();
  if (state.currentUser) void openProfile(state.currentUser.displayName);
  else void openProfile("Tú");
};
document.getElementById("btn-settings-messages").onclick = () => {
  closeSettings();
  void openMessages();
};
settingsModalEl.addEventListener("click", (event) => {
  if (event.target === settingsModalEl) closeSettings();
});
document.getElementById("btn-close-creator-dashboard").onclick = () => {
  creatorDashboardModalEl.classList.add("hidden");
};
document.getElementById("btn-refresh-creator-dashboard").onclick = loadCreatorDashboard;
document.querySelectorAll(".creator-dashboard-tabs [data-creator-view]").forEach((button) => {
  button.addEventListener("click", () => {
    document.querySelectorAll(".creator-dashboard-tabs [data-creator-view]").forEach((tab) => {
      const selected = tab === button;
      tab.classList.toggle("is-active", selected);
      tab.setAttribute("aria-selected", String(selected));
    });
    document.querySelectorAll("[data-creator-panel]").forEach((panel) => {
      panel.hidden = panel.dataset.creatorPanel !== button.dataset.creatorView;
    });
  });
});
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
  const pushPermissionRequest = state.authEnabled && state.pushPublicKey
    ? requestPushPermissionFromGesture()
    : null;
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
    const pushPermission = pushPermissionRequest
      ? await pushPermissionRequest
      : window.Notification?.permission;
    if (pushPermission === "granted") void registerPushSubscription();
    state.savedThreadIds.clear();
    closeAuthModal();
    updateAccountButton();
    await loadSavedThreads();
    try {
      await loadNotifications(false);
      await syncMessageInbox();
      await checkPrivateCallsAvailability();
    } catch (error) {
      console.error("No se pudo actualizar el contador de notificaciones:", error);
    }
    await loadStories();
    await loadThreads();
  } catch (error) {
    messageEl.textContent = error.message;
  }
};
document.getElementById("btn-messages").onclick = () => openMessages();
function closeMessagesDialog() {
  messagesModalEl.classList.add("hidden");
  setDockActive(state.currentFeed === "explore" ? "explore" : "home");
  document.getElementById("conversation-more-menu").hidden = true;
  document.getElementById("btn-conversation-more").setAttribute("aria-expanded", "false");
  document.getElementById("messaging-settings-panel").hidden = true;
  document.getElementById("create-group-panel").hidden = true;
  document.getElementById("btn-messaging-settings").setAttribute("aria-expanded", "false");
  document.getElementById("btn-new-group").setAttribute("aria-expanded", "false");
  window.clearInterval(typingPollingTimer);
  window.clearTimeout(typingUpdateTimer);
  window.clearTimeout(typingIdleTimer);
  void setTypingStatus(false);
  if (voiceRecorder?.state === "recording") {
    discardVoiceRecording = true;
    voiceRecorder.stop();
  }
}
document.getElementById("btn-close-messages").onclick = closeMessagesDialog;
document.getElementById("btn-conversation-back").onclick = () => {
  messagesDialogEl.classList.remove("has-active-conversation");
};
messagesModalEl.addEventListener("click", (event) => {
  if (event.target === messagesModalEl) closeMessagesDialog();
});
document.getElementById("btn-new-group").onclick = () => toggleGroupComposer();
document.getElementById("btn-cancel-group").onclick = () => toggleGroupComposer(false);
document.getElementById("create-group-form").onsubmit = createGroupChat;
document.getElementById("btn-messaging-settings").onclick = () => {
  const panel = document.getElementById("messaging-settings-panel");
  const shouldOpen = panel.hidden;
  panel.hidden = !shouldOpen;
  document.getElementById("create-group-panel").hidden = true;
  document.getElementById("btn-new-group").setAttribute("aria-expanded", "false");
  document.getElementById("btn-messaging-settings").setAttribute("aria-expanded", String(shouldOpen));
};
document.getElementById("btn-close-messaging-settings").onclick = () => {
  document.getElementById("messaging-settings-panel").hidden = true;
  document.getElementById("btn-messaging-settings").setAttribute("aria-expanded", "false");
};
function closeConversationMoreMenu() {
  document.getElementById("conversation-more-menu").hidden = true;
  document.getElementById("btn-conversation-more").setAttribute("aria-expanded", "false");
}
document.getElementById("btn-conversation-more").onclick = () => {
  const menu = document.getElementById("conversation-more-menu");
  menu.hidden = !menu.hidden;
  document.getElementById("btn-conversation-more").setAttribute("aria-expanded", String(!menu.hidden));
};
document.addEventListener("click", (event) => {
  const target = event.target;
  if (!target.closest(".conversation-more-wrap")) {
    closeConversationMoreMenu();
  }
  if (!target.closest("#messaging-settings-panel") && !target.closest("#btn-messaging-settings")) {
    document.getElementById("messaging-settings-panel").hidden = true;
    document.getElementById("btn-messaging-settings").setAttribute("aria-expanded", "false");
  }
  if (!target.closest("#create-group-panel") && !target.closest("#btn-new-group")) {
    document.getElementById("create-group-panel").hidden = true;
    document.getElementById("btn-new-group").setAttribute("aria-expanded", "false");
  }
});
document.getElementById("btn-toggle-mute-chat").onclick = () => {
  closeConversationMoreMenu();
  if (state.activeConversation) {
    void updateConversationSettings({ muted: !state.activeConversation.muted });
  }
};
document.getElementById("btn-toggle-restrict-chat").onclick = () => {
  closeConversationMoreMenu();
  if (state.activeConversation) {
    const restricted = !state.activeConversation.restricted;
    void updateConversationSettings({ restricted, muted: restricted ? true : false });
  }
};
document.getElementById("btn-report-chat").onclick = () => {
  closeConversationMoreMenu();
  const conversation = state.activeConversation;
  if (!conversation || conversation.isGroup || !conversation.otherUserId) return;
  openReportForm("user", conversation.otherUserId, `la cuenta ${conversation.otherUserName}`);
};
document.getElementById("btn-delete-chat").onclick = async () => {
  closeConversationMoreMenu();
  if (!state.activeConversationId || !window.confirm("¿Eliminar esta conversación de tu bandeja? No se eliminará para la otra persona.")) return;
  try {
    await apiRequest(`/api/conversations/${encodeURIComponent(state.activeConversationId)}`, { method: "DELETE" });
    state.activeConversationId = null;
    state.activeConversation = null;
    state.activeConversationUpdatedAt = null;
    state.selectedMessageId = null;
    window.clearInterval(typingPollingTimer);
    document.querySelector(".conversation-actions").hidden = true;
    document.getElementById("message-form").hidden = true;
    document.getElementById("pinned-messages").hidden = true;
    document.getElementById("message-action-toolbar").hidden = true;
    document.getElementById("selected-message-emoji-picker").hidden = true;
    messagesDialogEl.classList.remove("has-active-conversation");
    conversationHeadingContentEl.innerHTML = '<div><strong>Elige una conversación</strong><small>El chat se eliminó de tu bandeja.</small></div>';
    document.getElementById("messages-list").innerHTML = "";
    await loadConversations();
  } catch (error) {
    alert(`No se pudo eliminar el chat: ${error.message}`);
  }
};
document.getElementById("btn-block-chat").onclick = async () => {
  closeConversationMoreMenu();
  const name = state.activeConversation?.otherUserName;
  if (!name || !window.confirm(`¿Bloquear a ${name}? No podrá escribirte ni ver tu contenido.`)) return;
  try {
    await apiRequest(`/api/profiles/${encodeURIComponent(name)}/block`, { method: "POST" });
    state.activeConversationId = null;
    state.activeConversation = null;
    state.activeConversationUpdatedAt = null;
    state.selectedMessageId = null;
    window.clearInterval(typingPollingTimer);
    document.querySelector(".conversation-actions").hidden = true;
    document.getElementById("message-form").hidden = true;
    document.getElementById("pinned-messages").hidden = true;
    document.getElementById("message-action-toolbar").hidden = true;
    document.getElementById("selected-message-emoji-picker").hidden = true;
    messagesDialogEl.classList.remove("has-active-conversation");
    document.getElementById("messages-list").innerHTML = "";
    await loadConversations();
  } catch (error) {
    alert(`No se pudo bloquear la cuenta: ${error.message}`);
  }
};
document.getElementById("message-permission-select").onchange = async (event) => {
  try {
    const updated = await apiRequest("/api/messaging/preferences", {
      method: "PUT",
      body: JSON.stringify({
        ...state.messagingPreferences,
        allowFrom: event.currentTarget.value,
      }),
    });
    state.messagingPreferences = updated;
  } catch (error) {
    alert(`No se pudo guardar el permiso de mensajes: ${error.message}`);
    event.currentTarget.value = state.messagingPreferences.allowFrom;
  }
};
["message-notifications-toggle", "message-sound-toggle"].forEach((id) => {
  document.getElementById(id).onchange = async (event) => {
    const field = id === "message-sound-toggle" ? "soundEnabled" : "notificationsEnabled";
    const previous = state.messagingPreferences[field];
    state.messagingPreferences[field] = event.currentTarget.checked;
    try {
      state.messagingPreferences = await apiRequest("/api/messaging/preferences", {
        method: "PUT",
        body: JSON.stringify(state.messagingPreferences),
      });
    } catch (error) {
      state.messagingPreferences[field] = previous;
      event.currentTarget.checked = previous;
      alert(`No se pudo guardar la preferencia: ${error.message}`);
    }
  };
});
document.getElementById("btn-notifications").onclick = openNotifications;
document.querySelectorAll(".notification-filter:not(:disabled)").forEach((button) => {
  button.addEventListener("click", () => {
    document.querySelectorAll(".notification-filter").forEach((filter) => {
      const selected = filter === button;
      filter.classList.toggle("is-active", selected);
      if (!filter.disabled) filter.setAttribute("aria-pressed", String(selected));
    });
    void loadNotifications().catch((error) => {
      document.getElementById("notifications-list").innerHTML =
        `<p class="social-error">${escapeHTML(error.message)}</p>`;
    });
  });
});
document.getElementById("btn-close-notifications").onclick = () => {
  notificationsModalEl.classList.add("hidden");
};
notificationsModalEl.addEventListener("click", (event) => {
  if (event.target === notificationsModalEl) notificationsModalEl.classList.add("hidden");
});
document.getElementById("btn-moderation").onclick = openModeration;
document.getElementById("btn-close-moderation").onclick = () => {
  document.getElementById("moderation-modal").classList.add("hidden");
};
document.getElementById("moderation-modal").addEventListener("click", (event) => {
  if (event.target === event.currentTarget) {
    document.getElementById("moderation-modal").classList.add("hidden");
  }
});
document.getElementById("moderation-status-filter").onchange = loadModerationReports;
document.getElementById("btn-read-notifications").onclick = async () => {
  try {
    await apiRequest("/api/notifications/read", {
      method: "PATCH",
      body: JSON.stringify({}),
    });
    await loadNotifications();
  } catch (error) {
    alert(`No se pudieron marcar como leídas: ${error.message}`);
  }
};
document.getElementById("message-body").addEventListener("keydown", (event) => {
  if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
  event.preventDefault();
  event.currentTarget.form?.requestSubmit();
});
document.getElementById("message-body").addEventListener("input", (event) => {
  const typing = event.currentTarget.value.trim().length > 0;
  window.clearTimeout(typingUpdateTimer);
  window.clearTimeout(typingIdleTimer);
  if (!typing) {
    void setTypingStatus(false);
    return;
  }
  typingUpdateTimer = window.setTimeout(() => void setTypingStatus(true), 450);
  typingIdleTimer = window.setTimeout(() => void setTypingStatus(false), 3500);
});
document.getElementById("btn-message-emoji").onclick = () => {
  const picker = document.getElementById("message-emoji-picker");
  picker.hidden = !picker.hidden;
};
document.getElementById("message-emoji-picker").addEventListener("click", (event) => {
  const button = event.target.closest("[data-emoji]");
  if (!button) return;
  const picker = event.currentTarget;
  const input = document.getElementById("message-body");
  const start = input.selectionStart;
  const end = input.selectionEnd;
  input.setRangeText(button.dataset.emoji, start, end, "end");
  input.focus();
  picker.hidden = true;
});
document.getElementById("btn-pin-selected-message").onclick = () => {
  if (!state.selectedMessageId) return;
  const selected = document.getElementById(`message-${state.selectedMessageId}`);
  if (selected?.dataset.isPinned === "true") {
    void unpinMessage(state.selectedMessageId);
  } else {
    void pinMessage(state.selectedMessageId);
  }
};
document.getElementById("btn-like-selected-message").onclick = () => {
  if (state.selectedMessageId) void toggleMessageReaction(state.selectedMessageId, "❤️");
};
document.getElementById("btn-react-selected-message").onclick = () => {
  if (!state.selectedMessageId) return;
  const picker = document.getElementById("selected-message-emoji-picker");
  picker.hidden = !picker.hidden;
  if (!picker.hidden) picker.querySelector("button")?.focus();
};
document.getElementById("btn-clear-selected-message").onclick = () => selectMessage(null);
document.getElementById("selected-message-emoji-picker").addEventListener("click", (event) => {
  const button = event.target.closest("[data-emoji]");
  if (!button || !state.selectedMessageId) return;
  void toggleMessageReaction(state.selectedMessageId, button.dataset.emoji);
  event.currentTarget.hidden = true;
});
document.getElementById("btn-message-contact").onclick = shareContact;
document.getElementById("btn-start-audio-call").onclick = () => void startPrivateCall("audio");
document.getElementById("btn-start-video-call").onclick = () => void startPrivateCall("video");
document.getElementById("btn-private-call-end").onclick = () => void finishPrivateCall(true);
document.getElementById("btn-close-private-call").onclick = () => void finishPrivateCall(true);
document.getElementById("private-call-modal").addEventListener("click", (event) => {
  if (event.target === event.currentTarget) void finishPrivateCall(true);
});
document.getElementById("btn-private-call-mute").onclick = async (event) => {
  if (!privateCallRoom) return;
  try {
    privateCallMicEnabled = !privateCallMicEnabled;
    await privateCallRoom.localParticipant.setMicrophoneEnabled(privateCallMicEnabled);
    event.currentTarget.querySelector("small").textContent =
      privateCallMicEnabled ? "Silenciar" : "Activar micrófono";
  } catch (error) {
    alert(`No se pudo cambiar el micrófono: ${error.message}`);
  }
};
document.getElementById("btn-private-call-camera").onclick = async (event) => {
  if (!privateCallRoom) return;
  try {
    privateCallCameraEnabled = !privateCallCameraEnabled;
    await privateCallRoom.localParticipant.setCameraEnabled(privateCallCameraEnabled);
    event.currentTarget.querySelector("small").textContent =
      privateCallCameraEnabled ? "Apagar video" : "Activar video";
    const publication = Array.from(privateCallRoom.localParticipant.videoTrackPublications.values())[0];
    if (publication?.track) {
      if (privateCallCameraEnabled) publication.track.attach(document.getElementById("private-call-local-video"));
      else publication.track.detach();
    }
  } catch (error) {
    alert(`No se pudo cambiar la cámara: ${error.message}`);
  }
};
document.getElementById("message-media-input").onchange = (event) => {
  const files = Array.from(event.currentTarget.files || []);
  if (files.some((file) => file.size > 50 * 1024 * 1024)) {
    alert("Cada archivo debe pesar menos de 50 MB.");
    event.currentTarget.value = "";
    showMessageAttachmentPreview([]);
    return;
  }
  showMessageAttachmentPreview(files);
};
document.getElementById("btn-message-audio").onclick = async (event) => {
  const button = event.currentTarget;
  if (voiceRecorder?.state === "recording") {
    voiceRecorder.stop();
    return;
  }
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
    alert("Este navegador no permite grabar audio.");
    return;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const mimeType = ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus"]
      .find((type) => MediaRecorder.isTypeSupported(type));
    voiceRecorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
    voiceRecorderChunks = [];
    voiceRecorder.ondataavailable = (recordEvent) => {
      if (recordEvent.data.size > 0) voiceRecorderChunks.push(recordEvent.data);
    };
    voiceRecorder.onstop = async () => {
      stream.getTracks().forEach((track) => track.stop());
      button.textContent = "🎙";
      button.setAttribute("aria-label", "Grabar mensaje de voz");
      if (discardVoiceRecording) {
        discardVoiceRecording = false;
        voiceRecorderChunks = [];
        return;
      }
      if (voiceRecorderChunks.length === 0) return;
      const audio = new Blob(voiceRecorderChunks, { type: voiceRecorder.mimeType || "audio/webm" });
      voiceRecorderChunks = [];
      const audioType = audio.type.split(";")[0];
      const audioExtension = audioType === "audio/ogg" ? "ogg" : audioType === "audio/mp4" ? "m4a" : "webm";
      try {
        await sendConversationMessage({
          files: [new File([audio], `mensaje-${Date.now()}.${audioExtension}`, { type: audioType })],
          messageType: "audio",
        });
      } catch (error) {
        alert(`No se pudo enviar el audio: ${error.message}`);
      }
    };
    voiceRecorder.start();
    button.textContent = "■";
    button.setAttribute("aria-label", "Detener grabación de voz");
  } catch (error) {
    alert(`No se pudo iniciar la grabación: ${error.message}`);
  }
};
document.getElementById("message-form").onsubmit = async (event) => {
  event.preventDefault();
  messagingSyncToken += 1;
  if (!requireSocialAccount() || !state.activeConversationId) return;
  const bodyInput = document.getElementById("message-body");
  const sendButton = event.currentTarget.querySelector("button[type=submit]");
  const fileInput = document.getElementById("message-media-input");
  const body = bodyInput.value.trim();
  const files = Array.from(fileInput.files || []);
  if (!body && files.length === 0) return;
  sendButton.disabled = true;
  try {
    await sendConversationMessage({ body, files });
    bodyInput.value = "";
    fileInput.value = "";
    showMessageAttachmentPreview([]);
  } catch (error) {
    alert(`No se pudo enviar el mensaje: ${error.message}`);
  } finally {
    sendButton.disabled = false;
  }
};
document.getElementById("btn-close-report").onclick = () => {
  reportModalEl.classList.add("hidden");
};
reportModalEl.addEventListener("click", (event) => {
  if (event.target === reportModalEl) reportModalEl.classList.add("hidden");
});
document.getElementById("report-form").onsubmit = async (event) => {
  event.preventDefault();
  if (!requireSocialAccount() || !state.activeReport) return;
  const submitButton = document.getElementById("report-submit");
  const message = document.getElementById("report-message");
  submitButton.disabled = true;
  message.textContent = "";
  try {
    await apiRequest("/api/reports", {
      method: "POST",
      body: JSON.stringify({
        ...state.activeReport,
        reason: document.getElementById("report-reason").value,
        details: document.getElementById("report-details").value,
      }),
    });
    message.textContent = "Gracias. El equipo de moderación revisará el reporte.";
    state.activeReport = null;
    window.setTimeout(() => reportModalEl.classList.add("hidden"), 1400);
  } catch (error) {
    message.textContent = error.message;
    submitButton.disabled = false;
  }
};
profileModalEl.addEventListener("click", (event) => {
  if (event.target === profileModalEl) closeProfile();
});
creatorDashboardModalEl.addEventListener("click", (event) => {
  if (event.target === creatorDashboardModalEl) {
    creatorDashboardModalEl.classList.add("hidden");
  }
});

async function logout() {
  try {
    if (privateCallId) await finishPrivateCall(true);
    await apiRequest("/api/auth/logout", { method: "POST" });
    state.currentUser = null;
    state.privateCallsEnabled = false;
    window.clearInterval(privateCallIncomingTimer);
    privateCallIncomingTimer = null;
    state.savedThreadIds.clear();
    state.activeConversationId = null;
    state.activeConversation = null;
    state.activeConversationUpdatedAt = null;
    updateAccountButton();
    updateNotificationBadge(0);
    updateMessagesBadge(0);
    messagesModalEl.classList.add("hidden");
    notificationsModalEl.classList.add("hidden");
    reportModalEl.classList.add("hidden");
    document.getElementById("moderation-modal").classList.add("hidden");
    closeProfile();
    await loadThreads();
    await loadStories();
  } catch (error) {
    alert(`No se pudo cerrar sesión: ${error.message}`);
  }
}

// Publicar un hilo nuevo en el backend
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
    closeCreatePostModal();
    openCommunitiesModal();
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
    closeCreatePostModal();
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

document.querySelectorAll("[data-composer-mode]").forEach((button) => {
  button.addEventListener("click", () => {
    document.querySelectorAll("[data-composer-mode]").forEach((tab) => {
      tab.classList.toggle("is-active", tab === button);
    });
    const mode = button.dataset.composerMode;
    if (mode === "story") {
      closeCreatePostModal();
      openStoryCreateModal(button);
      if (!storyCreateModalEl.classList.contains("hidden")) setDockActive("create");
    } else if (mode === "live") {
      closeCreatePostModal();
      document.getElementById("btn-live").click();
    } else if (mode === "reel") {
      document.querySelector('.format-chip[data-format="clip"]').click();
    }
  });
});

// Selector de pestañas Mi Círculo / Explorar
const appDockEl = document.querySelector(".app-dock");

function setDockActive(action) {
  if (!appDockEl) return;

  appDockEl.querySelectorAll(".dock-item").forEach((button) => {
    const active = button.dataset.dockAction === action;
    button.classList.toggle("is-active", active);
    if (active) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  });
}

let createPostReturnFocus = null;

function openCreatePostModal(trigger) {
  createPostReturnFocus = trigger instanceof HTMLElement ? trigger : null;
  createPostModalEl.classList.remove("hidden");
  setDockActive("create");
  document.getElementById("thread-title").focus();
}

function closeCreatePostModal() {
  createPostModalEl.classList.add("hidden");
  setDockActive(state.currentFeed === "explore" ? "explore" : "home");
  if (createPostReturnFocus?.isConnected) createPostReturnFocus.focus();
  createPostReturnFocus = null;
}

function updateTabUI() {
  document.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.feed === state.currentFeed);
  });
  const view = state.currentFeed === "explore" ? "explore" : "home";
  appShellEl.dataset.view = view;
  document.body.dataset.view = view;
  setDockActive(state.currentFeed === "explore" ? "explore" : "home");
}

document.querySelectorAll(".tab-btn").forEach((btn) => {
  btn.onclick = async () => {
    state.currentFeed = btn.dataset.feed;
    updateTabUI();
    renderCircles();
    await loadThreads();
  };
});

document.getElementById("btn-open-search").onclick = () => {
  state.currentFeed = "explore";
  state.searchQuery = "";
  feedSearchEl.value = "";
  document.querySelectorAll(".interest-chip").forEach((chip) => {
    const selected = chip.dataset.interest === "";
    chip.classList.toggle("is-active", selected);
    chip.setAttribute("aria-pressed", String(selected));
  });
  updateTabUI();
  renderCircles();
  void loadThreads();
  feedSearchEl.focus();
};

document.getElementById("btn-explore-communities").onclick = openCommunitiesModal;

document.querySelectorAll(".interest-chip").forEach((button) => {
  button.addEventListener("click", async () => {
    document.querySelectorAll(".interest-chip").forEach((chip) => {
      const selected = chip === button;
      chip.classList.toggle("is-active", selected);
      chip.setAttribute("aria-pressed", String(selected));
    });

    state.currentFeed = "explore";
    state.searchQuery = button.dataset.interest || "";
    feedSearchEl.value = state.searchQuery;
    updateTabUI();
    renderCircles();
    await loadThreads();
  });
});

appDockEl?.addEventListener("click", (event) => {
  const button = event.target.closest(".dock-item");
  if (!button) return;

  const action = button.dataset.dockAction;
  setDockActive(action);

  if (action === "home" || action === "explore") {
    state.currentFeed = action === "home" ? "circle" : "explore";
    updateTabUI();
    renderCircles();
    void loadThreads();
  } else if (action === "communities") {
    openCommunitiesModal();
  } else if (action === "messages") {
    void openMessages();
  } else if (action === "create") {
    openCreatePostModal(button);
  } else if (action === "notifications") {
    document.getElementById("btn-notifications")?.click();
  } else if (action === "profile") {
    document.getElementById("btn-my-profile")?.click();
  }
});

document.getElementById("btn-new-circle").onclick = openCommunitiesModal;
document.getElementById("btn-close-communities").onclick = closeCommunitiesModal;
communitiesModalEl.addEventListener("click", (event) => {
  if (event.target === communitiesModalEl) closeCommunitiesModal();
});
communitiesModalListEl.addEventListener("click", (event) => {
  const button = event.target.closest("[data-community-id]");
  if (!button) return;
  state.activeCircleId = button.dataset.communityId;
  state.currentFeed = "circle";
  closeCommunitiesModal();
  updateTabUI();
  renderCircles();
  void loadThreads();
});
createCommunityFormEl.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!requireSignedIn()) return;

  const nameInput = document.getElementById("community-name");
  const descriptionInput = document.getElementById("community-description");
  const message = document.getElementById("community-create-message");
  const submitButton = document.getElementById("btn-create-community");
  message.textContent = "";
  submitButton.disabled = true;
  try {
    const created = await apiRequest("/api/circles", {
      method: "POST",
      body: JSON.stringify({
        name: nameInput.value.trim(),
        description: descriptionInput.value.trim(),
      }),
    });
    state.activeCircleId = created.id;
    state.currentFeed = "circle";
    nameInput.value = "";
    descriptionInput.value = "";
    closeCommunitiesModal();
    updateTabUI();
    await loadCircles();
    renderCircles();
    await loadThreads();
  } catch (error) {
    message.textContent = error.message;
  } finally {
    submitButton.disabled = false;
  }
});
feedContainerEl.addEventListener("click", (event) => {
  if (event.target.closest("[data-create-community]")) openCommunitiesModal();
});

storiesListEl.addEventListener("click", (event) => {
  const createButton = event.target.closest("[data-create-story]");
  if (createButton) {
    openStoryCreateModal(createButton);
    return;
  }
  const storyButton = event.target.closest("[data-story-group]");
  if (storyButton) {
    openStoryViewer(Number(storyButton.dataset.storyGroup), storyButton);
  }
});

document.getElementById("btn-close-create-post").onclick = closeCreatePostModal;
createPostModalEl.addEventListener("click", (event) => {
  if (event.target === createPostModalEl) closeCreatePostModal();
});
document.getElementById("btn-close-story-create").onclick = closeStoryCreateModal;
storyCreateModalEl.addEventListener("click", (event) => {
  if (event.target === storyCreateModalEl) closeStoryCreateModal();
});
document.getElementById("btn-close-story-viewer").onclick = closeStoryViewer;
document.getElementById("btn-story-previous").onclick = () => moveStory(-1);
document.getElementById("btn-story-next").onclick = () => moveStory(1);
storyViewerModalEl.addEventListener("click", (event) => {
  if (event.target === storyViewerModalEl) closeStoryViewer();
});

storyMediaInput.addEventListener("change", () => {
  renderFileSelection(storyMediaInput, document.getElementById("story-file-selection"));
});

storyCreateFormEl.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!requireSignedIn()) return;

  const messageEl = document.getElementById("story-create-message");
  const submitButton = document.getElementById("btn-publish-story");
  const body = document.getElementById("story-text").value.trim();
  const files = Array.from(storyMediaInput.files || []);
  messageEl.textContent = "";

  if (!body && files.length === 0) {
    messageEl.textContent = "Escribe un mensaje o añade una foto o video.";
    return;
  }
  if (body.length > 500) {
    messageEl.textContent = "El texto no puede superar 500 caracteres.";
    return;
  }
  if (files.length > 1 || files.some((file) => file.size > 50 * 1024 * 1024)) {
    messageEl.textContent = files.length > 1
      ? "Un estado puede incluir un solo archivo."
      : "El archivo debe pesar 50 MB o menos.";
    return;
  }
  if (files.some((file) => !file.type.startsWith("image/") && !file.type.startsWith("video/"))) {
    messageEl.textContent = "El archivo debe ser una imagen o un video compatible.";
    return;
  }

  submitButton.disabled = true;
  try {
    await apiRequest("/api/stories", {
      method: "POST",
      body: createRequestBody({
        author: state.currentUser?.displayName || "Tú",
        body,
      }, files),
    });
    storyCreateFormEl.reset();
    renderFileSelection(storyMediaInput, document.getElementById("story-file-selection"));
    closeStoryCreateModal();
    await loadStories();
  } catch (error) {
    messageEl.textContent = error.message;
  } finally {
    submitButton.disabled = false;
  }
});

const feedSearchEl = document.getElementById("feed-search");
document.querySelector(".topbar-search-form").addEventListener("submit", (event) => {
  event.preventDefault();
});
feedSearchEl.addEventListener("input", () => {
  state.searchQuery = feedSearchEl.value;
  const selectedChip = Array.from(document.querySelectorAll(".interest-chip"))
    .find((chip) => chip.dataset.interest === state.searchQuery) ||
    document.querySelector('.interest-chip[data-interest=""]');
  document.querySelectorAll(".interest-chip").forEach((chip) => {
    const selected = chip === selectedChip;
    chip.classList.toggle("is-active", selected);
    chip.setAttribute("aria-pressed", String(selected));
  });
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

  if (event.key === "Escape" && !storyViewerModalEl.classList.contains("hidden")) {
    closeStoryViewer();
  } else if (event.key === "Escape" && !storyCreateModalEl.classList.contains("hidden")) {
    closeStoryCreateModal();
  } else if (event.key === "Escape" && !createPostModalEl.classList.contains("hidden")) {
    closeCreatePostModal();
  } else if (!storyViewerModalEl.classList.contains("hidden") && event.key === "ArrowRight") {
    moveStory(1);
  } else if (!storyViewerModalEl.classList.contains("hidden") && event.key === "ArrowLeft") {
    moveStory(-1);
  } else if (event.key === "/" && !isEditing) {
    event.preventDefault();
    feedSearchEl.focus();
  } else if (event.key === "Escape" && !settingsModalEl.classList.contains("hidden")) {
    closeSettings();
  } else if (event.key === "Escape" && !profileModalEl.classList.contains("hidden")) {
    closeProfile();
  } else if (event.key === "Escape" && document.activeElement === feedSearchEl) {
    feedSearchEl.value = "";
    state.searchQuery = "";
    renderFeed();
  }
});

// Crear nuevo Círculo en el backend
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
  updateTabUI();
  void loadPushPublicKey();
  try {
    const account = await apiRequest("/api/auth/me");
    state.authEnabled = account.enabled;
    state.currentUser = account.user;
    updateAccountButton();
    if (state.authEnabled && state.currentUser) {
      if (window.Notification?.permission === "granted") {
        void registerPushSubscription();
      }
      await loadSavedThreads();
      try {
        await loadNotifications(false);
        await syncMessageInbox();
        await checkPrivateCallsAvailability();
      } catch (error) {
        console.error("No se pudo cargar el contador de notificaciones:", error);
      }
    } else if (state.authEnabled) {
      state.savedThreadIds.clear();
    }

    const urlParams = new URLSearchParams(window.location.search);
    const sharedThreadId = urlParams.get("thread");
    const liveStreamId = urlParams.get("live");
    const sharedConversationId = urlParams.get("conversation");
    const sharedProfileName = urlParams.get("profile");
    if (sharedThreadId) {
      state.currentFeed = "explore";
      updateTabUI();
    }

    await loadCircles();
    renderCircles();
    await Promise.all([loadThreads(), loadStories()]);
    if (sharedThreadId) {
      const sharedThread = document.getElementById(`thread-${sharedThreadId}`);
      if (sharedThread) {
        sharedThread.classList.add("shared-highlight");
        sharedThread.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    }
    if (liveStreamId) {
      window.setTimeout(() => {
        window.dispatchEvent(new CustomEvent("hilo:open-live-stream", {
          detail: { streamId: liveStreamId },
        }));
      }, 0);
    }
    if (sharedProfileName) {
      urlParams.delete("profile");
      const cleanedSearch = urlParams.toString();
      window.history.replaceState(
        {},
        "",
        `${window.location.pathname}${cleanedSearch ? `?${cleanedSearch}` : ""}${window.location.hash}`
      );
      await openProfile(sharedProfileName);
    }
    if (sharedConversationId &&
        state.currentUser &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(sharedConversationId)) {
      urlParams.delete("conversation");
      const cleanedSearch = urlParams.toString();
      window.history.replaceState(
        {},
        "",
        `${window.location.pathname}${cleanedSearch ? `?${cleanedSearch}` : ""}${window.location.hash}`
      );
      await openMessages("", sharedConversationId);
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

function refreshAlertsAndMessages() {
  return Promise.all([
    loadNotifications(false).catch((error) => {
      console.error("No se pudo actualizar el contador de notificaciones:", error);
    }),
    syncMessageInbox().catch((error) => {
      console.error("No se pudieron revisar los mensajes nuevos:", error);
    }),
  ]);
}

window.setInterval(() => {
  if (!state.authEnabled || !state.currentUser || document.visibilityState === "hidden") return;
  refreshAlertsAndMessages();
}, 10000);

document.addEventListener("visibilitychange", () => {
  if (!state.authEnabled || !state.currentUser || document.visibilityState !== "visible") return;
  refreshAlertsAndMessages();
});

init();