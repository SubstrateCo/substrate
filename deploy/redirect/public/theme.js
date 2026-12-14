(() => {
  const root = document.documentElement;
  const system = window.matchMedia("(prefers-color-scheme: dark)");
  const key = "substrate-landing-theme";
  const themeColor = document.querySelector('meta[name="theme-color"]');
  const initialColor = themeColor.content;
  let button;
  function readPreference() {
    try {
      const stored = localStorage.getItem(key);
      if (stored === "light" || stored === "dark") return stored;
    } catch {
      // Use the system preference if the browser blocks storage.
    }
  }
  let preference = readPreference();

  function apply() {
    const mode = preference ?? (system.matches ? "dark" : "light");
    const dark = mode === "dark";
    root.dataset.theme = mode;
    themeColor.content = dark ? "#101213" : initialColor;
    if (!button) return;
    button.setAttribute("aria-pressed", String(dark));
    button.title = dark ? "Switch to light mode" : "Switch to dark mode";
    button.querySelector("use").setAttribute("href", `/media/landing.svg#${dark ? "moon" : "sun"}`);

    // Keep inline captures, direct links, and the open viewer on the same theme.
    for (const element of document.querySelectorAll(".product-shot use[href], a[data-zoom]")) {
      const href = element.getAttribute("href");
      const themed = `${href.replace(/-(light|dark)$/, "")}-${mode}`;
      if (href !== themed) element.setAttribute("href", themed);
    }
  }

  apply();
  system.addEventListener("change", () => {
    if (!preference) apply();
  });
  window.addEventListener("storage", (event) => {
    if (event.key !== key && event.key !== null) return;
    preference = readPreference();
    apply();
  });
  document.addEventListener("DOMContentLoaded", () => {
    button = document.querySelector(".theme-control");
    apply();
    button.hidden = false;
    button.addEventListener("click", () => {
      preference = root.dataset.theme === "dark" ? "light" : "dark";
      try {
        localStorage.setItem(key, preference);
      } catch {
        // An explicit choice still applies in this tab.
      }
      apply();
    });
    enableScreenshotTour();
    enableFeatureTabs();
    enableThreadLoop();
    enableImageViewer();
  });

  function isModifiedClick(event) {
    return ["Alt", "Control", "Meta", "Shift"].some((key) => event.getModifierState(key));
  }

  // Activating a control gives ten quiet seconds before a new slide. Scrolling doesn't.
  // Time spent offscreen, reading a focused panel, or viewing a screenshot doesn't count.
  function rotateAfterIdle(region, duration, advance, paint) {
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    const dialog = document.querySelector(".lightbox");
    let elapsed = 0;
    let started = null;
    let timer;
    let frame;
    let visible = false;
    let reading = false;

    function tick(now) {
      paint(Math.min(1, Math.max(0, (elapsed + now - started) / duration)));
      frame = requestAnimationFrame(tick);
    }
    function sync() {
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      const now = performance.now();
      if (started !== null) elapsed += now - started;
      started = null;
      const paused = reduced.matches || document.hidden || dialog.open;
      if (!visible || reading || paused) return;

      started = now;
      if (elapsed < 0) {
        timer = setTimeout(sync, -elapsed);
        return;
      }
      if (paint) frame = requestAnimationFrame(tick);
      timer = setTimeout(() => {
        advance();
        restart();
      }, duration - elapsed);
    }
    function restart(delay = 0) {
      elapsed = -delay;
      started = null;
      paint?.(0);
      sync();
    }
    const idle = () => restart(10000);
    region.addEventListener("click", ({ target }) => {
      if (target.closest("a, button")) idle();
    });
    region.addEventListener("focusin", ({ target }) => {
      if (!target.matches(":focus-visible")) return;
      reading = Boolean(target.closest(".screen-panel, [role=tabpanel]"));
      idle();
    });
    region.addEventListener("focusout", () => {
      reading = false;
      sync();
    });
    reduced.addEventListener("change", () => restart());
    document.addEventListener("visibilitychange", sync);
    new MutationObserver(sync).observe(dialog, { attributes: true, attributeFilter: ["open"] });
    new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      sync();
    }).observe(region);
    return idle;
  }

  function enableScreenshotTour() {
    const tour = document.getElementById("desk");
    if (!tour) return;
    const screens = [...tour.querySelectorAll(".screen-panel")];
    const agents = [...tour.querySelectorAll(".workflow")];
    const links = [...tour.querySelectorAll(".agent-link")];
    const headings = agents.map((agent) => agent.querySelector(".detail-heading"));
    const controls = tour.querySelector(".tour-controls");
    let index = 0;
    let activeDot;

    // Without scripting the same headings stay with their articles and every image is visible.
    tour.querySelector(".current-agent-heading").append(...headings);
    tour.append(tour.querySelector(".roster-band"));
    for (const link of links) {
      const row = document.createElement("div");
      row.className = "screen-dots";
      link.after(row);
      link.addEventListener("click", selectLink);
      const name = link.innerText;
      const agent = document.getElementById(link.hash.slice(1));
      for (const screen of agent.querySelectorAll(".screen-panel")) {
        const title = screen.querySelector("h3").innerText;
        const dot = document.createElement("a");
        dot.className = "screen-dot";
        dot.href = `#${screen.id}`;
        dot.title = `${name}: ${title}`;
        dot.setAttribute("aria-label", dot.title);
        dot.setAttribute("aria-controls", screen.id);
        dot.addEventListener("click", selectLink);
        row.append(dot);
        screen.setAttribute("role", "group");
        screen.setAttribute("aria-label", title);
      }
    }

    function linkedScreen(hash) {
      const target = document.getElementById(hash.slice(1));
      if (screens.includes(target)) return target;
      if (agents.includes(target)) return target.querySelector(".screen-panel");
    }

    function show(screen) {
      index = screens.indexOf(screen);
      const owner = screen.closest(".workflow");
      agents.forEach((agent, position) => {
        agent.inert = agent !== owner;
        headings[position].inert = agent.inert;
      });
      for (const item of screens) item.inert = item !== screen;
      for (const link of links) {
        const selected = link.hash === `#${owner.id}`;
        if (selected) link.setAttribute("aria-current", "true");
        else link.removeAttribute("aria-current");
      }
      activeDot?.removeAttribute("aria-current");
      activeDot?.style.removeProperty("--dot-sweep");
      activeDot = tour.querySelector(`.screen-dot[aria-controls="${screen.id}"]`);
      activeDot.setAttribute("aria-current", "step");
    }
    function step(direction) {
      show(screens[(index + direction + screens.length) % screens.length]);
    }
    function selectLink(event) {
      if (isModifiedClick(event)) return;
      event.preventDefault();
      const { hash } = event.currentTarget;
      show(linkedScreen(hash));
      history.replaceState(null, "", hash);
    }

    const initial = linkedScreen(location.hash);
    show(initial ?? screens[0]);
    const idle = rotateAfterIdle(
      tour,
      6000,
      () => step(1),
      (progress) => {
        activeDot.style.setProperty("--dot-sweep", `${progress}turn`);
      },
    );
    for (const [selector, direction] of [
      ["[data-tour-prev]", -1],
      ["[data-tour-next]", 1],
    ]) {
      controls.querySelector(selector).addEventListener("click", () => {
        step(direction);
        history.replaceState(null, "", `#${screens[index].id}`);
      });
    }
    controls.hidden = false;

    function scrollToTour() {
      idle();
      tour.scrollIntoView({ block: "start" });
    }
    window.addEventListener("hashchange", () => {
      const screen = linkedScreen(location.hash);
      if (!screen) return;
      show(screen);
      scrollToTour();
    });
    if (initial) scrollToTour();
  }

  function enableFeatureTabs() {
    const reel = document.querySelector(".feature-reel");
    if (!reel) return;
    const chooser = reel.querySelector("nav");
    const tabs = [...chooser.querySelectorAll("a")];
    const panels = tabs.map((tab) => document.getElementById(tab.hash.slice(1)));
    let current = 0;
    function select(index) {
      current = index;
      tabs.forEach((tab, i) => {
        const selected = i === index;
        tab.setAttribute("aria-selected", String(selected));
        tab.tabIndex = selected ? 0 : -1;
        panels[i].hidden = !selected;
      });
    }
    function visit(index) {
      select(index);
      history.replaceState(null, "", tabs[index].hash);
    }
    chooser.setAttribute("role", "tablist");
    chooser.setAttribute("aria-orientation", "vertical");
    tabs.forEach((tab, i) => {
      const panel = panels[i];
      tab.id = `${panel.id}-tab`;
      tab.setAttribute("role", "tab");
      tab.setAttribute("aria-controls", panel.id);
      panel.setAttribute("role", "tabpanel");
      panel.setAttribute("aria-labelledby", tab.id);
      panel.tabIndex = 0;
      tab.addEventListener("click", (event) => {
        if (isModifiedClick(event)) return;
        event.preventDefault();
        visit(i);
      });
    });
    chooser.addEventListener("keydown", (event) => {
      const next = {
        ArrowDown: current + 1,
        ArrowRight: current + 1,
        ArrowUp: current - 1,
        ArrowLeft: current - 1,
        Home: 0,
        End: tabs.length - 1,
      }[event.key];
      if (next === undefined) return;
      event.preventDefault();
      visit((next + tabs.length) % tabs.length);
      idle();
      tabs[current].focus();
    });

    select(0);
    const idle = rotateAfterIdle(reel, 7000, () => select((current + 1) % tabs.length));
    function openBookmark() {
      const index = tabs.findIndex((tab) => tab.hash === location.hash);
      if (index < 0) return;
      select(index);
      idle();
      panels[index].scrollIntoView({ block: "nearest" });
    }
    window.addEventListener("hashchange", openBookmark);
    openBookmark();
  }

  function enableThreadLoop() {
    const exchange = document.getElementById("thread-exchange");
    if (!exchange) return;
    const dialog = document.querySelector(".lightbox");
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    const phases = [
      { name: "request", duration: 2100 },
      { name: "reply", duration: 1700 },
      { name: "result", duration: 6000 },
    ];
    let visible = false;
    let timer;
    function show(index) {
      const { name, duration } = phases[index];
      exchange.dataset.phase = name;
      timer = setTimeout(() => show((index + 1) % phases.length), duration);
    }
    function sync() {
      const canAnimate = visible && !document.hidden && !reduced.matches;
      if (!canAnimate || dialog.open || exchange.contains(document.activeElement)) {
        clearTimeout(timer);
        delete exchange.dataset.phase;
      } else if (!exchange.dataset.phase) {
        show(0);
      }
    }
    new IntersectionObserver(
      ([entry]) => {
        visible = entry.intersectionRatio >= 0.15;
        sync();
      },
      { threshold: 0.15 },
    ).observe(exchange);
    reduced.addEventListener("change", sync);
    document.addEventListener("visibilitychange", sync);
    exchange.addEventListener("focusin", sync);
    exchange.addEventListener("focusout", ({ relatedTarget }) => {
      if (!exchange.contains(relatedTarget)) queueMicrotask(sync);
    });
    new MutationObserver(sync).observe(dialog, { attributes: true, attributeFilter: ["open"] });
  }

  function enableImageViewer() {
    const dialog = document.querySelector(".lightbox");
    if (!dialog || !("showModal" in dialog)) return;
    const image = dialog.querySelector(".product-shot");
    const use = image.querySelector("use");
    for (const link of document.querySelectorAll("a[data-zoom]")) {
      link.addEventListener("click", (event) => {
        if (isModifiedClick(event)) return;
        event.preventDefault();
        const [width, height] = (link.dataset.fullSize ?? "1184 780").split(" ");
        image.setAttribute("width", width);
        image.setAttribute("height", height);
        image.setAttribute("viewBox", `0 0 ${width} ${height}`);
        image.setAttribute("aria-label", link.dataset.zoom);
        const source = new URL(link.href);
        source.hash = `shot-${source.hash.slice(1)}`;
        use.setAttribute("href", source.href);
        dialog.setAttribute("aria-label", link.dataset.zoom);
        // Give the native dialog a focus target to restore, including on pointer clicks.
        link.focus({ preventScroll: true });
        dialog.showModal();
      });
    }
    dialog.querySelector("button").addEventListener("click", () => dialog.close());
    dialog.addEventListener("click", (event) => {
      if (event.target === dialog) dialog.close();
    });
  }
})();
