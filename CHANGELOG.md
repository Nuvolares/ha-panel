# Changelog

## 0.12.15 — 2026-12-16

- **Stop on the voice card now really stops.** VACA's Interrupt only cuts off a spoken reply; it doesn't end listening. Stop now also mutes the microphone for about a second and a half, which ends the conversation; the red mute icon flashes briefly while it does. Stop shows whenever the tablet has an Interrupt button or a Mute switch.
- **Bigger Stop and Mute buttons.** They are now large pills with a label (72 px tall), and the card is wider to fit them, so they're easy to hit. Mute is tinted red.

## 0.12.14 — 2026-12-15

- **Stop and Mute buttons on the voice card.** While the tablet listens, thinks or answers, the card has two round buttons on the right. ⏹ **Stop** ends the conversation right there, e.g. after a false wake word, using VACA's Interrupt button. 🎤 **Mute** does the same and also mutes the microphone; the red mute icon in the corner turns it back on. Tapping anywhere else on the card still just hides the card. The buttons need VACA 0.14.1 or newer (Interrupt) and only show for the entities the tablet has.

## 0.12.13 — 2026-12-14

- **Show Panel on** (Configure → General): pick where Panel runs: the Home Assistant app, the View Assist Companion App (VACA) and/or web browsers. Defaults to the two apps, as before. Devices in the places you tick are listed in Panel's options and open Panel when Home Assistant starts.
- **No top bar anywhere on a Panel dashboard.** Where Panel doesn't run (e.g. a computer's browser), `/wall-panel` now shows just its cards, without Home Assistant's top bar. Add `?nopanel` to the address to get the top bar back, e.g. to edit.

## 0.12.12 — 2026-12-14

- **Swiping onto a view with a page tab no longer shifts its cards.** Coming from a view without a tab, the new view slides in as if it had none, so its cards line up with the old view's. About a second after the swipe settles, the tab drops in from the top and the cards move down to make room.
- **Swiping away from a view with a tab** to one without: the tab and that view's cards slide up together as you swipe, so the cards meet the next view's level. Let go early and they come back down.
- **From tab to tab** the tab stays where it is; only its icon and name change.

## 0.12.11 — 2026-12-14

- **The page tab stays put while swiping.** It no longer slides sideways with each page. It stays pinned to the top of the screen and follows your finger: swiping to a view without a tab tucks it up out of sight, swiping to a view with one drops it down from the top edge, and between two views with tabs the icon and name change in place. Let go early and it goes back the way it came.

## 0.12.10 — 2026-12-14

- **Motion works with the voice card off.** A linked tablet's sensors (motion, last motion, etc.) are now read whenever it is linked; before, they were only read with the voice assistant turned on, so the clock went by touch only.
- **A stale link no longer blocks linking.** A page that remembered a link Home Assistant doesn't know (any more) kept quiet and never linked again; now it keeps reporting itself until it really is linked.
- **Link status in the Configure menu.** The first screen lists every VACA tablet with "linked ✓" or "NOT linked yet".

## 0.12.9 — 2026-12-13

- **Linking is more forgiving.** Addresses are compared without slashes or case, and with a single unlinked VACA tablet and a single unlinked page in a VACA app, the two are linked whatever their addresses say. Once linked, motion, talking and the other tablet sensors work (e.g. motion closes the clock).

## 0.12.8 — 2026-12-13

- **Motion now takes the clock away.** Panel also watches VACA's *last motion* time, not only the on/off motion sensor (which may only flick on briefly): whenever the time moves on, someone counts as being there and the clock closes.

## 0.12.7 — 2026-12-13

- The debug overlay (`?panel_debug`) shows what last counted as someone being there (touch, motion, the satellite talking, media playing, coming close) and whether the away clock runs on this device.

## 0.12.6 — 2026-12-13

- **Fixed: the "nobody around" clock never showed on a VACA tablet that hadn't linked yet.** It now runs there too, going by touch until the tablet is linked (then also motion, talking and playing media).
- A motion sensor stuck on "on" no longer keeps the clock away: motion counts for 10 minutes after it starts.

## 0.12.5 — 2026-12-13

