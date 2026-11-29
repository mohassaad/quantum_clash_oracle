// Drives the page in Chromium (Playwright) and prints a JSON report for test_manual_runs.py:
// how many /api/solve requests the page made after each kind of edit, and after pressing Run.
// Usage: node no_autorun.js http://127.0.0.1:PORT/
const { chromium } = require("playwright");

(async () => {
  const url = process.argv[2];
  let browser;
  try { browser = await chromium.launch(); } catch (e) { console.log(JSON.stringify({ skip: `no browser: ${e.message}` })); return; }
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  let solves = 0;
  page.on("request", (r) => { if (r.url().includes("/api/solve")) solves++; });
  await page.goto(url, { waitUntil: "load" });
  await page.waitForFunction(() => typeof R !== "undefined" && R && !R.pending, null, { timeout: 30000 });
  const report = { atLoad: solves, edits: {} };
  const settle = () => page.waitForTimeout(600);           // longer than any old debounce (250 ms)
  const close = () => page.evaluate(() => closeDrawer());
  const step = async (name, fn) => { const before = solves; await fn(); await settle(); report.edits[name] = solves - before; };

  await step("add course", async () => { await page.click("#addCourse"); await close(); });
  await step("edit course", async () => {
    await page.click('[data-edit="0"]');
    await page.fill('#drawerBody input[data-f="room"]', "Hall 9");
    await close();
  });
  await step("preference", async () => {
    await page.click('[data-edit="1"]');
    await page.click('#drawerBody [data-prefset="1"][data-v="B"]');
    await close();
  });
  await step("rule", async () => {
    await page.click("#setupBtn");
    await page.click("#rules .rule >> nth=0");
    await close();
  });
  await step("reorder", async () => { await page.focus('[data-drag="0"]'); await page.keyboard.press("ArrowRight"); });
  await step("slot", async () => { await page.click("#setupBtn"); await page.selectOption("#opt0", { index: 3 }); await close(); });
  await step("delete course", async () => {
    await page.click('[data-edit="4"]');
    await page.click("#drawerBody [data-del]");
  });
  report.outdatedShown = await page.evaluate(() => !document.getElementById("ttOutdated").hidden && !document.getElementById("ansOutdated").hidden);
  const before = solves;
  await page.click("#runSim");
  await page.waitForFunction(() => !document.getElementById("runSim").disabled && !outdated(), null, { timeout: 30000 });
  report.run = solves - before;
  report.outdatedAfterRun = await page.evaluate(() => !document.getElementById("ttOutdated").hidden);

  // the "Running" overlay: up while a (slowed) run is out, gone when it finishes, and gone after a failure
  const shown = () => page.evaluate(() => document.getElementById("lga-loader-overlay").classList.contains("show"));
  await page.route("**/api/solve", async (route) => { await new Promise((r) => setTimeout(r, 700)); route.continue(); });
  await page.evaluate(() => { S.seed += 1; edited("new seed"); });
  await page.click("#runSim");
  report.loaderDuringRun = await shown();
  await page.waitForFunction(() => !document.getElementById("runSim").disabled, null, { timeout: 30000 });
  report.loaderAfterRun = await shown();
  await page.unroute("**/api/solve");
  await page.route("**/api/solve", (route) => route.fulfill({ status: 500, contentType: "application/json", body: '{"error":"test failure"}' }));
  await page.evaluate(() => { S.seed += 1; edited("another seed"); });
  await page.click("#runSim");
  await page.waitForFunction(() => !document.getElementById("runSim").disabled, null, { timeout: 30000 });
  report.loaderAfterError = await shown();
  await page.unroute("**/api/solve");

  // Stop: the overlay goes at once, both buttons come back, the result stays (outdated); the answer
  // that still arrives afterwards is ignored (not cached, not shown)
  const toastText = () => page.evaluate(() => document.getElementById("toast").textContent);
  await page.route("**/api/solve", async (route) => { await new Promise((r) => setTimeout(r, 1500)); route.continue().catch(() => {}); });
  await page.evaluate(() => { S.seed += 1; edited("seed for stop"); });
  const keyBefore = await page.evaluate(() => R._k), stopKey = await page.evaluate(() => runKey());
  await page.click("#runSim");
  await page.waitForTimeout(200);
  await page.click("#loaderStop");
  report.stop = await page.evaluate(() => ({
    overlay: document.getElementById("lga-loader-overlay").classList.contains("show"),
    simEnabled: !document.getElementById("runSim").disabled,
    ibmBusy: document.querySelector("#ibmTimetable [data-ibm-run]").getAttribute("aria-busy"),
    outdated: !document.getElementById("ttOutdated").hidden }));
  report.stopToast = await toastText();
  await page.waitForTimeout(2200);                                  // the stopped run's answer would be back by now
  report.afterLate = await page.evaluate(([before, k]) => ({ sameResult: R._k === before, cached: CACHE.has(k), outdated: outdated() }), [keyBefore, stopKey]);
  // Esc stops too
  await page.evaluate(() => { S.seed += 1; edited("seed for esc"); });
  await page.click("#runSim");
  await page.waitForTimeout(200);
  await page.keyboard.press("Escape");
  report.escStops = await page.evaluate(() => !document.getElementById("lga-loader-overlay").classList.contains("show") && !RUN.busy);
  await page.unroute("**/api/solve");
  await page.waitForTimeout(1600);

  // IBM: with a job id, Stop asks the server to cancel it; without one, it only stops waiting
  const cancels = [];
  await page.route("**/api/hardware/job/*/cancel", (route) => { cancels.push(route.request().url().split("/").at(-2)); route.fulfill({ json: { cancelled: true, status: "cancelled" } }); });
  await page.route("**/api/hardware/job/ibm-1", (route) => route.fulfill({ json: { id: "ibm-1", status: "queued", backend: "ibm_fake" } }));
  await page.route("**/api/hardware/run", (route) => route.fulfill({ json: { id: "ibm-1", status: "connecting", qubits: 7 } }));
  await page.evaluate(() => { HWA = { available: true, message: null, max_shots: 1000 }; hwJob = null; renderIbm(); });
  await page.click("#ibmTimetable [data-ibm-run]");
  await page.click("#ibmTimetable [data-ibm-yes]");
  await page.waitForFunction(() => RUN.phase === "wait", null, { timeout: 30000 });
  await page.click("#loaderStop");
  await page.waitForTimeout(400);
  report.ibmStop = { cancels: [...cancels], toast: await toastText(), overlay: await shown(), job: await page.evaluate(() => hwJob) };
  // no job id yet (the submit is slow): the toast warns, and the late answer's job is cancelled, not shown
  cancels.length = 0;
  await page.unroute("**/api/hardware/run");
  await page.route("**/api/hardware/run", async (route) => { await new Promise((r) => setTimeout(r, 900)); route.fulfill({ json: { id: "ibm-2", status: "connecting", qubits: 7 } }); });
  await page.click("#ibmTimetable [data-ibm-run]");
  await page.click("#ibmTimetable [data-ibm-yes]");
  await page.waitForFunction(() => RUN.phase === "submit", null, { timeout: 30000 });
  await page.click("#loaderStop");
  report.ibmStopNoId = { toast: await toastText(), overlay: await shown() };
  await page.waitForTimeout(1300);
  report.ibmStopNoId.lateCancel = [...cancels];
  report.ibmStopNoId.job = await page.evaluate(() => hwJob);
  report.errors = errors;
  console.log(JSON.stringify(report));
  await browser.close();
})().catch((e) => { console.log(JSON.stringify({ error: String(e) })); process.exit(1); });
