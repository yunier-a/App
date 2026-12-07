const DEFAULT_API_BASE_URL = "https://app-nrq8.onrender.com";
const API_BASE_URL =
  new URLSearchParams(window.location.search).get("api") ||
  window.API_BASE_URL ||
  (window.location.hostname === "app-assets.androidplatform.net" || window.location.protocol === "file:"
    ? DEFAULT_API_BASE_URL
    : (window.location.protocol === "http:" || window.location.protocol === "https:") &&
      window.location.hostname !== "localhost" &&
      window.location.hostname !== "127.0.0.1" &&
      window.location.hostname !== "10.0.2.2"
      ? ""
      : DEFAULT_API_BASE_URL);
const livekitServer = API_BASE_URL || DEFAULT_API_BASE_URL;
const { Room, RoomEvent } = await import(
  `${livekitServer.replace(/\/+$/, "")}/vendor/livekit/livekit-client.esm.mjs`
).catch((err) => {
  console.warn("No se pudo cargar la librería LiveKit client:", err);
  return {};
});
const liveModal = document.getElementById("live-modal");
const liveList = document.getElementById("live-list");
const liveStatus = document.getElementById("live-status");
const liveBrowseView = document.getElementById("live-browse-view");
const liveListSection = document.querySelector(".live-list-section");
const liveActiveView = document.getElementById("live-active-view");
const liveStage = document.getElementById("live-stage");
const videoContainer = document.getElementById("live-video-container");
const videoPlaceholder = document.getElementById("live-video-placeholder");
const audioContainer = document.getElementById("live-audio-container");
const liveControls = document.getElementById("live-controls");
const hostControls = document.getElementById("live-host-controls");
const viewerControls = document.getElementById("live-viewer-controls");
const startForm = document.getElementById("live-start-form");
const liveChatMessages = document.getElementById("live-chat-messages");
const liveChatForm = document.getElementById("live-chat-form");
const liveChatInput = document.getElementById("live-chat-input");
const liveChatSend = document.getElementById("live-chat-send");
const liveViewerCount = document.getElementById("live-viewer-count");
const liveReactionFloats = document.getElementById("live-reaction-floats");
const LIVE_DATA_TOPIC = "nexa-live-v1";
const LIVE_REACTIONS = {
  like: "❤️",
  applause: "👏",
  thanks: "🙏",
  fire: "🔥",
};
const hasLiveReaction = (reaction) =>
  Object.prototype.hasOwnProperty.call(LIVE_REACTIONS, reaction);

let activeRoom = null;
let activeStream = null;
let activeRole = null;
let heartbeatTimer = null;
let listRefreshTimer = null;
let cameraEnabled = true;
let microphoneEnabled = true;
const seenLiveEventIds = new Set();

function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[character]);
}

async function apiRequest(path, options = {}) {
  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...options,
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
  });
  if (response.status === 204) return null;

  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(result.error || `Error HTTP ${response.status}`);
  }
  return result;
}

function setStatus(message, isError = false) {
  liveStatus.textContent = message;
  liveStatus.classList.toggle("is-error", isError);
}

function setBrowseViewVisible(visible) {
  if (liveBrowseView) {
    liveBrowseView.hidden = !visible;
    return;
  }
  startForm.hidden = !visible;
  if (liveListSection) liveListSection.hidden = !visible;
}

function setLiveInteractionEnabled(enabled) {
  liveChatInput.disabled = !enabled;
  liveChatSend.disabled = !enabled;
  document.querySelectorAll(".live-reaction-button").forEach((button) => {
    button.disabled = !enabled;
  });
}

function updateLiveViewerCount() {
  if (!activeRoom) {
    liveViewerCount.textContent = "Sin conexión";
    return;
  }
  const count = activeRoom.remoteParticipants.size + 1;
  liveViewerCount.textContent = `${count} ${count === 1 ? "persona conectada" : "personas conectadas"}`;
}

function rememberLiveEvent(id) {
  if (seenLiveEventIds.has(id)) return false;
  seenLiveEventIds.add(id);
  if (seenLiveEventIds.size > 500) {
    seenLiveEventIds.delete(seenLiveEventIds.values().next().value);
  }
  return true;
}

