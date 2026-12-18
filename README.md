# Panel

A Home Assistant integration that turns your dashboard into a wall-tablet view.

Panel adds a dashboard (`/wall-panel` by default) that shows **the same cards as your default dashboard**, but:

- **No sidebar or top bar.** The cards fill the whole screen.
- **Swipe between views like a carousel.** The views sit side by side like frames on a film strip, each with its own background, and they move together with your finger. Let go after about a quarter of the screen, or flick, and the next view locks in; otherwise it springs back. Swipe left for the next view and right for the previous one.
- **The sidebar shows only when you ask for it.** On the first view, swipe right once more and the sidebar appears. Swipe left to hide it again.
- **Pick a main page.** Panel opens on it and goes back to it when idle (after 60 s without a touch by default, hiding the sidebar too). Views listed before it in the dashboard sit to its left, so you can keep a page one swipe to the right of the main page without it being the start page.
- **Optional page tab.** A small tab hangs from the top edge, centred, showing the current view's icon and name. Choose which views get it and style it with CSS.
- **Optional floating bottom menu.** One icon per view, floating at the bottom of the screen, with the current view highlighted. Home is pinned on the left, and the rest swipe sideways if they don't fit. It can fade out while you scroll down.
- **It can be the default dashboard on the devices you choose.** Pick phones or tablets, and/or individual devices, from Home Assistant. Nothing needs setting on the devices themselves.

**You choose where Panel runs:** in the Home Assistant Companion App, the View Assist Companion App (VACA) and/or web browsers (**Configure → General → Show Panel on**; the two apps by default). Anywhere else, a Panel dashboard (`/wall-panel`) just shows its cards without Home Assistant's top bar: no swiping, page tab or bottom menu, and the sidebar stays. Devices there don't show up in Panel's options. Add `?panel` to the address to preview Panel there anyway, or `?nopanel` to get the normal dashboard with its top bar back, e.g. to edit it.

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

## Configure

**Settings → Devices & services → Panel → Configure** opens a menu:

- **General:** **Show Panel on** (where Panel runs, for every Panel), and the default Panel for every device there: title, the dashboard it mirrors, **Views to show**, idle timeout, **Main page**, page tab, bottom menu and doorbell popup.
- **Add a Panel / Edit a Panel:** a dedicated Panel with its own URL, e.g. for the kids' tablets or a TV. It has the same settings as General plus **Use it on these devices**. Only devices in the places ticked under **Show Panel on** that aren't on another Panel are listed. VACA tablets show under their satellite's name and take the Panel's voice settings with them.
- **Remove a Panel:** deletes it and its dashboard. Its devices go back to General.
- **Settings for one device:** its Panel, whether it opens Panel when Home Assistant starts, its own main page or idle timeout, and per section **Use its own settings here**.

**Views to show** lets a Panel show only some views of its source dashboard, even a single one. While views are left out, edit the source dashboard itself; saving from the Panel is blocked so the hidden views can't be lost.

## Make it the tablet's default

Nothing to do: every device in the places ticked under **Show Panel on** opens its Panel whenever Home Assistant starts or reloads on it. With **Web browsers** ticked, that includes your computer's browser. You can still leave Panel through the sidebar. To keep the normal default dashboard on one device, use **Configure → Settings for one device → Open Panel when Home Assistant starts → No**. If a device is missing from the lists, open Home Assistant on it once.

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
- **While swiping,** the tab stays pinned to the top of the screen, and the cards never jump:
  - *To a view with a tab, from one without:* the view slides in without its tab, its cards level with the old view's. About a second after the swipe settles, the tab drops in and the cards move down to make room.
  - *Away from a view with a tab, to one without:* the tab and that view's cards slide up together as you swipe.
  - *Between two views with tabs:* the tab stays put; only its icon and name change.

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

## Doorbell popup

Turn it on under **Settings → Devices & services → Panel → Configure → Doorbell popup**.

