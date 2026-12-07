# Changelog

## 0.7.0 — 2026-12-07

- New **Main page** option (under Configure, right below the idle timeout). Pick any view as the page Panel opens on. Panel also returns to it when idle and pins it as Home in the bottom menu. Views that come before it in the dashboard stay to its left: swipe right from the main page to reach them, and swipe left to come back. Swiping right on the very first view still shows the sidebar. Leaving it on **First view** keeps the old behaviour.
- **Return to the first view after** is now **Return to the main page after**.

## 0.6.1 — 2026-12-02

- Bottom menu: **Put the menu away after** is now in seconds (0–3600, default 180). A value saved in minutes by 0.6.0 is converted.
- Page tab: new **Show the view's icon** switch. Turn it off for just the title.

## 0.6.0 — 2026-12-02

- Bottom menu: new **Button size** setting (40–88 px, default 60). The icons scale with it.
- Bottom menu: after a set number of minutes unused (default 3; 0 = never) it slides away, leaving a small grab handle at the bottom. Swipe up on the handle or tap it to bring the menu back, and swipe down on the menu to put it away yourself. The handle sits clear of the phone's own home-gesture area.
- Bottom menu: the extra room below the cards is only added on pages that already scroll. Pages that fit on screen no longer become scrollable because of the menu. While the menu is put away, only a sliver of room is kept for the handle.

## 0.5.3 — 2026-12-02

- Bottom menu corners now match the page tab's bottom-corner radius (16 px by default, or whatever the tab style sets) instead of being fully round. The current-view highlight and the arrows use a matching inner radius.

## 0.5.2 — 2026-12-02

- Bottom menu is a third larger: 70 px buttons with 37 px icons.
- When more views are hidden to the right or left, the last visible slot on that side becomes a gently pulsing arrow. Tap it to page along, or swipe the menu as before. The pulse stops if the device asks for reduced motion.

## 0.5.1 — 2026-12-02

- Bottom menu: removed the *Shrink to the current view's icon* scroll mode. The menu now stays visible by default, and *Fade out* is still available. A saved *Shrink* setting becomes *Stay*.

## 0.5.0 — 2026-12-02

- New **bottom menu**: a floating, rounded bar at the bottom of the screen with one icon per view, and the current view highlighted. Home is pinned on the left, and the other views scroll sideways inside a configurable maximum width (default 90%), with faded edges when more are hidden. It glides back to the current view 2.5 s after you browse it without picking anything. It can stay, shrink to the current icon, or fade out while you scroll down, and it comes back on scroll up or tap. It uses the page tab style unless you give it its own. Cards get bottom padding so they can scroll clear of it.

## 0.4.2 — 2026-12-01

- Page tab: new **Tab width** setting (15–100% of the dashboard width, default 33%).

## 0.4.1 — 2026-12-01

- Page tab: the **Show it on these views** list (for leaving out views such as Home) was missing when Home Assistant couldn't read the source dashboard's config. Panel now tries more ways to read it, and otherwise falls back to the views a Panel device reports while showing the dashboard.

## 0.4.0 — 2026-12-01

- New **page tab**: a tab hanging from the top edge, centred and a third of the dashboard wide, with rounded bottom corners. It shows the current view's icon and name. It can be switched on or off, left out on chosen views (such as Home), and styled with CSS (default `background: rgba(38, 40, 52, 0.55);`). Cards move down by 56 px, the height of Home Assistant's top bar, so it never covers them, and each page carries its own tab while swiping.
- The debug overlay shows whether the page tab is shown on the current view, and that view's id.

## 0.3.1 — 2026-12-01

- Carousel swipe, rebuilt: Panel now moves both views on its own full-screen strip. Each frame carries its view's cards, background and theme, side by side, and the new view goes back to Home Assistant once it locks in. The swipe no longer depends on how Home Assistant lays out its view container, which never moved in 0.2.x and 0.3.0 (the "swiping cards away" look).
- Default-dashboard groups are now checkboxes: tick any combination of phones, tablets and computers, plus individual devices. A setting saved by 0.3.0 carries over.

## 0.3.0 — 2026-12-01

- New option: make Panel the default dashboard per device, chosen centrally in Panel's options. Pick all tablets, all phones and tablets, and/or tick individual devices from a list of every browser and app that has opened Home Assistant. Matching devices open Panel on start or reload, while other devices keep the normal default.
- `?panel_device=Name` gives a device a readable name in that list.
- The debug overlay shows the device name and type, and whether Panel is its default.

## 0.2.3 — 2026-12-01

- Real carousel: the incoming view now actually moves. Home Assistant's view container is an inline element, and browsers ignore transforms on inline elements, so it stayed put under the outgoing view (the "stacked cards" look). During a swipe it is now a full-screen block, so the next view and its background slide in attached to the current one.

## 0.2.2 — 2026-12-01

- Film strip, done properly: each view moves as one frame together with its own background. The incoming frame is Home Assistant's whole view container (cards and background), and the outgoing frame carries a copy of the dashboard background as it looked when the drag started.

## 0.2.1 — 2026-12-01

- Film strip: slide the views themselves rather than their container, so the incoming view travels attached to the outgoing one instead of sitting still underneath.
- The outgoing view is now transparent, so your dashboard background shows behind both views (it was a plain grey theme colour). The background stays still while the views slide.
- Built-in view animations are switched off while a swipe is in progress.

## 0.2.0 — 2026-12-01

- Film-strip swiping: the current and next view move together with your finger, then lock in or spring back on release. Flicks count too. The last view stretches and bounces back.

## 0.1.3 — 2026-12-01

- Fix: swiping jumped back to the first view when a view had a blank URL path or shared its path with an earlier view (for example, a duplicated view). Panel now resolves view URLs the way Home Assistant does and uses the view's number when its path is ambiguous.

## 0.1.2 — 2026-12-01

- `?panel_debug` now shows which dashboard Panel copies, HA's default dashboard, every view with the reason any are skipped, and which element blocked a swipe.

## 0.1.1 — 2026-12-01

- Add a `?panel_debug` status overlay.
- Find the dashboard more robustly.
- Hide the sidebar using current Home Assistant's `--ha-sidebar-width` variable.
- Setup text and README now say to refresh the browser after setup.

## 0.1.0 — 2026-12-01

- First version: a mirrored dashboard with no sidebar or top bar, swipe navigation between views, a swipe-to-show sidebar on the first view, and a configurable return to the first view when idle.