function appendLiveChatMessage(message, senderName) {
  const emptyMessage = liveChatMessages.querySelector(".live-chat-empty");
  if (emptyMessage) emptyMessage.remove();

  const item = document.createElement("article");
  item.className = "live-chat-message";
  const heading = document.createElement("div");
  heading.className = "live-chat-message-heading";
  const sender = document.createElement("strong");
  sender.textContent = senderName || "Comunidad";
  const time = document.createElement("time");
  const timestamp = Number.isFinite(message.sentAt) && Math.abs(message.sentAt) <= 8.64e15
    ? message.sentAt
    : Date.now();
  time.dateTime = new Date(timestamp).toISOString();
  time.textContent = new Date(timestamp).toLocaleTimeString("es", {
    hour: "2-digit",
    minute: "2-digit",
  });
  const body = document.createElement("p");
  body.textContent = message.text;
  heading.append(sender, time);
  item.append(heading, body);
  liveChatMessages.appendChild(item);

  while (liveChatMessages.childElementCount > 100) {
    liveChatMessages.firstElementChild.remove();
  }
  liveChatMessages.scrollTop = liveChatMessages.scrollHeight;
}

function showLiveReaction(reaction, senderName) {
  const bubble = document.createElement("span");
  bubble.className = "live-floating-reaction";
  bubble.textContent = LIVE_REACTIONS[reaction];
  bubble.setAttribute("aria-label", `${senderName || "Alguien"} ${reaction}`);
  bubble.style.left = `${35 + Math.random() * 45}%`;
  liveReactionFloats.appendChild(bubble);
  window.setTimeout(() => bubble.remove(), 2600);
}

function receiveLiveEvent(event, senderName) {
  if (!event || typeof event.id !== "string" || event.id.length > 100) return;
  if (event.type === "chat") {
    if (typeof event.text !== "string") return;
    const text = event.text.trim();
    if (!text || text.length > 500 || !rememberLiveEvent(event.id)) return;
    appendLiveChatMessage(
      { text, sentAt: Number.isFinite(event.sentAt) ? event.sentAt : Date.now() },
      senderName
    );
    return;
  }
  if (event.type === "reaction" && hasLiveReaction(event.reaction)) {
    if (!rememberLiveEvent(event.id)) return;
    showLiveReaction(event.reaction, senderName);
  }
}

async function publishLiveEvent(room, event) {
  if (!room?.localParticipant) throw new Error("No estás conectado al directo.");
  const payload = new TextEncoder().encode(JSON.stringify(event));
  if (payload.byteLength > 8 * 1024) {
    throw new Error("El comentario es demasiado largo para enviarlo.");
  }
  await room.localParticipant.publishData(payload, {
    reliable: true,
    topic: LIVE_DATA_TOPIC,
  });
}

function attachVideo(track, isLocal = false) {
  const element = track.attach();
  element.autoplay = true;
  element.playsInline = true;
  element.classList.add("live-video");
  if (isLocal) element.muted = true;
  videoContainer.replaceChildren(element);
  videoPlaceholder.hidden = true;
}

function attachAudio(track) {
  const element = track.attach();
  element.autoplay = true;
  audioContainer.appendChild(element);
}

function startHeartbeat(streamId) {
  stopHeartbeat();
  heartbeatTimer = window.setInterval(async () => {
    try {
      await apiRequest(`/api/live-streams/${streamId}/heartbeat`, { method: "POST" });
    } catch (error) {
      stopHeartbeat();
      setStatus(`Se perdió la conexión con el servidor: ${error.message}`, true);
    }
  }, 20000);
}

function stopHeartbeat() {
  if (heartbeatTimer !== null) {
    window.clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }
}

function showConnectedRoom(stream, role) {
  activeStream = stream;
  activeRole = role;
  liveModal.classList.add("is-connected");
  setBrowseViewVisible(false);
  liveActiveView.hidden = false;
  liveStage.hidden = false;
  liveControls.hidden = false;
  hostControls.hidden = role !== "publisher";
  viewerControls.hidden = role !== "viewer";
  startForm.hidden = true;
  document.getElementById("live-active-title").textContent = stream.title;
  document.getElementById("live-host-name").textContent = `Por ${stream.hostName || "la comunidad"}`;
  liveChatMessages.innerHTML = '<p class="live-chat-empty">Saluda y comparte lo que te parezca interesante.</p>';
  liveReactionFloats.replaceChildren();
  seenLiveEventIds.clear();
  setLiveInteractionEnabled(true);
  cameraEnabled = true;
  microphoneEnabled = true;
  document.getElementById("btn-live-camera").textContent = "Apagar cámara";
  document.getElementById("btn-live-microphone").textContent = "Silenciar micrófono";
  updateLiveViewerCount();
}