- **Voice and tablet extras moved to the VACA tablet itself.** General and the Panels now only hold what applies to every device (title, dashboard, views, main page, idle timeout, page tab, bottom menu, doorbell). Pick a VACA tablet under **Settings for one device** to set its linked Panel page, Voice assistant and Tablet extras. These go with the tablet to whichever Panel it shows, so they are never set twice. Settings from earlier versions stay in effect until you change them on the tablet.

## 0.12.4 — 2026-12-13

- **Rename Panels:** every Panel (General too) has a **Title** field; the new name also shows in the sidebar.
- **Configure lists your Panels:** each dedicated Panel has its own line ("Edit Panel: Kids Tablets") instead of a single Edit entry.

## 0.12.3 — 2026-12-13

- **Fixed: a Panel's main page was ignored.** A device's own settings (e.g. a main page set per device in an earlier version) now only count on the Panel they were made for, so they no longer override another Panel's main page. Settings from before this version count for General.
- **Fixed: with "Views to show", the main page, page tab and doorbell views could point at the wrong view** when the views have no URL path of their own. They are now translated to the shortened list.
- **Voice navigation works before a tablet is linked.** The sentences are always registered, so the request no longer goes to the conversation agent; if the tablet isn't linked yet, the reply says so. With an LLM agent such as Claude, turn on **Prefer handling commands locally** in the voice assistant, so Home Assistant checks Panel's sentences first.

## 0.12.2 — 2026-12-13

- **VACA tablets are always listed**, straight from the VACA integration, under their own name ("Basement_Tablet (VACA tablet)"), whether or not their Panel page has linked yet. Put a VACA tablet on a Panel, or give it its own settings, and the page in its app picks them up as soon as it links. If it shows a different Panel at that moment, it switches over. Settings made earlier for a VACA tablet's page move to the tablet. Unlinked tablets are asked to open their own Panel.
- Any phone or tablet page reports its address for linking, even when Panel can't tell which app it runs in.

## 0.12.1 — 2026-12-13

