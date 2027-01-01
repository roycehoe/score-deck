// The page inside a stand-in for a T3 Code thread, with T3's content security policy and its sandboxed frame.
//   node --test tests/t3.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { withPage } from "./browser.mjs";
import { clock } from "./deck.mjs";
import { BUILT, ROOT, folder, page as html } from "./music.mjs";

const POLICY = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; frame-src blob:; object-src 'none'; base-uri 'none'; form-action 'none'";
/** End the paster a test's page started. */
function stopPaster() { const file = join(BUILT, "paster.json"); if (existsSync(file)) { process.kill(JSON.parse(readFileSync(file, "utf8")).pid); rmSync(file); } }
/** T3's policy for a page, with the addresses the page asked for. */
const policy = page => POLICY.replace("connect-src 'none'", "connect-src " + (page._meta?.ui.csp.connectDomains.join(" ") || "'none'")).replace("script-src 'unsafe-inline'", "script-src 'unsafe-inline' 'unsafe-eval'");
const ECHO = '<script>addEventListener("message",e=>{if(e.data&&e.data.run){let v;try{v=(0,eval)(e.data.run)}catch(x){v="ERR "+x.message}parent.postMessage({probe:{v}},"*")}})</script>';
/** The page as T3 frames it. The echo script reads answers back, because the frame is a separate origin. */
const framed = page => page.text.replace(/^<!doctype html>/i, m => m + `<meta http-equiv="Content-Security-Policy" content="${policy(page)}">`).replace("</body>", ECHO + "</body>");
/** Run code inside the frame of a stand-in host, and press a button in it. */
const frame = p => {
  const inside = async code => { await p.eval(c => { window.probed = null; document.getElementById("f").contentWindow.postMessage({ run: c }, "*"); }, code); for (let i = 0; i < 100; i++) { const v = await p.eval("window.probed"); if (v) return v.v; await p.wait(50); } throw Error("No answer from the frame. " + p.logs.join("\n")); };
  const click = async id => { const [x, y] = JSON.parse(await inside(`(()=>{const r=document.getElementById("${id}").getBoundingClientRect();return JSON.stringify([r.x+r.width/2,r.y+r.height/2])})()`)); await p.click(x, y); await p.wait(80); };
  return { inside, click };
};