async function connectToRoom(stream, wsUrl, token, role) {
  const room = new Room({ adaptiveStream: true, dynacast: true });
  activeRoom = room;
  room.on(RoomEvent.TrackSubscribed, (track) => {
    if (track.kind === "video") attachVideo(track);
    if (track.kind === "audio") attachAudio(track);
  });
  room.on(RoomEvent.TrackUnsubscribed, (track) => {
    track.detach().forEach((element) => element.remove());
    if (track.kind === "video" && videoContainer.childElementCount === 0) {
      videoPlaceholder.hidden = false;
      videoPlaceholder.textContent = "La cámara no está transmitiendo.";
    }
  });
  room.on(RoomEvent.DataReceived, (payload, participant, _kind, topic) => {
    if (topic !== LIVE_DATA_TOPIC) return;
    try {
      const event = JSON.parse(new TextDecoder().decode(payload));
      receiveLiveEvent(event, participant?.name || "Comunidad");
    } catch (error) {
      console.warn("Se ignoró un mensaje de directo con formato no válido:", error);
    }
  });
  room.on(RoomEvent.ParticipantConnected, updateLiveViewerCount);
  room.on(RoomEvent.ParticipantDisconnected, updateLiveViewerCount);
  room.on(RoomEvent.Disconnected, () => {
    if (activeRoom !== room) return;
    activeRoom = null;
    stopHeartbeat();
    updateLiveViewerCount();
    setLiveInteractionEnabled(false);
    setStatus("La conexión con el directo se cerró.");
  });

  try {
    await room.connect(wsUrl, token);
    if (role === "publisher") {
      const camera = await room.localParticipant.setCameraEnabled(true);
      if (!camera?.track) throw new Error("No se pudo activar la cámara.");
      attachVideo(camera.track, true);

      const microphone = await room.localParticipant.setMicrophoneEnabled(true);
      if (!microphone?.track) throw new Error("No se pudo activar el micrófono.");
    }

    showConnectedRoom(stream, role);
    if (role === "publisher") startHeartbeat(stream.id);
    const connectedMessage = role === "publisher"
      ? "Estás transmitiendo en vivo."
      : "Conectado al directo.";
    setStatus(connectedMessage);
    window.setTimeout(() => {
      if (activeRoom === room && liveStatus.textContent === connectedMessage) setStatus("");
    }, 3500);
  } catch (error) {
    activeRoom = null;
    try {
      await room.disconnect();
    } catch (disconnectError) {
      console.error("No se pudo cerrar la conexión LiveKit fallida:", disconnectError);
    }
    throw error;
  }
}

function renderLiveStreams(streams) {
  if (streams.length === 0) {
    liveList.innerHTML = '<p class="live-empty">No hay directos en este momento. ¡Anímate a iniciar uno!</p>';
    return;
  }

  liveList.innerHTML = streams.map((stream) => {
    const isActive = activeStream?.id === stream.id;
    const buttonLabel = isActive
      ? activeRole === "publisher" ? "Estás transmitiendo" : "Estás mirando"
      : stream.isMine ? "Retomar directo" : "Ver directo";
    return `
      <article class="live-list-card">
        <div class="live-list-copy">
          <span class="live-badge"><span class="live-indicator"></span> EN VIVO</span>
          <h4>${escapeHTML(stream.title)}</h4>
          <p>Por ${escapeHTML(stream.hostName)}</p>
        </div>
        <button class="btn-primary live-join-button" type="button" data-stream-id="${escapeHTML(stream.id)}" ${isActive ? "disabled" : ""}>
          ${buttonLabel}
        </button>
      </article>
    `;
  }).join("");

  liveList.querySelectorAll(".live-join-button:not(:disabled)").forEach((button) => {
    button.addEventListener("click", () => joinLiveStream(button.dataset.streamId));
  });
}

async function loadLiveStreams() {
  try {
    const streams = await apiRequest("/api/live-streams");
    renderLiveStreams(streams);
  } catch (error) {
    liveList.innerHTML = `<p class="live-empty is-error">${escapeHTML(error.message)}</p>`;
  }
}

