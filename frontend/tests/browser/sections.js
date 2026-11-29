// The Sections list (Custom timetable) in Chromium: what the page sends, Reset / Our example, the
// qubit cap and a run with several sections. Prints a JSON report for test_sections_ui.py.
// Usage: node sections.js http://127.0.0.1:PORT/
const { chromium } = require("playwright");

(async () => {
  const url = process.argv[2];
  let browser;
  try { browser = await chromium.launch(); } catch (e) { console.log(JSON.stringify({ skip: `no browser: ${e.message}` })); return; }
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(url, { waitUntil: "load" });
  await page.waitForFunction(() => typeof R !== "undefined" && R && !R.pending, null, { timeout: 30000 });
  const rep = {};
  const close = () => page.evaluate(() => closeDrawer());
  const secsSent = () => page.evaluate(() => payload().courses.map((c) => c.sections || null));

  // Our example: no Sections list, nothing extra in the payload
  await page.click('[data-edit="0"]');
  rep.exampleDrawer = await page.evaluate(() => !!document.querySelector("#drawerBody .seclist"));
  await close();
  rep.examplePayload = await secsSent();

  // Custom timetable: two sections per course, the current Slot A and B
  await page.click("#modeCustom");
  rep.customDefault = await secsSent();
  rep.options = await page.evaluate(() => S.options);
  await page.evaluate(() => {
    const v = [["Algorithms", "AL", "Dr X", "G1"], ["Networks", "NE", "Dr X", "G2"], ["Programming", "PR", "Dr Y", "G1"]];
    S.courses.forEach((c, i) => Object.assign(c, { name: v[i][0], short: v[i][1], lecturer: v[i][2], group: v[i][3] }));
    renderCourses(); edited("names");
  });
  await page.click('[data-edit="0"]');
  rep.customDrawer = await page.evaluate(() => document.querySelectorAll("#drawerBody .seclist li").length);
  await page.click("#drawerBody [data-secadd]");
  await page.selectOption('#drawerBody [data-sec="0"][data-k="2"]', "Tue|1");
  await page.click('#drawerBody [data-prefset="0"][data-v="C"]');
  for (let k = 0; k < 2; k++) await page.click("#drawerBody [data-secadd]").catch(() => {});
  rep.addDisabledAt4 = await page.evaluate(() => document.querySelector("#drawerBody [data-secadd]").disabled && S.courses[0].sections.length === 4);
  await page.click('#drawerBody [data-secdel="0"][data-k="3"]');
  await close();
  rep.payload = await page.evaluate(() => { const p = payload(); return { secs: p.courses.map((c) => c.sections), extra: p.prefs_extra || [] }; });

  // a global slot change: sections that matched it follow
  await page.click("#setupBtn");
  await page.selectOption("#opt1", "Wed|4");
  await close();
  rep.followed = await page.evaluate(() => S.courses.map((c) => c.sections[1]));

  // run: several sections per course
  await page.click("#runSim");
  await page.waitForFunction(() => !document.getElementById("runSim").disabled && !outdated(), null, { timeout: 30000 });
  rep.run = await page.evaluate(() => ({ multislot: !!R.multislot, valid: R.answer_valid, answerName: planName(R.answer),
    tileCells: [...document.querySelectorAll(".tt-grid .tile[data-q]")].map((t) => t.closest("td").dataset.cell).sort(),
    expected: R.courses.map((_, i) => timeOf(R.answer, i).join("|")).sort(), label: document.querySelector("#planSel option:checked").textContent }));

  // the qubit cap: 6 courses with 4 sections and a shared doctor -> Run waits, with the reason
  await page.evaluate(() => {
    while (S.courses.length < 6) S.courses.push({ name: `Course ${S.courses.length + 1}`, short: "", lecturer: "", group: "", room: "", pref: "", col: freeColour(), sections: S.options.map((o) => [...o]) });
    S.courses.forEach((c, i) => { c.lecturer = "Dr Z"; c.sections = [["Sun", 1], ["Sun", 2], ["Mon", 3], ["Tue", 1]]; c.pref = ""; c.short = `C${i}`; });
    renderCourses(); edited("big");
  });
  rep.cap = await page.evaluate(() => ({ disabled: document.getElementById("runSim").disabled, why: document.getElementById("runSim").title }));

  // Reset (custom) and Our example restore the 2-slot setup
  await page.click("#reset");
  rep.afterReset = await secsSent();
  await page.click("#modeExample");
  rep.afterExample = await secsSent();
  await page.click('[data-edit="0"]');
  rep.exampleDrawerAgain = await page.evaluate(() => !!document.querySelector("#drawerBody .seclist"));
  await close();
  rep.errors = errors;
  console.log(JSON.stringify(rep));
  await browser.close();
})().catch((e) => { console.log(JSON.stringify({ error: String(e) })); process.exit(1); });
