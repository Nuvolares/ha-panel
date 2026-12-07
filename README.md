# Panel

A Home Assistant integration that turns your dashboard into a wall-tablet view.

Panel adds a dashboard (`/wall-panel` by default) that shows **the same cards as your default dashboard**, but:

- **No sidebar or top bar.** The cards fill the whole screen.
- **Swipe between views like a carousel.** The views sit side by side like frames on a film strip, each with its own background, and they move together with your finger. Let go after about a quarter of the screen, or flick, and the next view locks in; otherwise it springs back. Swipe left for the next view and right for the previous one.
- **The sidebar shows only when you ask for it.** On the first view, swipe right once more and the sidebar appears. Swipe left to hide it again.
- **Pick a main page.** Panel opens on it and goes back to it when idle (after 60 s without a touch by default, hiding the sidebar too). Views listed before it in the dashboard sit to its left, so you can keep a page one swipe to the right of the main page without it being the start page.
- **Optional page tab.** A small tab hangs from the top edge, centred, showing the current view's icon and name. Choose which views get it and style it with CSS.
- **Optional floating bottom menu.** One icon per view, floating at the bottom of the screen, with the current view highlighted. Home is pinned on the left, and the rest swipe sideways if they don't fit. It can fade out while you scroll down.
- **It can be the default dashboard on the devices you choose.** Pick phones, tablets or computers, and/or individual devices, from Home Assistant. Nothing needs setting on the devices themselves.

Panel mirrors its source dashboard, so you never maintain a second copy: edit your normal dashboard and the tablet updates right away. Your other dashboards look and behave as usual.

Requires Home Assistant 2025.1 or newer.

## Install