async function openLiveModal() {
  liveModal.classList.remove("hidden");
  liveModal.classList.remove("is-connected");
  setBrowseViewVisible(true);
  liveActiveView.hidden = true;
  setStatus("");
  await loadLiveStreams();
  if (listRefreshTimer === null) {
    listRefreshTimer = window.setInterval(loadLiveStreams, 30000);
  }
}

async function openLiveFromToolbar() {
  try {
    const account = await apiRequest("/api/auth/me");
    if (!account.enabled) {
      window.alert("Configura PostgreSQL en el servidor para activar los directos.");
      return;
    }
    if (!account.user) {
      document.getElementById("btn-my-profile").click();
      return;
    }
    await openLiveModal();
  } catch (error) {
    window.alert(`No se pudo abrir los directos: ${error.message}`);
  }
}

function resetActiveView() {
  activeRoom = null;
  activeStream = null;
  activeRole = null;
  stopHeartbeat();
  liveModal.classList.remove("is-connected");
  setBrowseViewVisible(true);
  liveActiveView.hidden = true;
  liveStage.hidden = true;
  liveControls.hidden = true;
  startForm.hidden = false;
  videoContainer.replaceChildren();
  audioContainer.replaceChildren();
  videoPlaceholder.hidden = false;
  videoPlaceholder.textContent = "Conectando al directo...";
  liveChatInput.value = "";
  setLiveInteractionEnabled(true);
  liveChatMessages.innerHTML = '<p class="live-chat-empty">Saluda y comparte lo que te parezca interesante.</p>';
  liveReactionFloats.replaceChildren();
  seenLiveEventIds.clear();
  updateLiveViewerCount();
}

async function joinLiveStream(streamId) {
  const buttons = liveList.querySelectorAll(".live-join-button");
  buttons.forEach((button) => { button.disabled = true; });
  setStatus("Conectando al directo...");
  try {
    const result = await apiRequest(`/api/live-streams/${encodeURIComponent(streamId)}/token`, {
      method: "POST",
    });
    await connectToRoom(result.stream, result.wsUrl, result.token, result.role);
    renderLiveStreams(await apiRequest("/api/live-streams"));
  } catch (error) {
    setStatus(error.message, true);
    await loadLiveStreams();
  }
}

async function startLiveStream(event) {
  event.preventDefault();
  const titleInput = document.getElementById("live-title");
  const button = document.getElementById("btn-start-live");
  button.disabled = true;
  setStatus("Preparando cámara y micrófono...");
  try {
    const result = await apiRequest("/api/live-streams", {
      method: "POST",
      body: JSON.stringify({ title: titleInput.value }),
    });
    activeStream = result.stream;
    activeRole = result.role;
    await connectToRoom(result.stream, result.wsUrl, result.token, result.role);
    titleInput.value = "";
    renderLiveStreams(await apiRequest("/api/live-streams"));
  } catch (error) {
    if (activeStream?.id) {
      try {
        await apiRequest(`/api/live-streams/${activeStream.id}`, { method: "DELETE" });
      } catch (endError) {
        console.error("No se pudo limpiar el directo después del error:", endError);
      }
    }
    resetActiveView();
    setStatus(error.message, true);
    await loadLiveStreams();
  } finally {
    button.disabled = false;
  }
}

async function endLiveStream() {
  if (!activeStream) return true;
  const streamId = activeStream.id;
  document.getElementById("btn-end-live").disabled = true;
  setStatus("Finalizando el directo...");
  try {
    const result = await apiRequest(`/api/live-streams/${streamId}`, { method: "DELETE" });
    if (activeRoom) await activeRoom.disconnect();
    resetActiveView();
    setStatus(result?.warning || "El directo terminó.", Boolean(result?.warning));
    await loadLiveStreams();
    return true;
  } catch (error) {
    setStatus(error.message, true);
    return false;
  } finally {
    document.getElementById("btn-end-live").disabled = false;
  }
}

async function leaveLiveStream() {
  if (activeRoom) await activeRoom.disconnect();
  resetActiveView();
  setStatus("Saliste del directo.");
  await loadLiveStreams();
}

