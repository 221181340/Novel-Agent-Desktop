import { app, BrowserWindow, dialog, ipcMain, nativeImage, session, shell } from "electron";
import type { UpdateInfo } from "electron-updater";
import path from "path";
import { appendFileSync, mkdirSync } from "fs";
import { spawn, ChildProcess } from "child_process";
import net from "net";
import { createTray } from "./tray";
import { getStartupFailureDisposition } from "./startup-failure";
import { waitForNextServerReady } from "./server-wait";
import { killProcessTree } from "./process-tree";
import { pickApiKeys } from "./env-filter";
import { choosePort } from "./port-selection";
import { getNextRestartState, type ServerState } from "./restart-policy";
import { getNextCrashReloadState } from "./crash-recovery";
import { loadPageWithRetry } from "./navigation";
import { formatElectronLogLine, deriveScope, type ElectronLogLevel } from "./log-format";
import {
  createUpdateInstallState,
  decideQuitAndInstall,
  markUpdateDownloaded,
  type UpdateInstallState,
} from "./update-install-gate";
import { buildElectronCspHeader } from "./csp";
import { prepareWorkspaceInWorker } from "./workspace-preparation";
import { readPackagedNovelWorkspaceRoot } from "./novel-workspace-config";
import { buildNodeProxyEnvironment } from "./proxy-env";
import { windowChrome } from "./window-chrome";
import { installWindowControls } from "./window-controls";
import { serviceRequestHeaders, createServiceCredential } from "./service-auth";
import { resolveDesktopVerification } from "./verification-mode";

let verification: ReturnType<typeof resolveDesktopVerification> = null;
try {
  verification = resolveDesktopVerification(app.commandLine.hasSwitch("verify-hidden")
    ? app.commandLine.getSwitchValue("verify-hidden") : undefined);
} catch (error) {
  console.error("Invalid hidden verification configuration", error);
  app.exit(2);
}
if (verification) {
  for (const directory of [verification.home, verification.userData, verification.agentDirectory, verification.logs]) mkdirSync(directory, { recursive: true });
  app.setPath("home", verification.home);
  app.setPath("userData", verification.userData);
  app.setPath("logs", verification.logs);
  process.env.HOME = verification.home;
  process.env.USERPROFILE = verification.home;
  process.env.PI_CODING_AGENT_DIR = verification.agentDirectory;
}

// Keep a new installation separate from other Pi applications on the same computer.
if (!process.env.PI_CODING_AGENT_DIR?.trim()) {
  process.env.PI_CODING_AGENT_DIR = path.join(app.getPath("home"), ".novel-agent-desktop", "agent");
}

// The packaged UI reads from its local server. A stalled Chromium disk-cache
// read must not prevent project/session restoration despite a healthy server.
// Keep persistent account/settings storage while bypassing HTTP cache access.
if (app.isPackaged) app.commandLine.appendSwitch("disable-http-cache");

// ---------------------------------------------------------------------------
// Single Instance Lock
// ---------------------------------------------------------------------------
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
  process.exit(0);
}

app.on("second-instance", () => {
  if (mainWindow && !verification) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  }
});

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------
let mainWindow: BrowserWindow | null = null;
let nextProcess: ChildProcess | null = null;
let isQuitting = false;
let logFilePath: string | null = null;
const DEFAULT_PORT = 30141;
let serverState: ServerState = "starting";
let activePort: number | null = null;
let startupUiReady = false;
let restartAttempts: number[] = [];
let updateInstallState: UpdateInstallState = createUpdateInstallState();
let novelWorkspaceRoot = process.env.NOVEL_AGENT_WORKSPACE_ROOT?.trim()
  || process.env.BEUP_NOVEL_WORKSPACE_ROOT?.trim()
  || null;
let managedNovelWorkspaceRoot: string | null = null;
let nextServerProxyEnv = buildNodeProxyEnvironment(process.env).env;
let serviceCredential = "";
const workspacePreparationAbort = new AbortController();

