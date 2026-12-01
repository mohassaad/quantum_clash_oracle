// Each mode keeps its own state; switching shows a kept result or runs once; Save / Saved; reload.
// Prints a JSON report for test_modes_ui.py. Usage: node modes.js http://127.0.0.1:PORT/
const { chromium } = require("playwright");

(async () => {
  const url = process.argv[2];
  let browser;
  try { browser = await chromium.launch(); } catch (e) { console.log(JSON.stringify({ skip: `no browser: ${e.message}` })); return; }
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  let solves = 0, loaderSeen = 0;
  page.on("request", (r) => { if (r.url().includes("/api/solve")) solves++; });
  await page.exposeFunction("__loaderShown", () => { loaderSeen++; });
  await page.addInitScript(() => {
    new MutationObserver(() => { const o = document.getElementById("lga-loader-overlay"); if (o?.classList.contains("show")) window.__loaderShown(); })
      .observe(document, { subtree: true, attributes: true, attributeFilter: ["class"] });
  });
  await page.goto(url, { waitUntil: "load" });
  const ready = () => page.waitForFunction(() => typeof R !== "undefined" && R && !RUN.busy, null, { timeout: 30000 });
  await ready();
  const st = () => page.evaluate(() => ({ mode: S.mode, rMode: R._mode, outdated: outdated(), names: S.courses.map((c) => c.name),
    disabled: S.disabled.map((p) => p.join("-")), shown: S.shown, saveBar: !document.getElementById("saveBar").hidden }));
  const close = () => page.evaluate(() => closeDrawer());
  const settle = () => page.waitForTimeout(500);
  const rep = { steps: {} };
  const step = async (name, fn) => { const s0 = solves, l0 = loaderSeen; await fn(); await ready(); await settle(); rep.steps[name] = { solves: solves - s0, loader: loaderSeen - l0, ...(await st()) }; };

  // example: switch a rule off and pick another plan (an edit: no run)
  await step("edit example", async () => {
    await page.click("#setupBtn"); await page.click("#rules .rule >> nth=0"); await close();
    await page.click('#plans [data-step="1"]');
  });
  // first visit to Custom timetable: no result yet -> one run with the loader
  await step("to custom (new)", async () => { await page.click("#modeCustom"); });
  // edit a custom course (no run), then back to the example: its edits are kept, it changed -> one run
  await step("edit custom", async () => { await page.click('[data-edit="0"]'); await page.fill('#drawerBody input[data-f="name"]', "Algorithms"); await close(); });
  await step("to example (edited)", async () => { await page.click("#modeExample"); });
  // back and forth with no edits: kept results, shown at once, no run
  await step("to custom (kept)", async () => { await page.click("#modeCustom"); });
  await step("to example (kept)", async () => { await page.click("#modeExample"); });
  // Reset in the example resets only the example
  await step("reset example", async () => { await page.click("#reset"); });
  await step("to custom (after example reset)", async () => { await page.click("#modeCustom"); });

  // Save under a name (a setup that was never run), change it and run, load it back from Saved (one run), delete it
  await page.click('[data-edit="0"]'); await page.fill('#drawerBody input[data-f="name"]', "Algo two"); await close();
  await page.click("#saveBtn");
  rep.saveDefault = await page.inputValue("#saveName");
  await page.fill("#saveName", "Week A");
  await page.keyboard.press("Enter");
  rep.saveToast = await page.evaluate(() => document.getElementById("toast").textContent);
  rep.stored = await page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem("tco.saved.v1") || "{}")));
  await page.click('[data-edit="0"]'); await page.fill('#drawerBody input[data-f="name"]', "Changed"); await close();
  await page.click("#runSim"); await ready();
  await page.click("#savedBtn");
  rep.menu = await page.evaluate(() => [...document.querySelectorAll("#savedMenu [data-load-saved]")].map((b) => b.dataset.loadSaved));
  await step("load saved", async () => { await page.click('#savedMenu [data-load-saved="Week A"]'); });
  await page.click("#savedBtn");
  await page.click('#savedMenu [data-del-saved="Week A"]');
  rep.afterDelete = await page.evaluate(() => ({ menu: document.querySelectorAll("#savedMenu [data-load-saved]").length,
    stored: Object.keys(JSON.parse(localStorage.getItem("tco.saved.v1") || "{}")) }));
  await page.keyboard.press("Escape");

  // a reload brings the custom setup (and the mode) back, with one run so the page isn't empty
  await page.click('[data-edit="1"]'); await page.fill('#drawerBody input[data-f="name"]', "Networks"); await close();
  const s0 = solves;
  await page.reload({ waitUntil: "load" });
  await ready(); await settle();
  rep.reload = { solves: solves - s0, ...(await st()) };

  // storage that throws: Save says it could not, nothing breaks
  const p2 = await ctx.newPage();
  p2.on("pageerror", (e) => errors.push(String(e)));
  await p2.addInitScript(() => { Storage.prototype.setItem = () => { throw new Error("blocked"); }; Storage.prototype.getItem = () => { throw new Error("blocked"); }; });
  await p2.goto(url, { waitUntil: "load" });
  await p2.waitForFunction(() => typeof R !== "undefined" && R && !RUN.busy, null, { timeout: 30000 });
  await p2.click("#modeCustom");
  await p2.waitForFunction(() => R._mode === "custom" && !RUN.busy, null, { timeout: 30000 });
  await p2.click("#saveBtn"); await p2.click("#saveOk");
  rep.blockedToast = await p2.evaluate(() => document.getElementById("toast").textContent);
  rep.errors = errors;
  console.log(JSON.stringify(rep));
  await browser.close();
})().catch((e) => { console.log(JSON.stringify({ error: String(e) })); process.exit(1); });