**HACS:** [![Open your Home Assistant instance and open this repository in HACS.](https://my.home-assistant.io/badges/hacs_repository.svg)](https://my.home-assistant.io/redirect/hacs_repository/?owner=Nuvolares&repository=ha-panel&category=integration)

Or add `https://github.com/Nuvolares/ha-panel` in HACS as a custom repository (category *Integration*). Then install **Panel** and restart Home Assistant.

**Manual:** copy `custom_components/panel_dashboard` into your `config/custom_components/` folder, then restart.

Then go to **Settings → Devices & services → Add integration → Panel**. Afterwards, **refresh every open Home Assistant browser tab** (and the tablet), because Panel's script only loads with a fresh page.

| Setting | Default | |
|---|---|---|
| Dashboard title | Panel | Shown in the sidebar and the dashboard list |
| Dashboard URL | `wall-panel` | Must contain a hyphen. Fixed after setup |
| Show the cards of | Overview | The dashboard Panel mirrors |
| Return to the first view after | 60 s | `0` turns it off |

Later, under **Configure**, you can change the source dashboard and the timeout, pick the **Main page** (any view, not only the first), choose which devices open Panel by default, and set up the page tab (see below).

## Make it the tablet's default

**Recommended: choose the devices centrally.** Go to **Settings → Devices & services → Panel → Configure**:

- **Make Panel the default dashboard on all**: tick any combination of *Phones*, *Tablets* and *Computers*.
- **Also make Panel the default on these devices**: a checklist of every browser and Home Assistant app that has opened Home Assistant since Panel was installed. Each entry shows the device type, app, user, and when it was last seen. If a device is missing, open Home Assistant on it once.

Both settings combine. For example, you can tick *Tablets* and also tick one particular phone. A matching device opens Panel whenever Home Assistant starts or reloads on it, while everyone else keeps the normal default dashboard. You can still leave Panel through the sidebar on that device.

To give a device a clearer name in the list, open Home Assistant on it once with `?panel_device=Kitchen%20Tablet` at the end of the URL. The name is remembered.

Other options:

- Point the tablet's browser or kiosk app (for example, Fully Kiosk Browser) at `http://<your-ha>:8123/wall-panel`.
- Go to **Settings → Dashboards**, open the **Panel** row, and choose **Set as default**. This applies to every device. If you do this, set **Show the cards of** to a specific dashboard, so Panel doesn't end up mirroring itself.

> A device is identified by its browser storage. Clearing the browser's data, or using a private window, makes it appear as a new device.

## Page tab

Turn it on under **Settings → Devices & services → Panel → Configure → Page tab**.

- **What it looks like:** the tab is centred, and **Tab width** sets how much of the dashboard width it uses (15–100%, default 33%). It sits flush against the top edge of the screen, with rounded corners only at the bottom, so it looks like part of the screen. It shows the view's icon and name, taken from the view's own settings.
- **Space:** together with its gap it uses 56 px, the same as Home Assistant's top bar. The cards move down by that much on views that show the tab, so it never covers them.
- **Show the view's icon:** on for icon and title, off for just the title.
- **Show it on these views:** untick views that don't need it, such as Home. Views you add later get the tab automatically. The list comes from the source dashboard. If Home Assistant can't read that (for example, an auto-generated Overview), Panel uses the views a Panel device last showed, so open Panel once if the list is missing.
- **Tab style (CSS):** any CSS declarations. The default is `background: rgba(38, 40, 52, 0.55);` with white text. For example: `background: rgba(38, 40, 52, 0.55); color: #fff; backdrop-filter: blur(10px); border-radius: 0 0 20px 20px;`
- **While swiping,** each page carries its own tab, so the tab slides along with its view.

## Bottom menu

Turn it on under **Settings → Devices & services → Panel → Configure → Bottom menu**.

- **What it shows:** one icon per view you can swipe to (no subviews, no views hidden from the current user), with the current one highlighted. A view without an icon shows its first letter. Tapping an icon goes to that view.
- **Where it sits:** floating above the bottom edge of the *screen*, centred over the dashboard, so it stays put while the page scrolls. On pages that scroll anyway, the cards get extra room at the bottom so the last card can scroll clear of it. Pages that fit on the screen are left alone, so the menu never makes a page scrollable.
- **Button size:** 40–88 px (default 60). The icons scale with it.
- **Many views:** the main page (Home) keeps a fixed spot on the left. If the rest don't fit within the **Maximum width** (90% of the dashboard by default), you can swipe through them. A gently pulsing arrow takes the place of the last visible icon on any side with more, and tapping it pages along. If you swipe through the menu and don't pick anything, it glides back after 2.5 seconds so the current view is visible again.
- **While scrolling down:** *Stay as it is* (default) or *Fade out*. A faded menu comes back when you scroll up or tap it; that first tap only brings it back.
- **Putting it away:** after **Put the menu away after** seconds without anyone touching the menu (default 180; 0 = never), it slides down out of sight. A small pill-shaped grab handle stays at the bottom, like the handle on iOS and Android sheets. Swipe up on the handle, or tap it, to bring the menu back. You can also swipe down on the menu to put it away straight away. On phones, the handle sits a little above the very bottom edge, which the phone keeps for its own home gesture.
- **Menu style (CSS):** leave empty to use the page tab's style, or enter your own CSS, e.g. `background: rgba(38, 40, 52, 0.55); backdrop-filter: blur(12px);`. With the tab's style, the menu also uses the same corner radius as the tab's bottom corners, so the two match.
- **While swiping between views,** the menu stays in place and its highlight moves to the new view.

## Tips

- **Troubleshooting:** open `/wall-panel?panel_debug` to see a small status box. It shows whether the script is running, which views it found, the idle countdown, why the last swipe did or didn't count, and this device's name and type and whether Panel is its default.
- **After an update,** fully reload the tablet (or restart the kiosk app) so it loads the new script.
- **Editing:** open `/wall-panel?nopanel` to see the dashboard with its normal sidebar and top bar, or edit the source dashboard directly. Panel is updated either way.
- **Swipes are ignored on sliders, text fields and horizontally scrolling rows,** so those keep working. To exclude anything else, give the element a `data-panel-noswipe` attribute (in a custom card).
- **Views:** subviews and views hidden from the current user are skipped when swiping.
- **Removing:** deleting the integration also deletes the Panel dashboard. Your source dashboard is never changed.

## How it works

- The integration creates a regular storage-mode dashboard, so it appears in the dashboard list and can be picked as the default.
- On the backend, it swaps that dashboard's config object for a proxy that reads and saves the source dashboard's config. When the source is saved, Panel forwards Home Assistant's `lovelace_updated` event, so open tablets reload.
- A small script loaded on every page (`frontend/panel-dashboard.js`) only acts on the Panel URL. It hides the bars with injected stylesheets and handles swipes and the idle timer in the browser.
- Home Assistant only renders the current view. When a drag turns sideways, Panel switches to the neighbouring view and lifts both views into its own full-screen strip, each with a copy of its background and theme. When the swipe finishes, the winning view goes back to Home Assistant.
- For default-dashboard selection, each browser keeps a random ID in its local storage and reports it with a name (such as "iPad · Home Assistant app") and type (phone, tablet or computer). Panel keeps the list in `.storage/panel_dashboard.devices` on your Home Assistant. Nothing leaves your Home Assistant. On a fresh load of the normal default page, a matching device is sent to Panel.

Panel relies on some Home Assistant internals: the Lovelace dashboard registry and the frontend's element structure. If a Home Assistant update changes them, Panel falls back to an ordinary dashboard instead of breaking anything.
