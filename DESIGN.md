# Astra · 3D demonstration brief

**Five reports. How many witnesses?** Give the audience a reason to look at the robots before showing the algorithm.

## First screen

Use a shared overhead camera for two matching 3D cutaways of a fictional underground rescue facility. Label the left map “By sender” and the right “By original observer”. Keep a single clock, seed and control strip. Start paused just before the incident with a one-click replay. Fit a laptop projector at 1280 × 720 without scrolling.

- Build modular concrete rooms with low walls, numbered junctions and one distinctive amber message locker. Use local geometry. Robots have a chassis, wheels, sensor mast and readable A–F identifiers. Interpolate poses between ticks. Avoid driving through geometry.
- Use warm paper labels, dark surfaces and thin grid markings. Use shapes plus words for status. Dashed links indicate loss, solid links show contact. Amber indicates uncertainty. Reserve red for a confirmed fault or rejected packet in the operator view.
- Controls in order of importance are cut/restore HQ, inject/clear fault A, pause, step, reset, range and disable robot. Keep the selected robot and orbit/zoom synchronised. Provide keyboard controls, visible focus and reduced motion.
- Inspect F to see the corridor, sender, origin, age, vote and rejection reason when available. Highlight A → B → F and A → C → F as one origin. Only animate observed transfers. Show ciphertext only if actually captured from the test transport. Never display keys.
- Show wrong decisions, unresolved checks, unique coverage and messages sent. Describe the display as an operator view. Robots have strictly local inputs.

## Acceptance

Replay seed 42 twice from reset. Camera changes must leave results unchanged. Test no neighbours and one disabled robot. Check text contrast on a projector and run offline after installing dependencies. If rendering lags, cut shadows and effects before removing evidence labels. A fixture must carry a visible “Preview data” label and stay out of the final benchmark.
