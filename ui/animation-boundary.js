"use strict";
(() => {
  const tabs = ["art", "animation", "gallery", "settings", "astra2d"]
    .map((name) => document.getElementById(`tab-${name}`));
  const newProject = document.getElementById("new-project");
  const saveProject = document.getElementById("save-project");
  if (tabs.some((tab) => !tab) || !newProject || !saveProject) return;

  let artState = null;
  let animationState = null;
  let switching = false;
  let internalClick = false;

  function captureEditor() {
    stopDrawing();
    return {
      // The inactive editor does not mutate its canvases. Transfer ownership
      // between workspaces instead of cloning every 3×3 layer twice per tab switch.
      snapshot: {
        size: canvas.width,
        selectedIndex: selectedIndex(),
        nextLayerNumber,
        usedColors: [...usedColors],
        selectionMask,
        layers: layers.map((layer) => ({ ...layer }))
      },
      undo: [...undoHistory],
      redo: [...redoHistory],
      color: selectedColor,
      activeTool: tool,
      nameLabel: projectNameElement.textContent
    };
  }

  function restoreEditor(state) {
    ready = false;
    clearTimeout(saveTimer);
    saveTimer = null;
    selectionMove = null;

    // Returning to the preserved Art editor changes ownership, not pixels.
    // Do not schedule a save or clear the PNG cache for unchanged layers.
    restoreSnapshot(state.snapshot, true, false);
    undoHistory.splice(0, undoHistory.length, ...state.undo);
    redoHistory.splice(0, redoHistory.length, ...state.redo);
    setSelectedColor(state.color);
    chooseTool(state.activeTool);
    updateHistoryButtons();
    projectNameElement.textContent = state.nameLabel;
  }

  function makeEmptyAnimationDraft() {
    ready = false;
    clearTimeout(saveTimer);
    saveTimer = null;
    selectionMove = null;
    selectionMask = null;
    undoHistory.length = 0;
    redoHistory.length = 0;
    layers = [];
    nextLayerNumber = 1;
    selectedLayer = makeLayer();
    layers.push(selectedLayer);
    // Only the synchronous first strip render may skip this known-empty source.
    globalThis.apaInitialBlankAnimationCanvas = selectedLayer.canvas;
    overlayCtx.clearRect(0, 0, overlay.width, overlay.height);
    chooseTool("pen");
    // The first animation draft is empty: clear the Art preview without
    // compositing a 3×3 transparent layer over the full visible canvas.
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    renderLayers();
    updateHistoryButtons();
    projectNameElement.textContent = "Анимация: черновик";
  }

  function enterAnimation() {
    artState = captureEditor();

    // Обычное автосохранение Art не должно записывать черновик.
    ready = false;
    clearTimeout(saveTimer);
    saveTimer = null;

    if (animationState) {
      restoreEditor(animationState);
    } else {
      makeEmptyAnimationDraft();
    }

    newProject.disabled = true;
    saveProject.disabled = true;
    status.textContent =
      "Черновик остаётся при смене вкладок, но пока не сохраняется в файл.";
  }

  function leaveAnimation() {
    if (!artState) return;
    animationState = captureEditor();

    ready = false;
    clearTimeout(saveTimer);
    saveTimer = null;
    restoreEditor(artState);

    newProject.disabled = false;
    saveProject.disabled = false;
    artState = null;
    ready = true;
    status.textContent = "Редактор Art восстановлен.";
  }

  function forwardClick(tab) {
    internalClick = true;
    try {
      tab.click();
    } finally {
      internalClick = false;
    }
  }

  for (const tab of tabs) {
    tab.addEventListener("click", (event) => {
      if (internalClick) return;

      const toAnimation = tab === tabs[1];
      if ((!artState && !toAnimation) ||
          (artState && toAnimation)) return;

      event.preventDefault();
      event.stopImmediatePropagation();
      if (switching) return;

      switching = true;
      (async () => {
        const diagnostics = globalThis.apaDiagnostics;
        const diagnostic = diagnostics?.begin("tab", canvas.width,
          toAnimation ? "frames" : "art");
        const timings = diagnostic ? {} : null;
        const started = diagnostic ? performance.now() : 0;
        let outcome = "error";
        try {
          if (toAnimation) {
            await saveNow();
            if (timings) timings.write = performance.now() - started;
            const restoreStarted = diagnostic ? performance.now() : 0;
            enterAnimation();
            if (timings) timings.restore = performance.now() - restoreStarted;
          } else {
            leaveAnimation();
            if (timings) timings.restore = performance.now() - started;
          }
          const displayStarted = diagnostic ? performance.now() : 0;
          diagnostics?.traceTab?.(diagnostic, started,
            () => tab.classList.contains("active"));
          forwardClick(tab);
          if (timings) timings.display = performance.now() - displayStarted;
          outcome = "finish";
        } catch (error) {
          status.textContent =
            `Не удалось переключить редактор: ${error.message}`;
        } finally {
          switching = false;
          globalThis.apaInitialBlankAnimationCanvas = null;
          diagnostics?.report(diagnostic, timings);
          diagnostics?.finish(diagnostic, outcome);
          if (outcome === "finish") {
            diagnostics?.observeFrames?.(diagnostic, started,
              () => tab.classList.contains("active"));
          }
        }
      })();
    }, true);
  }
})();