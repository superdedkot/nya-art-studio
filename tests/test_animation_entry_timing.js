// Run: node tests/test_animation_entry_timing.js
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const source = fs.readFileSync(path.join(__dirname, "../ui/animation-boundary.js"), "utf8");
const start = source.indexOf("  for (const tab of tabs) {");
assert.ok(start >= 0);
const listenerSource = source.slice(start, source.lastIndexOf("})();"));
async function test(failSave) {
  let clock = 0, saved = false, entered = 0, forwarded = 0;
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  const reports = [], outcomes = [], observed = [], traces = [];
  const tabs = Array.from({length: 5}, () => ({
    addEventListener(_event, handler) { this.handler = handler; },
    classList: {contains: () => true}
  }));
  const scope = {
    tabs, internalClick: false, switching: false, artState: null,
    canvas: {width: 4096}, status: {}, performance: {now: () => clock},
    apaDiagnostics: {
      begin(operation, size, variant) {
        assert.equal(operation, "tab");
        assert.equal(size, 4096);
        assert.equal(variant, "frames");
        return {};
      },
      report(_token, timings) { reports.push(timings); },
      finish(_token, outcome) { outcomes.push(outcome); },
      observeFrames(_token, started, current) { observed.push([started, current()]); },
      traceTab(_token, started, current) { traces.push([started, current()]); }
    },
    async saveNow() {
      await pending;
      clock += 100;
      if (failSave) throw Error("save failed");
      saved = true;
    },
    enterAnimation() { assert.equal(saved, true); entered++; clock += 20; },
    leaveAnimation() { throw Error("unexpected exit"); },
    forwardClick() { forwarded++; clock += 30; }
  };
  vm.createContext(scope);
  vm.runInContext(listenerSource, scope);
  let prevented = 0;
  tabs[1].handler({preventDefault() { prevented++; }, stopImmediatePropagation() {}});
  assert.equal(prevented, 1);
  assert.equal(entered, 0); // Saving must still precede switching.
  release();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(scope.switching, false);
  if (failSave) {
    assert.equal(entered, 0);
    assert.equal(forwarded, 0);
    assert.equal(outcomes[0], "error");
    assert.equal(observed.length, 0);
    assert.equal(traces.length, 0);
    assert.match(scope.status.textContent, /save failed/);
  } else {
    assert.equal(entered, 1);
    assert.equal(forwarded, 1);
    assert.deepEqual({...reports[0]}, {write: 100, restore: 20, display: 30});
    assert.equal(outcomes[0], "finish");
    assert.deepEqual(observed, [[0, true]]);
    assert.deepEqual(traces, [[0, true]]);
  }
}
(async () => {
  await test(false);
  await test(true);
  console.log("PASS: animation entry times save/restore/display and preserves save failure behavior");
})().catch(error => { console.error(error); process.exitCode = 1; });