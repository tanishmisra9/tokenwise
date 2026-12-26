---
name: Tokenwise
description: A run is a route that climbs a tier only when a model falls short.
colors:
  bg: "#fbfdfe"
  ink: "#10243e"
  soft: "#4a5d70"
  rule: "#c6d3de"
  band: "#e9f0f6"
  band-mid: "#f3f7fa"
  selected: "#dce8f2"
  tier-1: "#0068ad"
  tier-2: "#8f5500"
  tier-3: "#b8144f"
  waiting: "#6e7f90"
  on-tier: "#ffffff"
  bad: "#a81b1b"
  dark-bg: "#0b1828"
  dark-ink: "#eaf1f8"
  dark-soft: "#a9bacb"
  dark-rule: "#2c405a"
  dark-band: "#13263c"
  dark-band-mid: "#0f2033"
  dark-selected: "#1d3853"
  dark-tier-1: "#62b8f2"
  dark-tier-2: "#f0ac48"
  dark-tier-3: "#ff82af"
  dark-waiting: "#8598ac"
  dark-on-tier: "#0b1828"
  dark-bad: "#ff9a8f"
typography:
  h1:
    fontFamily: "Overpass Variable, system-ui, sans-serif"
    fontSize: "2rem"
    fontWeight: 700
    lineHeight: 1.2
    letterSpacing: "-0.01em"
  h2:
    fontFamily: "Overpass Variable, system-ui, sans-serif"
    fontSize: "1.375rem"
    fontWeight: 700
    lineHeight: 1.3
  body:
    fontFamily: "Overpass Variable, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.5
  answer:
    fontFamily: "Overpass Variable, system-ui, sans-serif"
    fontSize: "17px"
    fontWeight: 400
    lineHeight: 1.6
rounded:
  none: "0"
  stop-openai: "50%"
spacing:
  page: "3rem"
  page-phone: "1rem"
components:
  button:
    backgroundColor: "{colors.bg}"
    textColor: "{colors.ink}"
    rounded: "{rounded.none}"
    padding: "3px 16px 0"
    height: "44px"
  button-hover:
    backgroundColor: "{colors.selected}"
  button-main:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.bg}"
    rounded: "{rounded.none}"
    height: "44px"
  button-main-hover:
    backgroundColor: "{colors.tier-1}"
    textColor: "{colors.on-tier}"
  stop:
    backgroundColor: "{colors.bg}"
    textColor: "{colors.ink}"
    size: "28px"
  tooltip:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.bg}"
    padding: "7px 11px 5px"
---

# Tokenwise design

## Overview

Tokenwise draws a run as a transit map. Work leaves the task, travels along three tier bands and ends at the answer. Most runs are one stop; a long answer adds a stop for each section. The map is the product, so everything around it stays quiet: thin rules, square corners, one typeface. The source of truth for every value is `frontend/src/index.css`.

## Colors

Pale blue-white with deep ink, or the reverse at night. The site follows the device until the visitor chooses.

Blue, amber and magenta mean Tier 1, 2 and 3. Outside the map they appear only as a tier's name, the focus ring, the text cursor and the main button's hover, where blue is the accent. `bad` is for failures. `theme.test.ts` checks the contrast of text pairs in both themes.

## Typography

Overpass, self-hosted, for everything. It comes from road signs, which suits a map. Figures are tabular so costs line up. Overpass sits high in its box, so buttons and stops add 2 to 3 px at the top to centre the text.

## Layout

Content is up to 90rem wide. The map takes about three quarters, with the selected stop's reason beside it and the answer and list below. Prose stays under 70 characters a line.

When the map's own container is under 620 px it turns top to bottom. Under 760 px table rows stack. Very long runs scroll sideways inside the map; the page never does.

## Elevation & Depth

Flat. No shadows, blur or gradients as decoration. Order comes from bands, rules and space. The tooltip is the only thing that floats.

## Shapes

Corners are square. The one exception carries meaning: round stops are OpenAI and square stops are Claude.

## Components

- **Stops:** filled means accepted, outlined means tried, a cross means it fell short or failed, dashed means not started, a pulsing ring means running. A stop is a button; choosing it lights its whole route and explains the move.
- **Lines:** a line takes the colour of the tier it enters. Other routes fade when one is selected. Dotted lines have not been travelled.
- **Buttons:** at least 44 px high, thin ink border. One filled button a page at most. Every button has a tooltip that adds something to its label, on hover and on keyboard focus.
- **List:** every fact on the map is also in the "Every piece" table, for screen readers and anyone who prefers text.
- **Motion:** only new stops and lines during a live run fade in. A finished map is simply there. Reduced motion removes all of it.

## Do's and Don'ts

- Do use real measured figures, and label made-up ones as made up.
- Do mark the cost of a run saved before 3.1.0 as partial ("in worker calls", or a plus sign in the ledger). Newer runs count every call and need no label.
- Do name a piece by its letter on the map, never by the backend's id.
- Don't rely on colour alone. Shape, fill or text must say the same thing.
- Don't add stat cards, rounded panels, icons beside headings or a second typeface.
- Don't let a line pass through a stop that is not on its route.