async function prepareNextServerProxyEnvironment() {
  let resolvedSystemProxy = "DIRECT";
  try {
    resolvedSystemProxy = await session.defaultSession.resolveProxy("https://auth.openai.com");
  } catch (error) {
    logError("Unable to read the system proxy configuration", error);
  }
  const proxy = buildNodeProxyEnvironment(process.env, resolvedSystemProxy);
  nextServerProxyEnv = proxy.env;
  logInfo("Next.js network proxy prepared", {
    source: proxy.source,
    proxyEnabled: proxy.proxyEnabled,
  });
}

function nextServerReadyOptions() {
  return { requireHttpHealth: app.isPackaged };
}

export function setQuitting(val: boolean) {
  isQuitting = val;
}
export function getQuitting(): boolean {
  return isQuitting;
}

// ---------------------------------------------------------------------------
// Logging
// ---------------------------------------------------------------------------
function getLogFilePath(): string {
  if (!logFilePath) {
    const logDir = app.getPath("logs");
    mkdirSync(logDir, { recursive: true });
    logFilePath = path.join(logDir, "main.log");
  }
  return logFilePath;
}

function writeLog(level: ElectronLogLevel, message: string, detail?: unknown) {
  try {
    appendFileSync(
      getLogFilePath(),
      formatElectronLogLine({ level, source: "electron-main", scope: deriveScope(message), message, detail }),
      "utf8",
    );
  } catch {
    // Avoid failing app startup because diagnostics cannot be written.
  }
}

function logInfo(message: string, detail?: unknown) {
  console.log(message, detail ?? "");
  writeLog("info", message, detail);
}

function logError(message: string, detail?: unknown) {
  console.error(message, detail ?? "");
  writeLog("error", message, detail);
}

// Observe fatal errors without swallowing them or changing Node's exit behavior.
process.on("uncaughtExceptionMonitor", (error, origin) => {
  writeLog("error", "Main process uncaught exception", { origin, message: error.message, stack: error.stack, pid: process.pid, uptimeSeconds: process.uptime() });
});
process.on("exit", (code) => {
  writeLog("info", "Main process exit", { code, pid: process.pid, isQuitting, serverState, uptimeSeconds: process.uptime() });
});
app.on("child-process-gone", (_event, details) => {
  logError("Electron child process gone", { ...details, isQuitting, serverState });
});
app.on("quit", (_event, exitCode) => {
  logInfo("Application quit", { exitCode, pid: process.pid, uptimeSeconds: process.uptime() });
});

function startupPageUrl(state: "starting" | "error" | "stopped", message?: string): string {
  const url = new URL(`file://${path.join(__dirname, "startup.html").replace(/\\/g, "/")}`);
  const hash = new URLSearchParams({ state });
  if (message) {
    hash.set("message", message);
  }
  url.hash = hash.toString();
  return url.toString();
}

function showStartupState(state: "starting" | "error" | "stopped", message?: string) {
  if (!mainWindow || mainWindow.isDestroyed()) {
    return;
  }
  mainWindow.loadURL(startupPageUrl(state, message));
}

let startupStartedAt = Date.now();

function logStartupTiming(stage: string, detail?: unknown) {
  logInfo(`Startup timing: ${stage}`, { elapsedMs: Date.now() - startupStartedAt, detail });
}

// ---------------------------------------------------------------------------
// Port finding
// ---------------------------------------------------------------------------
function reservePort(port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.listen(port, "127.0.0.1", () => {
      const addr = server.address();
      server.close(() => resolve(addr && typeof addr === "object" ? addr.port : port));
    });
    server.on("error", reject);
  });
}

async function findFreePort(startPort: number, maxAttempts = 10): Promise<number> {
  return choosePort({
    startPort,
    maxAttempts,
    reservePort,
  });
}

