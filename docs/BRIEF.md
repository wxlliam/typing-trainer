# Typing Trainer — Brief

Status: approved 2026-11-30. No app code written yet. Build order is in [ROADMAP.md](ROADMAP.md).

## Why

A typing trainer that is honest like a stopwatch and exciting like an arcade game. Today those are two separate things: serious trainers (Monkeytype, Keybr) measure well but feel like homework, and typing games (ZType, Glyphica) feel good but don't measure or adapt. Research found nobody combining an endless generated game with a real per-key and per-combo diagnosis. That gap is the product.

Decided: personal tool, runs in the browser on one Mac, no server or login, abstract "synesthesia" look, and the first version is the diagnostic brain plus one polished endless mode.

## Three promises

1. **Numbers never lie.** Game score, flow meter and effects never change the stored speed and accuracy. Records only count on "fair" runs (slider in the middle, default settings), because a run of your worst combos is slower by design.
2. **The text is aimed at you.** Every keystroke is logged. A model finds your slow and error-prone letters, letter pairs, triples, words, finger moves and punctuation, then writes the next text to match.
3. **The screen is alive but the words stay clean.** All effects live outside the reading band. One "intensity" dial drives every effect; reduced-motion sets it to zero.

## The screen (one screen, always the same)

- **Top:** speed, accuracy, rhythm evenness, flow meter. Small.
- **Middle:** three lines of text, monospace. Your caret leaves a light trail. A **clone caret** replays your own pace (average or personal best), joined to you by a tether that shows the gap.
- **Behind:** a particle flow field. Even rhythm makes it smooth, speed shifts its colour, an error sends a ripple of turbulence. Sound layers stack as flow builds.
- **Bottom:** the live keyboard, always visible. Lights each press, hints the next key, and can switch to heatmap view (speed, errors, weakness) without leaving the run.
- **Aim controls:** one slider, *Easy ↔ Natural ↔ Worst*, plus focus toggles (letters, combos, words, punctuation, numbers, capitals). Chips show what it is aiming at right now ("th", "ou", "right pinky"). Dragging the slider re-writes the upcoming text within one frame; the next ~5 words never change under your eyes.

## The one mode in version 1: Stream

Endless typing in ~60-second waves with no hard stops. Between waves a one-line recap slides past ("wave 4: 71 wpm, 98%, 'ou' 32 ms faster"). The run ends when you stop. Restart takes under 0.2 s. The first 3 minutes ever are a quiet calibration ("calibrating 62%") instead of a test.

## How the diagnosis works (plain version)

- Measures the gap between key presses, compared to what is normal *for you* on that kind of move.
- Rare combos borrow evidence from their letters and finger-move type, so one bad press does not raise a false alarm.
- Speed weakness and error weakness are tracked and shown separately.
- Common things outrank rare things: a slow "e" matters more than a slow "q".
- Items you fix are retired, so you never get stuck drilling one letter forever.
- Mostly real words. Made-up words only when no real word contains the target, capped at about a quarter of the text.
- A regular natural-text benchmark checks that drill gains carry over to normal typing.

## Analytics (visual, not tables)

Keyboard heatmaps, arcs between keys for weak pairs, speed and accuracy over time, key-gap histogram, a letter-pair grid, trend lines per weak spot, rollover and rhythm stats.

## Engagement (after the core works)

| Layer | Mechanic | Driven by |
|---|---|---|
| Moment | Flow meter and combo tiers that unlock sound and visual richness | Accuracy ≥ 96% plus even rhythm |
| Run | Clone/ghost race with per-wave green/red splits; instant restart | Your own past runs |
| Day | Daily goal in practice minutes; streak with two freezes; one daily seeded text vs your history | Time practised, not speed |
| Week | Report with specific praise ("'ing' is 40 ms faster") | Real measured gains only |
| Long term | Skill profile with rank tiers that need *balanced* skills; a constellation map where each mastered key and combo lights up | Sub-skill scores |

Deliberately left out: loot boxes, guilt reminders, anything that rewards speed without accuracy.

## How it gets built

- **Vite + TypeScript**, no backend. Core logic in plain TypeScript with no browser dependencies so it can be tested headless.
- **Text and keyboard as real page elements** (crisp, cheap); **PixiJS canvas underneath** for particles and trails; **Svelte 5** for HUD, settings and analytics. Chosen over an all-canvas build (blurry text, more work) and a CSS-only build (cannot do the particle field).
- **IndexedDB via Dexie.** Raw keystrokes are the only truth; every stat can be rebuilt from them. Export/import backup from the start.
- Sound synthesized with Web Audio; key clicks fire instantly, only music layers snap to the beat.
- Word list from open Google Books counts; no code or lists copied from Keybr (AGPL) or Monkeytype (GPL).
- Visual build follows the `ui-taste` skill: a target image first, then build to match.

## What research found (the short list)

**From typing tools**
- Keybr: per-key confidence, weakest-key focus, pronounceable made-up words. Complaints: stuck on one letter, treats rare and common keys alike.
- Monkeytype: best-in-class result graphs, pace caret, consistency score, tape mode.
- Typing games: words-as-enemies and survivor loops are fun, but reviewers complain about clutter hiding words and no stats.

**From other games**
- Aim trainers (Aimlabs, KovaaK's/Voltaic): skill profile → targeted drills → ranks that need balanced skills. Closest model for this product.
- Trackmania: racing your own ghost with split times.
- Super Hexagon: restart in under a second.
- Tetris Effect / Rez: music and visuals that build with flow.
- Duolingo: streaks with freezes work; leaderboards on raw output get gamed.

**From typing science** (Dhakal et al. 2018, 136 million keystrokes)
- The gap between presses is the main skill signal; how long a key is held is not.
- Fast typists press the next key before releasing the last one ("rollover") about half the time.
- Made-up words are genuinely harder than real ones, so drills must stay mostly real words.
