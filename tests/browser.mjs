// Drives the headless browser that Playwright installs, over its debugging port.
// The throwaway profile is deleted and the browser closed whatever happens.
import { spawn } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

function shell() {
  const root = join(homedir(), process.platform === "darwin" ? "Library/Caches/ms-playwright" : ".cache/ms-playwright");
  const build = readdirSync(root).filter(n => n.startsWith("chromium_headless_shell-")).sort().at(-1);
  if (!build) throw Error("No chrome-headless-shell in " + root);
  const dir = join(root, build), os = readdirSync(dir).find(n => n.startsWith("chrome-headless-shell"));
  return join(dir, os, "chrome-headless-shell");
}

export async function withPage(run, { width = 728, height = 1200, dark = false } = {}) {
  const profile = mkdtempSync(join(tmpdir(), "score-deck-"));
  const proc = spawn(shell(), ["--remote-debugging-port=0", "--user-data-dir=" + profile, "--autoplay-policy=no-user-gesture-required", "--mute-audio", "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
  const gone = new Promise(ok => proc.once("exit", ok));
  let ws;
  try {
    const url = await new Promise((ok, no) => {
      let log = "";
      proc.stderr.on("data", d => { log += d; const m = log.match(/ws:\/\/\S+/); if (m) ok(m[0]); });
      proc.once("exit", () => no(Error("Browser did not start. " + log)));
      setTimeout(() => no(Error("Browser start timed out. " + log)), 20000).unref();
    });
    ws = new WebSocket(url);
    await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = no; });
    let next = 1;
    const waiting = new Map(), logs = [];
    let session, loaded;
    ws.onmessage = e => {
      const m = JSON.parse(e.data);
      if (m.id) { const [ok, no] = waiting.get(m.id); waiting.delete(m.id); m.error ? no(Error(m.error.message)) : ok(m.result); }
      else if (m.method === "Runtime.consoleAPICalled") logs.push(m.params.args.map(a => a.value ?? a.description).join(" "));
      else if (m.method === "Runtime.exceptionThrown") logs.push("ERROR " + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text));
      else if (m.method === "Page.loadEventFired") loaded?.();
    };
    const send = (method, params = {}) => new Promise((ok, no) => { const id = next++; waiting.set(id, [ok, no]); ws.send(JSON.stringify({ id, method, params, sessionId: session })); });
    const { targetInfos } = await send("Target.getTargets");
    session = (await send("Target.attachToTarget", { targetId: targetInfos.find(t => t.type === "page").targetId, flatten: true })).sessionId;
    await send("Page.enable"); await send("Runtime.enable");
    await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
    await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: dark ? "dark" : "light" }] });
    const page = {
      logs, send,
      async open(url) { const done = new Promise(ok => loaded = ok); await send("Page.navigate", { url }); await done; },
      async eval(fn, ...args) {
        const expression = typeof fn === "string" ? fn : `(${fn})(...${JSON.stringify(args)})`;
        const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, userGesture: true });
        if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
        return r.result.value;
      },
      async click(x, y) { for (const type of ["mousePressed", "mouseReleased"]) await send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 }); },
      async shot() { return Buffer.from((await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true })).data, "base64"); },
      wait: ms => new Promise(ok => setTimeout(ok, ms)),
    };
    return await run(page);
  } finally {
    ws?.close();
    proc.kill();
    await gone;
    rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}