// ---------------------------------------------------------------------------
// Next.js server lifecycle
// ---------------------------------------------------------------------------
function startNextServer(port: number): ChildProcess {
  const isDev = !app.isPackaged;
  serviceCredential = createServiceCredential();
  const serviceEnvironment = {
    PI_DESKTOP_API_TOKEN: serviceCredential,
    PI_DESKTOP_SERVICE_ORIGIN: `http://127.0.0.1:${port}`,
    // Override inherited values. Only successful default-workspace preparation
    // may mark a directory as application-owned; custom bindings remain gated.
    PI_DESKTOP_MANAGED_WORKSPACE_ROOT: managedNovelWorkspaceRoot ?? "",
  };

  if (isDev) {
    // Dev: use 'node' (not process.execPath which is electron.exe) to start next dev
    const nextBin = require.resolve("next/dist/bin/next", { paths: [app.getAppPath()] });
    const proc = spawn("node", [nextBin, "dev", "-H", "127.0.0.1", "-p", String(port)], {
      cwd: app.getAppPath(),
      env: {
        ...pickApiKeys(process.env),
        ...nextServerProxyEnv,
        ...serviceEnvironment,
        ...(novelWorkspaceRoot ? { NOVEL_AGENT_WORKSPACE_ROOT: novelWorkspaceRoot } : {}),
        NODE_ENV: process.env.NODE_ENV ?? "development",
        PORT: String(port),
        NEXT_TELEMETRY_DISABLED: "1",
      },
      stdio: "pipe",
    });
    proc.stdout?.on("data", (d: Buffer) => logInfo(`[Next] ${d.toString().trim()}`));
    proc.stderr?.on("data", (d: Buffer) => logError(`[Next] ${d.toString().trim()}`));
    proc.on("exit", (code, signal) => handleNextProcessExit("Next.js dev server", code, signal));
    proc.on("error", (err) => handleNextProcessError("Next.js dev server", err));
    return proc;
  }

  // Production: use standalone server with ELECTRON_RUN_AS_NODE
  const standaloneDir = path.join(process.resourcesPath, "standalone");
  const serverScript = path.join(standaloneDir, "server.js");
  const proc = spawn(process.execPath, [serverScript], {
    cwd: standaloneDir,
    env: {
      ...pickApiKeys(process.env),
      ...nextServerProxyEnv,
      ...serviceEnvironment,
      ...(novelWorkspaceRoot ? { NOVEL_AGENT_WORKSPACE_ROOT: novelWorkspaceRoot } : {}),
      NODE_ENV: process.env.NODE_ENV ?? "production",
      ELECTRON_RUN_AS_NODE: "1",
      PORT: String(port),
      HOSTNAME: "127.0.0.1",
    },
    stdio: "pipe",
  });
  logInfo("Starting packaged Next.js server", { standaloneDir, serverScript, port });
  proc.stdout?.on("data", (d: Buffer) => logInfo(`[Next] ${d.toString().trim()}`));
  proc.stderr?.on("data", (d: Buffer) => logError(`[Next] ${d.toString().trim()}`));
  proc.on("exit", (code, signal) => handleNextProcessExit("Packaged Next.js server", code, signal));
  proc.on("error", (err) => handleNextProcessError("Packaged Next.js server", err));
  return proc;
}

async function restartNextServer(label: string) {
  const nextRestart = getNextRestartState({ now: Date.now(), attempts: restartAttempts, serverState, isQuitting });
  restartAttempts = nextRestart.attempts;

  if (!nextRestart.shouldRestart) {
    logError("Next.js server exited too often; automatic restart disabled", {
      attempts: nextRestart.attempts,
      windowMs: 60_000,
      label,
    });
    serverState = "stopped";
    showStartupState("stopped", `${label} 已退出`);
    return;
  }

  try {
    serverState = "starting";
    activePort = null;
    showStartupState("starting", "正在重新启动本地服务");
    const port = await findFreePort(DEFAULT_PORT);
    activePort = port;
    nextProcess = startNextServer(port);
    await waitForNextServerReady(port, nextProcess, nextServerReadyOptions());
    await showApp(port);
  } catch (err) {
    logError("Failed to restart Next.js server", err);
    serverState = "stopped";
    cleanup();
    activePort = null;
    showStartupState("stopped", "本地服务重启失败");
  }
}

function handleNextProcessExit(label: string, code: number | null, signal: NodeJS.Signals | null) {
  logInfo(`${label} exited`, { code, signal, serverState, isQuitting });

  if (isQuitting || serverState === "stopped") {
    return;
  }

  nextProcess = null;

  if (serverState === "starting") {
    serverState = "stopped";
    showStartupState("error", "本地服务启动失败");
    return;
  }

  void restartNextServer(label);
}

