# Panel

A Home Assistant integration that turns your dashboard into a wall-tablet view.

Panel adds a dashboard (`/wall-panel` by default) that shows **the same cards as your default dashboard**, but:

- **No sidebar or top bar.** The cards fill the whole screen.
- **Swipe to change views, like a film strip.** The page follows your finger with the next view attached beside it. Let go after about a quarter of the screen, or flick, and it locks in; otherwise it springs back. Swipe left for the next view and right for the previous one.
- **The sidebar shows only when you ask for it.** On the first view, swipe right once more and the sidebar appears. Swipe left to hide it again.
- **It goes back to the first view when idle.** After a set number of seconds without a touch (60 by default), the tablet returns to the first view and hides the sidebar.

Panel mirrors its source dashboard, so you never maintain a second copy: edit your normal dashboard and the tablet updates right away. Your other dashboards look and behave as usual.

## Install

**HACS:** add this repository as a custom repository (category *Integration*), install **Panel**, then restart Home Assistant.

**Manual:** copy `custom_components/panel_dashboard` into your `config/custom_components/` folder, then restart.

Then go to **Settings → Devices & services → Add integration → Panel**. Afterwards, **refresh every open Home Assistant browser tab** (and the tablet), because Panel's script only loads with a fresh page.

| Setting | Default | |
|---|---|---|
| Dashboard title | Panel | Shown in the sidebar and the dashboard list |
| Dashboard URL | `wall-panel` | Must contain a hyphen. Fixed after setup |
| Show the cards of | Overview | The dashboard Panel mirrors |
| Return to the first view after | 60 s | `0` turns it off |

You can change the source dashboard and the timeout later under **Configure**.

## Make it the tablet's default

**Recommended: choose the devices centrally.** Go to **Settings → Devices & services → Panel → Configure**:

- **Make Panel the default dashboard on**: *Only the devices ticked below*, *All tablets*, or *All phones and tablets*.
- **Also make Panel the default on these devices**: a checklist of every browser and Home Assistant app that has opened Home Assistant since Panel was installed. Each entry shows the device type, app, user, and when it was last seen. If a device is missing, open Home Assistant on it once.

Both settings combine. For example, you can pick *All tablets* and also tick one phone. A matching device opens Panel whenever Home Assistant starts or reloads on it, while everyone else keeps the normal default dashboard. You can still leave Panel through the sidebar on that device.

To give a device a clearer name in the list, open Home Assistant on it once with `?panel_device=Kitchen%20Tablet` at the end of the URL. The name is remembered.

Other options:

- Point the tablet's browser or kiosk app (for example, Fully Kiosk Browser) at `http://<your-ha>:8123/wall-panel`.
- Go to **Settings → Dashboards**, open the **Panel** row, and choose **Set as default**. This applies to every device. If you do this, set **Show the cards of** to a specific dashboard, so Panel doesn't end up mirroring itself.

> A device is identified by its browser storage. Clearing the browser's data, or using a private window, makes it appear as a new device.

## Tips

- **Troubleshooting:** open `/wall-panel?panel_debug` to see a small status box showing whether the script is running, which views it found, the idle countdown, and why the last swipe did or didn't count.
- **Editing:** open `/wall-panel?nopanel` to see the dashboard with its normal sidebar and top bar, or edit the source dashboard directly. Panel is updated either way.
- **Swipes are ignored on sliders, text fields and horizontally scrolling rows,** so those keep working. To exclude anything else, give the element a `data-panel-noswipe` attribute (in a custom card).
- **Views:** subviews and views hidden from the current user are skipped when swiping.
- **Removing:** deleting the integration also deletes the Panel dashboard. Your source dashboard is never changed.

## How it works

- The integration creates a regular storage-mode dashboard, so it appears in the dashboard list and can be picked as the default.
- On the backend, it swaps that dashboard's config object for a proxy that reads and saves the source dashboard's config. When the source is saved, Panel forwards Home Assistant's `lovelace_updated` event, so open tablets reload.
- A small script loaded on every page (`frontend/panel-dashboard.js`) only acts on the Panel URL. It hides the bars with injected stylesheets and handles swipes and the idle timer in the browser.

Panel relies on some Home Assistant internals: the Lovelace dashboard registry and the frontend's element structure. If a Home Assistant update changes them, Panel falls back to an ordinary dashboard instead of breaking anything.
