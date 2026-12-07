/*
 * Panel — turns one dashboard into a wall-tablet view.
 *
 * Loaded on every Home Assistant page, but only acts on the Panel dashboard:
 *  - hides the sidebar and the top bar
 *  - swipe left/right moves to the next/previous view, film-strip style:
 *    the page follows your finger and locks in (or springs back) on release
 *  - swipe right on the first view shows the sidebar (swipe left hides it again)
 *  - after N seconds without a touch: back to the first view, sidebar hidden
 * Add ?nopanel to the URL to see the dashboard normally (e.g. to edit it).
 */
(() => {
  if (window.__panelDashboardLoaded) return;
  window.__panelDashboardLoaded = true;

  const SWIPE_MIN_PX = 60;
  const SWIPE_RATIO = 1.5; // horizontal distance must beat vertical by this much
  const TICK_MS = 500;
  const NO_SWIPE_TAGS = new Set(["INPUT", "TEXTAREA", "SELECT", "HA-TEXTFIELD", "HA-CODE-EDITOR"]);

  let cfg = null;
  let sidebarShown = false;
  let wasOnDashboard = false;
  // Arrived at the dashboard without a view in the URL: open the main page once views load.
  let wantHome = false;
  let lastActivity = Date.now();
  let gesture = null;
  let lastTouchAt = 0;
  const disabled = new URLSearchParams(location.search).has("nopanel");
  const debug = new URLSearchParams(location.search).has("panel_debug");
  let lastEvent = "none yet";
  let initState = "starting";
  // Where this page load started, before Home Assistant rewrites the URL.
  const startPath = location.pathname;
  let defaultNote = "-";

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
      `views: ${info.list.length} of ${info.total}  current: ${currentPosition(info.list) + 1}  main page: ${cfg ? homePosition(info.list) + 1 : "?"} (${cfg?.home_view || "first"})`,
      `  swipe order: ${info.list.map((v) => v.path).join(", ") || "-"}`,
      `  skipped: ${info.skipped.join(", ") || "none"}`,
      `sidebar shown: ${sidebarShown}  idle in: ${idleLeft}s`,
      `last gesture: ${lastEvent}`,
      `device: ${device.name} (${device.kind})  Panel default here: ${defaultNote}`,
      `page tab: ${!cfg?.tab?.enabled ? "off" : tabView(currentIndex()) ? `shown (${viewKey(allViews(), currentIndex())})` : `not on this view (${viewKey(allViews(), currentIndex())})`}`,
      `bottom menu: ${!cfg?.dock?.enabled ? "off" : dock ? `${dockState} (${dock.buttons.size} views, on scroll: ${cfg.dock.on_scroll})` : "hidden here"}`,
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
        /* --panel-tab-space: room kept free for the page tab, when it shows */
        padding-top: calc(env(safe-area-inset-top) + var(--panel-tab-space, 0px)) !important;
        min-height: 100vh !important;
        /* --panel-dock-space: room kept free below the cards for the bottom menu */
        padding-bottom: calc(env(safe-area-inset-bottom) + var(--panel-dock-space, 0px)) !important;
        box-sizing: border-box;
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

  /**
   * Position in views() of the main page: the view picked in the options, else the
   * first one. Views before it sit to its left (swipe right to reach them).
   */
  function homePosition(list) {
    const key = cfg?.home_view;
    if (!key) return 0;
    const all = allViews();
    const pos = list.findIndex((v) => viewKey(all, v.index) === key);
    return pos === -1 ? 0 : pos;
  }

  /** The URL names no view (e.g. /wall-panel), so Home Assistant shows view 0. */
  const noViewInUrl = () => !location.pathname.split("/")[2];

  const viewUrl = (target) => `/${cfg.url_path}/${target.path}${location.search}`;

  function navigateTo(url) {
    history.replaceState(history.state, "", url);
    window.dispatchEvent(new CustomEvent("location-changed", { detail: { replace: true } }));
  }

  /** Jump to a view with a short slide-in (used by the idle return). */
  function goToView(target, direction) {
    navigateTo(viewUrl(target));
    setTimeout(() => {
      const el = currentViewEl(viewContainer()); // the view, not its background
      el?.animate?.(
        [
          { transform: `translateX(${direction * 48}px)`, opacity: 0.4 },
          { transform: "none", opacity: 1 },
        ],
        { duration: 220, easing: "ease-out" }
      );
    }, 30);
  }

  // ---- Page tab ----------------------------------------------------------
  // A small tab hanging from the top edge, centred and a third of the dashboard
  // wide, with the view's icon and name. No taller than HA's own top bar
  // (tab + gap = 56px), and the cards move down by that much so nothing overlaps.
  const TAB_HEIGHT = 44;
  const TAB_GAP = 12;
  let tabEl = null;

  /** Index of the view on screen, in the dashboard's full view list. */
  function currentIndex() {
    let segment = location.pathname.split("/")[2] || "";
    try {
      segment = decodeURIComponent(segment);
    } catch (_) {
      /* keep it as is */
    }
    return resolveIndex(allViews(), segment);
  }

  /** Same id the options page uses: the view's path if unique, else "#<position>". */
  function viewKey(all, index) {
    const path = all[index]?.path != null ? String(all[index].path) : "";
    if (path && all.filter((v) => String(v.path ?? "") === path).length === 1) return path;
    return `#${index}`;
  }

  /** The view if it should carry a tab, else null. */
  function tabView(index) {
    const tab = cfg?.tab;
    if (!tab?.enabled || index == null || index < 0) return null;
    const all = allViews();
    const view = all[index];
    const showIcon = tab.show_icon !== false;
    if (!view || (!view.title && !(showIcon && view.icon))) return null;
    if ((tab.hidden || []).includes(viewKey(all, index))) return null;
    return view;
  }
  const tabSpace = (index) => (tabView(index) ? TAB_HEIGHT + TAB_GAP : 0);

  /** The tab's bottom-corner radius (16px unless its CSS says otherwise). */
  function tabRadius() {
    const probe = document.createElement("div");
    probe.style.cssText =
      "position:absolute;visibility:hidden;border-radius:0 0 16px 16px;" + (cfg?.tab?.style || "");
    document.body.appendChild(probe);
    const r = getComputedStyle(probe).borderBottomLeftRadius || "16px";
    probe.remove();
    return r.split(" ")[0] || "16px";
  }

  /** Where the dashboard area is (it narrows when the sidebar is docked). */
  function dashboardBox() {
    const r = currentViewEl(viewContainer())?.getBoundingClientRect();
    return r && r.width > 100 ? r : { left: 0, width: window.innerWidth };
  }

  function buildTab(view, box, position) {
    const el = document.createElement("div");
    el.className = "panel-dashboard-tab";
    const pct = Math.min(100, Math.max(15, Number(cfg?.tab?.width) || 33));
    const width = (box.width * pct) / 100;
    el.style.cssText =
      `position:${position};top:0;left:${box.left + (box.width - width) / 2}px;width:${width}px;` +
      `height:calc(${TAB_HEIGHT}px + env(safe-area-inset-top));padding:env(safe-area-inset-top) 16px 0;` +
      "box-sizing:border-box;display:flex;align-items:center;justify-content:center;gap:8px;" +
      "border-radius:0 0 16px 16px;color:#fff;z-index:4;pointer-events:none;overflow:hidden;" +
      "font-family:var(--ha-font-family-body, var(--paper-font-body1_-_font-family, Roboto, sans-serif));" +
      "font-size:16px;font-weight:500;letter-spacing:0.2px;--mdc-icon-size:22px;" +
      (cfg?.tab?.style || "");
    if (view.icon && cfg?.tab?.show_icon !== false) {
      const icon = document.createElement("ha-icon");
      icon.icon = view.icon;
      icon.setAttribute("icon", view.icon);
      icon.style.cssText = "flex:none;display:inline-flex;";
      el.appendChild(icon);
    }
    if (view.title) {
      const label = document.createElement("span");
      label.textContent = view.title;
      label.style.cssText = "overflow:hidden;text-overflow:ellipsis;white-space:nowrap;";
      el.appendChild(label);
    }
    return el;
  }

  /** Tell Home Assistant which views Panel shows, so the options page can list them. */
  let reportedViews = null;
  function reportViews() {
    if (!active()) return;
    const all = allViews();
    if (!all.length) return;
    const views = all.map((v, i) => ({
      key: viewKey(all, i).slice(0, 100),
      title: String(v.title || v.path || "").slice(0, 100) || null,
      icon: v.icon ? String(v.icon).slice(0, 100) : null,
      subview: !!v.subview,
    }));
    const sig = JSON.stringify(views);
    if (sig === reportedViews) return;
    reportedViews = sig;
    hass()
      ?.callWS({ type: "panel_dashboard/views", views: views.slice(0, 100) })
      .catch((err) => console.debug("Panel: couldn't report views", err));
  }

  /** Show, refresh or remove the fixed tab for the view on screen. */
  function updateTab() {
    const root = huiRoot();
    const on = active();
    const index = on ? currentIndex() : -1;
    const view = on ? tabView(index) : null;
    if (root) {
      if (on) root.style.setProperty("--panel-tab-space", `${view ? TAB_HEIGHT + TAB_GAP : 0}px`);
      else root.style.removeProperty("--panel-tab-space");
    }
    if (film) return; // the swipe strip draws its own tabs
    if (!view || !root?.shadowRoot) {
      tabEl?.remove();
      tabEl = null;
      return;
    }
    const box = dashboardBox();
    const sig = JSON.stringify([view.icon, view.title, cfg.tab.style, cfg.tab.width, cfg.tab.show_icon, Math.round(box.left), Math.round(box.width)]);
    if (tabEl?.isConnected && tabEl.parentNode === root.shadowRoot && tabEl.dataset.sig === sig) return;
    tabEl?.remove();
    tabEl = buildTab(view, box, "fixed");
    tabEl.dataset.sig = sig;
    root.shadowRoot.appendChild(tabEl);
  }

  // ---- Bottom menu -----------------------------------------------------------
  // A floating bar at the bottom of the screen (not the page) with one icon per
  // view. The main page (Home) is pinned on the left; the rest scroll sideways
  // when they don't fit. After a few minutes unused it slides away, leaving a
  // small grab handle: swipe up on it (or tap it) to bring the menu back.
  const DOCK_PAD = 6;
  const DOCK_MARGIN = 12; // gap between the bar and the bottom edge
  const DOCK_HANDLE_SPACE = 28; // room kept under the cards while only the handle shows
  const DOCK_SNAP_BACK_MS = 2500;

  const dockCfg = () => (cfg?.dock?.enabled ? cfg.dock : null);
  /** Button size in px (configurable); icons scale with it. */
  const dockSize = () => Math.min(88, Math.max(40, Math.round(Number(cfg?.dock?.size) || 60)));

  function dockCss(size) {
    const icon = Math.round(size * 0.53);
    const inner = `max(calc(var(--panel-dock-radius, 16px) - ${DOCK_PAD}px), 4px)`;
    const fade = (dir) =>
      `linear-gradient(${dir}, #000 calc(100% - ${size + 12}px), transparent calc(100% - ${size}px))`;
    const both =
      `linear-gradient(to right, transparent ${size}px, #000 ${size + 12}px, ` +
      `#000 calc(100% - ${size + 12}px), transparent calc(100% - ${size}px))`;
    return `
    :host { all: initial; }
    .bar {
      display: flex; align-items: center; gap: 4px; padding: ${DOCK_PAD}px;
      max-width: 100%; box-sizing: border-box; border-radius: var(--panel-dock-radius, 16px);
      color: #fff; box-shadow: 0 8px 28px rgba(0, 0, 0, 0.28);
      --mdc-icon-size: ${icon}px; pointer-events: auto;
      transition: opacity 0.3s ease, transform 0.35s cubic-bezier(0.22, 0.8, 0.25, 1);
      -webkit-user-select: none; user-select: none;
    }
    button {
      all: unset; box-sizing: border-box; flex: none; position: relative;
      width: ${size}px; height: ${size}px; border-radius: ${inner};
      display: flex; align-items: center; justify-content: center;
      cursor: pointer; opacity: 0.72; -webkit-tap-highlight-color: transparent;
      transition: background-color 0.2s ease, opacity 0.2s ease;
    }
    button:focus-visible { outline: 2px solid currentColor; outline-offset: -2px; }
    button.current { opacity: 1; background: rgba(255, 255, 255, 0.2); }
    ha-icon { pointer-events: none; display: inline-flex; }
    .label { font: 600 ${Math.round(size * 0.34)}px/1 var(--ha-font-family-body, Roboto, sans-serif); pointer-events: none; }
    .sep { flex: none; width: 1px; height: ${Math.round(size * 0.57)}px; margin: 0 6px; background: currentColor; opacity: 0.25; }
    .wrap { position: relative; display: flex; min-width: 0; flex: 0 1 auto; }
    .scroller {
      display: flex; gap: 4px; min-width: 0; flex: 1 1 auto; position: relative;
      overflow-x: auto; overflow-y: hidden; scrollbar-width: none; border-radius: ${inner};
      scroll-snap-type: x proximity; overscroll-behavior-x: contain;
    }
    .scroller::-webkit-scrollbar { display: none; }
    .scroller > button { scroll-snap-align: center; }
    /* More icons hidden on a side: the last visible slot there becomes a pulsing arrow. */
    .wrap.more-right .scroller { -webkit-mask-image: ${fade("to right")}; mask-image: ${fade("to right")}; }
    .wrap.more-left .scroller { -webkit-mask-image: ${fade("to left")}; mask-image: ${fade("to left")}; }
    .wrap.more-left.more-right .scroller { -webkit-mask-image: ${both}; mask-image: ${both}; }
    button.arrow { position: absolute; top: 0; display: none; opacity: 1; background: none; --mdc-icon-size: ${Math.round(size * 0.57)}px; }
    button.arrow.right { right: 0; }
    button.arrow.left { left: 0; }
    .wrap.more-right button.arrow.right, .wrap.more-left button.arrow.left { display: flex; }
    button.arrow.right ha-icon { animation: panel-nudge-right 1.4s ease-in-out infinite; }
    button.arrow.left ha-icon { animation: panel-nudge-left 1.4s ease-in-out infinite; }
    @keyframes panel-nudge-right {
      0%, 100% { transform: translateX(-3px); opacity: 0.55; }
      50% { transform: translateX(5px); opacity: 1; }
    }
    @keyframes panel-nudge-left {
      0%, 100% { transform: translateX(3px); opacity: 0.55; }
      50% { transform: translateX(-5px); opacity: 1; }
    }
    /* Faded while scrolling: nearly invisible; a tap brings it back. */
    .bar.faded { opacity: 0.12; transform: translateY(10px); }
    /* Put away: slid below the screen edge; only the handle stays. */
    .bar.hidden {
      opacity: 0; pointer-events: none;
      transform: translateY(calc(100% + ${DOCK_MARGIN + 16}px + env(safe-area-inset-bottom)));
    }
    /* The grab handle: a short pill like the one on iOS/Android sheets. It sits a
       little above the screen edge, clear of the phone's own home gesture area,
       with a generous invisible touch area around it. */
    .handle {
      position: absolute; left: 50%; bottom: -6px; transform: translateX(-50%);
      width: 160px; height: 48px; display: none; pointer-events: auto;
      align-items: flex-end; justify-content: center; padding-bottom: 10px; box-sizing: border-box;
      cursor: pointer; touch-action: none; -webkit-tap-highlight-color: transparent;
    }
    .handle::after {
      content: ""; width: 48px; height: 5px; border-radius: 3px;
      background: rgba(255, 255, 255, 0.85);
      box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.15), 0 1px 6px rgba(0, 0, 0, 0.35);
    }
    .handle.show { display: flex; animation: panel-handle-hint 1.6s ease-in-out 0.4s 2; }
    @keyframes panel-handle-hint {
      0%, 100% { transform: translateX(-50%) translateY(0); }
      30% { transform: translateX(-50%) translateY(-6px); }
      60% { transform: translateX(-50%) translateY(0); }
    }
    @media (prefers-reduced-motion: reduce) {
      button.arrow ha-icon, .handle.show { animation: none; }
    }
  `;
  }

  let dock = null; // { host, bar, wrap, scroller, handle, buttons: Map(index -> button), sig, size }
  let dockState = "open"; // open | faded | hidden
  let dockSnapTimer = null;
  let lastDockUse = Date.now();

  /** Room kept free under the cards, if the page scrolls at all. */
  function dockSpace(size) {
    if (dockState === "hidden") return DOCK_HANDLE_SPACE;
    return size + DOCK_PAD * 2 + DOCK_MARGIN + 12;
  }

  /** Does the view's own content run past the bottom of the screen? Measured
   *  without the menu's room, so a page that fits never turns scrollable. */
  function pageOverflows() {
    const container = viewContainer();
    const el = currentViewEl(container);
    if (!el) return false;
    const top = parseFloat(getComputedStyle(container).paddingTop) || 0;
    return top + el.getBoundingClientRect().height > window.innerHeight + 1;
  }

  function applyDockSpace() {
    const root = huiRoot();
    if (!root) return;
    if (!active()) {
      root.style.removeProperty("--panel-dock-space");
      return;
    }
    const space = dock && pageOverflows() ? dockSpace(dock.size) : 0;
    root.style.setProperty("--panel-dock-space", `${space}px`);
  }

  function setDockState(state) {
    if (state === "open") lastDockUse = Date.now();
    if (dockState === state) return;
    dockState = state;
    if (!dock) return;
    dock.bar.classList.toggle("faded", state === "faded");
    dock.bar.classList.toggle("hidden", state === "hidden");
    dock.handle.classList.toggle("show", state === "hidden");
    dock.bar.setAttribute("aria-hidden", String(state === "hidden"));
    applyDockSpace();
    if (state === "open") setTimeout(() => dockShowCurrent("auto"), 50);
  }

  /** A touch on the menu: counts as use; a faded menu just comes back. */
  function dockTouched() {
    lastActivity = Date.now();
    lastDockUse = Date.now();
    if (dockState === "faded") {
      setDockState("open");
      return true;
    }
    return false;
  }

  function dockButton(view, index, list) {
    const b = document.createElement("button");
    b.dataset.index = String(index);
    b.setAttribute("aria-label", view.title || view.path || `View ${index + 1}`);
    b.title = view.title || "";
    if (view.icon) {
      const icon = document.createElement("ha-icon");
      icon.icon = view.icon;
      icon.setAttribute("icon", view.icon);
      b.appendChild(icon);
    } else {
      const label = document.createElement("span");
      label.className = "label";
      label.textContent = (view.title || String(index + 1)).trim().charAt(0).toUpperCase();
      b.appendChild(label);
    }
    b.addEventListener("click", (ev) => {
      ev.stopPropagation();
      if (dockTouched()) return; // first tap on a faded menu only brings it back
      const all = list();
      const pos = currentPosition(all);
      const target = all.find((v) => v.index === index);
      if (!target || all[pos]?.index === index) return;
      if (sidebarShown) hideSidebar();
      goToView(target, all.indexOf(target) > pos ? 1 : -1);
      setTimeout(updateDock, 60);
    });
    return b;
  }

  function buildDock(root, list, size) {
    const host = document.createElement("div");
    host.className = "panel-dashboard-dock";
    host.setAttribute("data-panel-noswipe", ""); // swiping the menu never changes the view
    const shadow = host.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = dockCss(size);
    const bar = document.createElement("div");
    bar.className = "bar";
    bar.setAttribute("role", "navigation");
    const scroller = document.createElement("div");
    scroller.className = "scroller";
    const buttons = new Map();
    const all = allViews();
    // Home first, then the others in dashboard order.
    const home = homePosition(list);
    const ordered = [list[home], ...list.filter((_, i) => i !== home)];
    ordered.forEach((item, i) => {
      const b = dockButton(all[item.index] || {}, item.index, views);
      buttons.set(item.index, b);
      if (i === 0) {
        b.classList.add("home");
        bar.appendChild(b);
        if (list.length > 1) {
          const sep = document.createElement("div");
          sep.className = "sep";
          bar.appendChild(sep);
        }
      } else {
        scroller.appendChild(b);
      }
    });
    const wrap = document.createElement("div");
    wrap.className = "wrap";
    wrap.appendChild(scroller);
    // Arrows over the last visible slot on each side; tap to page through.
    for (const side of ["left", "right"]) {
      const arrow = document.createElement("button");
      arrow.className = `arrow ${side}`;
      arrow.setAttribute("aria-label", side === "right" ? "More views" : "Previous views");
      const icon = document.createElement("ha-icon");
      icon.icon = `mdi:chevron-${side}`;
      icon.setAttribute("icon", icon.icon);
      arrow.appendChild(icon);
      arrow.addEventListener("click", (ev) => {
        ev.stopPropagation();
        if (dockTouched()) return;
        const step = Math.max(size, scroller.clientWidth - 2 * size);
        scroller.scrollBy({ left: side === "right" ? step : -step, behavior: "smooth" });
      });
      wrap.appendChild(arrow);
    }
    if (list.length > 1) bar.appendChild(wrap);

    const handle = document.createElement("div");
    handle.className = "handle";
    handle.setAttribute("role", "button");
    handle.setAttribute("aria-label", "Show menu");
    shadow.append(style, bar, handle);
    root.shadowRoot.appendChild(host);

    scroller.addEventListener(
      "scroll",
      () => {
        lastActivity = Date.now();
        lastDockUse = Date.now();
        dockEdges();
        // Looked around but didn't pick anything: glide back to the current view.
        clearTimeout(dockSnapTimer);
        dockSnapTimer = setTimeout(() => dockShowCurrent("smooth"), DOCK_SNAP_BACK_MS);
      },
      { passive: true }
    );

    // Swipe down on the menu: put it away now.
    let barTouch = null;
    bar.addEventListener(
      "touchstart",
      (ev) => {
        const t = ev.touches[0];
        barTouch = t ? { x: t.clientX, y: t.clientY } : null;
        lastDockUse = Date.now();
      },
      { passive: true }
    );
    bar.addEventListener(
      "touchmove",
      (ev) => {
        const t = ev.touches[0];
        if (!barTouch || !t) return;
        const dx = t.clientX - barTouch.x;
        const dy = t.clientY - barTouch.y;
        if (dy > 28 && dy > Math.abs(dx) * 1.5) {
          barTouch = null;
          setDockState("hidden");
        }
      },
      { passive: true }
    );

    // Swipe up on the handle (or tap it): bring the menu back.
    let handleTouch = null;
    handle.addEventListener(
      "touchstart",
      (ev) => {
        const t = ev.touches[0];
        handleTouch = t ? t.clientY : null;
        lastActivity = Date.now();
      },
      { passive: true }
    );
    handle.addEventListener(
      "touchmove",
      (ev) => {
        const t = ev.touches[0];
        if (handleTouch === null || !t) return;
        if (handleTouch - t.clientY > 16) {
          handleTouch = null;
          setDockState("open");
        }
      },
      { passive: true }
    );
    handle.addEventListener("click", (ev) => {
      ev.stopPropagation();
      lastActivity = Date.now();
      setDockState("open");
    });

    bar.classList.toggle("faded", dockState === "faded");
    bar.classList.toggle("hidden", dockState === "hidden");
    handle.classList.toggle("show", dockState === "hidden");
    return { host, bar, wrap, scroller, handle, buttons, size };
  }

  /** Show an arrow on each side that has more icons hidden. */
  function dockEdges() {
    const s = dock?.scroller;
    if (!s) return;
    const over = s.scrollWidth > s.clientWidth + 2;
    dock.wrap.classList.toggle("more-left", over && s.scrollLeft > 2);
    dock.wrap.classList.toggle("more-right", over && s.scrollLeft < s.scrollWidth - s.clientWidth - 2);
  }

  /** Scroll the menu so the current view's icon is in sight. */
  function dockShowCurrent(behavior) {
    const s = dock?.scroller;
    if (!s) return;
    const b = [...dock.buttons.values()].find((el) => el.classList.contains("current"));
    if (!b || b.parentNode !== s) {
      if (b) s.scrollTo({ left: 0, behavior }); // Home is current: back to the start
      return;
    }
    const left = b.offsetLeft;
    const right = left + b.offsetWidth;
    // An arrow covers the outermost slot on a side with more icons.
    const coverLeft = dock.wrap.classList.contains("more-left") ? dock.size : 0;
    const coverRight = dock.wrap.classList.contains("more-right") ? dock.size : 0;
    if (left >= s.scrollLeft + coverLeft && right <= s.scrollLeft + s.clientWidth - coverRight) return;
    s.scrollTo({ left: left - (s.clientWidth - b.offsetWidth) / 2, behavior });
  }

  function removeDock() {
    dock?.host.remove();
    dock = null;
  }

  /** Create, refresh or remove the bottom menu for the current state. */
  function updateDock() {
    if (film) return; // the strip is moving; settle first
    const root = huiRoot();
    const conf = dockCfg();
    const on = active() && !!conf;
    const list = on ? views() : [];
    const show = on && list.length > 1;
    if (!show || !root?.shadowRoot) {
      if (dock) {
        // Leaving Panel (or menu off): next time it starts out open.
        dockState = "open";
        lastDockUse = Date.now();
      }
      removeDock();
      applyDockSpace();
      return;
    }
    const size = dockSize();
    const all = allViews();
    const sig = JSON.stringify([
      homePosition(list),
      list.map((v) => [v.index, all[v.index]?.icon, all[v.index]?.title]),
      conf.style,
      size,
    ]);
    if (!dock || dock.sig !== sig || dock.host.parentNode !== root.shadowRoot) {
      const scrollLeft = dock?.scroller.scrollLeft || 0;
      removeDock();
      dock = buildDock(root, list, size);
      dock.sig = sig;
      dock.bar.style.cssText += conf.style || "";
      // Same corner radius as the page tab's bottom corners, all round. Only when
      // the menu borrows the tab's style; its own CSS may set its own radius.
      const radius = tabRadius();
      dock.bar.style.setProperty("--panel-dock-radius", radius);
      if (!conf.style || conf.style === cfg?.tab?.style) dock.bar.style.borderRadius = radius;
      dock.scroller.scrollLeft = scrollLeft;
      requestAnimationFrame(() => {
        dockEdges();
        dockShowCurrent("auto");
      });
    }
    // Position: centred over the dashboard, floating above the bottom edge.
    // The host itself lets touches through; only the bar and handle take them.
    const box = dashboardBox();
    const pct = Math.min(100, Math.max(30, Number(conf.width) || 90));
    const pos =
      `position:fixed;z-index:6;left:${box.left + box.width / 2}px;transform:translateX(-50%);` +
      `bottom:calc(${DOCK_MARGIN}px + env(safe-area-inset-bottom));max-width:${(box.width * pct) / 100}px;` +
      "display:block;pointer-events:none;";
    if (dock.host.style.cssText !== pos) dock.host.style.cssText = pos;
    // Highlight the current view.
    const current = list[currentPosition(list)]?.index;
    let changed = false;
    for (const [index, b] of dock.buttons) {
      const is = index === current;
      if (b.classList.contains("current") !== is) changed = true;
      b.classList.toggle("current", is);
      if (is) b.setAttribute("aria-current", "page");
      else b.removeAttribute("aria-current");
    }
    if (changed) {
      if (dockState === "faded") setDockState("open"); // new view: a faded menu comes back
      clearTimeout(dockSnapTimer);
      requestAnimationFrame(() => dockShowCurrent("smooth"));
    }
    // Unused for a while: put it away (seconds; 0 = never).
    const hideAfter = Number(conf.hide_after) || 0;
    if (hideAfter > 0 && dockState !== "hidden" && Date.now() - lastDockUse > hideAfter * 1000) {
      setDockState("hidden");
    }
    applyDockSpace();
  }

  // Fade while scrolling down, come back on the way up. Works on the
  // finger/wheel direction, so it doesn't matter which element scrolls.
  let dockTouch = null;
  function scrollsVertically(path) {
    for (const node of path) {
      if (!(node instanceof Element)) continue;
      if (node.scrollHeight > node.clientHeight + 2) {
        const oy = getComputedStyle(node).overflowY;
        if (oy === "auto" || oy === "scroll") return true;
      }
    }
    const doc = document.scrollingElement;
    return !!doc && doc.scrollHeight > window.innerHeight + 2;
  }
  function dockScrolled(down) {
    const conf = dockCfg();
    if (!conf || !dock || conf.on_scroll !== "fade" || film || dockState === "hidden") return;
    if (down) setDockState("faded");
    else setDockState("open");
  }
  window.addEventListener(
    "touchstart",
    (ev) => {
      const t = ev.touches[0];
      const path = ev.composedPath();
      dockTouch =
        t && dockCfg() && !(dock && path.includes(dock.host)) && scrollsVertically(path)
          ? { x: t.clientX, y: t.clientY }
          : null;
    },
    { capture: true, passive: true }
  );
  window.addEventListener(
    "touchmove",
    (ev) => {
      const t = ev.touches[0];
      if (!dockTouch || !t) return;
      const dx = t.clientX - dockTouch.x;
      const dy = t.clientY - dockTouch.y;
      if (Math.abs(dy) < 24 || Math.abs(dy) < Math.abs(dx) * 1.5) return;
      dockScrolled(dy < 0); // finger moving up = page scrolling down
      dockTouch = { x: t.clientX, y: t.clientY };
    },
    { capture: true, passive: true }
  );
  window.addEventListener(
    "wheel",
    (ev) => {
      if (Math.abs(ev.deltaY) < 4 || Math.abs(ev.deltaY) < Math.abs(ev.deltaX)) return;
      if (dock && ev.composedPath().includes(dock.host)) return;
      dockScrolled(ev.deltaY > 0);
    },
    { capture: true, passive: true }
  );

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

  // ---- Film-strip swipe ----------------------------------------------------
  // Home Assistant only renders the current view. As soon as a drag is clearly
  // sideways, Panel navigates to the neighbouring view and keeps the outgoing
  // view on screen in a "ghost" layer beside it, so both move with the finger
  // like frames on a film strip. On release it either locks in or springs back.
  const LOCK_PX = 12; // movement before deciding sideways vs. scroll
  const COMMIT_FRACTION = 0.25; // drag this much of the screen to change view
  const FLICK_SPEED = 0.45; // ...or flick at least this fast (px/ms)
  const RUBBER = 0.3; // resistance at the ends
  const SETTLE_MS = 280;
  const EASE = "cubic-bezier(0.22, 0.8, 0.25, 1)";

  let film = null;

  const viewContainer = () => huiRoot()?.shadowRoot?.getElementById("view") || null;
  function currentViewEl(container) {
    if (!container) return null;
    const kids = [...container.children];
    const views = kids.filter((el) => el.tagName === "HUI-VIEW");
    if (views.length) return views[views.length - 1];
    const rest = kids.filter((el) => el.tagName !== "HUI-VIEW-BACKGROUND");
    return rest[rest.length - 1] || null;
  }

  /** Snapshot of how the dashboard background looks right now (resolved values). */
  function captureBackground(container) {
    const bg = container?.querySelector(":scope > hui-view-background");
    const source = bg || container;
    if (!source) return "";
    const cs = getComputedStyle(source);
    const props = [
      ["background-color", cs.backgroundColor],
      ["background-image", cs.backgroundImage],
      ["background-size", cs.backgroundSize],
      ["background-position", cs.backgroundPosition],
      ["background-repeat", cs.backgroundRepeat],
      ["opacity", bg ? cs.opacity : "1"],
    ];
    return props.map(([k, v]) => `${k}:${v};`).join("");
  }

  // The swipe happens on Panel's own full-screen "strip": both views are lifted
  // out of Home Assistant into a frame each (cards + a copy of that view's
  // background and theme), the frames slide side by side with the finger, and
  // the winning view is handed back to Home Assistant when it locks in. Nothing
  // depends on how Home Assistant lays out or animates its own container.
  function setX(el, x, transition) {
    if (!el) return;
    el.style.transition = transition || "";
    el.style.transform = x === null ? "" : `translate3d(${x}px,0,0)`;
    el.style.willChange = x === null ? "" : "transform";
  }

  /** Inline theme variables HA puts on the view container (per-view themes). */
  function themeVars(el) {
    if (!el?.style) return "";
    let out = "";
    for (let i = 0; i < el.style.length; i++) {
      const name = el.style[i];
      if (name.startsWith("--")) out += `${name}:${el.style.getPropertyValue(name)};`;
    }
    return out;
  }

  function backgroundOf(container) {
    if (container?.querySelector(":scope > hui-view-background")) return captureBackground(container);
    const bg = deepFind(huiRoot()?.shadowRoot, "hui-view-background");
    return bg ? captureBackground(bg.parentNode) : captureBackground(container);
  }

  function buildFrame(f, el, background, index) {
    const frame = document.createElement("div");
    frame.style.cssText =
      "position:absolute;top:0;left:0;width:100%;height:100%;overflow:hidden;" +
      `background:${f.pageBg || "transparent"};${f.theme}`;
    const backdrop = document.createElement("div");
    backdrop.style.cssText = `position:absolute;top:0;left:0;width:100%;height:100%;${background}`;
    const holder = document.createElement("div");
    // Same place and layout the view had inside Home Assistant (a flex column),
    // shifted if this view keeps a different amount of room for the page tab.
    const top = f.rect.top - tabSpace(f.fromIndex) + tabSpace(index);
    holder.style.cssText =
      `position:absolute;top:${top}px;left:${f.rect.left}px;width:${f.rect.width}px;` +
      "display:flex;flex-direction:column;";
    holder.appendChild(el);
    frame.append(backdrop, holder);
    const tab = tabView(index);
    if (tab) frame.appendChild(buildTab(tab, f.rect, "absolute"));
    f.strip.appendChild(frame);
    return { frame, backdrop, holder, el };
  }

  /** Decide what a sideways drag in `dir` (+1 next, -1 previous) does. */
  function planDrag(dir) {
    const list = views();
    const pos = currentPosition(list);
    if (dir > 0 && sidebarShown) return { kind: "sidebar-close" };
    if (dir < 0 && pos === 0) return { kind: sidebarShown ? "edge" : "sidebar-open" };
    let target = null;
    if (dir > 0 && pos >= 0 && pos < list.length - 1) target = list[pos + 1];
    if (dir < 0 && pos > 0) target = list[pos - 1];
    if (dir < 0 && pos === -1 && list.length) target = list[homePosition(list)]; // from a subview
    return target ? { kind: "film", target } : { kind: "edge" };
  }

  function startFilm(dir, plan) {
    const container = viewContainer();
    const oldEl = currentViewEl(container);
    if (!container || !oldEl) return null;
    const f = {
      dir,
      kind: plan.kind,
      target: plan.target,
      container,
      oldEl,
      dx: 0,
      width: window.innerWidth,
      swapped: false,
      phase: "drag",
      pending: null,
      fromUrl: location.pathname + location.search,
      fromIndex: currentIndex(),
    };
    if (plan.kind !== "film") return f; // edge / sidebar: a small rubber-band nudge
    f.rect = oldEl.getBoundingClientRect();
    f.theme = themeVars(container);
    f.background = backgroundOf(container);
    // Page colour behind the frames, should any gap show between them.
    f.pageBg = getComputedStyle(huiRoot()).getPropertyValue("--primary-background-color").trim();
    f.observer = new MutationObserver(() => onContainerChange(f));
    f.observer.observe(container, { childList: true });
    f.fallback = setTimeout(() => {
      if (!f.swapped) endFilm(f); // HA never swapped views: give up quietly
    }, 1500);
    navigateTo(viewUrl(plan.target));
    return f;
  }

  /** Runs (as a microtask, before paint) whenever HA swaps the view element. */
  function onContainerChange(f) {
    const el = currentViewEl(f.container);
    if (f.phase === "restore") {
      if (el === f.oldEl) endFilm(f); // old view is back where it belongs
      return;
    }
    if (f.swapped || !el || el === f.oldEl) return;
    f.swapped = true;
    clearTimeout(f.fallback);

    const strip = document.createElement("div");
    strip.style.cssText =
      "position:fixed;top:0;left:0;width:100vw;height:100vh;overflow:hidden;z-index:5;" +
      `pointer-events:none;background:${f.pageBg || "transparent"};`;
    (huiRoot()?.shadowRoot || document.body).appendChild(strip);
    f.strip = strip;
    f.oldFrame = buildFrame(f, f.oldEl, f.background, f.fromIndex);
    f.newFrame = buildFrame(f, el, backgroundOf(f.container), f.target.index);
    // HA sets the new view's background (and theme) a moment after the swap.
    const refresh = () => {
      if (film !== f || !f.newFrame) return;
      f.newFrame.backdrop.style.cssText =
        `position:absolute;top:0;left:0;width:100%;height:100%;${backgroundOf(f.container)}`;
      const theme = themeVars(f.container);
      if (theme) f.newFrame.frame.style.cssText += theme;
    };
    requestAnimationFrame(refresh);
    setTimeout(refresh, 120);
    setTimeout(refresh, 350);

    lastEvent = `film: strip with 2 frames (${f.dir > 0 ? "next" : "previous"})`;
    paintFilm(f);
    if (f.pending !== null) settleFilm(f, f.pending);
  }

  function paintFilm(f, transition) {
    const x = f.dx;
    if (f.kind === "film") {
      if (!f.swapped) return; // the strip appears as soon as HA has the new view
      // Old frame at x, new frame exactly one screen-width beside it.
      setX(f.oldFrame.frame, x, transition);
      setX(f.newFrame.frame, x + f.dir * f.width, transition);
    } else {
      setX(f.oldEl, x, transition);
    }
  }

  function dragFilm(f, rawDx) {
    // Only move in the direction the drag started; resist at the ends.
    let dx = f.dir > 0 ? Math.min(0, rawDx) : Math.max(0, rawDx);
    if (f.kind !== "film") dx *= RUBBER;
    f.dx = dx;
    paintFilm(f);
  }

  function animateFilm(f, x, done) {
    f.dx = x;
    paintFilm(f, `transform ${SETTLE_MS}ms ${EASE}`);
    setTimeout(done, SETTLE_MS + 20);
  }

  /** Give a view element back to Home Assistant's container. */
  function handBack(f, el) {
    if (el && el.parentNode !== f.container) f.container.appendChild(el);
  }

  function settleFilm(f, commit) {
    if (f.kind === "film" && !f.swapped) {
      f.pending = commit; // finish once HA has rendered the new view
      return;
    }
    f.pending = null;
    f.phase = "settling";
    if (f.kind !== "film") {
      animateFilm(f, 0, () => {
        endFilm(f);
        if (!commit) return;
        if (f.kind === "sidebar-open") showSidebar();
        else if (f.kind === "sidebar-close") hideSidebar();
      });
      return;
    }
    if (commit) {
      // Old view slides out, new view locks in, then goes back to HA.
      animateFilm(f, -f.dir * f.width, () => {
        handBack(f, f.newFrame.el);
        endFilm(f);
      });
    } else {
      // Spring back. HA still thinks the new view is showing, so give it back
      // and return to the original URL; HA then re-attaches the old view.
      animateFilm(f, 0, () => {
        f.phase = "restore";
        handBack(f, f.newFrame.el);
        navigateTo(f.fromUrl);
        f.fallback = setTimeout(() => {
          handBack(f, f.oldEl);
          endFilm(f);
        }, 800);
      });
    }
  }

  function endFilm(f) {
    clearTimeout(f.fallback);
    f.observer?.disconnect();
    for (const fr of [f.oldFrame, f.newFrame]) {
      if (fr && fr.el.parentNode === fr.holder) fr.holder.removeChild(fr.el);
    }
    f.strip?.remove();
    setX(f.oldEl, null);
    if (film === f) film = null;
    updateTab();
    updateDock();
  }

  // ---- Gestures ------------------------------------------------------------
  function gestureStart(x, y, ev) {
    lastActivity = Date.now();
    gesture = null;
    if (film) return; // still settling the previous swipe
    if (!active()) {
      lastEvent = "ignored: Panel not active here";
      return;
    }
    const blocked = swipeBlocked(ev.composedPath());
    if (blocked) {
      lastEvent = `ignored: ${blocked}`;
      return;
    }
    gesture = { x, y, locked: false, samples: [{ x, t: performance.now() }] };
  }

  function gestureMove(x, y, ev) {
    if (!gesture) return;
    lastActivity = Date.now();
    const dx = x - gesture.x;
    const dy = y - gesture.y;
    gesture.samples.push({ x, t: performance.now() });
    if (gesture.samples.length > 6) gesture.samples.shift();
    if (!gesture.locked) {
      if (Math.abs(dx) > LOCK_PX && Math.abs(dx) > SWIPE_RATIO * Math.abs(dy)) {
        gesture.locked = true;
        const dir = dx < 0 ? 1 : -1;
        film = startFilm(dir, planDrag(dir));
        if (!film) {
          gesture = null;
          return;
        }
        lastEvent = `dragging ${dir > 0 ? "→ next" : "→ previous"} (${film.kind})`;
      } else if (Math.abs(dy) > LOCK_PX) {
        gesture = null; // vertical: let the page scroll
        return;
      } else {
        return;
      }
    }
    if (ev.cancelable) ev.preventDefault(); // no vertical scrolling mid-swipe
    if (film) dragFilm(film, dx);
  }

  function gestureEnd(x, ev) {
    if (!gesture) return;
    const g = gesture;
    gesture = null;
    if (!g.locked || !film) return;
    // It was a swipe, not a tap: keep cards from acting on it.
    ev.stopPropagation();
    const swallowClick = (e) => {
      e.stopPropagation();
      e.preventDefault();
    };
    window.addEventListener("click", swallowClick, { capture: true, once: true });
    setTimeout(() => window.removeEventListener("click", swallowClick, { capture: true }), 400);

    const dx = x - g.x;
    const first = g.samples[0];
    const last = g.samples[g.samples.length - 1];
    const speed = (last.x - first.x) / Math.max(1, last.t - first.t); // px/ms, negative = left
    const towards = film.dir > 0 ? -dx : dx; // distance in the drag's direction
    const flick = film.dir > 0 ? -speed : speed;
    const needed = film.kind === "film" ? COMMIT_FRACTION * film.width : SWIPE_MIN_PX;
    const commit = towards > needed || (towards > 30 && flick > FLICK_SPEED);
    lastEvent = `${film.kind} ${commit ? "locked in" : "sprang back"} (dx ${Math.round(dx)}, ${flick.toFixed(2)} px/ms)`;
    settleFilm(film, commit);
  }

  function gestureCancel() {
    if (gesture?.locked && film) settleFilm(film, false);
    gesture = null;
  }

  const opts = { capture: true, passive: true };
  window.addEventListener(
    "touchstart",
    (ev) => {
      lastTouchAt = Date.now();
      if (ev.touches.length !== 1) {
        gestureCancel();
        return;
      }
      gestureStart(ev.touches[0].clientX, ev.touches[0].clientY, ev);
    },
    opts
  );
  window.addEventListener(
    "touchmove",
    (ev) => {
      const t = ev.touches[0];
      if (t) gestureMove(t.clientX, t.clientY, ev);
    },
    { capture: true, passive: false }
  );
  window.addEventListener(
    "touchend",
    (ev) => {
      lastTouchAt = Date.now();
      const t = ev.changedTouches[0];
      if (t) gestureEnd(t.clientX, ev);
    },
    { capture: true }
  );
  window.addEventListener("touchcancel", gestureCancel, opts);
  window.addEventListener(
    "mousedown",
    (ev) => {
      if (ev.button !== 0 || Date.now() - lastTouchAt < 1000) return;
      gestureStart(ev.clientX, ev.clientY, ev);
    },
    opts
  );
  window.addEventListener(
    "mousemove",
    (ev) => {
      if (Date.now() - lastTouchAt < 1000) return;
      if (gesture && !(ev.buttons & 1)) return gestureCancel();
      gestureMove(ev.clientX, ev.clientY, ev);
    },
    { capture: true, passive: false }
  );
  window.addEventListener(
    "mouseup",
    (ev) => {
      if (ev.button !== 0 || Date.now() - lastTouchAt < 1000) return;
      gestureEnd(ev.clientX, ev);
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
      wantHome = noViewInUrl();
    }
    wasOnDashboard = here;
    if (wantHome) openHome();
    applyStyles();
    updateTab();
    reportViews();
    updateDock();
    renderDebug();

    if (!active() || !cfg.idle_timeout || film || gesture) return;
    if (Date.now() - lastActivity < cfg.idle_timeout * 1000) return;
    lastActivity = Date.now();
    if (sidebarShown) hideSidebar();
    const list = views();
    const home = homePosition(list);
    const pos = currentPosition(list);
    if (list.length && pos !== home) goToView(list[home], pos >= 0 && pos < home ? 1 : -1);
  }

  /** Opened without a view in the URL: switch to the main page (once the views are known). */
  function openHome() {
    if (!onDashboard() || !noViewInUrl()) {
      wantHome = false; // left, or a view was picked meanwhile
      return;
    }
    const list = views();
    if (!list.length) return; // dashboard not loaded yet; try again next tick
    wantHome = false;
    const home = homePosition(list);
    if (home !== 0) navigateTo(viewUrl(list[home]));
  }

  // ---- This device ---------------------------------------------------------
  // A random ID kept in this browser (or app), plus a readable name, so the
  // device can be picked in Panel's options in Home Assistant.
  function storageGet(key) {
    try {
      return localStorage.getItem(key);
    } catch (_) {
      return null;
    }
  }
  function storageSet(key, value) {
    try {
      localStorage.setItem(key, value);
    } catch (_) {
      /* private mode etc.: the device just won't be remembered */
    }
  }

  function deviceKind() {
    const ua = navigator.userAgent;
    const iPad = /iPad/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    if (iPad) return "tablet";
    const mobile = navigator.userAgentData?.mobile || /Mobi|iPhone|iPod|Android|Silk|Kindle/i.test(ua);
    if (!mobile) return "desktop";
    const shortSide = Math.min(screen.width, screen.height);
    if (/iPhone|iPod/.test(ua)) return "phone";
    return shortSide >= 600 ? "tablet" : "phone";
  }

  function deviceName(kind) {
    const ua = navigator.userAgent;
    let model = "Computer";
    if (/iPad/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)) model = "iPad";
    else if (/iPhone/.test(ua)) model = "iPhone";
    else if (/Kindle|Silk|KF[A-Z]{2,}/.test(ua)) model = "Fire tablet";
    else if (/Android/.test(ua)) {
      const m = ua.match(/Android [\d.]+; ([^;)]+?)(?: Build|\))/);
      model = m && !/^K$/.test(m[1]) ? m[1].trim() : `Android ${kind}`;
    } else if (/Macintosh/.test(ua)) model = "Mac";
    else if (/Windows/.test(ua)) model = "Windows PC";
    else if (/CrOS/.test(ua)) model = "Chromebook";
    else if (/Linux/.test(ua)) model = "Linux";
    let app = "browser";
    if (/Home ?Assistant/i.test(ua) || window.externalApp || window.webkit?.messageHandlers?.externalBus)
      app = "Home Assistant app";
    else if (/Fully/i.test(ua)) app = "Fully Kiosk";
    else if (/Edg\//.test(ua)) app = "Edge";
    else if (/Firefox|FxiOS/.test(ua)) app = "Firefox";
    else if (/Chrome|CriOS/.test(ua)) app = "Chrome";
    else if (/Safari/.test(ua)) app = "Safari";
    return `${model} · ${app}`;
  }

  const device = (() => {
    const kind = deviceKind();
    let id = storageGet("panel_dashboard_device_id");
    if (!id) {
      id = crypto.randomUUID?.() || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
      storageSet("panel_dashboard_device_id", id);
    }
    // ?panel_device=Kitchen%20Tablet names this device (remembered).
    const given = new URLSearchParams(location.search).get("panel_device");
    if (given) storageSet("panel_dashboard_device_name", given.slice(0, 80));
    const name = storageGet("panel_dashboard_device_name") || deviceName(kind);
    return { id, kind, name };
  })();

  const loadConfig = (h) =>
    h.callWS({
      type: "panel_dashboard/config",
      device_id: device.id,
      device_name: device.name,
      device_kind: device.kind,
    });

  /** If Panel is this device's default, open it instead of the normal default dashboard. */
  function openAsDefault(h) {
    if (!cfg.default_here) {
      defaultNote = "no";
      return;
    }
    defaultNote = "yes";
    if (disabled) return;
    const normal = h.userData?.default_panel || h.systemData?.default_panel || h.defaultPanel || "lovelace";
    const [, first = "", second = ""] = startPath.split("/");
    // Only a fresh start on the default page: anything else was opened on purpose.
    if (second || (first !== "" && first !== normal) || first === cfg.url_path) return;
    const now = location.pathname.split("/")[1] || "";
    if (now !== "" && now !== normal) return; // already moved on
    defaultNote = "yes (opened Panel)";
    navigateTo(`/${cfg.url_path}${location.search}`);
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
      cfg = await loadConfig(h);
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
        cfg = await loadConfig(h);
      } catch (err) {
        console.warn("Panel: couldn't create the dashboard", err);
      }
    }

    const refresh = () => setTimeout(() => (applyStyles(), updateTab(), updateDock()), 0);
    window.addEventListener("location-changed", refresh);
    window.addEventListener("popstate", refresh);
    openAsDefault(h);
    setInterval(tick, TICK_MS);
    tick();
  }

  init();
})();