function handleNextProcessError(label: string, err: Error) {
  logError(`${label} process error`, err);

  if (isQuitting || serverState === "stopped") {
    return;
  }

  nextProcess = null;

  if (serverState === "starting") {
    serverState = "stopped";
    showStartupState("error", err.message);
    return;
  }

  void restartNextServer(label);
}

function cleanup() {
  const proc = nextProcess;
  nextProcess = null;

  if (proc && !proc.killed) {
    logInfo("Killing Next.js server process");
    const error = killProcessTree(proc);
    if (error) {
      logError("Failed to kill Next.js server process tree", error);
    }
  }
}

// ---------------------------------------------------------------------------
// Window
// ---------------------------------------------------------------------------
function createWindow() {
  const chrome = windowChrome(false);
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 800,
    minHeight: 600,
    backgroundColor: chrome.backgroundColor,
    titleBarStyle: "hidden",
    // Windows controls use the application's hover and pointer feedback.
    titleBarOverlay: process.platform === "win32" ? false : chrome.overlay,
    title: "Novel Agent Desktop",
    icon: nativeImage.createFromPath(path.join(app.getAppPath(), "build", "icon.ico")),
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      nodeIntegration: false,
      contextIsolation: true,
      // Electron 官方强烈推荐启用 sandbox：显著缩小渲染进程攻击面。
      // preload 只用 contextBridge + ipcRenderer.{on,off,invoke,send}，
      // 这些 API 在 sandbox 模式下都可用，不会破坏功能。
      sandbox: true,
    },
  });

  installNavigationGuards(mainWindow);
  installCrashRecovery(mainWindow);
  if (process.platform === "win32") installWindowControls(mainWindow, ipcMain);

  const trustedWindow = mainWindow;
  trustedWindow.webContents.session.webRequest.onBeforeSendHeaders((details, callback) => {
    const headers = serviceRequestHeaders({
      requestUrl: details.url,
      frameUrl: details.frame?.url,
      resourceType: details.resourceType,
      requestWebContentsId: details.webContentsId,
      trustedWebContentsId: trustedWindow.webContents.id,
      port: activePort,
      credential: serviceCredential,
      requestHeaders: details.requestHeaders,
    });
    callback({ requestHeaders: headers });
  });

  // Inject a Content-Security-Policy header into every response loaded in the
  // main window's session. Next.js does not emit CSP on its own, so without
  // this a single XSS (e.g. from a compromised npm package or local route)
  // could drive the preload-exposed electronAPI (quitAndInstall, select
  // directory, ...). The port is re-read on every callback so restarts / port
  // switches pick up the new value automatically. Policy builder mirrors
  // lib/csp.ts (see electron/csp.ts). startup.html ships its own stricter
  // CSP via a meta tag and is unaffected.
  mainWindow.webContents.session.webRequest.onHeadersReceived((details, callback) => {
    const port = activePort ?? 0;
    const csp = buildElectronCspHeader(port);
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        "Content-Security-Policy": [csp],
      },
    });
  });

  showStartupState("starting");

  mainWindow.once("ready-to-show", () => {
    if (!verification) mainWindow?.show();
  });

  mainWindow.on("close", (e) => {
    logInfo("Main window close requested", { isQuitting });
    if (!isQuitting) {
      e.preventDefault();
      mainWindow?.hide();
    }
  });

  mainWindow.on("closed", () => {
    logInfo("Main window closed", { isQuitting, serverState });
    startupUiReady = false;
    mainWindow = null;
  });
  mainWindow.on("session-end", () => logInfo("Operating system session ended", { isQuitting, serverState }));
}

