import assert from "node:assert/strict";
import path from "node:path";
import { createRequire } from "node:module";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, ipcMain } from "electron";
const directory = process.argv[2];
const { installWindowControls } = createRequire(import.meta.url)(path.join(directory, "window-controls.js"));

app.disableHardwareAcceleration();
app.commandLine.appendSwitch("force-device-scale-factor", "1");
app.setPath("userData", path.join(directory, "profile"));

async function until(check) {
  const deadline = Date.now() + 5000;
  while (!await check()) {
    assert.ok(Date.now() < deadline, "window state did not settle");
    await new Promise(resolve => setTimeout(resolve, 30));
  }
}

app.whenReady().then(async () => {
  const window = new BrowserWindow({
    width: 900, height: 600, show: false, titleBarStyle: "hidden", titleBarOverlay: false,
    webPreferences: {
      sandbox: true, contextIsolation: true, nodeIntegration: false,
      backgroundThrottling: false, preload: path.join(directory, "preload.js"),
    },
  });
  installWindowControls(window, ipcMain);
  const page = window.webContents;
  const evaluate = source => page.executeJavaScript(source);
  await window.loadURL("data:text/html,<html><head><style>:root {--text-strong: rgb(30,30,30);--control-hover-overlay:rgb(220,220,220);--control-active-overlay:rgb(200,200,200)}</style></head><body><div class='toolbar' style='-webkit-app-region:drag;height:44px'></div></body></html>");
  await until(() => evaluate("document.getElementById('desktop-window-controls')?.shadowRoot.querySelectorAll('button').length === 3"));
  const controls = "document.getElementById('desktop-window-controls').shadowRoot";
  async function clickControl(label) {
    const point = await evaluate(`(() => { const r = ${controls}.querySelector('[aria-label="${label}"]').getBoundingClientRect(); return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}; })()`);
    page.sendInputEvent({ type: "mouseMove", ...point });
    page.sendInputEvent({ type: "mouseDown", button: "left", clickCount: 1, ...point });
    page.sendInputEvent({ type: "mouseUp", button: "left", clickCount: 1, ...point });
  }
  const probe = `Array.from(${controls}.querySelectorAll('button')).map(button => {
    const r = button.getBoundingClientRect();
    return { label: button.ariaLabel, cursor: getComputedStyle(button).cursor,
      drag: getComputedStyle(button).webkitAppRegion, x: r.x, y: r.y, width: r.width, height: r.height };
  })`;
  const buttons = await evaluate(probe);
  window.show();
  window.focus();
  assert.deepEqual(buttons.map(b => b.label), ["最小化", "最大化", "关闭"]);
  for (const button of buttons) {
    assert.equal(button.cursor, "pointer");
    assert.equal(button.drag, "no-drag");
    assert.equal(button.width, 46);
    assert.equal(button.height, 44);
    page.sendInputEvent({ type: "mouseMove", x: Math.round(button.x + 23), y: 22 });
    await until(() => evaluate(`getComputedStyle(${controls}.querySelector('[aria-label="${button.label}"]')).backgroundColor === 'rgb(220, 220, 220)'`));
  }
  assert.equal(await evaluate("getComputedStyle(document.documentElement).getPropertyValue('--spacing-titlebar')"), "138px");
  // Next can mount a toolbar after the preload controls. Native regions must
  // still exclude the caption-button reserve even when it paints later.
  await evaluate(`(() => {
    const toolbar = document.createElement('header');
    toolbar.style.cssText = 'position:fixed;inset:0 0 auto 0;height:44px;-webkit-app-region:drag';
    const reserve = document.createElement('div');
    reserve.className = 'w-titlebar';
    reserve.style.cssText = 'position:absolute;right:0;top:0;width:138px;height:44px';
    toolbar.append(reserve);
    document.body.append(toolbar);
  })()`);
  const nativeHits = await promisify(execFile)(
    path.join(process.env.SystemRoot, "System32/WindowsPowerShell/v1.0/powershell.exe"),
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", fileURLToPath(new URL("./window-controls-hit-test.ps1", import.meta.url)),
      "-WindowHandle", window.getNativeWindowHandle().readBigUInt64LE().toString()],
    { windowsHide: true, timeout: 10_000 },
  );
  assert.deepEqual(JSON.parse(nativeHits.stdout.trim()), [1, 1, 1, 2], "caption buttons must receive clicks while the remaining titlebar stays draggable");
  await clickControl("最大化");
  await until(() => window.isMaximized());
  await until(() => evaluate(`${controls}.querySelector('[aria-label="还原"]') !== null`));
  await clickControl("还原");
  await until(() => !window.isMaximized());
  // OS-driven changes must update the icon/label as well as button clicks.
  window.maximize();
  await until(() => evaluate(`${controls}.querySelector('[aria-label="还原"]') !== null`));
  window.unmaximize();
  await until(() => evaluate(`${controls}.querySelector('[aria-label="最大化"]') !== null`));
  await clickControl("最小化");
  await until(() => window.isMinimized());
  window.restore();
  await until(() => !window.isMinimized());
  window.setFullScreen(true);
  await until(() => evaluate("document.getElementById('desktop-window-controls').style.display === 'none'"));
  assert.equal(await evaluate("document.documentElement.style.getPropertyValue('--spacing-titlebar')"), "0px");
  window.setFullScreen(false);
  await until(() => evaluate("document.getElementById('desktop-window-controls').style.display === 'flex'"));
  window.on("close", event => { event.preventDefault(); window.hide(); });
  await clickControl("关闭");
  await until(() => !window.isVisible());
  assert.equal(window.isDestroyed(), false);
  // A reload (including startup/error navigation) receives fresh working controls.
  await window.loadURL("data:text/html,<html><body>Startup/error page</body></html>");
  await until(() => evaluate(`${controls}.querySelectorAll('button').length === 3`));
  const outsider = new BrowserWindow({ show: false, webPreferences: { nodeIntegration: true, contextIsolation: false, sandbox: false } });
  await outsider.loadURL("data:text/html,<html><body></body></html>");
  assert.equal(await outsider.webContents.executeJavaScript("require('electron').ipcRenderer.invoke('window-controls', 'close').then(() => false, () => true)"), true);
  assert.equal(window.isDestroyed(), false);
  outsider.destroy();
  window.destroy();
  console.log("WINDOW_CONTROLS_OK");
  app.quit();
}).catch(error => {
  console.error(error);
  app.exit(1);
});