test("in the thread: the page opens under T3's rules, says its height and calls nothing, so T3 has nothing to confirm", async () => {
  const dir = mkdtempSync(join(tmpdir(), "deck-thread-"));
  const server = spawn("python3", ["-I", join(ROOT, "t3/server.py")], { stdio: ["pipe", "pipe", "inherit"], env: { ...process.env, SCORE_DECK_BUILT: BUILT, PASTE_WITH: "/usr/bin/true" } });
  let buffer = "", waiting = new Map(), n = 0;
  server.stdout.on("data", d => { buffer += d; for (let i; (i = buffer.indexOf("\n")) >= 0; buffer = buffer.slice(i + 1)) { const m = JSON.parse(buffer.slice(0, i)); waiting.get(m.id)(m); } });
  const rpc = (method, params) => new Promise(ok => { const id = ++n; waiting.set(id, ok); server.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n"); });
  try {
    await rpc("initialize", {}); 
    assert.deepEqual((await rpc("tools/list", {})).result.tools.map(t => t.name), ["open_deck"]);
    const opened = await rpc("tools/call", { name: "open_deck", arguments: { folder: folder("study one") } });
    assert.equal(opened.result.content[0].text, "The deck is open on Study, First.");
    const page = (await rpc("resources/read", { uri: "ui://score-deck/deck.html" })).result.contents[0];
    assert.ok(Buffer.byteLength(page.text) < 5242880); assert.equal(page.mimeType, "text/html;profile=mcp-app");
    writeFileSync(join(dir, "host.html"), `<!doctype html><body style="margin:0"><iframe id="f" sandbox="allow-scripts allow-forms" allow="autoplay" style="border:0;width:728px;height:1100px"></iframe><script>
      window.pasted=[];addEventListener("paste",e=>pasted.push([e.target.tagName,e.clipboardData.getData("text/plain")]),true);
      window.calls=[];const f=document.getElementById("f");
      addEventListener("message",({source,data:m})=>{if(source!==f.contentWindow||!m)return;if(m.probe)window.probed=m.probe;else calls.push(m.method);
        if(m.method==="ui/initialize")source.postMessage({jsonrpc:"2.0",id:m.id,result:{hostContext:{theme:"dark"}}},"*");
        if(m.method==="ui/notifications/size-changed")window.height=m.params.height});</script>`);
    await withPage(async p => {
      await p.open("file://" + join(dir, "host.html"));
      const { inside, click } = frame(p);
      await p.eval(t => { document.getElementById("f").srcdoc = t; }, framed(page));
      for (let i = 0; i < 60 && !(await p.eval("window.height")); i++) await p.wait(150);
      for (let i = 0; i < 60 && !(await inside("!!deck.state.bank")); i++) await p.wait(150);
      // The paster is a stand-in that presses nothing. The paste made here has to land in T3's page, not in the deck.
      await click("quote"); await p.wait(300); assert.equal(await inside("document.getElementById('status').textContent"), "");
      await p.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "v", code: "KeyV", modifiers: 4, commands: ["paste"] }); await p.wait(100);
      assert.deepEqual(await p.eval("pasted"), [["BODY", clock("study one", 1) + ", bar 1, First: "]]);
      await click("play"); await p.wait(900); await click("play");
      assert.ok(await inside("deck.state.pos") > 0);
      assert.deepEqual([...new Set(await p.eval("calls"))].sort(), ["ui/initialize", "ui/notifications/initialized", "ui/notifications/size-changed"]);
      assert.equal(await inside("[...new Set([...document.querySelectorAll('main *')].filter(e => e.getClientRects().length && !e.closest('#paper, .digits')).map(e => getComputedStyle(e).fontFamily))].join()"), "Panel, sans-serif");
      assert.ok(await inside("['Digits', 'Panel'].every(name => document.fonts.check('20px ' + name))"));
      assert.equal(await inside("getComputedStyle(document.querySelector('#staff text')).fontFamily + document.fonts.check('14px \"Score text\"')"), '"Score text", seriftrue');
      const spot = async sel => JSON.parse(await inside(`(() => { const r = document.querySelector("${sel}").getBoundingClientRect(); return JSON.stringify([r.left, r.top, r.right, r.bottom]); })()`)), [first, back, play, whole] = [await spot("#tracks button"), await spot("#lastTheme"), await spot("#play"), await spot("#keys")];
      assert.ok(Math.abs(first[0] - back[0]) < 1 && back[1] - first[3] < 40, "the keys that move sit right under the versions"); assert.ok(whole[2] - play[2] < 16 && play[0] > (whole[0] + whole[2]) / 2, "Play is in the right corner");
      const height = await p.eval("window.height"); assert.ok(height > 600 && height < 760, "height " + height);
      assert.deepEqual(p.logs.filter(l => /ERROR|Refused|violates/.test(l)), []);
    }, { width: 728, height: 1100 });
  } finally { server.kill(); stopPaster(); rmSync(dir, { recursive: true, force: true }); }
});

test("a paste that can't be made leaves the line copied and says so", { skip: process.platform !== "darwin" }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "deck-paste-"));
  html("study one"); writeFileSync(join(BUILT, "current.txt"), join(BUILT, "study-one.html"));
  const made = JSON.parse(spawnSync("python3", ["-B", "-c", "import json,server;print(json.dumps(server.deck_resource()))"], { cwd: join(ROOT, "t3"), encoding: "utf8", maxBuffer: 2 ** 24, env: { ...process.env, SCORE_DECK_BUILT: BUILT, PASTE_WITH: "/usr/bin/false" } }).stdout);
  try {
    const at = made.text.match(/data-at="([^"]+)"/)[1];
    assert.deepEqual(await (await fetch(at + "/paste")).json(), { pasted: false }); assert.equal((await fetch(at.replace(/\/[^/]+$/, "/guess/paste"))).status, 404);
    writeFileSync(join(dir, "host.html"), '<!doctype html><body style="margin:0"><iframe id="f" sandbox="allow-scripts allow-forms" allow="autoplay" style="border:0;width:728px;height:1100px"></iframe><script>addEventListener("message",e=>{window.loaded=1;if(e.data.probe)window.probed=e.data.probe})</script>');
    await withPage(async p => {
      await p.open("file://" + join(dir, "host.html"));
      const { inside, click } = frame(p);
      await p.eval(t => { document.getElementById("f").srcdoc = t; }, framed(made));
      for (let i = 0; i < 60 && !(await p.eval("window.loaded")); i++) await p.wait(100);
      for (let i = 0; i < 60 && (await inside("!window.deck?.state.bank")); i++) await p.wait(150);
      await click("quote"); await p.wait(300);
      assert.equal(await inside("document.getElementById('status').textContent"), "Copied. Paste it in your chat.");
    }, { width: 728, height: 1100 });
  } finally { stopPaster(); rmSync(dir, { recursive: true, force: true }); }
});