async function showApp(port: number): Promise<void> {
  activePort = port;
  logStartupTiming("loading app url", { port });
  const window = mainWindow;
  const proc = nextProcess;
  if (!window || window.isDestroyed()) {
    throw new Error("Main window unavailable while loading app URL");
  }
  if (!proc) {
    throw new Error("Next.js server process unavailable while loading app URL");
  }

  const navigationAbort = new AbortController();
  const abortForProcessExit = () => {
    navigationAbort.abort(new Error("App navigation cancelled: Next.js server process exited"));
  };
  const abortForWindowClose = () => {
    navigationAbort.abort(new Error("App navigation cancelled: main window was destroyed"));
  };
  const abortForQuit = () => {
    navigationAbort.abort(new Error("App navigation cancelled: application is quitting"));
  };
  proc.once("exit", abortForProcessExit);
  proc.once("error", abortForProcessExit);
  window.once("closed", abortForWindowClose);
  app.once("before-quit", abortForQuit);

  const assertCurrentNavigation = () => {
    if (isQuitting) {
      throw new Error("App navigation cancelled: application is quitting");
    }
    if (mainWindow !== window) {
      throw new Error("App navigation cancelled: main window changed");
    }
    if (window.isDestroyed()) {
      throw new Error("App navigation cancelled: main window was destroyed");
    }
    if (nextProcess !== proc) {
      throw new Error("App navigation cancelled: Next.js server process changed");
    }
    if (proc.exitCode !== null) {
      throw new Error("App navigation cancelled: Next.js server process exited");
    }
    if (serverState !== "starting") {
      throw new Error(`App navigation cancelled from server state: ${serverState}`);
    }
  };

  try {
    await loadPageWithRetry(
      `http://127.0.0.1:${port}/novels`,
      async (url) => {
        assertCurrentNavigation();
        await window.loadURL(url);
      },
      {
        signal: navigationAbort.signal,
        cancelAttempt: () => {
          if (!window.isDestroyed()) {
            window.webContents.stop();
          }
        },
        shouldRetry: () => {
          try {
            assertCurrentNavigation();
            return true;
          } catch {
            return false;
          }
        },
      }
    );
  } finally {
    proc.off("exit", abortForProcessExit);
    proc.off("error", abortForProcessExit);
    window.off("closed", abortForWindowClose);
    app.off("before-quit", abortForQuit);
  }
  assertCurrentNavigation();
  serverState = "ready";
}

function isAllowedAppUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);

    if (parsed.protocol === "file:") {
      return parsed.pathname.endsWith("/startup.html");
    }

    return parsed.protocol === "http:" && parsed.hostname === "127.0.0.1" && parsed.port === String(activePort);
  } catch {
    return false;
  }
}

// Recover from renderer process crashes: without a handler here the window
// stays blank forever after the renderer dies (OOM, GPU crash, ...).
// Auto-reload is bounded by crash-recovery.ts to avoid crash loops.
function installCrashRecovery(window: BrowserWindow) {
  let reloadAttempts: number[] = [];
  window.webContents.on("render-process-gone", (_event, details) => {
    logError("Renderer process gone", details);
    const next = getNextCrashReloadState({
      now: Date.now(),
      reason: details.reason,
      attempts: reloadAttempts,
      isQuitting,
    });
    reloadAttempts = next.attempts;
    if (!next.shouldReload) {
      logError("Renderer crash auto-reload skipped", { reason: details.reason });
      return;
    }
    if (window.isDestroyed()) {
      return;
    }
    logInfo("Reloading renderer after crash");
    window.webContents.reload();
  });
}

function installNavigationGuards(window: BrowserWindow) {
  window.webContents.on("will-navigate", (event, url) => {
    if (!isAllowedAppUrl(url)) {
      event.preventDefault();
      logError("Blocked navigation", { url });
    }
  });

  window.webContents.setWindowOpenHandler(({ url }) => {
    if (verification) return { action: "deny" };
    if (url.startsWith("http://") || url.startsWith("https://")) {
      void shell.openExternal(url).catch((err) => logError("Failed to open external URL", err));
    } else {
      logError("Blocked window open", { url });
    }
    return { action: "deny" };
  });
}

