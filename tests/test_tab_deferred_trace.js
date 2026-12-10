// Run: node tests/test_tab_deferred_trace.js
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const source = fs.readFileSync(path.join(__dirname, "../ui/diagnostics.js"), "utf8");
let clock = 0, current = true;
const frames = [], timers = new Map(), calls = [];
let nextTimer = 0;
const document = {hidden: false, getElementById: () => null};
const scope = {window: {}, document, Date, performance: {now: () => clock},
  requestAnimationFrame: callback => frames.push(callback),
  setTimeout(callback, delay) { timers.set(++nextTimer, {callback, delay}); return nextTimer; },
  clearTimeout(id) { timers.delete(id); },
  astra: {callBackend(method, data) { calls.push(data); return Promise.resolve(); }}
};
vm.runInNewContext(source, scope);
const diagnostics = scope.window.apaDiagnostics;
const flush = () => new Promise(resolve => setImmediate(resolve));
async function test() {
  const token = diagnostics.begin("tab", 4096, "frames");
  diagnostics.traceTab(token, 0, () => current);
  clock = 10;
  assert.equal(diagnostics.measureTabWork("fit", () => { clock += 7; return 42; }), 42);
  assert.throws(() => diagnostics.measureTabWork("onion", () => {
    clock += 3; throw Error("original error");
  }), /original error/);
  diagnostics.measureTabWork("fit", () => { clock += 2; });
  await flush();
  assert.equal(calls.length, 1, "trace must not send during the measured interval");
  clock = 50;
  [...timers.values()].find(timer => timer.delay === 0).callback();
  clock = 100;
  frames.shift()();
  clock = 120;
  frames.shift()();
  await flush();
  const stages = Object.fromEntries(calls.filter(entry => entry.event === "stage")
    .map(entry => [entry.stage, entry.elapsedMs]));
  assert.deepEqual(stages, {tab_microtask: 22, tab_timer: 50,
    fit_total: 9, fit_max: 7, fit_count: 2, onion_total: 3, onion_max: 3, onion_count: 1});
  assert.equal(timers.size, 0);
  const count = calls.length;
  diagnostics.measureTabWork("fit", () => { clock += 500; });
  await flush();
  assert.equal(calls.length, count);
  diagnostics.traceTab(token, clock, () => current);
  current = false;
  frames.shift()(); frames.shift()();
  await flush();
  assert.equal(calls.length, count, "abandoned transition must not report");
  current = true;
  diagnostics.traceTab(token, clock, () => current);
  [...timers.values()].find(timer => timer.delay === 5000).callback();
  diagnostics.measureTabWork("fit", () => { clock += 4; });
  frames.shift()(); frames.shift()();
  await flush();
  assert.equal(calls.length, count, "expired transition must not report");
  document.hidden = true;
  diagnostics.traceTab(token, clock, () => current);
  assert.equal(frames.length, 0);
  document.hidden = false;
  timers.clear();
  const opening = diagnostics.begin("open", 4096, "art");
  await flush(); // begin sends its own start event independently of the trace.
  const beforeOpen = calls.length;
  const started = clock;
  diagnostics.traceTab(opening, started, () => current);
  assert.ok([...timers.values()].some(timer => timer.delay === 15000));
  diagnostics.measureTabWork("preview", () => { clock += 40; });
  await flush();
  assert.equal(calls.length, beforeOpen, "open trace buffers bridge traffic too");
  [...timers.values()].find(timer => timer.delay === 0).callback();
  clock += 100;
  function tickProbe() {
    const [id, timer] = [...timers.entries()].find(([, timer]) => timer.delay === 100);
    timers.delete(id);
    timer.callback();
  }
  tickProbe(); // 40 ms late; the next task can run despite no rAF yet.
  clock += 5100;
  tickProbe(); // Model a blocked/throttled task queue, not just a late frame.
  frames.shift()(); frames.shift()();
  await flush();
  const openStages = Object.fromEntries(calls.slice(beforeOpen).map(entry => [entry.stage, entry.elapsedMs]));
  assert.deepEqual(openStages, {open_microtask: 40, open_timer: 40,
    preview_total: 40, preview_max: 40, preview_count: 1,
    open_probe_count: 2, open_probe_max_late: 5000, open_probe_last: 5240});
  assert.equal(timers.size, 0);
  diagnostics.traceTab(opening, clock, () => current);
  document.hidden = true;
  tickProbe();
  frames.shift()(); frames.shift()();
  await flush();
  assert.equal(timers.size, 0, "hidden opening stops probe and clears expiry");
  assert.equal(calls.length, beforeOpen + Object.keys(openStages).length);
  document.hidden = false;
  diagnostics.traceTab(opening, clock, () => current);
  [...timers.values()].find(timer => timer.delay === 15000).callback();
  assert.ok(![...timers.values()].some(timer => timer.delay === 100), "expiry clears probe");
  frames.shift()(); frames.shift()();
  diagnostics.traceTab(opening, clock, () => current);
  diagnostics.traceTab(token, clock, () => current);
  assert.ok(![...timers.values()].some(timer => timer.delay === 100), "replacement clears probe");
  frames.shift()(); frames.shift()();
  frames.shift()(); frames.shift()();
  await flush();
  assert.equal(timers.size, 0);
  console.log("PASS: bounded deferred tab trace, task checkpoints, work totals, errors and cancellation");
}
test().catch(error => { console.error(error); process.exitCode = 1; });