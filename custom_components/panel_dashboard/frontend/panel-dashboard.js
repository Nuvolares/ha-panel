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
      `here: ${onDashboard()}  active: ${active()}  bare: ${bare()}  show on: ${(cfg?.show_on || []).join(", ") || "-"}  hui-root: ${!!huiRoot()}  edit: ${editMode()}`,
      `views: ${info.list.length} of ${info.total}  current: ${currentPosition(info.list) + 1}  main page: ${cfg ? homePosition(info.list) + 1 : "?"} (${cfg?.home_view || "first"})`,
      `  swipe order: ${info.list.map((v) => v.path).join(", ") || "-"}`,
      `  skipped: ${info.skipped.join(", ") || "none"}`,
      `sidebar shown: ${sidebarShown}  idle in: ${idleLeft}s`,
      `last gesture: ${lastEvent}`,
      `device: ${currentName()} (${device.kind}, app: ${appKind()}${forced ? ", forced with ?panel" : ""})  Panel default here: ${defaultNote}`,
      `page tab: ${!cfg?.tab?.enabled ? "off" : tabView(currentIndex()) ? `shown (${viewKey(allViews(), currentIndex())})` : `not on this view (${viewKey(allViews(), currentIndex())})`}`,
      `bottom menu: ${!cfg?.dock?.enabled ? "off" : dock ? `${dockState} (${dock.buttons.size} views, on scroll: ${cfg.dock.on_scroll})` : "hidden here"}`,
      `doorbell: ${!cfg?.bell?.enabled ? "off" : `${cfg.bell.entity} = ${bellPrev ?? "?"}  popup here: ${bellHere()}  open: ${!!bell}  sound: ${audioCtx?.state || "not ready"}`}`,
      `voice: ${!voiceCfg() ? `off (${cfg?.voice?.linked ? "turned off" : "no satellite linked to this device"})  stored link: ${storageGet(SAT_KEY) || "-"}` : `${cfg.voice.entities.satellite} = ${voiceState(cfg.voice, "satellite") || "?"}  card: ${voiceTurn?.phase || "-"}  found: ${Object.keys(cfg.voice.entities).join(", ")}`}`,
      `extras: timers ${timerList.length}  media: ${cfg?.voice?.entities?.media || "-"}  away in: ${(extras() || cfg?.voice)?.away_minutes ? Math.max(0, Math.round(((extras() || cfg.voice).away_minutes * 60000 - (Date.now() - presenceAt)) / 1000)) + "s" : "off"}  clock: ${!!clockEl}  dark: ${darkApplied ?? "untouched"}`,
      `someone there: ${presenceWhy}, ${Math.round((Date.now() - presenceAt) / 1000)}s ago  (clock check: ${extras() ? "linked" : cfg?.voice && appKind() === "vaca" ? "touch only, not linked" : "off on this device"})`,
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
  // Only where "Show Panel on" says (or with ?panel). Elsewhere a Panel dashboard
  // still loses Home Assistant's top bar ("bare"), but gets none of Panel's features.
  const active = () => !!cfg?.enabled && !disabled && supportedApp() && onDashboard() && !editMode();
  const bare = () => !!cfg?.enabled && !disabled && !supportedApp() && onDashboard() && !editMode();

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
      }
      /* only while a held-back page tab drops in */
      :host([panel-tab-anim]) #view {
        transition: padding-top 350ms cubic-bezier(0.22, 0.8, 0.25, 1) !important;
      }`,
    // A Panel dashboard where Panel doesn't run: just the cards, no top bar.
    bare: `
      :host { --header-height: 0px !important; }
      :host .header { display: none !important; }
      :host #view {
        padding-top: env(safe-area-inset-top) !important;
        min-height: 100vh !important;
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
    setStyle(huiRoot()?.shadowRoot, "bare", bare());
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
  // Swiping from a view without a tab to one with a tab, the new view first
  // arrives as if it had no tab (its cards line up with the old view's). Once
  // it has been on screen for a moment, the tab drops in and the cards make room.
  const TAB_REVEAL_DELAY = 1000;
  const TAB_REVEAL_MS = 350;
  let tabHeld = null; // index of the view whose tab is held back, or null
  let tabHeldTimer = null;

  /** The view if its tab is on screen now (not held back), else null. */
  const tabShown = (index) => (index === tabHeld ? null : tabView(index));
  const tabSpace = (index) => (tabShown(index) ? TAB_HEIGHT + TAB_GAP : 0);

  function clearTabHeld() {
    clearTimeout(tabHeldTimer);
    tabHeldTimer = null;
    tabHeld = null;
  }

  /** After a swipe settles: start the countdown if the view on screen is held. */
  function scheduleTabReveal() {
    clearTimeout(tabHeldTimer);
    tabHeldTimer = null;
    if (tabHeld == null) return;
    if (currentIndex() !== tabHeld) return clearTabHeld();
    tabHeldTimer = setTimeout(revealHeldTab, TAB_REVEAL_DELAY);
  }

  /** Drop the held tab in and move the cards down to make room, together. */
  function revealHeldTab() {
    tabHeldTimer = null;
    if (film || tabHeld == null) return;
    const root = huiRoot();
    if (currentIndex() !== tabHeld || !root) return clearTabHeld();
    tabHeld = null;
    root.setAttribute("panel-tab-anim", ""); // turns on the padding transition
    updateTab();
    const el = tabEl;
    if (el) {
      el.style.transform = "translate3d(0, calc(-100% - 16px), 0)";
      el.getBoundingClientRect(); // start from the tucked-away position
      el.style.transition = `transform ${TAB_REVEAL_MS}ms cubic-bezier(0.22, 0.8, 0.25, 1)`;
      el.style.transform = "";
    }
    setTimeout(() => {
      root.removeAttribute("panel-tab-anim");
      if (el) el.style.transition = "";
    }, TAB_REVEAL_MS + 50);
  }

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
      ?.callWS({ type: "panel_dashboard/views", url_path: cfg.url_path, views: views.slice(0, 100) })
      .catch((err) => console.debug("Panel: couldn't report views", err));
  }

  /** Show, refresh or remove the fixed tab for the view on screen. */
  function updateTab() {
    const root = huiRoot();
    const on = active();
    const index = on ? currentIndex() : -1;
    // Went somewhere else (menu, idle return...) before the held tab dropped in.
    if (tabHeld != null && !film && index !== tabHeld) clearTabHeld();
    const view = on ? tabShown(index) : null;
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

  /** `space`: the room this view keeps for the page tab while on the strip. */
  function buildFrame(f, el, background, space) {
    const frame = document.createElement("div");
    frame.style.cssText =
      "position:absolute;top:0;left:0;width:100%;height:100%;overflow:hidden;" +
      `background:${f.pageBg || "transparent"};${f.theme}`;
    const backdrop = document.createElement("div");
    backdrop.style.cssText = `position:absolute;top:0;left:0;width:100%;height:100%;${background}`;
    const holder = document.createElement("div");
    // Same place and layout the view had inside Home Assistant (a flex column),
    // shifted if this view keeps a different amount of room for the page tab.
    const top = f.rect.top - f.fromSpace + space;
    holder.style.cssText =
      `position:absolute;top:${top}px;left:${f.rect.left}px;width:${f.rect.width}px;` +
      "display:flex;flex-direction:column;";
    holder.appendChild(el);
    frame.append(backdrop, holder);
    f.strip.appendChild(frame);
    return { frame, backdrop, holder, el };
  }

  // The page tab doesn't ride along with the pages: it stays pinned to the top
  // of the screen. Leaving a view with a tab for one without, the tab and that
  // view's cards slide up together with the drag, so its cards end up level
  // with the next view's. From tab to tab the tab stays put and only its icon
  // and name change. (To a view with a tab from one without, no tab shows
  // while swiping: it drops in once the swipe has settled, see revealHeldTab.)
  // Springing back reverses it all.
  function buildFilmTabs(f) {
    const from = f.fromTab;
    const to = tabShown(f.target.index);
    if (!from) return null;
    const tabs = { from: null, to: null };
    // Added after the frames, so they sit above both.
    f.strip.appendChild((tabs.from = buildTab(from, f.rect, "absolute")));
    if (to) f.strip.appendChild((tabs.to = buildTab(to, f.rect, "absolute")));
    return tabs;
  }

  const clamp01 = (x) => Math.min(1, Math.max(0, x));

  function paintFilmTabs(f, transition) {
    const tabs = f.tabs;
    if (!tabs) return;
    const p = clamp01(Math.abs(f.dx) / f.width); // 0 = old view, 1 = new view
    const trans = transition ? `transform ${SETTLE_MS}ms ${EASE}, opacity ${SETTLE_MS}ms ${EASE}` : "";
    const set = (el, props) => {
      el.style.transition = trans;
      Object.assign(el.style, props);
    };
    if (tabs.to) {
      // Tab to tab: the old tab stays as the backdrop; its content fades out
      // over the first half of the drag, the new tab fades in over the second.
      for (const child of tabs.from.children) set(child, { opacity: String(1 - clamp01(p / 0.5)) });
      set(tabs.to, { opacity: String(clamp01((p - 0.5) / 0.5)) });
      return;
    }
    // Tab to no tab: tab and cards go up together, done 60% of the way across.
    const q = clamp01(p / 0.6);
    set(tabs.from, { transform: `translate3d(0, calc(${-q * 100}% - ${q * 16}px), 0)` });
    set(f.oldFrame.holder, { transform: q ? `translate3d(0, ${-q * f.fromSpace}px, 0)` : "" });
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
    // The page tab as it is now on the old view, before anything is held back.
    f.fromTab = tabShown(f.fromIndex);
    f.fromSpace = tabSpace(f.fromIndex);
    f.prevHeld = tabHeld;
    clearTimeout(tabHeldTimer); // no tab dropping in mid-swipe
    tabHeldTimer = null;
    // No tab → tab: the new view arrives without its tab (it drops in later).
    if (!f.fromTab && tabView(plan.target.index)) tabHeld = plan.target.index;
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
    f.oldFrame = buildFrame(f, f.oldEl, f.background, f.fromSpace);
    f.newFrame = buildFrame(f, el, backgroundOf(f.container), tabSpace(f.target.index));
    f.tabs = buildFilmTabs(f);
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
      paintFilmTabs(f, transition);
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
    if (f.kind === "film") {
      // Sprang back (or HA never switched): the old view keeps the tab state it had.
      if (currentIndex() === f.fromIndex) tabHeld = f.prevHeld;
      scheduleTabReveal();
    } else if (tabHeld != null) {
      scheduleTabReveal(); // a sidebar/edge nudge: restart the countdown
    }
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

  // ---- Doorbell popup ----------------------------------------------------------
  // When the doorbell rings: a ding-dong and a popup in the middle of the screen
  // with the camera. It shows the last picture until the live feed plays. Views
  // can opt out (e.g. a calendar page with its own doorbell feature); there it
  // neither pops up nor chimes.
  let bellPrev; // the doorbell entity's state at the last check (undefined = not looked yet)
  let bellTest = new URLSearchParams(location.search).has("panel_bell_test");
  let bell = null; // the open popup
  let audioCtx = null;
  const bellCfg = () => (cfg?.bell?.enabled ? cfg.bell : null);

  /** May the popup show on the view on screen? */
  function bellHere() {
    const b = bellCfg();
    if (!b || !active()) return false;
    const index = currentIndex();
    return !(b.hidden || []).includes(viewKey(allViews(), index));
  }

  /** Is the doorbell ringing right now (binary sensors etc.: while in the ring state)? */
  function bellRinging(b) {
    const st = hass()?.states?.[b.entity];
    if (!st || b.entity.startsWith("event.")) return false;
    return String(st.state).toLowerCase() === String(b.state || "on").trim().toLowerCase();
  }

  /** Did the doorbell start ringing since the last check? Event entities ring on every new event. */
  function bellStarted(b) {
    const st = hass()?.states?.[b.entity];
    const state = st ? String(st.state) : null;
    const prev = bellPrev;
    bellPrev = state;
    // Nothing on the first look (page load) or while the entity is missing.
    if (prev === undefined || state == null || state === prev) return false;
    if (state === "unavailable" || state === "unknown") return false;
    if (b.entity.startsWith("event.")) return prev !== null && prev !== "unavailable";
    const want = String(b.state || "on").trim().toLowerCase();
    return state.toLowerCase() === want && String(prev).toLowerCase() !== want;
  }

  function audio() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!audioCtx && AC) {
      try {
        audioCtx = new AC();
      } catch (_) {
        audioCtx = null;
      }
    }
    return audioCtx;
  }

  /** The same two-tone chime (ding … dong) as the Family Calendar: bell-like partials that fade out. */
  function dingDong(ctx, volume = 0.5) {
    const out = ctx.createGain();
    out.gain.value = volume;
    out.connect(ctx.destination);
    const strike = (freq, at) => {
      for (const [mult, amp, len] of [[1, 1, 1.9], [2, 0.25, 1.1], [3, 0.12, 0.7], [4.2, 0.06, 0.4]]) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sine";
        osc.frequency.value = freq * mult;
        gain.gain.setValueAtTime(0.0001, at);
        gain.gain.exponentialRampToValueAtTime(amp, at + 0.012);
        gain.gain.exponentialRampToValueAtTime(0.0001, at + len);
        osc.connect(gain).connect(out);
        osc.start(at);
        osc.stop(at + len + 0.05);
      }
    };
    const t = ctx.currentTime + 0.05;
    strike(659.25, t); // E5: ding
    strike(523.25, t + 0.6); // C5: dong
  }

  function playDingDong() {
    const ctx = audio();
    if (!ctx) return;
    const play = () => dingDong(ctx);
    if (ctx.state === "running") play();
    else ctx.resume().then(play).catch(() => {});
  }

  // Browsers only play sound after a touch on the page: get the chime ready on each touch.
  for (const type of ["pointerdown", "touchstart", "keydown"]) {
    window.addEventListener(
      type,
      () => {
        if (!bellCfg()?.sound) return;
        const ctx = audio();
        if (ctx?.state === "suspended") ctx.resume().catch(() => {});
      },
      { capture: true, passive: true }
    );
  }

  /** Picture until the live feed plays: the chosen one, or an image entity of the camera's device. */
  function bellStill(b) {
    const h = hass();
    const states = h?.states || {};
    let id = b.still && states[b.still] ? b.still : "";
    if (!id && b.camera) {
      const reg = h?.entities || {};
      const dev = reg[b.camera]?.device_id;
      const imgs = dev
        ? Object.values(reg)
            .filter((e) => e.device_id === dev && e.entity_id.startsWith("image.") && states[e.entity_id])
            .map((e) => e.entity_id)
        : [];
      const rank = (x) =>
        /snapshot|last|event|ring|ding|doorbell|motion|thumbnail/i.test(`${x} ${states[x]?.attributes.friendly_name || ""}`)
          ? 0
          : 1;
      id = imgs.sort((a, c) => rank(a) - rank(c))[0] || (states[b.camera] ? b.camera : "");
    }
    return id ? states[id]?.attributes.entity_picture || "" : "";
  }

  /** Is the live picture really playing (video frames, or the MJPEG stream)? */
  function bellPlaying(el) {
    if (el._img) return el.complete && el.naturalWidth > 0;
    const video = deepFind(el.shadowRoot || el, "video");
    if (video) return video.readyState >= 2 && video.currentTime > 0;
    const img = deepFind(el.shadowRoot || el, "img");
    return !!(img && img.complete && img.naturalWidth > 0 && /camera_proxy_stream/.test(img.src));
  }

  const BELL_CSS = `
    :host { all: initial; }
    .back { position: fixed; inset: 0; z-index: 9000; display: flex; align-items: center; justify-content: center;
      padding: 16px; box-sizing: border-box; background: rgba(0,0,0,.55);
      -webkit-backdrop-filter: blur(6px); backdrop-filter: blur(6px);
      font-family: var(--paper-font-body1_-_font-family, Roboto, system-ui, sans-serif); color: #fff;
      animation: fade .2s ease-out; }
    .card { width: min(92vw, 960px); max-height: 92vh; display: flex; flex-direction: column; overflow: hidden;
      border-radius: 18px; background: rgba(38,40,52,.82); border: .5px solid rgba(255,255,255,.14);
      -webkit-backdrop-filter: blur(20px) saturate(1.6); backdrop-filter: blur(20px) saturate(1.6);
      box-shadow: 0 16px 60px rgba(0,0,0,.55); animation: pop .25s cubic-bezier(.2,.9,.3,1.2); }
    .head { display: flex; align-items: center; gap: 10px; padding: 12px 12px 12px 18px; font-size: 18px; font-weight: 600; }
    .head ha-icon { --mdc-icon-size: 26px; color: #ffcc66; animation: ring 1.2s ease-in-out infinite; transform-origin: 50% 10%; }
    .head small { font-weight: 400; opacity: .65; font-size: 14px; }
    .grow { flex: 1; }
    .close { border: none; background: rgba(255,255,255,.12); color: #fff; width: 44px; height: 44px; border-radius: 50%;
      display: flex; align-items: center; justify-content: center; cursor: pointer; }
    .close ha-icon { --mdc-icon-size: 24px; color: #fff; animation: none; }
    .stage { position: relative; aspect-ratio: 16 / 9; background: #000; overflow: hidden; }
    .stage > .feed { position: absolute; inset: 0; width: 100%; height: 100%; display: block; object-fit: contain; }
    .stage > .still { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; z-index: 1;
      transition: opacity .5s ease; pointer-events: none; }
    .stage.live > .still { opacity: 0; }
    .wait { position: absolute; right: 10px; bottom: 10px; z-index: 2; display: flex; align-items: center; gap: 6px;
      padding: 4px 10px; border-radius: 999px; background: rgba(0,0,0,.55); font-size: 13px; transition: opacity .4s; }
    .wait i { width: 8px; height: 8px; border-radius: 50%; background: #fff; animation: blink 1s ease-in-out infinite; }
    .stage.live > .wait { opacity: 0; }
    .none { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; }
    .none ha-icon { --mdc-icon-size: 96px; opacity: .6; }
    @keyframes fade { from { opacity: 0; } }
    @keyframes pop { from { transform: scale(.92); opacity: 0; } }
    @keyframes ring { 0%, 50%, 100% { transform: rotate(0); } 10%, 30% { transform: rotate(14deg); } 20%, 40% { transform: rotate(-14deg); } }
    @keyframes blink { 50% { opacity: .25; } }
    @media (prefers-reduced-motion: reduce) { .back, .card, .head ha-icon, .wait i { animation: none; } }
  `;

  function bellTime() {
    try {
      return new Date().toLocaleTimeString(hass()?.locale?.language || undefined, { hour: "numeric", minute: "2-digit" });
    } catch (_) {
      return "";
    }
  }

  /** Open (or re-arm) the popup for `seconds`. */
  async function openBell(b) {
    const until = Date.now() + (Number(b.hold) || 60) * 1000;
    if (bell) {
      bell.until = until;
      bell.time.textContent = `${bell.name} · ${bellTime()}`;
      return;
    }
    const host = document.createElement("div");
    host.className = "panel-dashboard-doorbell";
    host.setAttribute("data-panel-noswipe", "");
    const shadow = host.attachShadow({ mode: "open" });
    const name = (b.camera && hass()?.states?.[b.camera]?.attributes.friendly_name) || "Doorbell";
    shadow.innerHTML = `<style>${BELL_CSS}</style>
      <div class="back"><div class="card" role="dialog" aria-label="Someone's at the door">
        <div class="head"><ha-icon icon="mdi:doorbell-video"></ha-icon><span>Someone's at the door</span>
          <small class="time"></small><span class="grow"></span>
          <button class="close" aria-label="Close"><ha-icon icon="mdi:close"></ha-icon></button></div>
        <div class="stage"></div></div></div>`;
    const back = shadow.querySelector(".back");
    const stage = shadow.querySelector(".stage");
    const time = shadow.querySelector(".time");
    time.textContent = `${name} · ${bellTime()}`;
    const me = { host, stage, time, name, until, feed: null, poll: null };
    bell = me;
    back.addEventListener("click", (ev) => {
      if (ev.target === back) closeBell(); // tap outside the card
    });
    shadow.querySelector(".close").addEventListener("click", () => closeBell());
    document.body.appendChild(host);

    if (!b.camera) {
      stage.innerHTML = `<div class="none"><ha-icon icon="mdi:bell-ring-outline"></ha-icon></div>`;
      return;
    }
    // The last picture first, until the stream plays.
    const still = bellStill(b);
    if (still) {
      const img = document.createElement("img");
      img.className = "still";
      img.alt = "";
      img.src = still;
      stage.appendChild(img);
    }
    stage.insertAdjacentHTML("beforeend", `<span class="wait"><i></i>Live in a moment…</span>`);
    // The live feed: Home Assistant's own camera card (WebRTC/HLS), else the MJPEG stream.
    let el = null;
    try {
      const helpers = await window.loadCardHelpers?.();
      el = helpers
        ? await helpers.createCardElement({
            type: "picture-entity",
            entity: b.camera,
            camera_view: "live",
            show_name: false,
            show_state: false,
            tap_action: { action: "none" },
            hold_action: { action: "none" },
          })
        : null;
    } catch (_) {
      el = null;
    }
    if (bell !== me) return; // closed meanwhile
    if (!el) {
      el = document.createElement("img");
      el._img = true;
      el.src = `/api/camera_proxy_stream/${b.camera}?token=${hass()?.states?.[b.camera]?.attributes.access_token || ""}`;
    } else {
      el.hass = hass();
    }
    el.classList.add("feed");
    me.feed = el;
    stage.prepend(el);
    const t0 = Date.now();
    me.poll = setInterval(() => {
      if (bell !== me || Date.now() - t0 > 60000) return clearInterval(me.poll);
      if (bellPlaying(el)) {
        stage.classList.add("live");
        clearInterval(me.poll);
      }
    }, 250);
  }

  function closeBell() {
    if (!bell) return;
    clearInterval(bell.poll);
    bell.host.remove(); // stops the stream
    bell = null;
  }

  /** Called every tick: start, keep or end the popup. */
  function bellCheck() {
    const b = bellCfg();
    if (!b) {
      closeBell();
      return;
    }
    let rang = bellStarted(b);
    if (bellTest && bellHere() && views().length) {
      bellTest = false; // ?panel_bell_test: ring once, as if someone pressed the button
      rang = true;
    }
    if (rang && bellHere()) {
      lastActivity = Date.now(); // a ring counts as use: no idle return under the popup
      if (b.sound) playDingDong();
      openBell(b);
    }
    if (!bell) return;
    // Away from Panel, or swiped to a view without the popup: close it.
    if (!bellHere()) return closeBell();
    if (Date.now() > bell.until && !bellRinging(b)) return closeBell();
    if (bell.feed && !bell.feed._img) bell.feed.hass = hass();
  }

  // ---- Voice assistant -------------------------------------------------------
  // For a tablet that is also a voice satellite (e.g. the View Assist Companion
  // App): status icons while it is muted, on do not disturb or sounding an alarm,
  // and a card showing listening → what it heard → the reply, which fades out.
  const VOICE_ACTIVE = new Set(["listening", "processing", "responding"]);
  const VOICE_LABEL = { listening: "Listening…", processing: "Thinking…", responding: "Answering", idle: "" };
  let voiceTest = new URLSearchParams(location.search).has("panel_voice_test") ? null : undefined;
  let voiceUi = null; // { host, icons, card, ... } while shown
  let voiceTurn = null; // the conversation on screen: { phase, stt, tts, until, heard }
  let voiceIconsKey = "";
  let voiceDismissed = false; // card tapped away during this conversation
  const voiceCfg = () => (cfg?.voice?.enabled && cfg.voice.entities?.satellite ? cfg.voice : null);

  /** ?panel_voice_test plays a made-up exchange instead of reading the satellite. */
  function voiceTestState(role) {
    if (voiceTest === undefined || voiceTest === null) return undefined;
    const t = Date.now() - voiceTest;
    const phase = t < 2500 ? "listening" : t < 5000 ? "processing" : t < 9000 ? "responding" : "idle";
    if (role === "satellite") return phase;
    if (role === "stt") return "Turn on the kitchen lights";
    if (role === "tts") return "Done. The kitchen lights are on.";
    if (role === "mute") return t < 9000 ? "on" : "off";
    if (role === "dnd" || role === "alarm") return "off";
    return undefined;
  }

  /** The state of the satellite's entity with this role ("" if it has none). */
  function voiceState(v, role) {
    const fake = voiceTestState(role);
    if (fake !== undefined) return fake;
    const id = v.entities[role];
    const st = id ? hass()?.states?.[id]?.state : undefined;
    return st == null || st === "unknown" || st === "unavailable" ? "" : String(st);
  }

  const VOICE_CSS = `
    :host { all: initial; }
    .icons { position: fixed; z-index: 8800; display: flex; gap: 8px; pointer-events: none;
      font-family: var(--paper-font-body1_-_font-family, Roboto, system-ui, sans-serif); }
    .icons.top_right { top: 12px; right: 12px; }
    .icons.top_left { top: 12px; left: 12px; }
    .icons.bottom_right { bottom: 12px; right: 12px; }
    .icons.bottom_left { bottom: 12px; left: 12px; }
    .chip { pointer-events: auto; width: 44px; height: 44px; border-radius: 50%; border: none; padding: 0; cursor: pointer;
      display: flex; align-items: center; justify-content: center; color: #fff;
      background: rgba(38,40,52,.72); border: .5px solid rgba(255,255,255,.16);
      -webkit-backdrop-filter: blur(14px); backdrop-filter: blur(14px); box-shadow: 0 4px 18px rgba(0,0,0,.35);
      animation: fade .25s ease-out; }
    .chip ha-icon { --mdc-icon-size: 24px; }
    .chip.mute ha-icon { color: #ff6b6b; }
    .chip.dnd ha-icon { color: #ffb74d; }
    .chip.alarm { background: rgba(220,50,50,.85); animation: fade .25s ease-out, throb 1s ease-in-out infinite; }
    .card { position: fixed; left: 50%; z-index: 8900; box-sizing: border-box; width: min(92vw, 640px);
      transform: translateX(-50%); display: flex; align-items: center; gap: 16px; padding: 14px 20px 14px 14px;
      border-radius: 22px; color: #fff; background: rgba(38,40,52,.84); border: .5px solid rgba(255,255,255,.14);
      -webkit-backdrop-filter: blur(20px) saturate(1.6); backdrop-filter: blur(20px) saturate(1.6);
      box-shadow: 0 16px 50px rgba(0,0,0,.5); cursor: pointer;
      font-family: var(--paper-font-body1_-_font-family, Roboto, system-ui, sans-serif);
      transition: opacity .6s ease, transform .6s ease; animation: rise .3s cubic-bezier(.2,.9,.3,1.15); }
    .card.out { opacity: 0; transform: translate(-50%, 24px); }
    .orb { position: relative; flex: none; width: 52px; height: 52px; border-radius: 50%;
      background: radial-gradient(circle at 35% 30%, #6fdcff, #18bcf2 55%, #0b7fb0); }
    .orb::before, .orb::after { content: ""; position: absolute; inset: 0; border-radius: 50%; border: 2px solid #18bcf2; opacity: 0; }
    .listening .orb::before { animation: ring 1.6s ease-out infinite; }
    .listening .orb::after { animation: ring 1.6s ease-out .8s infinite; }
    .processing .orb { background: conic-gradient(from 0deg, #18bcf2, rgba(24,188,242,.1) 70%, #18bcf2);
      animation: spin 1s linear infinite; }
    .processing .orb::before { opacity: 1; inset: 6px; border: none; background: rgba(38,40,52,1); }
    .bars { position: absolute; inset: 0; display: none; align-items: center; justify-content: center; gap: 4px; }
    .responding .bars, .idle.answered .bars { display: flex; }
    .bars i { width: 4px; height: 12px; border-radius: 2px; background: #fff; }
    .responding .bars i { animation: eq .9s ease-in-out infinite; }
    .bars i:nth-child(2) { animation-delay: .15s; } .bars i:nth-child(3) { animation-delay: .3s; } .bars i:nth-child(4) { animation-delay: .45s; }
    .text { min-width: 0; flex: 1; display: flex; flex-direction: column; gap: 4px; }
    .label { font-size: 13px; letter-spacing: .04em; text-transform: uppercase; opacity: .6; }
    .said { font-size: 20px; font-style: italic; opacity: .85; }
    .said:not(:empty)::before { content: "“"; } .said:not(:empty)::after { content: "”"; }
    .reply { font-size: 20px; font-weight: 500; line-height: 1.35; max-height: 4.1em; overflow: hidden; }
    .said:empty, .reply:empty, .label:empty { display: none; }
    .card.has-acts { width: min(96vw, 820px); }
    .acts { flex: none; display: flex; gap: 12px; }
    .idle .acts { display: none; }
    .act { min-width: 120px; height: 72px; border-radius: 36px; padding: 0 22px; cursor: pointer; color: #fff;
      display: flex; align-items: center; justify-content: center; gap: 8px;
      font: 600 19px var(--paper-font-body1_-_font-family, Roboto, system-ui, sans-serif);
      background: rgba(255,255,255,.14); border: 1px solid rgba(255,255,255,.24); touch-action: manipulation; }
    .act:active { transform: scale(.95); background: rgba(255,255,255,.24); }
    .act[hidden] { display: none; }
    .act ha-icon { --mdc-icon-size: 30px; }
    .act.mute { background: rgba(255,107,107,.18); border-color: rgba(255,107,107,.45); }
    .act.mute ha-icon { color: #ff8a8a; }
    @keyframes fade { from { opacity: 0; } }
    @keyframes rise { from { opacity: 0; transform: translate(-50%, 24px); } }
    @keyframes ring { from { transform: scale(1); opacity: .9; } to { transform: scale(1.7); opacity: 0; } }
    @keyframes spin { to { transform: rotate(360deg); } }
    @keyframes eq { 0%, 100% { height: 8px; } 50% { height: 26px; } }
    @keyframes throb { 50% { transform: scale(1.12); } }
    @media (prefers-reduced-motion: reduce) { .orb, .orb::before, .orb::after, .bars i, .chip, .card { animation: none !important; } }
  `;

  function voiceMount(v) {
    if (voiceUi) return voiceUi;
    const host = document.createElement("div");
    host.className = "panel-dashboard-voice";
    host.setAttribute("data-panel-noswipe", "");
    const shadow = host.attachShadow({ mode: "open" });
    shadow.innerHTML = `<style>${VOICE_CSS}${EXTRAS_CSS}</style><div class="icons"><span class="st"></span><span class="tm"></span></div>`;
    const icons = shadow.querySelector(".icons");
    icons.addEventListener("click", (ev) => {
      const pill = ev.target.closest?.(".timer");
      if (pill) return timerTapped(pill.dataset.id);
      const role = ev.target.closest?.(".chip")?.dataset.role;
      if (!role) return;
      if (voiceTest !== undefined) return; // nothing real to switch off in the test
      const id = v.entities[role];
      if (id) hass()?.callService("switch", "turn_off", { entity_id: id }).catch(() => {});
    });
    document.body.appendChild(host);
    voiceUi = {
      host,
      shadow,
      icons,
      st: shadow.querySelector(".st"),
      tm: shadow.querySelector(".tm"),
      card: null,
      media: null,
    };
    timersKey = "";
    mediaKey = "";
    return voiceUi;
  }

  function voiceUnmount() {
    voiceUi?.host.remove();
    voiceUi = null;
    voiceTurn = null;
    voiceIconsKey = "";
  }

  function voiceIcons(v, ui) {
    const on = (role) => v.icons && voiceState(v, role) === "on";
    const chips = [
      ["alarm", "mdi:alarm-light", "Alarm: tap to stop"],
      ["mute", "mdi:microphone-off", "Muted: tap to unmute"],
      ["dnd", "mdi:minus-circle", "Do not disturb: tap to turn off"],
    ].filter(([role]) => on(role));
    const key = `${v.corner}|${chips.map((c) => c[0]).join(",")}`;
    if (key === voiceIconsKey) return;
    voiceIconsKey = key;
    ui.icons.className = `icons ${v.corner}`;
    ui.st.innerHTML = chips
      .map(([role, icon, title]) => `<button class="chip ${role}" data-role="${role}" title="${title}" aria-label="${title}"><ha-icon icon="${icon}"></ha-icon></button>`)
      .join("");
  }

  function voiceCard(ui) {
    if (ui.card) return ui.card;
    const card = document.createElement("div");
    card.className = "card listening";
    card.setAttribute("role", "status");
    card.innerHTML = `<div class="orb"><div class="bars"><i></i><i></i><i></i><i></i></div></div>
      <div class="text"><div class="label"></div><div class="said"></div><div class="reply"></div></div>
      <div class="acts">
        <button class="act stop" data-act="stop" title="Stop" aria-label="Stop"><ha-icon icon="mdi:stop"></ha-icon>Stop</button>
        <button class="act mute" data-act="mute" title="Stop and mute the microphone" aria-label="Stop and mute the microphone"><ha-icon icon="mdi:microphone-off"></ha-icon>Mute</button>
      </div>`;
    card.addEventListener("click", (ev) => {
      // VACA's interrupt only cuts a spoken reply; it does not end listening.
      // Muting the mic does, so Stop mutes briefly and unmutes again, and
      // Mute leaves the mic off (the red mute chip turns it back on).
      const act = ev.target.closest?.(".act")?.dataset.act;
      const v = voiceCfg();
      if (act && v && voiceTest === undefined) {
        const call = (domain, service, role) =>
          v.entities[role] && hass()?.callService(domain, service, { entity_id: v.entities[role] }).catch(() => {});
        call("button", "press", "interrupt");
        if (act === "mute") call("switch", "turn_on", "mute");
        else if (voiceState(v, "mute") !== "on") {
          call("switch", "turn_on", "mute");
          setTimeout(() => call("switch", "turn_off", "mute"), 1500);
        }
      }
      voiceDismissed = true; // stays away until the satellite is quiet again
      voiceClose(true);
    });
    card.style.bottom = `${bottomOffset()}px`;
    ui.shadow.appendChild(card);
    ui.card = card;
    return card;
  }

  function voiceClose(now = false) {
    const card = voiceUi?.card;
    if (!card) return;
    voiceUi.card = null;
    voiceTurn = null;
    if (now) return card.remove();
    card.classList.add("out");
    setTimeout(() => card.remove(), 650);
  }

  /** Called often: icons, and start, follow or end the card. */
  function voiceCheck() {
    const v = voiceCfg();
    if (!v || !active()) {
      if (voiceUi) voiceUnmount();
      return;
    }
    if (voiceTest === null && views().length) voiceTest = Date.now(); // start the test once the page is up
    if (voiceTest && Date.now() - voiceTest > 9000 + v.hold * 1000 + 1000) voiceTest = undefined;
    const ui = voiceMount(v);
    voiceIcons(v, ui);

    const phase = voiceState(v, "satellite");
    if (!VOICE_ACTIVE.has(phase)) voiceDismissed = false;
    else if (voiceDismissed) return;
    if (VOICE_ACTIVE.has(phase)) {
      lastActivity = Date.now(); // talking counts as use: no idle return mid-sentence
      // A new turn: first wake, or listening again after a reply (follow-up question).
      if (!voiceTurn || (phase === "listening" && voiceTurn.phase !== "listening")) {
        voiceTurn = { phase, stt: "", tts: "", until: 0, heard: false, answered: false };
      }
      voiceTurn.phase = phase;
      voiceTurn.until = 0;
      if (phase !== "listening") {
        voiceTurn.heard = true;
        voiceTurn.stt = voiceState(v, "stt");
      }
      if (phase === "responding") {
        voiceTurn.answered = true;
        voiceTurn.tts = voiceState(v, "tts");
      }
    } else if (voiceTurn) {
      if (!voiceTurn.until) {
        // Gone quiet: hold the reply, but drop a wake with nothing heard quickly.
        if (voiceTurn.answered) voiceTurn.tts = voiceState(v, "tts");
        voiceTurn.until = Date.now() + (voiceTurn.heard ? v.hold * 1000 : 1500);
        voiceTurn.phase = "idle";
      }
      if (Date.now() > voiceTurn.until) return voiceClose();
    }
    if (!voiceTurn) return;

    const card = voiceCard(ui);
    const test = voiceTest !== undefined;
    const stopBtn = card.querySelector(".act.stop");
    const muteBtn = card.querySelector(".act.mute");
    const canStop = test || !!(v.entities.interrupt || v.entities.mute);
    const canMute = test || !!v.entities.mute;
    if (stopBtn.hidden !== !canStop) stopBtn.hidden = !canStop;
    if (muteBtn.hidden !== !canMute) muteBtn.hidden = !canMute;
    const cls = `card ${voiceTurn.phase}${voiceTurn.answered ? " answered" : ""}${canStop || canMute ? " has-acts" : ""}`;
    if (card.className !== cls) card.className = cls;
    const label = card.querySelector(".label");
    const said = card.querySelector(".said");
    const reply = card.querySelector(".reply");
    const want = {
      label: VOICE_LABEL[voiceTurn.phase] ?? "",
      said: v.text ? voiceTurn.stt : "",
      reply: v.text ? voiceTurn.tts : "",
    };
    if (label.textContent !== want.label) label.textContent = want.label;
    if (said.textContent !== want.said) said.textContent = want.said;
    if (reply.textContent !== want.reply) reply.textContent = want.reply;
  }

  // ---- Tablet extras -----------------------------------------------------------
  // Timers, the now-playing bar, the away clock, approach and two-finger gestures,
  // dark mode by light level, plus messages and views pushed from Home Assistant.
  const extras = () => (cfg?.voice?.linked && cfg.voice.entities?.satellite ? cfg.voice : null);
  let timersKey = "";
  let mediaKey = "";
  let timerList = []; // [{ id, name, left, total, active }] as last fetched
  let timerFetchedAt = 0;
  let timerSeen = new Map(); // id -> { left, active, name } from the previous fetch
  let timerArmed = { id: null, until: 0 }; // first tap on a pill asks, the second cancels
  let presenceAt = Date.now(); // last sign of someone: touch, motion, approach, talking
  let presenceWhy = "start";
  let lastMotionSeen = null; // VACA's last_motion time when last looked at
  function seen(why) {
    presenceAt = Date.now();
    presenceWhy = why;
  }
  let awayShown = false;
  let clockEl = null;
  let lastGesture; // the gesture/proximity event entities' state at the last look
  let lastProximity;
  let darkApplied = null; // null: we haven't changed the theme; else the dark value we set
  let darkOriginal; // the browser's own dark setting before we changed it
  let darkCandidate = null;
  let darkSince = 0;
  let pendingView = null; // a view to show once the dashboard has loaded
  let pendingTitle = ""; // its title, for when this Panel names it differently
  let mediaPausedAt = 0;
  let messagesEl = null;

  for (const type of ["pointerdown", "touchstart", "keydown"]) {
    window.addEventListener(type, () => seen("touch"), { capture: true, passive: true });
  }

  /** Bottom edge for floating cards: above the bottom menu when it shows. */
  function bottomOffset() {
    const dockOn = !!dock && dockState !== "hidden" && cfg?.dock?.enabled;
    return dockOn ? dockSize() + 36 : 24;
  }

  const EXTRAS_CSS = `
    .st, .tm { display: contents; }
    .timer { pointer-events: auto; height: 44px; box-sizing: border-box; padding: 0 16px 0 12px; border-radius: 22px;
      display: flex; align-items: center; gap: 8px; color: #fff; cursor: pointer; border: .5px solid rgba(255,255,255,.16);
      background: rgba(38,40,52,.72); -webkit-backdrop-filter: blur(14px); backdrop-filter: blur(14px);
      box-shadow: 0 4px 18px rgba(0,0,0,.35); font: 600 18px/1 var(--paper-font-body1_-_font-family, Roboto, system-ui, sans-serif);
      font-variant-numeric: tabular-nums; animation: fade .25s ease-out; }
    .timer ha-icon { --mdc-icon-size: 22px; color: #18bcf2; }
    .timer small { font-weight: 400; opacity: .7; font-size: 14px; }
    .timer.paused { opacity: .6; }
    .timer.ask { background: rgba(200,60,60,.85); }
    .timer.ask ha-icon { color: #fff; }
    .media { position: fixed; right: 16px; z-index: 8850; box-sizing: border-box; width: min(42vw, 380px);
      display: flex; align-items: center; gap: 12px; padding: 8px 10px 8px 8px; border-radius: 18px; color: #fff;
      background: rgba(38,40,52,.84); border: .5px solid rgba(255,255,255,.14);
      -webkit-backdrop-filter: blur(20px) saturate(1.6); backdrop-filter: blur(20px) saturate(1.6);
      box-shadow: 0 10px 36px rgba(0,0,0,.45); animation: fade .3s ease-out;
      font-family: var(--paper-font-body1_-_font-family, Roboto, system-ui, sans-serif); }
    .media .art { flex: none; width: 52px; height: 52px; border-radius: 10px; background: rgba(255,255,255,.1) center/cover;
      display: flex; align-items: center; justify-content: center; }
    .media .art ha-icon { --mdc-icon-size: 28px; opacity: .7; }
    .media .info { min-width: 0; flex: 1; }
    .media .t, .media .a { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .media .t { font-size: 16px; font-weight: 600; }
    .media .a { font-size: 13px; opacity: .7; margin-top: 2px; }
    .media button { flex: none; width: 40px; height: 40px; border-radius: 50%; border: none; cursor: pointer; padding: 0;
      display: flex; align-items: center; justify-content: center; color: #fff; background: rgba(255,255,255,.1); }
    .media button.pp { width: 46px; height: 46px; background: #18bcf2; }
    .media button ha-icon { --mdc-icon-size: 22px; }
  `;

  // -- Push channel: views and messages sent from Home Assistant --
  function onPush(msg) {
    if (!msg || !cfg?.enabled || disabled) return;
    if (msg.type === "navigate") {
      presenceAt = Date.now();
      hideClock();
      pendingView = String(msg.view || "");
      pendingTitle = String(msg.title || "");
      if (!onDashboard()) navigateTo(`/${cfg.url_path}${location.search}`);
      showPendingView();
    } else if (msg.type === "message") {
      if (onDashboard()) showMessage(msg);
    } else if (msg.type === "linked") {
      if (storageGet(SAT_KEY) !== msg.satellite) onLinked(msg.satellite);
    }
  }

  /** The view index for a key, path, title or "__home__"; -1 if none. */
  function findView(target) {
    const all = allViews();
    const list = views();
    if (!all.length) return -1;
    if (target === "__home__") return list.length ? list[homePosition(list)].index : 0;
    const t = target.trim().toLowerCase();
    const tidy = (s) => String(s ?? "").replace(/[^\p{L}\p{N}\s'&-]+/gu, " ").replace(/\s+/g, " ").trim().toLowerCase();
    let i = all.findIndex((v, n) => viewKey(all, n) === target);
    if (i === -1) i = all.findIndex((v) => v.path != null && String(v.path).toLowerCase() === t);
    if (i === -1) i = all.findIndex((v) => tidy(v.title) === tidy(target));
    return i;
  }

  function showPendingView() {
    if (pendingView == null || !onDashboard() || !views().length) return;
    let index = findView(pendingView);
    if (index < 0 && pendingTitle) index = findView(pendingTitle);
    pendingView = null;
    pendingTitle = "";
    if (index < 0) return;
    lastActivity = Date.now(); // no idle return straight away
    if (index !== currentIndex()) goToView({ path: segmentFor(allViews(), index) }, 1);
  }

  const MSG_CSS = `
    :host { all: initial; }
    .stack { position: fixed; top: 64px; left: 50%; transform: translateX(-50%); z-index: 8950; width: min(92vw, 560px);
      display: flex; flex-direction: column; gap: 10px; pointer-events: none;
      font-family: var(--paper-font-body1_-_font-family, Roboto, system-ui, sans-serif); }
    .msg { pointer-events: auto; cursor: pointer; display: flex; align-items: center; gap: 14px; padding: 14px 18px;
      border-radius: 18px; color: #fff; background: rgba(38,40,52,.88); border: .5px solid rgba(255,255,255,.14);
      -webkit-backdrop-filter: blur(20px) saturate(1.6); backdrop-filter: blur(20px) saturate(1.6);
      box-shadow: 0 12px 40px rgba(0,0,0,.5); animation: drop .3s cubic-bezier(.2,.9,.3,1.15);
      transition: opacity .4s ease, transform .4s ease; }
    .msg.out { opacity: 0; transform: translateY(-16px); }
    .msg ha-icon { --mdc-icon-size: 30px; color: #18bcf2; flex: none; }
    .msg.alarm { background: rgba(170,40,40,.92); }
    .msg.alarm ha-icon { color: #fff; animation: shake 1s ease-in-out infinite; }
    .msg b { display: block; font-size: 17px; margin-bottom: 2px; }
    .msg span { font-size: 17px; line-height: 1.35; white-space: pre-line; }
    .msg.alarm b, .msg.alarm span { font-size: 22px; }
    @keyframes drop { from { opacity: 0; transform: translateY(-16px); } }
    @keyframes shake { 0%, 50%, 100% { transform: rotate(0); } 10%, 30% { transform: rotate(14deg); } 20%, 40% { transform: rotate(-14deg); } }
    @media (prefers-reduced-motion: reduce) { .msg, .msg ha-icon { animation: none !important; } }
  `;

  function chime(volume = 0.35) {
    const ctx = audio();
    if (!ctx) return;
    const play = () => {
      const t = ctx.currentTime + 0.03;
      for (const [freq, at] of [[880, 0], [1318.5, 0.18]]) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sine";
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(0.0001, t + at);
        gain.gain.exponentialRampToValueAtTime(volume, t + at + 0.01);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + at + 0.9);
        osc.connect(gain).connect(ctx.destination);
        osc.start(t + at);
        osc.stop(t + at + 1);
      }
    };
    if (ctx.state === "running") play();
    else ctx.resume().then(play).catch(() => {});
  }

  /** A message card at the top: { title, message, icon, seconds, sound, alarm }. */
  function showMessage(m) {
    if (!messagesEl?.isConnected) {
      const host = document.createElement("div");
      host.className = "panel-dashboard-messages";
      host.setAttribute("data-panel-noswipe", "");
      const shadow = host.attachShadow({ mode: "open" });
      shadow.innerHTML = `<style>${MSG_CSS}</style><div class="stack"></div>`;
      document.body.appendChild(host);
      messagesEl = { host, stack: shadow.querySelector(".stack") };
    }
    const el = document.createElement("div");
    el.className = `msg${m.alarm ? " alarm" : ""}`;
    el.setAttribute("role", "alert");
    const icon = document.createElement("ha-icon");
    icon.setAttribute("icon", m.icon || (m.alarm ? "mdi:timer-alert" : "mdi:message-text"));
    const text = document.createElement("div");
    if (m.title) {
      const b = document.createElement("b");
      b.textContent = m.title;
      text.appendChild(b);
    }
    const span = document.createElement("span");
    span.textContent = m.message || "";
    text.appendChild(span);
    el.append(icon, text);
    let ring = null;
    const close = () => {
      clearInterval(ring);
      el.classList.add("out");
      setTimeout(() => {
        el.remove();
        if (messagesEl && !messagesEl.stack.children.length) {
          messagesEl.host.remove();
          messagesEl = null;
        }
      }, 450);
    };
    el.addEventListener("click", close);
    messagesEl.stack.appendChild(el);
    if (m.sound || m.alarm) chime(m.alarm ? 0.5 : 0.35);
    if (m.alarm) {
      const started = Date.now();
      ring = setInterval(() => {
        if (!el.isConnected || Date.now() - started > 120000) return clearInterval(ring);
        chime(0.5);
      }, 2500);
    }
    const seconds = Number(m.seconds);
    if (seconds > 0) setTimeout(close, seconds * 1000);
    else if (m.alarm) setTimeout(close, 300000);
  }

  // -- Voice timers --
  async function pollTimers() {
    const v = extras();
    const h = hass();
    if (!v?.timers || !active() || !h?.connection) {
      timerList = [];
      return;
    }
    let res;
    try {
      res = await h.callWS({ type: "panel_dashboard/timers", device_id: device.id });
    } catch (_) {
      return;
    }
    const now = Date.now();
    const list = res?.timers || [];
    const ids = new Set(list.map((t) => t.id));
    // A running timer that vanished right at the end has finished (not been cancelled).
    for (const [id, was] of timerSeen) {
      if (!ids.has(id) && was.active && was.left - (now - was.at) / 1000 <= 3) {
        showMessage({ alarm: true, title: was.name ? `${was.name} timer` : "Timer", message: "Time's up", seconds: 0 });
      }
    }
    timerSeen = new Map(list.map((t) => [t.id, { left: t.left, active: t.active, name: t.name, at: now }]));
    timerList = list;
    timerFetchedAt = now;
  }

  function fmtTime(s) {
    s = Math.max(0, Math.round(s));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = String(s % 60).padStart(2, "0");
    return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
  }

  function renderTimers(ui) {
    const elapsed = (Date.now() - timerFetchedAt) / 1000;
    if (timerArmed.id && Date.now() > timerArmed.until) timerArmed = { id: null, until: 0 };
    const html = timerList
      .map((t) => {
        const left = t.active ? t.left - elapsed : t.left;
        const ask = timerArmed.id === t.id;
        const name = t.name ? ` <small>${t.name.replace(/[<>&"]/g, "")}</small>` : "";
        return `<button class="timer${t.active ? "" : " paused"}${ask ? " ask" : ""}" data-id="${t.id}">
          <ha-icon icon="${ask ? "mdi:close" : "mdi:timer-outline"}"></ha-icon>${ask ? "Cancel?" : fmtTime(left) + name}</button>`;
      })
      .join("");
    if (html === timersKey) return;
    timersKey = html;
    ui.tm.innerHTML = html;
  }

  function timerTapped(id) {
    presenceAt = Date.now();
    if (timerArmed.id !== id) {
      timerArmed = { id, until: Date.now() + 4000 };
      return;
    }
    timerArmed = { id: null, until: 0 };
    timerSeen.delete(id); // cancelled, so no "time's up"
    timerList = timerList.filter((t) => t.id !== id);
    hass()
      ?.callWS({ type: "panel_dashboard/timer_cancel", device_id: device.id, timer_id: id })
      .catch(() => {})
      .finally(() => pollTimers());
  }

  // -- Now playing --
  function renderMedia(v, ui) {
    const id = v.media && v.entities.media;
    const st = id ? hass()?.states?.[id] : null;
    const state = st?.state;
    if (state === "playing") mediaPausedAt = 0;
    else if (state === "paused" && !mediaPausedAt) mediaPausedAt = Date.now();
    const show = state === "playing" || (state === "paused" && Date.now() - mediaPausedAt < 60000);
    if (!show) {
      if (ui.media) {
        ui.media.remove();
        ui.media = null;
        mediaKey = "";
      }
      return;
    }
    const a = st.attributes || {};
    const key = [state, a.media_title, a.media_artist, a.entity_picture, bottomOffset()].join("|");
    if (key === mediaKey) return;
    mediaKey = key;
    if (!ui.media) {
      ui.media = document.createElement("div");
      ui.media.className = "media";
      ui.media.addEventListener("click", (ev) => {
        const act = ev.target.closest?.("button")?.dataset.act;
        const cur = hass()?.states?.[id];
        if (!act || !cur) return;
        presenceAt = Date.now();
        if (act === "pp") hass().callService("media_player", "media_play_pause", { entity_id: id }).catch(() => {});
        else {
          const vol = Number(cur.attributes?.volume_level);
          const step = act === "up" ? 0.1 : -0.1;
          if (Number.isFinite(vol)) {
            const level = Math.min(1, Math.max(0, Math.round((vol + step) * 10) / 10));
            hass().callService("media_player", "volume_set", { entity_id: id, volume_level: level }).catch(() => {});
          } else {
            hass().callService("media_player", act === "up" ? "volume_up" : "volume_down", { entity_id: id }).catch(() => {});
          }
        }
      });
      ui.shadow.appendChild(ui.media);
    }
    ui.media.style.bottom = `${bottomOffset()}px`;
    ui.media.innerHTML = `<div class="art"></div><div class="info"><div class="t"></div><div class="a"></div></div>
      <button data-act="down" aria-label="Volume down"><ha-icon icon="mdi:volume-minus"></ha-icon></button>
      <button data-act="pp" class="pp" aria-label="Play or pause"><ha-icon icon="${state === "playing" ? "mdi:pause" : "mdi:play"}"></ha-icon></button>
      <button data-act="up" aria-label="Volume up"><ha-icon icon="mdi:volume-plus"></ha-icon></button>`;
    const art = ui.media.querySelector(".art");
    if (a.entity_picture) art.style.backgroundImage = `url("${String(a.entity_picture).replace(/"/g, "%22")}")`;
    else art.innerHTML = `<ha-icon icon="mdi:music"></ha-icon>`;
    ui.media.querySelector(".t").textContent = a.media_title || a.friendly_name || "Playing";
    ui.media.querySelector(".a").textContent = a.media_artist || a.media_album_name || "";
  }

  // -- Away clock --
  function showClock() {
    if (clockEl) return;
    const host = document.createElement("div");
    host.className = "panel-dashboard-clock";
    host.setAttribute("data-panel-noswipe", "");
    const shadow = host.attachShadow({ mode: "open" });
    shadow.innerHTML = `<style>
        :host { all: initial; }
        .c { position: fixed; inset: 0; z-index: 8700; background: #000; color: #fff; display: flex; flex-direction: column;
          align-items: center; justify-content: center; cursor: pointer; animation: fade 1.2s ease;
          font-family: var(--paper-font-body1_-_font-family, Roboto, system-ui, sans-serif); }
        .in { transition: transform 2s ease; text-align: center; opacity: .82; }
        .t { font-size: min(22vw, 40vh); font-weight: 200; line-height: 1; font-variant-numeric: tabular-nums; }
        .d { font-size: min(4vw, 7vh); opacity: .6; margin-top: 2vh; }
        @keyframes fade { from { opacity: 0; } }
      </style><div class="c"><div class="in"><div class="t"></div><div class="d"></div></div></div>`;
    const c = shadow.querySelector(".c");
    // A touch only wakes the screen: it doesn't reach the card underneath.
    const wake = (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      presenceAt = Date.now();
      hideClock();
    };
    c.addEventListener("pointerdown", wake);
    c.addEventListener("click", (ev) => ev.stopPropagation());
    document.body.appendChild(host);
    clockEl = { host, inner: shadow.querySelector(".in"), t: shadow.querySelector(".t"), d: shadow.querySelector(".d"), moved: 0 };
    updateClock();
  }

  function updateClock() {
    if (!clockEl) return;
    const lang = hass()?.locale?.language || undefined;
    const now = new Date();
    let t = "";
    let d = "";
    try {
      t = now.toLocaleTimeString(lang, { hour: "numeric", minute: "2-digit" });
      d = now.toLocaleDateString(lang, { weekday: "long", day: "numeric", month: "long" });
    } catch (_) {
      t = now.toTimeString().slice(0, 5);
    }
    if (clockEl.t.textContent !== t) clockEl.t.textContent = t;
    if (clockEl.d.textContent !== d) clockEl.d.textContent = d;
    // Drift a little every minute so nothing burns into the screen.
    if (Date.now() - clockEl.moved > 60000) {
      clockEl.moved = Date.now();
      const r = () => Math.round((Math.random() - 0.5) * 12);
      clockEl.inner.style.transform = `translate(${r()}vw, ${r()}vh)`;
    }
  }

  function hideClock() {
    if (!clockEl) return;
    clockEl.host.remove();
    clockEl = null;
  }

  /** The event entity fired since the last look? Returns its event type, or "". */
  function newEvent(id, prev) {
    const st = id ? hass()?.states?.[id] : null;
    const now = st ? `${st.state}|${st.attributes?.event_type || ""}` : undefined;
    const fired = prev !== undefined && now !== undefined && now !== prev && st.state !== "unavailable";
    return { now, type: fired ? String(st.attributes?.event_type || "") : "" };
  }

  // -- Dark theme by light level --
  function darkCheck(v) {
    const below = Number(v.dark_below) || 0;
    const id = v.entities.light;
    const lux = id ? parseFloat(hass()?.states?.[id]?.state) : NaN;
    if (!below || !Number.isFinite(lux)) {
      if (darkApplied !== null) setDark(null);
      return;
    }
    const current = darkApplied ?? false;
    const want = lux < below ? true : lux > below * 1.5 + 2 ? false : current;
    if (want === current) {
      darkCandidate = null;
      return;
    }
    // Only after it has stayed that way for 20 s, so a passing shadow doesn't flip it.
    if (darkCandidate !== want) {
      darkCandidate = want;
      darkSince = Date.now();
      return;
    }
    if (Date.now() - darkSince < 20000) return;
    darkCandidate = null;
    setDark(want);
  }

  /** true/false: force dark or light; null: back to the browser's own setting. */
  function setDark(dark) {
    const root = haRoot();
    if (!root) return;
    if (darkApplied === null && dark !== null) darkOriginal = hass()?.selectedTheme?.dark;
    const value = dark === null || dark === false ? (dark === null ? darkOriginal : false) : true;
    // Going light again restores what the browser had (e.g. automatic) unless that was dark.
    const restore = dark === false && darkOriginal !== true ? darkOriginal : value;
    root.dispatchEvent(new CustomEvent("settheme", { detail: { dark: restore }, bubbles: true, composed: true }));
    darkApplied = dark === null ? null : dark;
  }

  /** Called with the voice check: everything else that watches the satellite's entities. */
  function extrasCheck() {
    showPendingView();
    // A VACA tablet that hasn't linked yet still gets the away clock (going by touch only).
    const v = extras() || (cfg?.voice && appKind() === "vaca" ? { ...cfg.voice, entities: {} } : null);
    if (!v || !active()) {
      hideClock();
      return;
    }
    const states = hass()?.states || {};
    const ui = voiceUi;
    if (ui) {
      renderTimers(ui);
      renderMedia(v, ui);
    }
    // Signs of someone being there.
    // Motion counts for 10 minutes after it starts, so a sensor stuck on "on" can't keep the clock away.
    const motion = v.entities.motion ? states[v.entities.motion] : null;
    if (motion?.state === "on" && Date.now() - Date.parse(motion.last_changed || 0) < 600000) seen("motion");
    // VACA's "last motion" time: a new, recent value means someone moved (the on/off sensor may only flick on).
    const lastMotion = v.entities.last_motion ? Date.parse(states[v.entities.last_motion]?.state || "") : NaN;
    if (Number.isFinite(lastMotion) && lastMotion !== lastMotionSeen) {
      if (lastMotionSeen !== null && Date.now() - lastMotion < 120000) seen("motion");
      lastMotionSeen = lastMotion;
    }
    if (VOICE_ACTIVE.has(voiceState(v, "satellite"))) seen(`satellite ${voiceState(v, "satellite")}`);
    if (states[v.entities.media]?.state === "playing") seen("media playing");
    const prox = newEvent(v.entities.proximity, lastProximity);
    lastProximity = prox.now;
    if (v.approach && prox.type === "proximity_near") seen("came close");
    const gest = newEvent(v.entities.gesture, lastGesture);
    lastGesture = gest.now;
    if (v.gestures && gest.type) {
      presenceAt = Date.now();
      const press = (role) =>
        v.entities[role] && hass().callService("button", "press", { entity_id: v.entities[role] }).catch(() => {});
      if (gest.type === "down_2") press("wake");
      else if (gest.type === "up_2") press("interrupt");
    }
    // Away: nobody for a while.
    const awayMs = (Number(v.away_minutes) || 0) * 60000;
    const away = awayMs > 0 && Date.now() - presenceAt > awayMs && !bell;
    if (away && !awayShown) {
      awayShown = true;
      if (v.away_action === "home") {
        if (sidebarShown) hideSidebar();
        const list = views();
        const home = homePosition(list);
        const pos = currentPosition(list);
        if (list.length && pos !== home) goToView(list[home], pos >= 0 && pos < home ? 1 : -1);
      } else showClock();
    } else if (!away && awayShown) {
      awayShown = false;
      hideClock();
    }
    if (clockEl && (!away || voiceTurn)) hideClock();
    updateClock();
    darkCheck(v);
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
    panelCheck();
    if (wantHome) openHome();
    applyStyles();
    updateTab();
    reportViews();
    updateDock();
    bellCheck();
    linkCheck();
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
    if (appKind() === "vaca") app = "VACA app";
    else if (appKind() === "ha_app") app = "Home Assistant app";
    else if (/Fully/i.test(ua)) app = "Fully Kiosk";
    else if (/Edg\//.test(ua)) app = "Edge";
    else if (/Firefox|FxiOS/.test(ua)) app = "Firefox";
    else if (/Chrome|CriOS/.test(ua)) app = "Chrome";
    else if (/Safari/.test(ua)) app = "Safari";
    return `${model} · ${app}`;
  }

  /**
   * Which app this page runs in. Panel only serves the two companion apps:
   * "ha_app" (Home Assistant), "vaca" (View Assist; known once Panel has linked
   * it to its satellite), else "browser".
   */
  function appKind() {
    const ua = navigator.userAgent;
    if (storageGet("panel_dashboard_satellite") || /ViewAssist|VACompanion|vacompanion/i.test(ua)) return "vaca";
    if (/Home ?Assistant/i.test(ua) || window.externalApp || window.webkit?.messageHandlers?.externalBus) return "ha_app";
    // Android but not the Home Assistant app: taken to be View Assist (its web view
    // may not say so), until it has linked itself to its satellite.
    if (/Android/.test(ua) && !/Fully/i.test(ua)) return "vaca";
    return "browser";
  }
  // ?panel turns Panel on in an ordinary browser too, e.g. to preview it on a computer.
  const forced = new URLSearchParams(location.search).has("panel");
  // Where Panel runs ("Show Panel on" in General); the two companion apps until set.
  const supportedApp = () => forced || (cfg?.show_on || ["ha_app", "vaca"]).includes(appKind());
  const currentName = () => storageGet("panel_dashboard_device_name") || deviceName(device.kind);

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

  // Linking with a View Assist Companion App: Panel asks the app to open
  // ?panel_satellite=<its satellite>; this page then knows which tablet it is.
  const SAT_KEY = "panel_dashboard_satellite";
  function takeSatelliteParam() {
    const params = new URLSearchParams(location.search);
    const sat = params.get("panel_satellite");
    if (!sat) return false;
    params.delete("panel_satellite");
    const rest = params.toString();
    history.replaceState(history.state, "", `${location.pathname}${rest ? `?${rest}` : ""}${location.hash}`);
    if (!/^assist_satellite\.[a-z0-9_]+$/.test(sat) || storageGet(SAT_KEY) === sat) return false;
    storageSet(SAT_KEY, sat);
    return true;
  }

  const loadConfig = (h) =>
    h.callWS({
      type: "panel_dashboard/config",
      device_id: device.id,
      device_name: currentName(),
      device_kind: device.kind,
      device_app: appKind(),
      // The dashboard on screen: if it is one of the Panels, its settings come back.
      url_path: (location.pathname.split("/")[1] || "").slice(0, 100),
      ...(storageGet(SAT_KEY) ? { satellite: storageGet(SAT_KEY) } : {}),
    });

  /** Re-read the settings (after linking), keeping the old ones if that fails. */
  let reloading = false;
  async function reloadConfig() {
    const h = hass();
    if (!h || reloading) return;
    reloading = true;
    try {
      const fresh = await loadConfig(h);
      if (fresh?.enabled) {
        const switched = fresh.url_path !== cfg?.url_path;
        cfg = fresh;
        voiceUnmount(); // rebuilt with the new satellite on the next check
        if (switched) {
          reportedViews = null;
          wasOnDashboard = false; // arriving on this Panel: start fresh
          applyStyles();
          updateTab();
          updateDock();
        }
      }
    } catch (_) {
      /* keep what we have */
    } finally {
      reloading = false;
    }
  }

  // Several Panels: moving to another one loads that Panel's settings.
  let panelCheckAt = 0;
  function panelCheck() {
    const first = location.pathname.split("/")[1] || "";
    if (!cfg?.paths?.includes(first) || first === cfg.url_path) return;
    if (Date.now() - panelCheckAt < 2000) return;
    panelCheckAt = Date.now();
    reloadConfig();
  }

  // The other way to link: while unlinked, show ?panel_link=<this device> in the
  // address. View Assist reports the address to Home Assistant (current_path),
  // which then knows which tablet this page is in and tells us ("linked").
  const LINK_PARAM = "panel_link";
  let linkShownAt = 0;

  function setLinkParam(on) {
    const params = new URLSearchParams(location.search);
    if (on === (params.get(LINK_PARAM) === device.id)) return;
    if (on) params.set(LINK_PARAM, device.id);
    else params.delete(LINK_PARAM);
    const rest = params.toString();
    const url = `${location.pathname}${rest ? `?${rest}` : ""}${location.hash}`;
    // A new history entry, so the app notices the address change and reports it.
    if (on) history.pushState(history.state, "", url);
    else history.replaceState(history.state, "", url);
    window.dispatchEvent(new CustomEvent("location-changed", { detail: { replace: !on } }));
  }

  function onLinked(satellite) {
    if (!/^assist_satellite\.[a-z0-9_]+$/.test(satellite || "")) return;
    storageSet(SAT_KEY, satellite);
    setLinkParam(false);
    reloadConfig().then(() => {
      // The tablet may be set up for another Panel: go there if it shows a Panel now.
      const first = location.pathname.split("/")[1] || "";
      if (cfg?.default_url && cfg.paths?.includes(first) && first !== cfg.default_url) {
        navigateTo(`/${cfg.default_url}${location.search}`);
      }
    });
  }

  // The third way: while unlinked, tell Home Assistant which address this page
  // shows. A VACA tablet reporting the same address (its current_path) is this one.
  let whereSent = "";
  let whereAt = 0;
  function reportWhere() {
    if ((appKind() === "browser" && device.kind === "desktop") || disabled) return;
    const path = location.pathname;
    if (path === whereSent && Date.now() - whereAt < 30000) return;
    whereSent = path;
    whereAt = Date.now();
    hass()
      ?.callWS({ type: "panel_dashboard/where", device_id: device.id, path: path.slice(0, 300) })
      .catch(() => {});
  }

  /** Called from tick: link requests, and the link id while unlinked. */
  function linkCheck() {
    if (takeSatelliteParam()) reloadConfig();
    if (storageGet(SAT_KEY) && (!cfg || cfg.voice?.linked)) {
      setLinkParam(false);
      return;
    }
    reportWhere();
    // Only in View Assist, on the Panel dashboard once it shows; re-add if lost (every 10 s at most).
    if (appKind() !== "vaca" || !onDashboard() || !views().length || editMode()) return;
    if (Date.now() - linkShownAt < 10000) return;
    linkShownAt = Date.now();
    setLinkParam(true);
  }

  /** If Panel is this device's default, open it instead of the normal default dashboard. */
  function openAsDefault(h) {
    if (!cfg.default_here || !supportedApp()) {
      defaultNote = "no";
      return;
    }
    defaultNote = "yes";
    if (disabled) return;
    const normal = h.userData?.default_panel || h.systemData?.default_panel || h.defaultPanel || "lovelace";
    const [, first = "", second = ""] = startPath.split("/");
    // Only a fresh start on the default page: anything else was opened on purpose.
    const target = cfg.default_url || cfg.url_path;
    if (second || (first !== "" && first !== normal) || (cfg.paths || [cfg.url_path]).includes(first)) return;
    const now = location.pathname.split("/")[1] || "";
    if (now !== "" && now !== normal) return; // already moved on
    defaultNote = `yes (opened /${target})`;
    navigateTo(`/${target}${location.search}`);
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
    takeSatelliteParam();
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
    // Faster than tick: the satellite can go listening → thinking in a moment.
    setInterval(() => {
      voiceCheck();
      extrasCheck();
    }, 200);
    setInterval(pollTimers, 1000);
    // Views and messages pushed from Home Assistant (voice navigation, actions).
    h.connection
      .subscribeMessage(onPush, { type: "panel_dashboard/subscribe", device_id: device.id })
      .catch((err) => console.warn("Panel: couldn't listen for pushed views and messages", err));
    tick();
  }

  init();
})();