- **Doorbell:** a ring sensor (rings while its state is the one you enter, usually `on`) or an event entity (rings on every new event).
- **Camera:** shown in a popup in the middle of the screen. Until the live feed plays, the popup shows a picture: the one you pick, or automatically the last picture of the camera's device (its snapshot or last event image), otherwise the camera's current still.
- **Sound:** the same ding-dong as the Family Calendar. Browsers only allow sound after the screen has been touched once since it loaded, so a freshly reloaded tablet stays silent until someone touches it.
- **Views:** untick views that have their own doorbell feature, such as a calendar page. There the popup neither opens nor chimes.
- **Closing:** by itself after the time you set (default 60 s; longer while the doorbell is still ringing), or tap the X or outside the popup.
- **Try it:** open `/wall-panel?panel_bell_test`.

## Voice assistant

For tablets that are also a voice satellite, such as the View Assist Companion App (VACA) running Panel as its dashboard. Settings are per tablet: **Settings → Devices & services → Panel → Configure → Settings for one device**, then pick the VACA tablet. There you find its linked Panel page, **Voice assistant** and **Tablet extras**. They go with the tablet to whichever Panel it shows.

**Linking is automatic.** Panel asks each VACA tablet to open Panel once, with its satellite in the address (`?panel_satellite=…`). The Panel page in that app remembers which tablet it is, so everything for that satellite shows on that tablet, however many tablets you have. New tablets, or ones that were off, are asked within 5 minutes; they open the Panel set for them (General if none). Each VACA tablet's page under **Settings for one device** shows which Panel page it is linked to (**Linked Panel page**). Leave it on **Automatic**, pick **Off**, or pin it to a Panel device by hand. Run the action **Panel: Link tablets** to redo the linking.

- **Status icons:** small round icons in a corner of your choice while the satellite is muted, on do not disturb, or sounding an alarm. Tap one to turn that switch off.
- **Voice card:** when you speak to the satellite, a card rises at the bottom of the screen, above the bottom menu if it is shown. It shows *Listening…* with a pulsing ring, then *Thinking…* with what it heard, then the reply. It fades out a few seconds after the satellite goes quiet (default 6 s), or tap it to close it sooner. While it listens, thinks or answers, the card has two buttons: **Stop** ends the conversation (handy after a false wake word: it presses VACA's Interrupt and mutes the microphone for about a second and a half, which is what ends the listening), and **Mute** stops it and leaves the microphone muted. Tap the red mute icon to turn the microphone back on. A follow-up question starts a fresh card. While you talk, the tablet doesn't return to its main page.
- **Which device is which:** devices are listed by name. The VACA app shows up as its own device. Open `/wall-panel?panel_debug` on it to see its name, or name it yourself by opening `/wall-panel?panel_device=Kitchen%20Tablet` once.
- **Entities:** Panel finds the satellite's speech-to-text and reply sensors and its mute, do not disturb and alarm switches on the same device by itself.
- **Try it:** open `/wall-panel?panel_voice_test` on a device with a satellite assigned.

### Tablet extras

- **Voice timers:** countdown pills next to the status icons. Tap a pill twice to cancel it. A finished timer shows a red card with a repeating chime until tapped.
- **Voice navigation:** "show me the calendar", "go to the cameras", "switch to the lights page", "go home". The tablet that heard it switches view. The names come from the views' titles, without emoji or punctuation.
- **Now playing bar:** bottom right while the tablet plays, with play/pause and volume.
- **When nobody is around:** show a clock or go back to the main page after a set number of minutes without motion, touch or talking. Motion needs VACA's camera motion detection turned on.
- **Approach and gestures:** a proximity sensor wakes the screen. Optionally, swipe down with two fingers to talk, and swipe up with two fingers to stop it talking.
- **Dark theme below** a light level (VACA's light sensor). Back to the normal theme when it's light again.

### Actions

- **Panel: Show a message** (`panel_dashboard.message`): `message`, plus optional `title`, `icon`, `seconds` (0 = until tapped) and `sound`. Target tablets with `satellites` or `devices` (Panel device names), or leave both empty for all. To answer on the tablet that was spoken to, use `satellites: "{{ trigger.satellite_id }}"` in a sentence-triggered automation.
- **Panel: Show a view** (`panel_dashboard.show_view`): `view` is a view's path or title, or `__home__`. Same targets.
- **Panel: Link tablets** (`panel_dashboard.link_tablets`).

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