- **General applies to every device.** Every phone and tablet in the Home Assistant app or VACA shows the General Panel and opens it by default; the phone/tablet choices are gone. To keep the normal default dashboard on one device, use **Settings for one device → Open Panel when Home Assistant starts → No**.
- **Dedicated Panels** (e.g. kids' tablets, a TV) list only devices in the Home Assistant app or VACA, and only ones not already on another Panel, so a device is never on two Panels.
- **Views to show:** every Panel, General included, can show just some views of its source dashboard, even a single one. While views are left out, edit the source dashboard instead of the Panel (saving from the Panel is blocked so the hidden views can't be lost).
- **Linking works without the address marker.** An unlinked page now tells Home Assistant which address it shows. When exactly one unlinked VACA tablet reports that same address as its *current path*, Panel links the two. This works even when VACA reports the address without the `?…` part.

## 0.12.0 — 2026-12-13

- **Several Panels, and settings per device.** **Configure** is now a menu:
  - **General:** the default configuration (source dashboard, main page, page tab, bottom menu, doorbell, voice, extras, default dashboard). Every device without a dedicated Panel uses it.
  - **Add / Edit / Remove a Panel:** each extra Panel is its own dashboard (e.g. `/phone-panel`) with its own settings. Under **Use it on these devices** pick the devices that use it. Under **Use it for all** pick *Phones* and/or *Tablets* to cover every iPhone or tablet without its own choice. VACA tablets are listed under their satellite's name and take the Panel's voice and extras settings with them.
  - **Settings for one device:** its Panel, whether Panel is its default, its own main page and idle timeout, and per section **Use its own settings here**.
  - The manual VACA tablet links moved to a folded section at the bottom of General; linking stays automatic.
- A VACA tablet can only be pinned by hand to a Panel page running inside the VACA app, not to a phone or iPad in the Home Assistant app.
- Your existing settings become the first Panel. Per-device main pages and default devices carry over into **Settings for one device**.
- Moving from one Panel to another loads that Panel's settings without a refresh. Voice navigation knows the views of every Panel and finds the view by title when the tablet shows another Panel.

## 0.11.0 — 2026-12-13

- **Panel now only serves the Home Assistant Companion App and the View Assist Companion App.** Other browsers (Mac, Windows and so on) see `/wall-panel` as a normal dashboard, which is handy for editing, and Panel never becomes their default. Add `?panel` to the address to preview Panel in a browser anyway. Device lists in the options only show the two apps; browsers already in the list are forgotten. The "Computers" choice is gone from the default-dashboard groups.

- **Tablets link themselves.** Panel asks every View Assist Companion App (VACA) tablet to open Panel once, with its satellite in the address. The Panel page inside that app remembers which tablet it is. From then on, the voice card, timers, voice navigation and messages for that satellite always show on that tablet. Tablets added later, or off at the time, are asked within 5 minutes. Under **Voice assistant**, each device now shows what it is linked to. Leave it on **Automatic**, or override it with **None** or another satellite. The new action **Panel: Link tablets** redoes the linking. A second way to link needs no navigation: while unlinked, the Panel page inside the VACA app shows `?panel_link=<its id>` in its address. View Assist reports the address as the tablet's *current path* sensor, and Panel links that tablet the moment it sees it. An unlinked tablet's line in the options shows the address it reports. **Show the voice assistant** is now on by default.
- New **Tablet extras** section:
  - **Voice timers:** timers set by voice ("set a timer for 10 minutes") show as countdown pills next to the status icons. Tap a pill twice to cancel it. When a timer ends, a red card with a repeating chime shows until you tap it.
  - **Voice navigation:** say "show me the calendar", "go to the cameras" or "go home". The tablet that heard you switches to that view. The sentences are made from your views' titles and stay up to date when views change.
  - **Now playing bar** at the bottom right while the tablet plays something, with artwork, title, play/pause and volume.
  - **When nobody is around:** after a set number of minutes without motion in front of the tablet's camera, a touch or talking, show a dark clock screen (gone with a touch or movement) or go back to the main page.
  - **Wake up when someone comes close,** for tablets with a proximity sensor.
  - **Two-finger swipes:** swipe down to start listening, swipe up to make it stop talking (off by default).
  - **Dark theme below** a light level, with a 20-second delay so passing shadows don't flip it. Back to the normal theme when it's light again.
- **Voice assistant** lists only VACA tablets, one line each, showing which Panel page each is linked to: **Automatic**, **Off**, or pinned to a Panel device.
- Voice navigation answers in words ("Here's Calendar."). If the tablet isn't linked or isn't showing Panel, it says so, instead of a plain "Done".
- New actions **Panel: Show a message** (a card at the top of the screen, optionally with a chime, kept until tapped or for a set time) and **Panel: Show a view**. Both target tablets by satellite, by Panel device name, or all tablets.

## 0.10.0 — 2026-12-13

- New **Voice assistant** section under Configure, for tablets that are also a voice satellite, such as the View Assist Companion App. Pick the satellite for each device. Panel finds the satellite's text sensors and switches on the same device by itself.
- **Status icons** in a corner you choose (default top right) while the satellite is muted, on do not disturb or sounding an alarm. Tap one to turn it off.
- **Voice card** at the bottom of the screen: *Listening…* with a pulsing ring, *Thinking…* with what it heard, then the reply. It fades out a set time after the satellite goes quiet (default 6 s), or tap it to close it. It can also show only the listening, thinking and answering state, without the text. Talking holds off the idle return to the main page.
- Open `/wall-panel?panel_voice_test` to try it. The debug overlay has a new `voice:` line.

## 0.9.0 — 2026-12-08

- New **Doorbell popup** section under Configure. When the doorbell rings, Panel plays the same ding-dong as the Family Calendar. It also opens a popup in the middle of the screen with the camera, showing the last picture until the live feed plays. The doorbell can be a ring sensor (rings while in a chosen state, usually *on*) or an event entity (rings on every new event).
- The popup stays open for a set time after the ring (default 60 s), and longer while the doorbell is still ringing. Tap the X or outside the popup to close it.
- **Show it on these views**: untick views with their own doorbell feature, such as the calendar page. Those views neither pop up nor chime, and an open popup closes when you swipe to one.
- Browsers only allow sound after the screen has been touched once since it loaded. Open `/wall-panel?panel_bell_test` to try the popup.

## 0.8.0 — 2026-12-08

- New **Main page per device** section under Configure (collapsed by default). It has one dropdown per known device. Leave a device on **Same as Main page**, or give it its own main page, such as the calendar on the kitchen tablet. That device then opens on its own main page, returns to it when idle, and pins it as Home in the bottom menu.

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
