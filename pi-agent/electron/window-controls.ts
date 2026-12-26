import type { BrowserWindow, IpcMain } from "electron";

/** Keep window actions in the main process and reject other windows/frames. */
export function installWindowControls(window: BrowserWindow, ipc: IpcMain) {
  const state = () => ({ maximized: window.isMaximized(), fullscreen: window.isFullScreen() });
  const notify = () => window.webContents.send("window-controls-state", state());

  ipc.handle("window-controls", (event, action: unknown) => {
    if (window.isDestroyed() || event.sender !== window.webContents
      || event.senderFrame !== window.webContents.mainFrame) {
      throw new Error("Window controls require the main application frame");
    }
    switch (action) {
      case "state": return state();
      case "minimize": window.minimize(); break;
      case "maximize":
        if (window.isMaximized()) window.unmaximize();
        else window.maximize();
        break;
      // Use close(), so the existing close-to-tray and quit policy still applies.
      case "close": window.close(); break;
      default: throw new Error("Unknown window control action");
    }
    return window.isDestroyed() ? null : state();
  });

  window.on("maximize", notify);
  window.on("unmaximize", notify);
  // On Windows these events precede the isFullScreen() property update.
  window.on("enter-full-screen", () => window.webContents.send("window-controls-state", { ...state(), fullscreen: true }));
  window.on("leave-full-screen", () => window.webContents.send("window-controls-state", { ...state(), fullscreen: false }));
  window.once("closed", () => ipc.removeHandler("window-controls"));
}