async function closeLiveModal() {
  if (activeRole === "publisher") {
    const confirmed = window.confirm("¿Quieres finalizar el directo antes de cerrar?");
    if (!confirmed || !(await endLiveStream())) return;
  } else if (activeRole === "viewer") {
    await leaveLiveStream();
  }
  liveModal.classList.add("hidden");
  if (listRefreshTimer !== null) {
    window.clearInterval(listRefreshTimer);
    listRefreshTimer = null;
  }
}

document.getElementById("live-start-form").addEventListener("submit", startLiveStream);
document.getElementById("btn-live").addEventListener("click", openLiveFromToolbar);
window.addEventListener("hilo:open-live-stream", async (event) => {
  await openLiveModal();
  const streamId = event.detail?.streamId;
  if (!streamId) return;
  const joinButton = Array.from(liveList.querySelectorAll(".live-join-button"))
    .find((button) => button.dataset.streamId === streamId);
  if (joinButton) {
    await joinLiveStream(streamId);
  } else {
    setStatus("Este directo ya terminó. La lista muestra los directos que siguen activos.");
  }
});
document.getElementById("btn-close-live").addEventListener("click", closeLiveModal);
document.getElementById("btn-close-live-active").addEventListener("click", closeLiveModal);
document.getElementById("btn-refresh-live").addEventListener("click", loadLiveStreams);
document.getElementById("btn-end-live").addEventListener("click", endLiveStream);
document.getElementById("btn-leave-live").addEventListener("click", leaveLiveStream);
liveChatForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const text = liveChatInput.value.trim();
  const room = activeRoom;
  if (!text || !room) return;

  liveChatSend.disabled = true;
  const message = {
    id: crypto.randomUUID(),
    type: "chat",
    text,
    sentAt: Date.now(),
  };
  try {
    await publishLiveEvent(room, message);
    receiveLiveEvent(message, room.localParticipant.name || "Tú");
    liveChatInput.value = "";
    setStatus("");
  } catch (error) {
    setStatus(`No se pudo enviar el comentario: ${error.message}`, true);
  } finally {
    liveChatSend.disabled = !activeRoom;
    if (activeRoom === room && window.matchMedia("(hover: hover) and (pointer: fine)").matches) {
      liveChatInput.focus();
    }
  }
});
document.querySelectorAll(".live-reaction-button").forEach((button) => {
  button.addEventListener("click", async () => {
    const reaction = button.dataset.liveReaction;
    const room = activeRoom;
    if (!room || !hasLiveReaction(reaction)) return;

    button.disabled = true;
    const event = {
      id: crypto.randomUUID(),
      type: "reaction",
      reaction,
      sentAt: Date.now(),
    };
    try {
      await publishLiveEvent(room, event);
      receiveLiveEvent(event, room.localParticipant.name || "Tú");
      setStatus("");
    } catch (error) {
      setStatus(`No se pudo enviar la reacción: ${error.message}`, true);
    } finally {
      window.setTimeout(() => {
        if (button.isConnected) button.disabled = activeRoom !== room;
      }, 250);
    }
  });
});
liveModal.addEventListener("click", (event) => {
  if (event.target === liveModal) closeLiveModal();
});
document.getElementById("btn-live-camera").addEventListener("click", async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    cameraEnabled = !cameraEnabled;
    const publication = await activeRoom.localParticipant.setCameraEnabled(cameraEnabled);
    if (cameraEnabled && publication?.track) {
      attachVideo(publication.track, true);
    } else {
      videoContainer.replaceChildren();
      videoPlaceholder.hidden = false;
      videoPlaceholder.textContent = "Tu cámara está apagada.";
    }
    button.textContent = cameraEnabled ? "Apagar cámara" : "Encender cámara";
  } catch (error) {
    cameraEnabled = !cameraEnabled;
    setStatus(`No se pudo cambiar la cámara: ${error.message}`, true);
  } finally {
    button.disabled = false;
  }
});
document.getElementById("btn-live-microphone").addEventListener("click", async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    microphoneEnabled = !microphoneEnabled;
    await activeRoom.localParticipant.setMicrophoneEnabled(microphoneEnabled);
    button.textContent = microphoneEnabled ? "Silenciar micrófono" : "Activar micrófono";
  } catch (error) {
    microphoneEnabled = !microphoneEnabled;
    setStatus(`No se pudo cambiar el micrófono: ${error.message}`, true);
  } finally {
    button.disabled = false;
  }
});
