import type { IpcRendererEvent } from "electron";
import { contextBridge, ipcRenderer, webUtils } from "electron";

contextBridge.exposeInMainWorld("electronAPI", {
  selectDirectory: () => ipcRenderer.invoke("select-directory"),
  /** Resolve a drag-dropped File to its absolute filesystem path (Electron only). */
  getPathForFile: (file: File) => webUtils.getPathForFile(file),
  onUpdateAvailable: (callback: (info: { version: string }) => void) => {
    const listener = (_event: IpcRendererEvent, info: { version: string }) => callback(info);
    ipcRenderer.on("update-available", listener);
    return () => ipcRenderer.off("update-available", listener);
  },
  onUpdateDownloaded: (callback: () => void) => {
    const listener = () => callback();
    ipcRenderer.on("update-downloaded", listener);
    return () => ipcRenderer.off("update-downloaded", listener);
  },
  quitAndInstall: () => ipcRenderer.invoke("quit-and-install"),
  setTheme: (isDark: boolean) => ipcRenderer.send("set-theme", isDark),
});

// Isolated preload owns the controls on every page, including startup/errors.
// A shadow root keeps application button resets from overriding their hit areas.
if (process.platform === "win32" && process.isMainFrame) {
  window.addEventListener("DOMContentLoaded", () => {
    // Native drag regions are processed in document order. A toolbar mounted
    // after this host can otherwise add its whole rectangle back as draggable,
    // even though the shadow buttons still show hover feedback. Exclude the
    // controls' reserve in each toolbar, including toolbars mounted later.
    const regionStyle = document.createElement("style");
    regionStyle.textContent = ".w-titlebar { -webkit-app-region: no-drag; }";
    document.head.append(regionStyle);
    const host = document.createElement("div");
    host.id = "desktop-window-controls";
    const root = host.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = `
      :host {
        position: fixed; inset: 0 0 auto auto; z-index: 2147483647;
        display: flex; width: 138px; height: 44px;
        color: var(--text-strong, #f5f0e8); -webkit-app-region: no-drag;
      }
      button {
        display: grid; place-items: center; width: 46px; height: 44px;
        padding: 0; border: 0; border-radius: 0; color: inherit;
        background: transparent; cursor: pointer; -webkit-app-region: no-drag;
      }
      button:hover { background: var(--control-hover-overlay, rgba(128,128,128,.2)); }
      button:active { background: var(--control-active-overlay, rgba(128,128,128,.3)); }
      button:focus-visible { outline: 2px solid var(--focus-ring, currentColor); outline-offset: -3px; }
      svg { width: 12px; height: 12px; pointer-events: none; fill: none; stroke: currentColor; }
    `;
    root.append(style);

    const icons = {
      minimize: "M1 6h10",
      maximize: "M1.5 1.5h9v9h-9z",
      restore: "M3.5 1.5h7v7M1.5 3.5h7v7h-7z",
      close: "M1.5 1.5l9 9m0-9-9 9",
    };
    let maximizeButton: HTMLButtonElement;
    let maximizePath: SVGPathElement;
    for (const [action, label] of [["minimize", "最小化"], ["maximize", "最大化"], ["close", "关闭"]] as const) {
      const button = document.createElement("button");
      button.type = "button";
      button.title = label;
      button.setAttribute("aria-label", label);
      const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      icon.setAttribute("viewBox", "0 0 12 12");
      icon.setAttribute("aria-hidden", "true");
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("d", icons[action]);
      icon.append(path);
      button.append(icon);
      button.addEventListener("click", () => {
        void ipcRenderer.invoke("window-controls", action).catch(console.error);
      });
      root.append(button);
      if (action === "maximize") {
        maximizeButton = button;
        maximizePath = path;
      }
    }

    const update = (state: { maximized: boolean; fullscreen: boolean }) => {
      const label = state.maximized ? "还原" : "最大化";
      maximizeButton.title = label;
      maximizeButton.setAttribute("aria-label", label);
      maximizePath.setAttribute("d", state.maximized ? icons.restore : icons.maximize);
      host.style.display = state.fullscreen ? "none" : "flex";
      document.documentElement.style.setProperty("--spacing-titlebar", state.fullscreen ? "0px" : "138px");
    };
    const listener = (_event: IpcRendererEvent, state: { maximized: boolean; fullscreen: boolean }) => update(state);
    ipcRenderer.on("window-controls-state", listener);
    window.addEventListener("unload", () => ipcRenderer.off("window-controls-state", listener), { once: true });
    document.documentElement.style.setProperty("--spacing-titlebar", "138px");
    document.body.append(host);
    void ipcRenderer.invoke("window-controls", "state").then(update).catch(console.error);
  }, { once: true });
}
