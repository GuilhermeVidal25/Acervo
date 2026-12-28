// Oferece ao editor a mesma ponte que o app do Mac oferece.
"use strict";
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("acervo", { platform: process.platform });
contextBridge.exposeInMainWorld("webkit", {
  messageHandlers: {
    app: {
      async postMessage(message) {
        const reply = await ipcRenderer.invoke("app", message);
        if (reply.error) throw new Error(reply.error);
        return reply.value;
      }
    }
  }
});
