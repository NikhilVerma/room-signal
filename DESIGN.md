# Interface design

Room / Signal is a desktop acoustic test bench: pale instrument surfaces, dark readouts, tactile controls, orange speaker/action signals, and blue microphone/focus signals.

The interface uses Avenir Next with Helvetica and Arial fallbacks for controls and data, while the Room / Signal wordmark uses the bundled semibold Barlow Condensed face with open tracking. Keep control line-height explicit; inheriting typography from a host site changes button height and breaks the fixed workbench grid.

The room is the primary surface. Run & Play is the only persistent orange action. Room, quality, readiness, reset, and Run & Play form one compact experiment block in the left speaker panel, directly after Upload and Record. The right panel configures the current output receiver. Output defaults to **Headphones**, which presents one draggable **HEAD** receiver, a conditional **Head model** selector, and two ear outputs. **Stereo microphones** is the secondary mode; selecting it replaces the head controls with **MIC L** and **MIC R** placement and pickup controls. Treat this swap as progressive disclosure: never show headphone and microphone controls together, and keep the Output and Head model selectors compact. Every retained ray sample and early path appears automatically after a render; the interface has no path toggle or arrival picker. Device markers use a colored disc with an asymmetric internal direction arrow and a separate high-contrast label plate. Completed playback includes a compact Loop control for repeated comparisons.

First arrival is a working experiment, not an empty state. Load the real built-in **Echo pulse** with its traced paths visible and the playback drawer open, ready to inspect and play. Upload or Record replaces the built-in source in place rather than moving the user into another flow. Onboarding therefore happens through the operational simulator itself, never through a modal or product tour.

## Layout contract

The application occupies `100vw × 100dvh` and never creates page-level scrolling. Its two rows are a 58 px toolbar and a flexible room stage. The stage columns are 260 px, at least 340 px for the room, and 260 px. The left panel scrolls internally when its controls exceed the available height. Completed playback uses a fixed 86 px drawer instead of pushing the room off-screen. Closing the drawer preserves the result and exposes Play Result in the left panel.

The current supported viewport is at least 860 × 600. Below that boundary the interface does not reflow; mobile requires a deliberate interaction redesign, not incremental wrapping rules.

## Controls

Use the shared `HardwareButton` for actions, choices, icon controls, and tabs. Its states are part of the interaction contract:

- light, dark, and orange surfaces communicate function;
- selected controls use an inset surface;
- hover raises a control by 1 px;
- active press moves it down by 2 px;
- keyboard focus uses a 3 px blue ring;
- disabled controls lose movement and shadow;
- reduced-motion preferences remove transitions.

Output and Head model remain compact native selectors rather than oversized hardware buttons. Head model appears only when Headphones is selected. MIC L and MIC R use the shared hardware-button tab treatment only in Stereo microphones mode.

The toolbar keeps **SOURCE** and **HOW TO USE** as secondary actions. They must remain visually subordinate to the experiment transport and its orange Run & Play action.

## Styling boundary

StyleX is the source of truth for the React interface. Inline styles are reserved for runtime geometry and meter values. `src/styles/room-simulator.css` only resets the standalone page. Preserve the CSS layer prelude, the development virtual stylesheet, and the production injection target in `astro.config.mjs`; they prevent host-site CSS and generated StyleX rules from overriding each other.

The Astro help dialog owns its small block of scoped typography because it renders MDX outside the React island.

## Do

- Keep the simulator full-viewport and the room visually dominant.
- Keep first arrival fully operational with the built-in Echo pulse, traced paths, and playback open.
- Replace the built-in source in place when the user chooses Upload or Record.
- Keep experiment controls immediately after the audio controls in the left panel and preserve status at every supported width.
- Keep receiver setup progressively disclosed: Headphones by default with one HEAD receiver and two ear outputs; Stereo microphones as the secondary mode with MIC L and MIC R controls.
- Keep Output and Head model selectors compact so the right panel remains subordinate to the room.
- Reuse `HardwareButton` and preserve every interaction state.
- Put advanced measurements and solver diagnostics behind **Details**.
- Test the actual rendered page at the 860 × 600 boundary and a normal desktop size.

## Do not

- Import blog, article, or card styling into the simulator.
- Gate first use behind an empty state, onboarding modal, coach marks, or a product tour.
- Add simulator rules to global CSS or Tailwind utilities.
- Claim mobile support without redesigning the interaction model.
- Show HEAD and MIC controls at the same time, or expose Head model outside Headphones mode.
- Remove hover, pressed, focus, disabled, loading, or selected affordances.
