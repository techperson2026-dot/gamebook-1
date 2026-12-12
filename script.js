(() => {
  "use strict";

  const TOTAL_INSIDE_PAGES = 240;
  const INSIDE_LEAVES = TOTAL_INSIDE_PAGES / 2; // 120 double-sided sheets
  const MAX_STEP = INSIDE_LEAVES + 2; // 0 = front cover, 1..121 = inside spreads, 122 = back cover
  const FLIP_DURATION_MS = 480;

  const bookEl = document.getElementById("book");
  const leftBaseEl = document.getElementById("left-base");
  const rightBaseEl = document.getElementById("right-base");
  const leftStackEl = document.getElementById("left-stack");
  const rightStackEl = document.getElementById("right-stack");
  const spineCreaseEl = document.getElementById("spine-crease");
  const turningLayerEl = document.getElementById("turning-layer");

  const statusTextEl = document.getElementById("status-text");
  const prevBtn = document.getElementById("prev-btn");
  const coverBtn = document.getElementById("cover-btn");
  const jumpForm = document.getElementById("jump-form");
  const pageInput = document.getElementById("page-input");

  let currentStep = 0;
  let committedLeftStep = 0;
  let committedRightStep = 0;
  let flipOrderCounter = 0;
  let activeFlips = [];
  let rafId = null;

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

  /**
   * Creates a pure white, unruled page DOM node for the given page spec.
   */
  function createPageSurface(spec) {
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
    slotEl.appendChild(createPageSurface(spec));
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

  function updateControls() {
    statusTextEl.textContent = formatStatus(currentStep);
    prevBtn.disabled = currentStep <= 0;
    coverBtn.disabled = currentStep <= 0;

    if (currentStep === MAX_STEP) {
      bookEl.setAttribute("aria-label", "Back cover of empty 240-page book.");
    } else if (currentStep === 0) {
      bookEl.setAttribute(
        "aria-label",
        "Cover page COVERPAGE-GAMEBOOK-1. Left click to open to the first page."
      );
    } else {
      bookEl.setAttribute(
        "aria-label",
        `${formatStatus(currentStep)}. Left click to turn to the next page.`
      );
    }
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

  // Left-clicking the book always turns to the next page
  bookEl.addEventListener("click", (event) => {
    if (event.button !== 0) {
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

  prevBtn.addEventListener("click", () => {
    turnPrevPage();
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
