import { API_BASE_URL } from "./config.js";
import { getAccessToken } from "./session.js";

/**
 * Browser WebSocket client for the NoteLy Collab protocol.
 */
export class CollabClient {
  constructor(documentId) {
    if (!Number.isSafeInteger(documentId) || documentId < 1) {
      throw new TypeError("Некоректний ідентифікатор документа.");
    }

    this.documentId = documentId;
    this.state = "offline";
    this.userId = null;
    this.role = null;
    this.users = [];
    this.locks = {};

    this._handlers = new Map();
    this._socket = null;
    this._pingTimer = null;
    this._reconnectTimer = null;
    this._reconnectDelayMs = 1000;
    this._reconnecting = false;
    this._intentionalClose = false;

    this._connect();
  }

  on(type, handler) {
    if (typeof handler !== "function") {
      throw new TypeError("Обробник Collab має бути функцією.");
    }
    if (!this._handlers.has(type)) {
      this._handlers.set(type, new Set());
    }
    this._handlers.get(type).add(handler);
  }

  off(type, handler) {
    this._handlers.get(type)?.delete(handler);
  }

  send(message) {
    if (!this._socket || this._socket.readyState !== WebSocket.OPEN) {
      return false;
    }
    try {
      this._socket.send(JSON.stringify(message));
      return true;
    } catch (error) {
      console.warn("Не вдалося надіслати повідомлення Collab.", error);
      return false;
    }
  }

  close() {
    this._intentionalClose = true;
    this._clearPing();
    this._clearReconnect();
    this._setState("offline");
    if (this._socket) {
      try {
        this._socket.close(1000);
      } catch {
        // Сокет може вже бути закритий або не повністю підключений.
      }
      this._socket = null;
    }
  }

  _connect() {
    this._clearPing();
    this._clearReconnect();
    this._intentionalClose = false;
    this._setState(this._reconnecting ? "reconnecting" : "connecting");

    const wsBase = API_BASE_URL
      .replace(/^http:/, "ws:")
      .replace(/^https:/, "wss:");
    const url = `${wsBase}/collab/documents/${encodeURIComponent(this.documentId)}`;

    const socket = new WebSocket(url);
    this._socket = socket;

    socket.addEventListener("open", () => {
      if (socket !== this._socket) {
        return;
      }
      this.send({ type: "auth", token: getAccessToken() });
      this._startPing();
    });

    socket.addEventListener("message", (event) => {
      let message;
      try {
        message = JSON.parse(event.data);
      } catch {
        console.warn("Collab отримав некоректний JSON.");
        return;
      }
      if (!message || typeof message !== "object" || Array.isArray(message)) {
        console.warn("Collab отримав некоректне повідомлення.");
        return;
      }

      if (message.type === "welcome") {
        this.userId = typeof message.user_id === "string" ? message.user_id : null;
        this.role = typeof message.role === "string" ? message.role : null;
        this.users = Array.isArray(message.users) ? message.users : [];
        this.locks =
          message.locks && typeof message.locks === "object" ? message.locks : {};
        this._reconnectDelayMs = 1000;
        this._reconnecting = false;
        this._clearReconnect();
        this._setState("online");
      }

      if (typeof message.type === "string") {
        this._emit(message.type, message);
      }
    });

    socket.addEventListener("close", (event) => {
      if (socket !== this._socket) {
        return;
      }
      this._clearPing();
      this._socket = null;
      this._emit("close", { code: event.code, reason: event.reason });

      if (this._intentionalClose) {
        this._setState("offline");
        return;
      }

      const noReconnect = event.code === 4401 ||
        event.code === 4403 ||
        event.code === 4404 ||
        event.code === 1000;
      if (noReconnect) {
        this._setState("offline");
        return;
      }

      this._scheduleReconnect();
    });

    socket.addEventListener("error", () => {
      // Close подію виділено для повторного з'єднання та стану інтерфейсу.
    });
  }

  _startPing() {
    this._clearPing();
    this._pingTimer = window.setInterval(() => {
      this.send({ type: "ping" });
    }, 2000);
  }

  _clearPing() {
    if (this._pingTimer !== null) {
      window.clearInterval(this._pingTimer);
      this._pingTimer = null;
    }
  }

  _scheduleReconnect() {
    if (this._intentionalClose || this._reconnectTimer !== null) {
      return;
    }
    this._reconnecting = true;
    this._setState("reconnecting");
    const jitterMs = Math.floor(Math.random() * 500);
    const delayMs = Math.min(this._reconnectDelayMs, 30000) + jitterMs;
    this._reconnectTimer = window.setTimeout(() => {
      this._reconnectTimer = null;
      this._connect();
    }, delayMs);
    this._reconnectDelayMs = Math.min(this._reconnectDelayMs * 2, 30000);
  }

  _clearReconnect() {
    if (this._reconnectTimer !== null) {
      window.clearTimeout(this._reconnectTimer);
      this._reconnectTimer = null;
    }
  }

  _setState(state) {
    if (this.state === state) {
      return;
    }
    this.state = state;
    this._emit("state", state);
  }

  _emit(type, payload) {
    for (const handler of this._handlers.get(type) ?? []) {
      try {
        handler(payload);
      } catch (error) {
        console.warn(`Обробник Collab "${type}" завершився помилкою.`, error);
      }
    }
  }
}

// File was created by Copilot, verified and modified by Kozynska Anastasia
