(() => {
  "use strict";

  const TOTAL_INSIDE_PAGES = 240;
  const INSIDE_LEAVES = TOTAL_INSIDE_PAGES / 2; // 120 double-sided sheets
  const MAX_STEP = INSIDE_LEAVES + 2; // 0 = front cover, 1..121 = inside spreads, 122 = back cover
  const FLIP_DURATION_MS = 480;
  const STORAGE_KEY = "gamebook1_drawings_v1";
  const REFERENCE_PAGE_WIDTH = 410;

  const PEN_TOOLS = {
    pen: { label: "Ballpoint Pen", baseWidth: 2, alpha: 1, composite: "source-over" },
    fountain: { label: "Fountain Pen", baseWidth: 3.4, alpha: 0.96, composite: "source-over", variableWidth: true },
    marker: { label: "Marker", baseWidth: 7, alpha: 0.9, composite: "source-over" },
    highlighter: { label: "Highlighter", baseWidth: 18, alpha: 0.28, composite: "source-over" },
    eraser: { label: "Eraser", baseWidth: 18, alpha: 1, composite: "destination-out" },
  };

  const bookEl = document.getElementById("book");
  const leftBaseEl = document.getElementById("left-base");
  const rightBaseEl = document.getElementById("right-base");
  const leftStackEl = document.getElementById("left-stack");
  const rightStackEl = document.getElementById("right-stack");
  const spineCreaseEl = document.getElementById("spine-crease");
  const turningLayerEl = document.getElementById("turning-layer");

  const statusTextEl = document.getElementById("status-text");
  const prevBtn = document.getElementById("prev-btn");
  const nextBtn = document.getElementById("next-btn");
  const coverBtn = document.getElementById("cover-btn");
  const jumpForm = document.getElementById("jump-form");
  const pageInput = document.getElementById("page-input");

  const pensFolderBtn = document.getElementById("pens-folder-btn");
  const pensPanelEl = document.getElementById("pens-panel");
  const pensCloseBtn = document.getElementById("pens-close-btn");
  const folderActiveDotEl = document.getElementById("folder-active-dot");
  const penItemButtons = Array.from(document.querySelectorAll(".pen-item"));
  const colorSwatchButtons = Array.from(document.querySelectorAll(".color-swatch"));
  const colorsSectionEl = document.querySelector(".pens-colors-section");
  const penPointerBtn = document.getElementById("pen-pointer-btn");
  const penUndoBtn = document.getElementById("pen-undo-btn");
  const penClearBtn = document.getElementById("pen-clear-btn");

  let currentStep = 0;
  let committedLeftStep = 0;
  let committedRightStep = 0;
  let flipOrderCounter = 0;
  let activeFlips = [];
  let rafId = null;

  let activeTool = null;
  let lastPenTool = "pen";
  let activeColor = "#111827";
  let isPensPanelOpen = false;
  let drawingsByPage = loadDrawings();
  let undoStack = [];
  let activeStrokeSession = null;

  /**
   * Describes what sits on the left side of the book at a given step.
   */
  function getLeftPageSpec(step) {
    if (step <= 0) {
      return null;
    }
    if (step === 1) {
      return { kind: "inside-cover", side: "left" };
    }
    if (step <= INSIDE_LEAVES + 1) {
      const pageNumber = (step - 1) * 2;
      return { kind: "inside-page", pageNumber, side: "left" };
    }
    return { kind: "back-cover", side: "left" };
  }

  /**
   * Describes what sits on the right side of the book at a given step.
   */
  function getRightPageSpec(step) {
    if (step === 0) {
      return { kind: "front-cover", side: "right" };
    }
    if (step >= 1 && step <= INSIDE_LEAVES) {
      const pageNumber = step * 2 - 1;
      return { kind: "inside-page", pageNumber, side: "right" };
    }
    if (step === INSIDE_LEAVES + 1) {
      return { kind: "inside-cover", side: "right" };
    }
    return null;
  }

  function getPageKey(spec) {
    if (!spec) {
      return null;
    }
    if (spec.kind === "inside-page" && spec.pageNumber != null) {
      return `page-${spec.pageNumber}`;
    }
    if (spec.kind === "inside-cover") {
      return `inside-cover-${spec.side}`;
    }
    return null;
  }

  function getVisiblePageKeys() {
    return [getPageKey(getLeftPageSpec(currentStep)), getPageKey(getRightPageSpec(currentStep))].filter(
      Boolean
    );
  }

  function loadDrawings() {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) {
        return {};
      }
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch {
      return {};
    }
  }

  function saveDrawings() {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(drawingsByPage));
    } catch {
      // Ignore storage quota or private-mode errors
    }
  }

  function roundCoord(value) {
    return Math.round(value * 10000) / 10000;
  }

  function drawStroke(ctx, stroke, width, height) {
    const cfg = PEN_TOOLS[stroke.tool] || PEN_TOOLS.pen;
    const pts = stroke.points;
    if (!pts || pts.length === 0) {
      return;
    }

    const scale = width / REFERENCE_PAGE_WIDTH;
    const baseLineWidth = Math.max(0.8, cfg.baseWidth * scale);

    ctx.save();
    ctx.globalCompositeOperation = cfg.composite;
    ctx.globalAlpha = cfg.alpha;
    ctx.strokeStyle = stroke.color || "#111827";
    ctx.fillStyle = stroke.color || "#111827";
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    if (pts.length === 1) {
      ctx.beginPath();
      ctx.arc(pts[0][0] * width, pts[0][1] * height, baseLineWidth / 2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      return;
    }

    if (cfg.variableWidth) {
      for (let i = 1; i < pts.length; i += 1) {
        const p0 = pts[i - 1];
        const p1 = pts[i];
        const dx = p1[0] - p0[0];
        const dy = p1[1] - p0[1];
        const dist = Math.hypot(dx, dy);
        const factor = Math.max(0.55, Math.min(1.45, 1.25 - dist * 16));
        ctx.lineWidth = Math.max(0.8, baseLineWidth * factor);
        ctx.beginPath();
        ctx.moveTo(p0[0] * width, p0[1] * height);
        ctx.lineTo(p1[0] * width, p1[1] * height);
        ctx.stroke();
      }
      ctx.restore();
      return;
    }

    ctx.lineWidth = baseLineWidth;
    ctx.beginPath();
    ctx.moveTo(pts[0][0] * width, pts[0][1] * height);
    for (let i = 1; i < pts.length - 1; i += 1) {
      const xc = ((pts[i][0] + pts[i + 1][0]) / 2) * width;
      const yc = ((pts[i][1] + pts[i + 1][1]) / 2) * height;
      ctx.quadraticCurveTo(pts[i][0] * width, pts[i][1] * height, xc, yc);
    }
    const last = pts[pts.length - 1];
    ctx.lineTo(last[0] * width, last[1] * height);
    ctx.stroke();
    ctx.restore();
  }

  function renderCanvas(canvas, previewStroke) {
    const width = canvas.offsetWidth;
    const height = canvas.offsetHeight;
    if (width <= 0 || height <= 0) {
      return;
    }

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetW = Math.round(width * dpr);
    const targetH = Math.round(height * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    const ctx = canvas.getContext("2d");
    if (!ctx) {
      return;
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const pageKey = canvas.dataset.pageKey;
    const strokes = pageKey && drawingsByPage[pageKey] ? drawingsByPage[pageKey] : [];
    for (const stroke of strokes) {
      drawStroke(ctx, stroke, width, height);
    }
    if (previewStroke) {
      drawStroke(ctx, previewStroke, width, height);
    }
  }

  function syncCanvasesIn(containerEl) {
    const canvases = containerEl.querySelectorAll(".page-canvas");
    for (const canvas of canvases) {
      renderCanvas(canvas, null);
    }
  }

  function syncVisibleCanvases() {
    syncCanvasesIn(leftBaseEl);
    syncCanvasesIn(rightBaseEl);
    syncCanvasesIn(turningLayerEl);
  }

  function getNormalizedPoint(canvas, clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      return null;
    }
    const nx = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const ny = Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));
    return [roundCoord(nx), roundCoord(ny)];
  }

  function attachCanvasDrawingHandlers(canvas) {
    canvas.addEventListener("click", (event) => {
      if (activeTool) {
        event.stopPropagation();
      }
    });

    canvas.addEventListener("pointerdown", (event) => {
      if (!activeTool) {
        return;
      }
      if (event.pointerType === "mouse" && event.button !== 0) {
        return;
      }
      const pageKey = canvas.dataset.pageKey;
      if (!pageKey) {
        return;
      }
      const pt = getNormalizedPoint(canvas, event.clientX, event.clientY);
      if (!pt) {
        return;
      }

      event.preventDefault();
      event.stopPropagation();
      try {
        canvas.setPointerCapture(event.pointerId);
      } catch {
        // Ignore if pointer capture is unsupported
      }

      activeStrokeSession = {
        pointerId: event.pointerId,
        canvas,
        pageKey,
        stroke: {
          tool: activeTool,
          color: activeColor,
          points: [pt],
        },
      };
      renderCanvas(canvas, activeStrokeSession.stroke);
    });

    canvas.addEventListener("pointermove", (event) => {
      if (!activeStrokeSession || activeStrokeSession.pointerId !== event.pointerId) {
        return;
      }
      if (activeStrokeSession.canvas !== canvas) {
        return;
      }
      const pt = getNormalizedPoint(canvas, event.clientX, event.clientY);
      if (!pt) {
        return;
      }

      const pts = activeStrokeSession.stroke.points;
      const prev = pts[pts.length - 1];
      if (Math.hypot(pt[0] - prev[0], pt[1] - prev[1]) < 0.0025) {
        return;
      }
      pts.push(pt);
      renderCanvas(canvas, activeStrokeSession.stroke);
    });

    function finishStroke(event) {
      if (!activeStrokeSession || activeStrokeSession.pointerId !== event.pointerId) {
        return;
      }
      if (activeStrokeSession.canvas !== canvas) {
        return;
      }

      const { pageKey, stroke } = activeStrokeSession;
      activeStrokeSession = null;

      if (!drawingsByPage[pageKey]) {
        drawingsByPage[pageKey] = [];
      }
      drawingsByPage[pageKey].push(stroke);
      undoStack.push({ type: "stroke", pageKey });
      saveDrawings();
      renderCanvas(canvas, null);
      updatePensUI();
    }

    canvas.addEventListener("pointerup", finishStroke);
    canvas.addEventListener("pointercancel", finishStroke);
  }

  /**
   * Creates a pure white, unruled page DOM node for the given page spec.
   */
  function createPageSurface(spec, interactive = false) {
    const surface = document.createElement("div");
    surface.className = "page-surface";

    if (!spec) {
      return surface;
    }

    if (spec.kind === "front-cover") {
      surface.classList.add("cover-page");
      const title = document.createElement("h1");
      title.className = "cover-title";
      title.textContent = "COVERPAGE-GAMEBOOK-1";
      surface.appendChild(title);
      return surface;
    }

    if (spec.kind === "inside-page" || spec.kind === "inside-cover") {
      surface.classList.add(spec.side === "left" ? "is-left-gutter" : "is-right-gutter");
      if (spec.pageNumber != null) {
        surface.dataset.page = String(spec.pageNumber);
        const numEl = document.createElement("span");
        numEl.className = `page-number ${spec.side === "left" ? "is-left-num" : "is-right-num"}`;
        numEl.textContent = String(spec.pageNumber);
        surface.appendChild(numEl);
      }
      const pageKey = getPageKey(spec);
      if (pageKey) {
        const canvas = document.createElement("canvas");
        canvas.className = "page-canvas";
        canvas.dataset.pageKey = pageKey;
        if (interactive) {
          attachCanvasDrawingHandlers(canvas);
        }
        surface.appendChild(canvas);
      }
      return surface;
    }

    // Back cover: pure white and unruled
    return surface;
  }

  function renderSlot(slotEl, spec) {
    slotEl.replaceChildren();
    if (!spec) {
      slotEl.classList.add("is-hidden");
      return;
    }
    slotEl.classList.remove("is-hidden");
    slotEl.appendChild(createPageSurface(spec, true));
    syncCanvasesIn(slotEl);
  }

  function updateBookPositionAndStacks(step) {
    bookEl.classList.remove("is-closed-front", "is-open", "is-closed-back");
    if (step === 0) {
      bookEl.classList.add("is-closed-front");
      spineCreaseEl.classList.add("is-hidden");
    } else if (step === MAX_STEP) {
      bookEl.classList.add("is-closed-back");
      spineCreaseEl.classList.add("is-hidden");
    } else {
      bookEl.classList.add("is-open");
      spineCreaseEl.classList.remove("is-hidden");
    }

    const totalSheets = INSIDE_LEAVES + 1; // 120 inside leaves + 1 cover
    const leftThickness = step === 0 ? 0 : Math.max(2, Math.round((step / totalSheets) * 10));
    const rightThickness =
      step === MAX_STEP ? 0 : Math.max(2, Math.round(((totalSheets - step) / totalSheets) * 10));

    bookEl.style.setProperty("--left-stack-px", `${leftThickness}px`);
    bookEl.style.setProperty("--right-stack-px", `${rightThickness}px`);

    leftStackEl.style.opacity = leftThickness === 0 ? "0" : "1";
    rightStackEl.style.opacity = rightThickness === 0 ? "0" : "1";
  }

  function formatStatus(step) {
    if (step === 0) {
      return "Cover";
    }
    if (step === 1) {
      return `Inside: Page 1 of ${TOTAL_INSIDE_PAGES}`;
    }
    if (step >= 2 && step <= INSIDE_LEAVES) {
      const leftNum = (step - 1) * 2;
      const rightNum = leftNum + 1;
      return `Inside: Pages ${leftNum}–${rightNum} of ${TOTAL_INSIDE_PAGES}`;
    }
    if (step === INSIDE_LEAVES + 1) {
      return `Inside: Page ${TOTAL_INSIDE_PAGES} of ${TOTAL_INSIDE_PAGES}`;
    }
    return "Back Cover";
  }

  function updatePensUI() {
    pensFolderBtn.classList.toggle("is-open", isPensPanelOpen);
    pensFolderBtn.setAttribute("aria-expanded", String(isPensPanelOpen));
    pensPanelEl.classList.toggle("is-hidden", !isPensPanelOpen);

    bookEl.classList.toggle("is-drawing-mode", activeTool !== null);
    bookEl.classList.toggle("is-eraser-mode", activeTool === "eraser");

    if (activeTool === null) {
      folderActiveDotEl.classList.add("is-hidden");
    } else {
      folderActiveDotEl.classList.remove("is-hidden");
      folderActiveDotEl.style.backgroundColor = activeTool === "eraser" ? "#6b7280" : activeColor;
    }

    for (const btn of penItemButtons) {
      const selected = btn.dataset.tool === activeTool;
      btn.classList.toggle("is-selected", selected);
      btn.setAttribute("aria-checked", String(selected));
    }

    for (const swatch of colorSwatchButtons) {
      swatch.classList.toggle("is-selected", swatch.dataset.color === activeColor);
    }

    colorsSectionEl.classList.toggle("is-disabled", activeTool === "eraser");
    penPointerBtn.disabled = activeTool === null;

    const visibleKeys = getVisiblePageKeys();
    const hasUndo = undoStack.some((entry) => visibleKeys.includes(entry.pageKey));
    const hasStrokes = visibleKeys.some(
      (key) => Array.isArray(drawingsByPage[key]) && drawingsByPage[key].length > 0
    );
    penUndoBtn.disabled = !hasUndo;
    penClearBtn.disabled = !hasStrokes;
  }

  function setPensPanelOpen(open) {
    isPensPanelOpen = open;
    updatePensUI();
  }

  function selectPenTool(tool) {
    activeTool = tool;
    if (tool && tool !== "eraser") {
      lastPenTool = tool;
    }
    updatePensUI();
    updateControls();
  }

  function undoVisiblePage() {
    const visibleKeys = getVisiblePageKeys();
    for (let i = undoStack.length - 1; i >= 0; i -= 1) {
      const entry = undoStack[i];
      if (!visibleKeys.includes(entry.pageKey)) {
        continue;
      }
      undoStack.splice(i, 1);
      if (entry.type === "stroke") {
        const list = drawingsByPage[entry.pageKey];
        if (list && list.length > 0) {
          list.pop();
          if (list.length === 0) {
            delete drawingsByPage[entry.pageKey];
          }
        }
      } else if (entry.type === "clear") {
        if (entry.previousStrokes && entry.previousStrokes.length > 0) {
          drawingsByPage[entry.pageKey] = entry.previousStrokes;
        }
      }
      saveDrawings();
      syncVisibleCanvases();
      updatePensUI();
      return;
    }
  }

  function clearVisiblePages() {
    const visibleKeys = getVisiblePageKeys();
    let changed = false;
    for (const key of visibleKeys) {
      const existing = drawingsByPage[key];
      if (existing && existing.length > 0) {
        undoStack.push({ type: "clear", pageKey: key, previousStrokes: existing.slice() });
        delete drawingsByPage[key];
        changed = true;
      }
    }
    if (changed) {
      saveDrawings();
      syncVisibleCanvases();
      updatePensUI();
    }
  }

  function updateControls() {
    statusTextEl.textContent = formatStatus(currentStep);
    prevBtn.disabled = currentStep <= 0;
    nextBtn.disabled = currentStep >= MAX_STEP;
    coverBtn.disabled = currentStep <= 0;

    if (currentStep === MAX_STEP) {
      bookEl.setAttribute("aria-label", "Back cover of empty 240-page book.");
    } else if (currentStep === 0) {
      bookEl.setAttribute(
        "aria-label",
        "Cover page COVERPAGE-GAMEBOOK-1. Left click to open to the first page."
      );
    } else if (activeTool) {
      const toolLabel = PEN_TOOLS[activeTool]?.label || "Pen";
      bookEl.setAttribute(
        "aria-label",
        `${formatStatus(currentStep)}. ${toolLabel} active for drawing on pages.`
      );
    } else {
      bookEl.setAttribute(
        "aria-label",
        `${formatStatus(currentStep)}. Left click to turn to the next page.`
      );
    }

    updatePensUI();
  }

  function easeInOutCubic(t) {
    return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  }

  function buildTurningSheet(frontSpec, backSpec) {
    const sheet = document.createElement("div");
    sheet.className = "turning-sheet";

    const frontFace = document.createElement("div");
    frontFace.className = "sheet-face sheet-front";
    frontFace.appendChild(createPageSurface(frontSpec));
    const frontShade = document.createElement("div");
    frontShade.className = "sheet-shade";
    frontFace.appendChild(frontShade);

    const backFace = document.createElement("div");
    backFace.className = "sheet-face sheet-back";
    backFace.appendChild(createPageSurface(backSpec));
    const backShade = document.createElement("div");
    backShade.className = "sheet-shade";
    backFace.appendChild(backShade);

    sheet.appendChild(frontFace);
    sheet.appendChild(backFace);

    return { sheet, frontShade, backShade };
  }

  function finishAllFlipsImmediately() {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    for (const flip of activeFlips) {
      flip.el.remove();
    }
    activeFlips = [];
    committedLeftStep = currentStep;
    committedRightStep = currentStep;
    renderSlot(leftBaseEl, getLeftPageSpec(currentStep));
    renderSlot(rightBaseEl, getRightPageSpec(currentStep));
  }

  function stepAnimationLoop(now) {
    const remaining = [];

    for (const flip of activeFlips) {
      const raw = Math.min(1, (now - flip.startTime) / flip.duration);
      const eased = easeInOutCubic(raw);

      if (flip.direction === "forward") {
        const angle = -180 * eased;
        flip.el.style.transform = `rotateY(${angle}deg)`;
        flip.el.style.zIndex = String(eased < 0.5 ? 1000 - flip.order : 1000 + flip.order);

        const shadeOpacity = Math.sin(eased * Math.PI);
        flip.frontShade.style.opacity = String(shadeOpacity * 0.85);
        flip.backShade.style.opacity = String(shadeOpacity * 0.85);

        if (raw >= 1) {
          flip.el.remove();
          if (flip.targetStep > committedLeftStep) {
            committedLeftStep = flip.targetStep;
            renderSlot(leftBaseEl, getLeftPageSpec(committedLeftStep));
          }
        } else {
          remaining.push(flip);
        }
      } else {
        const angle = -180 + 180 * eased;
        flip.el.style.transform = `rotateY(${angle}deg)`;
        flip.el.style.zIndex = String(eased < 0.5 ? 1000 + flip.order : 1000 - flip.order);

        const shadeOpacity = Math.sin(eased * Math.PI);
        flip.frontShade.style.opacity = String(shadeOpacity * 0.85);
        flip.backShade.style.opacity = String(shadeOpacity * 0.85);

        const hasNewerUnfinished = activeFlips.some(
          (other) =>
            other.direction === "backward" &&
            other.order > flip.order &&
            now - other.startTime < other.duration
        );

        if (raw >= 1 && !hasNewerUnfinished) {
          flip.el.remove();
          if (flip.targetStep < committedRightStep) {
            committedRightStep = flip.targetStep;
            renderSlot(rightBaseEl, getRightPageSpec(committedRightStep));
          }
        } else {
          remaining.push(flip);
        }
      }
    }

    activeFlips = remaining;
    if (activeFlips.length > 0) {
      rafId = requestAnimationFrame(stepAnimationLoop);
    } else {
      rafId = null;
    }
  }

  function ensureLoopRunning() {
    if (rafId === null) {
      rafId = requestAnimationFrame(stepAnimationLoop);
    }
  }

  function turnNextPage() {
    if (currentStep >= MAX_STEP) {
      return;
    }

    // Ensure no conflicting backward animations are running
    if (activeFlips.some((f) => f.direction === "backward")) {
      finishAllFlipsImmediately();
    }

    const fromStep = currentStep;
    const toStep = fromStep + 1;
    currentStep = toStep;
    committedRightStep = toStep;

    const frontSpec = getRightPageSpec(fromStep);
    const backSpec = getLeftPageSpec(toStep);
    const { sheet, frontShade, backShade } = buildTurningSheet(frontSpec, backSpec);

    const order = ++flipOrderCounter;
    sheet.style.zIndex = String(1000 - order);
    sheet.style.transform = "rotateY(0deg)";
    turningLayerEl.appendChild(sheet);
    syncCanvasesIn(sheet);

    // Immediately reveal the underlying right page for toStep
    renderSlot(rightBaseEl, getRightPageSpec(toStep));
    updateBookPositionAndStacks(toStep);
    updateControls();

    activeFlips.push({
      direction: "forward",
      order,
      targetStep: toStep,
      startTime: performance.now(),
      duration: FLIP_DURATION_MS,
      el: sheet,
      frontShade,
      backShade,
    });
    ensureLoopRunning();
  }

  function turnPrevPage() {
    if (currentStep <= 0) {
      return;
    }

    // Ensure no conflicting forward animations are running
    if (activeFlips.some((f) => f.direction === "forward")) {
      finishAllFlipsImmediately();
    }

    const fromStep = currentStep;
    const toStep = fromStep - 1;
    currentStep = toStep;
    committedLeftStep = toStep;

    const frontSpec = getRightPageSpec(toStep);
    const backSpec = getLeftPageSpec(fromStep);
    const { sheet, frontShade, backShade } = buildTurningSheet(frontSpec, backSpec);

    const order = ++flipOrderCounter;
    sheet.style.zIndex = String(1000 + order);
    sheet.style.transform = "rotateY(-180deg)";
    turningLayerEl.appendChild(sheet);
    syncCanvasesIn(sheet);

    // Immediately reveal the underlying left page for toStep
    renderSlot(leftBaseEl, getLeftPageSpec(toStep));
    updateBookPositionAndStacks(toStep);
    updateControls();

    activeFlips.push({
      direction: "backward",
      order,
      targetStep: toStep,
      startTime: performance.now(),
      duration: FLIP_DURATION_MS,
      el: sheet,
      frontShade,
      backShade,
    });
    ensureLoopRunning();
  }

  function jumpToStep(targetStep) {
    const clamped = Math.max(0, Math.min(MAX_STEP, targetStep));
    finishAllFlipsImmediately();
    currentStep = clamped;
    committedLeftStep = clamped;
    committedRightStep = clamped;
    renderSlot(leftBaseEl, getLeftPageSpec(clamped));
    renderSlot(rightBaseEl, getRightPageSpec(clamped));
    updateBookPositionAndStacks(clamped);
    updateControls();
  }

  // Left-clicking the book turns to the next page unless drawing on an inside page
  bookEl.addEventListener("click", (event) => {
    if (event.button !== 0) {
      return;
    }
    if (activeTool && event.target instanceof Element && event.target.closest(".page-canvas")) {
      return;
    }
    turnNextPage();
  });

  // Keyboard support: ArrowRight turns forward, ArrowLeft turns backward
  document.addEventListener("keydown", (event) => {
    const activeTag = document.activeElement ? document.activeElement.tagName : "";
    if (activeTag === "INPUT" || activeTag === "TEXTAREA") {
      return;
    }
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "z") {
      event.preventDefault();
      undoVisiblePage();
      return;
    }
    if (event.key === "Escape") {
      if (isPensPanelOpen) {
        setPensPanelOpen(false);
      } else if (activeTool !== null) {
        selectPenTool(null);
      }
      return;
    }
    if (event.key === "ArrowRight") {
      event.preventDefault();
      turnNextPage();
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      turnPrevPage();
    } else if (
      (event.key === " " || event.key === "Enter") &&
      (event.target === bookEl || event.target === document.body)
    ) {
      event.preventDefault();
      turnNextPage();
    }
  });

  pensFolderBtn.addEventListener("click", () => {
    setPensPanelOpen(!isPensPanelOpen);
  });

  pensCloseBtn.addEventListener("click", () => {
    setPensPanelOpen(false);
  });

  for (const btn of penItemButtons) {
    btn.addEventListener("click", () => {
      const tool = btn.dataset.tool || null;
      selectPenTool(activeTool === tool ? null : tool);
    });
  }

  for (const swatch of colorSwatchButtons) {
    swatch.addEventListener("click", () => {
      activeColor = swatch.dataset.color || "#111827";
      if (activeTool === null || activeTool === "eraser") {
        selectPenTool(lastPenTool);
      } else {
        updatePensUI();
      }
    });
  }

  penPointerBtn.addEventListener("click", () => {
    selectPenTool(null);
  });

  penUndoBtn.addEventListener("click", () => {
    undoVisiblePage();
  });

  penClearBtn.addEventListener("click", () => {
    clearVisiblePages();
  });

  window.addEventListener("resize", () => {
    syncVisibleCanvases();
  });

  prevBtn.addEventListener("click", () => {
    turnPrevPage();
  });

  nextBtn.addEventListener("click", () => {
    turnNextPage();
  });

  coverBtn.addEventListener("click", () => {
    jumpToStep(0);
  });

  jumpForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const raw = Number.parseInt(pageInput.value, 10);
    if (Number.isNaN(raw)) {
      return;
    }
    const pageNum = Math.max(1, Math.min(TOTAL_INSIDE_PAGES, raw));
    pageInput.value = String(pageNum);
    const targetStep = Math.floor(pageNum / 2) + 1;
    jumpToStep(targetStep);
  });

  // Initial render: starts on the Cover Page
  jumpToStep(0);
})();
