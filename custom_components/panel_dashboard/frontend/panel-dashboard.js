/*
 * Panel — turns one dashboard into a wall-tablet view.
 *
 * Loaded on every Home Assistant page, but only acts on the Panel dashboard:
 *  - hides the sidebar and the top bar
 *  - swipe left/right moves to the next/previous view
 *  - swipe right on the first view shows the sidebar (swipe left hides it again)
 *  - after N seconds without a touch: back to the first view, sidebar hidden
 * Add ?nopanel to the URL to see the dashboard normally (e.g. to edit it).
 */
(() => {
  if (window.__panelDashboardLoaded) return;
  window.__panelDashboardLoaded = true;

  const SWIPE_MIN_PX = 60;
  const SWIPE_RATIO = 1.5; // horizontal distance must beat vertical by this much
  const SWIPE_MAX_MS = 900;
  const TICK_MS = 500;
  const NO_SWIPE_TAGS = new Set(["INPUT", "TEXTAREA", "SELECT", "HA-TEXTFIELD", "HA-CODE-EDITOR"]);

  let cfg = null;
  let sidebarShown = false;
  let wasOnDashboard = false;
  let lastActivity = Date.now();
  let gesture = null;
  let lastTouchAt = 0;
  const disabled = new URLSearchParams(location.search).has("nopanel");
  const debug = new URLSearchParams(location.search).has("panel_debug");
  let lastEvent = "none yet";
  let initState = "starting";

  console.info("Panel: script loaded");

  // ?panel_debug shows what Panel sees, for troubleshooting on a tablet.
  function renderDebug() {
    if (!debug) return;
    let box = document.getElementById("panel-dashboard-debug");
    if (!box) {
      box = document.createElement("pre");
      box.id = "panel-dashboard-debug";
      box.style.cssText =
        "position:fixed;right:8px;bottom:8px;z-index:99999;margin:0;padding:8px 10px;" +
        "font:12px/1.4 monospace;color:#fff;background:rgba(0,0,0,.75);border-radius:8px;" +
        "pointer-events:none;white-space:pre";
      document.body.appendChild(box);
    }
    const info = cfg ? viewInfo() : { list: [], skipped: [], total: 0 };
    const idleLeft = cfg?.idle_timeout
      ? Math.max(0, Math.round(cfg.idle_timeout - (Date.now() - lastActivity) / 1000))
      : "off";
    box.textContent = [
      `Panel ${cfg?.version || ""}  init: ${initState}`,
      `dashboard: /${cfg?.url_path ?? "?"}  showing: ${cfg?.source_title || cfg?.source || "?"}`,
      `HA default dashboard: /${hass()?.systemData?.default_panel || "lovelace"}`,
      `here: ${onDashboard()}  active: ${active()}  hui-root: ${!!huiRoot()}  edit: ${editMode()}`,
      `views: ${info.list.length} of ${info.total}  current: ${currentPosition(info.list) + 1}`,
      `  swipe order: ${info.list.map((v) => v.path).join(", ") || "-"}`,
      `  skipped: ${info.skipped.join(", ") || "none"}`,
      `sidebar shown: ${sidebarShown}  idle in: ${idleLeft}s`,
      `last gesture: ${lastEvent}`,
    ].join("\n");
  }

  // ---- Finding Home Assistant's elements -------------------------------
  const haRoot = () => document.querySelector("home-assistant");
  const hass = () => haRoot()?.hass;
  const main = () => haRoot()?.shadowRoot?.querySelector("home-assistant-main");
  const drawer = () => main()?.shadowRoot?.querySelector("ha-drawer");

  function lovelacePanel() {
    const root = main()?.shadowRoot;
    if (!root) return null;
    let panel = root.querySelector("ha-panel-lovelace");
    if (!panel) {
      const resolver = root.querySelector("partial-panel-resolver");
      panel = resolver?.shadowRoot?.querySelector("ha-panel-lovelace") || null;
    }
    return panel;
  }
  /** Search through shadow roots for the first element matching `selector`. */
  function deepFind(root, selector, depth = 0) {
    if (!root || depth > 12) return null;
    const hit = root.querySelector(selector);
    if (hit) return hit;
    for (const el of root.querySelectorAll("*")) {
      if (el.shadowRoot) {
        const found = deepFind(el.shadowRoot, selector, depth + 1);
        if (found) return found;
      }
    }
    return null;
  }

  let cachedRoot = null;
  function huiRoot() {
    const direct = lovelacePanel()?.shadowRoot?.querySelector("hui-root");
    if (direct) return direct;
    if (cachedRoot?.isConnected) return cachedRoot;
    cachedRoot = deepFind(main()?.shadowRoot, "hui-root");
    return cachedRoot;
  }

  const onDashboard = () => !!cfg && location.pathname.split("/")[1] === cfg.url_path;
  const editMode = () => !!huiRoot()?.lovelace?.editMode;
  const active = () => !!cfg?.enabled && !disabled && onDashboard() && !editMode();

  // ---- Styles ------------------------------------------------------------
  // Adopted stylesheets sort after Lit's own, so ties go to us.
  const CSS = {
    main: `
      :host {
        --ha-sidebar-width: 0px !important;
        --ha-top-app-bar-width: 100% !important;
        --mdc-drawer-width: 0px !important;
      }
      :host ha-drawer { --mdc-drawer-width: 0px !important; --ha-sidebar-width: 0px !important; }
      :host ha-sidebar { display: none !important; }`,
    drawer: `
      :host .mdc-drawer { display: none !important; }
      :host .mdc-drawer-app-content {
        margin-left: 0 !important; margin-right: 0 !important;
        padding-left: 0 !important; padding-right: 0 !important;
      }`,
    root: `
      :host { --header-height: 0px !important; }
      :host .header { display: none !important; }
      :host #view {
        padding-top: env(safe-area-inset-top) !important;
        min-height: 100vh !important;
      }`,
  };
  const sheets = {};
  const canAdopt = "adoptedStyleSheets" in Document.prototype && "replaceSync" in CSSStyleSheet.prototype;

  function setStyle(shadow, name, want) {
    if (!shadow) return;
    if (canAdopt) {
      if (!sheets[name]) {
        sheets[name] = new CSSStyleSheet();
        sheets[name].replaceSync(CSS[name]);
      }
      const has = shadow.adoptedStyleSheets.includes(sheets[name]);
      if (want && !has) shadow.adoptedStyleSheets = [...shadow.adoptedStyleSheets, sheets[name]];
      if (!want && has) shadow.adoptedStyleSheets = shadow.adoptedStyleSheets.filter((s) => s !== sheets[name]);
      return;
    }
    const id = `panel-dashboard-${name}`;
    const el = shadow.getElementById(id);
    if (want && !el) {
      const style = document.createElement("style");
      style.id = id;
      style.textContent = CSS[name];
      shadow.appendChild(style);
    }
    if (!want && el) el.remove();
  }

  function applyStyles() {
    const on = active();
    const hideSidebar = on && !sidebarShown;
    setStyle(main()?.shadowRoot, "main", hideSidebar);
    setStyle(drawer()?.shadowRoot, "drawer", hideSidebar);
    setStyle(huiRoot()?.shadowRoot, "root", on);
  }

  // ---- Views -------------------------------------------------------------
  function isVisible(view) {
    if (view.visible === undefined || view.visible === true) return true;
    if (view.visible === false) return false;
    if (Array.isArray(view.visible)) {
      const userId = hass()?.user?.id;
      return view.visible.some((cond) => cond?.user === userId);
    }
    return true;
  }

  /** All views, split into the ones swiping visits and the ones it skips (with why). */
  const allViews = () => huiRoot()?.lovelace?.config?.views || [];

  /**
   * Which view Home Assistant shows for a URL segment: the first view whose
   * path matches or whose position equals the number; view 0 when nothing does.
   */
  function resolveIndex(all, segment) {
    if (!segment) return 0;
    const asNumber = /^\d+$/.test(segment) ? Number(segment) : NaN;
    const hit = all.findIndex((v, i) => (v.path != null && String(v.path) === segment) || i === asNumber);
    return hit === -1 ? 0 : hit;
  }

  /**
   * URL segment that reliably opens view `index`. The view's own path is used only
   * when it is non-empty, URL-safe and resolves back to this view (duplicated
   * views often share a path, and a blank path opens the first view).
   */
  function segmentFor(all, index) {
    const path = all[index]?.path != null ? String(all[index].path) : "";
    if (path && encodeURIComponent(path) === path && resolveIndex(all, path) === index) return path;
    return String(index);
  }

  /** All views, split into the ones swiping visits and the ones it skips (with why). */
  function viewInfo() {
    const all = allViews();
    const list = [];
    const skipped = [];
    all.forEach((view, index) => {
      const path = segmentFor(all, index);
      if (view.subview) skipped.push(`${path} (subview)`);
      else if (!isVisible(view)) skipped.push(`${path} (hidden for this user)`);
      else list.push({ path, index });
    });
    return { list, skipped, total: all.length };
  }
  const views = () => viewInfo().list;

  /** Position of the current view in views(); -1 when it isn't one of them (e.g. a subview). */
  function currentPosition(list) {
    let segment = location.pathname.split("/")[2] || "";
    try {
      segment = decodeURIComponent(segment);
    } catch (_) {
      /* keep it as is */
    }
    if (!segment) return 0;
    const index = resolveIndex(allViews(), segment);
    return list.findIndex((v) => v.index === index);
  }

  function goToView(target, direction) {
    const url = `/${cfg.url_path}/${target.path}${location.search}`;
    history.replaceState(history.state, "", url);
    window.dispatchEvent(new CustomEvent("location-changed", { detail: { replace: true } }));
    setTimeout(() => {
      const el = huiRoot()?.shadowRoot?.querySelector("#view");
      el?.animate?.(
        [
          { transform: `translateX(${direction * 48}px)`, opacity: 0.4 },
          { transform: "none", opacity: 1 },
        ],
        { duration: 220, easing: "ease-out" }
      );
    }, 30);
  }

  // ---- Sidebar -----------------------------------------------------------
  function modalSidebar() {
    const m = main();
    return !!m && (m.narrow || hass()?.dockedSidebar === "always_hidden");
  }

  function showSidebar() {
    sidebarShown = true;
    applyStyles();
    // On narrow screens (or "always hidden" sidebar) the sidebar is a pop-over drawer.
    if (modalSidebar() && !drawer()?.open) {
      (huiRoot() || main())?.dispatchEvent(
        new CustomEvent("hass-toggle-menu", { bubbles: true, composed: true, detail: { open: true } })
      );
    }
  }

  function hideSidebar() {
    sidebarShown = false;
    const d = drawer();
    if (modalSidebar() && d?.open) d.open = false;
    applyStyles();
  }

  // ---- Swipes ------------------------------------------------------------
  /** Why a gesture starting on this path isn't a swipe, or null if it is allowed. */
  function swipeBlocked(path) {
    const root = huiRoot();
    if (!root) return "dashboard not found";
    if (!path.includes(root)) return "started outside the dashboard";
    for (const node of path) {
      if (!(node instanceof Element)) continue;
      if (node === root) break;
      const tag = node.tagName;
      const name = tag.toLowerCase() + (node.id ? `#${node.id}` : "");
      if (NO_SWIPE_TAGS.has(tag) || tag.includes("SLIDER")) return `started on ${name}`;
      if (node.getAttribute("role") === "slider") return `started on slider ${name}`;
      if (node.hasAttribute("data-panel-noswipe")) return `started on ${name} (data-panel-noswipe)`;
      if (node.scrollWidth > node.clientWidth + 2) {
        const overflowX = getComputedStyle(node).overflowX;
        if (overflowX === "auto" || overflowX === "scroll") return `started on sideways scroller ${name}`;
      }
    }
    return null;
  }

  function onSwipe(direction /* +1 = next, -1 = previous */) {
    const list = views();
    const pos = currentPosition(list);
    if (direction < 0) {
      if (pos === 0) {
        if (!sidebarShown) showSidebar();
        return;
      }
      if (pos > 0) goToView(list[pos - 1], -1);
      else if (list.length) goToView(list[0], -1); // from a subview, back to the start
      return;
    }
    if (sidebarShown) {
      hideSidebar();
      return;
    }
    if (pos >= 0 && pos < list.length - 1) goToView(list[pos + 1], 1);
  }

  function gestureStart(x, y, ev) {
    lastActivity = Date.now();
    gesture = null;
    if (!active()) {
      lastEvent = "ignored: Panel not active here";
      return;
    }
    const blocked = swipeBlocked(ev.composedPath());
    if (blocked) {
      lastEvent = `ignored: ${blocked}`;
      return;
    }
    gesture = { x, y, t: Date.now() };
  }

  function gestureEnd(x, y, ev) {
    if (!gesture) return;
    const dx = x - gesture.x;
    const dy = y - gesture.y;
    const dt = Date.now() - gesture.t;
    gesture = null;
    if (dt > SWIPE_MAX_MS || Math.abs(dx) < SWIPE_MIN_PX || Math.abs(dx) < SWIPE_RATIO * Math.abs(dy)) {
      lastEvent = `not a swipe (dx ${Math.round(dx)}, dy ${Math.round(dy)}, ${dt} ms)`;
      return;
    }
    lastEvent = `swipe ${dx < 0 ? "left → next" : "right → previous"}`;
    // It was a swipe, not a tap: keep cards from acting on it.
    ev.stopPropagation();
    const swallowClick = (e) => {
      e.stopPropagation();
      e.preventDefault();
    };
    window.addEventListener("click", swallowClick, { capture: true, once: true });
    setTimeout(() => window.removeEventListener("click", swallowClick, { capture: true }), 400);
    onSwipe(dx < 0 ? 1 : -1);
  }

  const opts = { capture: true, passive: true };
  window.addEventListener(
    "touchstart",
    (ev) => {
      lastTouchAt = Date.now();
      if (ev.touches.length !== 1) {
        gesture = null;
        return;
      }
      gestureStart(ev.touches[0].clientX, ev.touches[0].clientY, ev);
    },
    opts
  );
  window.addEventListener(
    "touchend",
    (ev) => {
      lastTouchAt = Date.now();
      const t = ev.changedTouches[0];
      if (t) gestureEnd(t.clientX, t.clientY, ev);
    },
    { capture: true }
  );
  window.addEventListener("touchcancel", () => (gesture = null), opts);
  window.addEventListener(
    "mousedown",
    (ev) => {
      if (ev.button !== 0 || Date.now() - lastTouchAt < 1000) return;
      gestureStart(ev.clientX, ev.clientY, ev);
    },
    opts
  );
  window.addEventListener(
    "mouseup",
    (ev) => {
      if (ev.button !== 0 || Date.now() - lastTouchAt < 1000) return;
      gestureEnd(ev.clientX, ev.clientY, ev);
    },
    { capture: true }
  );
  for (const type of ["keydown", "wheel", "mousemove", "scroll"]) {
    window.addEventListener(type, () => (lastActivity = Date.now()), opts);
  }

  // ---- Idle return + keeping styles in place -----------------------------
  function tick() {
    const here = onDashboard();
    if (here && !wasOnDashboard) {
      sidebarShown = false; // arriving fresh: start hidden
      lastActivity = Date.now();
    }
    wasOnDashboard = here;
    applyStyles();
    renderDebug();

    if (!active() || !cfg.idle_timeout) return;
    if (Date.now() - lastActivity < cfg.idle_timeout * 1000) return;
    lastActivity = Date.now();
    if (sidebarShown) hideSidebar();
    const list = views();
    if (list.length && currentPosition(list) !== 0) goToView(list[0], -1);
  }

  // ---- Start -------------------------------------------------------------
  function waitForHass() {
    return new Promise((resolve) => {
      const check = () => {
        const h = hass();
        if (h?.connection && h.user) resolve(h);
        else setTimeout(check, 300);
      };
      check();
    });
  }

  async function init() {
    // Keep the debug overlay updating even if start-up stops early.
    if (debug) setInterval(() => document.body && renderDebug(), 1000);
    initState = "waiting for Home Assistant";
    const h = await waitForHass();
    initState = "loading settings";
    try {
      cfg = await h.callWS({ type: "panel_dashboard/config" });
    } catch (err) {
      initState = `settings failed: ${err?.message || err?.code || err}`;
      console.warn("Panel: couldn't load settings", err);
      return;
    }
    if (!cfg.enabled) {
      initState = "Panel integration not loaded";
      return;
    }
    initState = "running";

    if (!cfg.dashboard_exists && h.user.is_admin) {
      // The backend couldn't create the dashboard; do it from an admin browser.
      try {
        await h.callWS({
          type: "lovelace/dashboards/create",
          url_path: cfg.url_path,
          title: cfg.title,
          icon: cfg.icon,
          show_in_sidebar: true,
          require_admin: false,
          mode: "storage",
        });
        cfg = await h.callWS({ type: "panel_dashboard/config" });
      } catch (err) {
        console.warn("Panel: couldn't create the dashboard", err);
      }
    }

    window.addEventListener("location-changed", () => setTimeout(applyStyles, 0));
    window.addEventListener("popstate", () => setTimeout(applyStyles, 0));
    setInterval(tick, TICK_MS);
    tick();
  }

  init();
})();