// ---------------------------------------------------------------------------
// IPC handlers
// ---------------------------------------------------------------------------
function registerIpcHandlers() {
  ipcMain.handle("select-directory", async () => {
    if (verification) throw new Error("Native dialogs are disabled during hidden verification");
    const targetWindow = BrowserWindow.getFocusedWindow() ?? mainWindow ?? undefined;
    const result = targetWindow
      ? await dialog.showOpenDialog(targetWindow, {
          properties: ["openDirectory"],
        })
      : await dialog.showOpenDialog({
          properties: ["openDirectory"],
        });
    return result.canceled ? null : (result.filePaths[0] ?? null);
  });

  ipcMain.handle("quit-and-install", async () => {
    logInfo("quitAndInstall requested from renderer");
    const decision = decideQuitAndInstall(updateInstallState);
    if (!decision.allowed) {
      logInfo("quitAndInstall refused", { reason: decision.reason });
      return { ok: false, error: decision.reason };
    }
    setQuitting(true);
    const { autoUpdater } = await import("electron-updater");
    autoUpdater.quitAndInstall();
    return { ok: true, version: decision.version };
  });

  ipcMain.on("set-theme", (_event, isDark: boolean) => {
    if (mainWindow) {
      const chrome = windowChrome(isDark);
      mainWindow.setBackgroundColor(chrome.backgroundColor);
      if (process.platform !== "win32") mainWindow.setTitleBarOverlay(chrome.overlay);
    }
  });
}

// ---------------------------------------------------------------------------
// App lifecycle
// ---------------------------------------------------------------------------
app.on("before-quit", () => {
  logInfo("before-quit");
  isQuitting = true;
  workspacePreparationAbort.abort();
  cleanup();
});

app.on("window-all-closed", () => {
  logInfo("All windows closed; tray remains active", { isQuitting, serverState });
  // Do nothing — keep running in tray
});

app.on("activate", () => {
  if (mainWindow && !verification) {
    mainWindow.show();
    mainWindow.focus();
  }
});

app.whenReady().then(async () => {
  startupStartedAt = Date.now();
  logStartupTiming("app ready");
  registerIpcHandlers();

  try {
    createWindow();
    logStartupTiming("window created");
    if (!verification) createTray(mainWindow!);
    startupUiReady = true;

    await prepareNextServerProxyEnvironment();
    logStartupTiming("proxy prepared");
    if (app.isPackaged) {
      novelWorkspaceRoot ??= readPackagedNovelWorkspaceRoot(process.resourcesPath);
      const usesManagedWorkspace = novelWorkspaceRoot === null;
      showStartupState("starting", "正在检查写作资源");
      const prepared = await prepareWorkspaceInWorker({
        templateRoot: path.join(process.resourcesPath, "novel-runtime-template"),
        workspaceRoot: novelWorkspaceRoot ?? path.join(app.getPath("home"), "Novel-Agent-Workspace"),
        signal: workspacePreparationAbort.signal,
      });
      novelWorkspaceRoot = prepared.workspaceRoot;
      managedNovelWorkspaceRoot = usesManagedWorkspace ? prepared.workspaceRoot : null;
      logInfo("Novel workspace prepared", {
        copiedFiles: prepared.copiedFiles,
        updatedFiles: prepared.updatedFiles,
        preservedFiles: prepared.preservedFiles,
        hashedFiles: prepared.hashedFiles,
      });
      logStartupTiming("workspace prepared");
    }
    if (isQuitting) return;
    const port = await findFreePort(DEFAULT_PORT);
    logStartupTiming("port selected", { port });
    serverState = "starting";
    activePort = port;
    logInfo(`Using port ${port}`);

    nextProcess = startNextServer(port);
    logStartupTiming("next process spawned");
    logInfo("Waiting for Next.js server...");

    await waitForNextServerReady(port, nextProcess, nextServerReadyOptions());
    logStartupTiming("next server ready");
    logInfo("Next.js server is ready");
    await showApp(port);
    logStartupTiming("app navigation complete");

    // A custom novel build must not silently follow the upstream Pi Desktop
    // release feed. Re-enable only after the distribution owns a compatible
    // update channel.
    if (app.isPackaged && !verification && process.env.PI_DESKTOP_ENABLE_AUTO_UPDATE === "1") {
      setTimeout(async () => {
        try {
          const { autoUpdater } = await import("electron-updater");
          // 不自动下载：让用户决定是否下载（避免流量敏感环境静默下载大文件，
          // 也避免渲染进程 XSS 触发 quitAndInstall 路径）。
          autoUpdater.autoDownload = false;
          logInfo("Checking for updates");

          // Forward update events to renderer
          autoUpdater.on("checking-for-update", () => {
            logInfo("autoUpdater checking-for-update");
          });

          autoUpdater.on("update-available", (info: UpdateInfo) => {
            logInfo("autoUpdater update-available", info);
            // Notify renderer (if window is alive) for in-app banner
            if (mainWindow && !mainWindow.isDestroyed()) {
              mainWindow.webContents.send("update-available", { version: info.version });
            }
            // 弹 dialog 问用户是否下载（因为 autoDownload=false）
            // Fallback dialog: works with or without a parent window（与 update-downloaded 一致）
            const parent = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
            const options = {
              type: "info" as const,
              title: "Update Available",
              message: `A new version (${info.version}) is available.`,
              detail: "Download and install now? The app will restart after download completes.",
              buttons: ["Download", "Later"],
              defaultId: 0,
              cancelId: 1,
            };
            const dialogPromise = parent
              ? dialog.showMessageBox(parent, options)
              : dialog.showMessageBox(options);
            dialogPromise
              .then(({ response }) => {
                logInfo("Update download dialog response", { response });
                if (response === 0) {
                  autoUpdater.downloadUpdate().catch((err: unknown) => {
                    logError(
                      "Auto-update download failed",
                      err instanceof Error ? err : new Error(String(err))
                    );
                  });
                }
              })
              .catch((err: unknown) => {
                logError(
                  "Update dialog failed",
                  err instanceof Error ? err : new Error(String(err))
                );
              });
          });

          autoUpdater.on("update-not-available", (info: UpdateInfo) => {
            logInfo("autoUpdater update-not-available", info);
          });

          autoUpdater.on("download-progress", (info) => {
            logInfo("autoUpdater download-progress", {
              percent: info.percent,
              transferred: info.transferred,
              total: info.total,
            });
          });

          autoUpdater.on("update-downloaded", (info: UpdateInfo) => {
            logInfo("autoUpdater update-downloaded", info);
            updateInstallState = markUpdateDownloaded(updateInstallState, info.version);
            mainWindow?.webContents.send("update-downloaded", { version: info.version });
            // mainWindow 可能已被销毁（用户关闭到托盘后退出）；fallback 到无父窗口版本
            // 让用户仍能看到提示，而非抛 "Cannot read properties of null"。
            const parent = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
            const options = {
              type: "info" as const,
              title: "Update Downloaded",
              message: `Version ${info.version} has been downloaded. Restart to install the update.`,
              buttons: ["Restart Now", "Later"],
              defaultId: 0,
            };
            const showPromise = parent
              ? dialog.showMessageBox(parent, options)
              : dialog.showMessageBox(options);
            showPromise
              .then(({ response }) => {
                logInfo("Update restart dialog response", { response });
                if (response === 0) {
                  setQuitting(true);
                  logInfo("Calling autoUpdater.quitAndInstall");
                  autoUpdater.quitAndInstall();
                }
              })
              .catch((err: unknown) => {
                logError(
                  "Update restart dialog failed",
                  err instanceof Error ? err : new Error(String(err))
                );
              });
          });

          autoUpdater.on("error", (err) => {
            logError("autoUpdater error", err);
          });

          autoUpdater.checkForUpdates();
        } catch (err) {
          logError("Auto-update check failed:", err);
        }
      }, 30_000);
    } else if (app.isPackaged) {
      logInfo("Automatic update check disabled", { reason: "custom distribution has no configured release channel" });
    }
  } catch (err) {
    if (isQuitting) return;
    serverState = "stopped";
    cleanup();
    activePort = null;
    const message = err instanceof Error ? err.message : String(err);
    const disposition = getStartupFailureDisposition({ uiReady: startupUiReady, message });
    logError("Failed to start:", err);

    if (disposition.shouldShowStartupPage) {
      showStartupState("error", disposition.message);
      return;
    }

    if (!verification) dialog.showErrorBox("启动失败", disposition.message);
    app.quit();
  }
});


