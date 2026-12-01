# Typing Trainer — Roadmap

Product description is in [BRIEF.md](BRIEF.md). Each phase ends in something usable.

| Phase | You get | Done when |
|---|---|---|
| **0. Spikes** (short) | A throwaway "feel" demo (text + trail + lit keys) and a fake-typist simulator | Feels smooth at 120 Hz; simulator proves planted weaknesses can be found |
| **1. Typing loop** | Plain endless typing, correct live numbers, live keyboard, instant restart | Scripted sessions match hand-calculated speed, accuracy and consistency; no dropped keys on fast rolls |
| **2. The brain** | Keystroke log, weakness model, analytics and heatmaps, benchmark, backup | Replaying a log reproduces its stats exactly; simulator finds planted top-10 weaknesses; healthy typist gets < 5% false alarms; export → wipe → import works |
| **3. Aimed text** | Generator, slider, toggles, calibration | Slider change shows within one frame; locked words never change; simulated weaknesses fade and retire; text at centre matches natural word frequency |
| **4. The stage** | Flow field, trails, clone, sound, reduced-motion | Smooth frames at 150 wpm; no effect pixels in the reading band; numbers identical with effects on or off |
| **5. Hooks** | Flow meter, ghosts and splits, daily goal and streak, daily seed, profile and ranks, constellation map, weekly report | Records only from fair runs; streak logic passes midnight tests; praise only for statistically real gains |
| **6. More modes** | Rush (three strikes), Weakness Mine, Beat Lane (rhythm), Swarm, draft-a-modifier runs | A new mode needs no change to the core |

## Verification

- **Unit tests (Vitest):** metric formulas against hand-worked sessions; model against the fake typist (recovery, false alarms, same ranking at every slider position, survives a 30-day break); generator property tests.
- **Browser test (Playwright):** scripted 150 wpm session with overlapping keys; checks frame times and that stats match the headless core.
- **By eye:** run it in the browser, screenshot with the reading band masked to confirm effects stay out, test with reduced motion on.

## Known risks

- Keyboards report presses in ~8 ms steps, so single gaps are noisy; the model only trusts averages.
- Combo-level diagnosis needs volume: letters are solid after roughly 10 minutes, common pairs after about an hour, triples after several hours. The app shows confidence so early guesses are labelled as guesses.
- Browser data is tied to one address; the dev server uses a fixed port and backup ships in Phase 2.

## Running on the NAS

Set up 2026-12-01 on the QNAP TS-h1887XU-RP (QuTS hero, Container Station 2.6.8). The trainer runs there in a container, so it can be used and tested without the Mac.

**Address.** `http://100.76.196.91:5173` from any device signed in to the same Tailscale account. Use the number, not the name `typing-trainer-nas`: the dev server refuses host names it does not know. The same port is also open on the NAS's own local network. Nothing is forwarded from the internet.

**What is there.** One Container Station application, `typingtrainerdev`, with two containers:

- `typing-trainer-dev` (image `node:22`) holds its own clone at `/work/typing-trainer` and runs `npx vite --host` on port 5173 when it starts. On the share the clone is `Heatwave/WILL/nas-dev/typing-trainer`.
- `typing-trainer-tailscale` owns the network and port 5173, and puts that port on Tailscale. The dev container joins its network. Its sign-in is kept in a Docker volume, so it is asked for once only.

The Mac's folder (`Heatwave/WILL/claude projects/typing practice`) is mounted read-only at `/src-ro` and is never written to. The clone is separate because `node_modules` holds programs built for one operating system; a Linux install into the Mac's folder would break the Mac's copy. For the same reason, do not run `npm install` in `nas-dev` from the Mac.

**Start and stop.** Open the NAS desktop (myQNAPcloud works), then Container Station → Overview. On the `typingtrainerdev` row, the square button stops both containers and the arrow starts them. Starting is all it takes: the dev server comes up by itself within a few seconds. Both containers also restart with the NAS unless they were stopped by hand. Stop and start the application as a whole, not one container, because the dev container depends on the Tailscale container's network. Editing the dev container's start command is safe. If the Tailscale container is ever replaced, the dev container must be replaced too: stop the application, then apply the edit again.

**Pull and push.** The clone's `origin` is `git@github.com:wxlliam/typing-trainer.git`. It signs in with a deploy key that lives in the container's `roothome` volume and has write access to this one repository. In a terminal inside `typing-trainer-dev` (Container Station → the container → Terminal → `/bin/bash`):

```bash
cd /work/typing-trainer
git pull --ff-only
npm ci            # only when package.json or the lock file changed
npx vitest run    # 252 tests at the time of setup
git push
```

Use `npm ci`, not `npm install`: on Linux `npm install` rewrites `package-lock.json`.

Known limit: through the myQNAPcloud relay the Container Station terminal shows a prompt but takes no typing. It was not tried from the NAS's local network. During setup, commands were run by editing the application (pencil button) and putting them in the container's start command, then reading the container's log.

**Typing history.** History lives in the browser, per address, so `localhost:5173` on the Mac and the NAS address each have their own. To move it: on the old address open Stats → Export backup and save the file; on the new address open Stats → Import backup and choose it. For experiments use `http://100.76.196.91:5173/?db=sandbox`, which keeps a separate set of data.

**If the address stops working.** Check that Tailscale is on for the device you are using, and that both containers are running. If both show as running but nothing answers, one of them was replaced without the other: stop the application, then open it with the pencil button and click Apply. The Tailscale sign-in for the container expires on 2027-05-30 unless key expiry is turned off for `typing-trainer-nas` in the Tailscale admin page; after that, the container's log shows a new sign-in link.

## Phase 0 results (2026-11-30)

**Brain spike — kept.** `src/core/` holds the fake typist, the weakness model and 10 passing tests. `npm run sim:report` prints the table below (average of 10 pretend typists, planted pairs found in the model's top 15).

| Planted weakness | 10 min | 20 min | 40 min | ~1.5 h | ~3 h |
|---|---|---|---|---|---|
| Common pairs, 35% slower | 8.5 / 10 | 9.2 | 9.7 | 9.9 | 10.0 |
| Less common pairs, 35% slower | 6.6 | 8.2 | 9.5 | 10.0 | 9.9 |
| Common pairs, 16% slower | 5.8 | 7.2 | 7.3 | 7.7 | 7.6 |
| Less common pairs, 16% slower | 3.7 | 4.8 | 6.6 | 7.0 | 7.9 |

- Slow letters: 1.9 of 2 found by 20 min. Error-prone pairs: 4.9 of 5 by 40 min, and not confused with slow pairs.
- False alarms with nothing planted: under 0.5% of pairs.
- Still correct when pace swings a lot between sessions and when text is aimed at the weak pairs.
- Mild weaknesses (16%) top out near 8 of 10: they sit close to the fake typist's natural pair-to-pair variation, so more typing does not separate them further.
- Decision: model memory set to about the last 67 presses of each pair (`rho` 0.985). Shorter memory (33) capped mild recovery at 6.5 of 10.
- Not yet tested: a typist who improves with practice (closed loop), trigrams, words. Those belong to Phases 2 and 3.
- The word list in `src/core/gen/words.ts` is a 500-word placeholder.

**Feel spike — throwaway.** `spikes/feel/`, open at `http://localhost:5173/spikes/feel/` after `npm run dev`.

- Measured with scripted typing at 150 wpm with overlapping keys: key handler 0.2 ms typical, 0.4 ms worst; line change 1.7 ms; restart 0.4 ms; stage work about 0.7 ms per frame.
- The first key press cost 11 ms because the sound engine starts on it. The real app should start sound before the first key.
- Frame rate was **not** measured: the automated browser pane was hidden and throttled. Smoothness at 120 Hz still needs a human look.
- Approach confirmed workable: page text in fixed-width cells, caret placed by arithmetic, canvas underneath, SVG keyboard lit by class toggles.

## Phase 1 results (2026-11-30)

The app runs at `http://localhost:5173/` after `npm run dev`. Type to start, Esc ends the run and shows the summary, Tab or Enter starts a new one.

**Done-when checks**

- Scripted sessions match hand-worked numbers: 54 automated tests pass, including sessions worked out by hand ("the cat sat " at 200 ms per key is 65.45 wpm, and so on).
- In the real page, a scripted 150 wpm run with overlapping keys, one fixed mistake and one wrong word gave exactly the independently calculated figures: 136.8 wpm, 147.4 raw, 98.2% accuracy, 1.018 keys per character, 23 of 24 words.
- No dropped keys on fast rolls: three keys held at once all register (test), and the 150 wpm overlapping run lost none.
- Restart takes 0.3 ms.
- Real key presses checked for: wrong letter, early space, extra letter at the space, window resize mid-run (keeps your place), pause after 3 s.

**Decisions made while building**

- Speed counts characters of correctly finished words plus their spaces. An unfinished word counts if right so far. The clock starts on the first key.
- Raw wpm counts every character key pressed, right or wrong.
- A letter typed where the space belongs is counted as an error but not added to the word, so the line never shifts sideways. This replaces "extra letters appear after the word".
- A space before any letter of a word is ignored.
- A gap over 3 s is a pause; the whole gap is left out of typing time.
- The big live number is speed over the last 10 seconds; the summary uses the whole run.
- Speeds are shown as "--" for runs under 2 seconds.
- Option+Backspace clears the current word.

**Left for later, on purpose**

- Svelte is not added yet. The Phase 1 screen is four numbers, so it is plain TypeScript; Svelte arrives with the analytics screens in Phase 2.
- Playwright is not installed (it downloads a browser). Browser checks were run through the built-in browser pane instead.
- Frame rate is still not measured by machine: the automated pane runs hidden and throttled.
- Sorting errors into types (swap, slip to a neighbour key, and so on), sound, the particle stage and saving runs belong to Phases 2 and 4.

## Phase 2 results (2026-11-30)

The app now remembers. Finished runs are saved in the browser, the weakness model learns from real typing, and a stats screen shows what it found. "stats" is top right; Esc goes back to practice.

**Done-when checks**

- Replaying a log reproduces its stats exactly: tested headless, and in the real page 6 of 6 stored runs replayed to exactly their stored numbers.
- Simulator finds planted weaknesses, under 5% false alarms: from Phase 0, still passing. In the real page a scripted typist with three slow pairs (th, er, ou) and two often-missed letters (k, v) produced exactly those at the top of the stats lists.
- Export → wipe → import works: tested headless and in the real page. Rows identical, all runs replay exactly, rebuilt model identical. 7,035 keystrokes made a 162 KB backup.
- 96 automated tests pass. Type check and production build clean.

**What was built**

- Keystroke log at 8 bytes per event; timestamps rounded to 0.1 ms on entry so live and replay use the same numbers.
- Storage: runs, packed keystrokes, and a saved copy of the model that is rebuilt whenever it is out of date.
- Model learns from first attempts only. A retyped letter adds nothing, so a fixed mistake still counts as a mistake.
- Mistakes are named: key next door, next letter early, previous letter again, space too early, extra letter, wrong capital, something else.
- Stats screen: headline tiles, speed and accuracy run by run, slow pairs, slow letters, often-missed pairs, kinds of finger move, mistake habits, keyboard heatmap with lines for the slowest pairs, a grid of every letter pair, gaps between keys, and export / import / erase.
- Practice keyboard can show live keys, slow keys or missed keys without leaving the run.

**Decisions made while building**

- Runs under 20 character keys are not saved. Restarted runs are saved, marked as restarted, and still teach the model.
- Records and trends count only finished runs of 30 seconds or more on natural text.
- Every run so far is natural text, so every run is a fair "benchmark" run. A separate timed benchmark waits for Phase 3, when aimed text exists.
- Backups carry only keystrokes and words. On import every number is worked out again, so old backups follow current rules.
- Erasing takes two clicks.
- Still no Svelte: the stats screen is plain TypeScript and hand-drawn SVG. This departs from the brief; revisit if screens get more interactive.

**Not done or not checked**

- The Export and Import buttons themselves were not clicked in testing (they open a download and a file picker). The code behind them was tested directly.
- The browser did not grant "persistent" storage when asked, so it may clear data under disk pressure. Export a backup now and then.
- A run in progress is lost if the tab is closed before Esc or Tab.
- Trend lines for individual weak spots are not built.
- Words and triples are not modelled yet, only letters, pairs and kinds of move.
- The word list is still the 500-word placeholder.

## Phase 3 results (2026-11-30)

The text is now aimed at you. A slider above the keyboard runs Easy ↔ Natural ↔ Worst. Buttons beside it choose what it aims at (letters, pairs, words) and mix in extras (punctuation, numbers, capitals). Chips say what the text is aimed at right now. Settings are remembered between visits.

**Done-when checks**

- Slider change shows within one frame: in the real page, mid-run, 2.8 ms from the slider event to the new text on screen (8 more drags: 1.6 ms average, 2.3 ms worst). One frame at 120 Hz is 8.3 ms. Before a run starts the whole text is rewritten in 6.8 ms.
- Locked words never change: the word being typed and the next four stayed identical through all 9 drags; what was already typed and the caret stayed put. When the model learns mid-run, nothing on screen changes at all, only text not yet shown.
- Simulated weaknesses fade and retire: a pretend typist who improves with practice had about half as much slowness left after aimed practice as after the same amount of natural text. When weak pairs were "cured" mid-run, their share of the text fell back to natural within about 10,000 keys, the model stopped calling them slow, and the chips stopped naming them. Checked on three typists.
- Text at centre matches natural word frequency: at Natural the generator gives exactly the same words whatever the model believes, and common words appear at their natural rate within 15%.
- 167 automated tests pass. Type check and production build clean.

**What was built**

- Generator: every word starts with its natural odds; the slider tilts the odds by how slow or often-missed the word's keys are for you. Differences smaller than their own uncertainty count as zero, so it does not chase noise. Pairs the model has barely seen get a small bonus so they get tested.
- The model now also tracks whole words (slower than their letters explain), and learns during a run in blocks of about a minute, so the text can re-aim while you type. A model rebuilt from stored runs is identical to the one that learned live (checked in the page).
- Made-up words appear only when a target is weak beyond doubt and fewer than six real words contain it, and never for more than a quarter of the text.
- Words do not come straight back: at full tilt a word cannot return within seven words.
- Until the model has seen 3,000 key presses the tilt is held back, and the controls say "calibrating N%".
- Runs on anything but plain natural text are saved and teach the model, but do not count toward records. The summary says so.
- Keyboard map now covers digits, capitals and shifted symbols; the next-key hint also lights the Shift key on the other hand.
- Stats screen gained a "Slow words" list.

**Found along the way**

- With every focus on, a typist's naturally slow letters can outweigh a single slow pair: one simulated typist got *less* of the planted pairs at Worst than at Natural, because the text was (correctly) full of their slow letters instead. Turning focus to pairs only gave every weak pair 2.3 to 4.2 times its natural share. The slider's promise that holds for every typist tested: the text gets truly harder for you at each step from Easy to Worst (3-4% slower per key at Worst, 4-7% faster at Easy).
- "Pairs" means what is unusual for you about that exact pair. What is slow for everyone (starting a word, same-finger moves) is left out, or Worst would drill "words that start with t".
- The saved copy of the model had gone stale during development (it was built under an older rule). The model version is now 3, which forces a rebuild from the keystroke log.
- Fixed: the accuracy chart broke when every run was exactly 100%.

**Decisions made while building**

- No separate warm-up text for the first minutes. Natural text already covers the common letters and pairs; the tilt simply grows with calibration.
- No random "Thompson" draws and no per-unit quota. The uncertainty bonus and the no-return gap do those jobs with less machinery.
- When text is rewritten it changes at once, with no cross-fade.
- The address `?db=sandbox` opens a separate set of data for trying things out. It was used for all checks, so real data was not touched. That sandbox data is still in the browser.

**Not done or not checked**

- The slider was driven by scripted events on the real control, not dragged with a mouse.
- Frame rate while typing was not measured (the preview pane was hidden); only the work per event was timed.
- At Worst with nothing truly weak, the chips can still name small, uncertain pairs.
- After using capitals or punctuation, the stats "Slow letters" list can show them (they need Shift, so they are slower).
- No separate timed benchmark mode: natural runs of 30 seconds or more serve as the benchmark.
- Triples (three-letter runs) are still not modelled.

**Word list (added after Phase 3, 2026-11-30)**

The 500-word placeholder is gone. The app now draws from 3,000 common English words, each with its real frequency.

- Source: `count_1w.txt` from norvig.com (4,956,241 bytes; the 333,333 most common words of Google's web corpus, with counts). Downloaded once with permission into `data/norvig/`, which is not part of the project. `npm run lexicon` rebuilds the list from it.
- The raw list is full of names, abbreviations and adult-site words. A word gets in only if the Mac's built-in dictionary knows it (or the word it is an everyday ending of), or it is on a hand-checked allow list (for example "email", "online", "women"). A hand-checked block list removes names, places, months, abbreviations and adult terms. The first 3,000 survivors are kept. Every word was read by eye once.
- Still fast: with 3,000 words a slider change mid-run took 2.7 ms on average (3.3 ms worst of 10); before a run, 4 to 5 ms. Locked words still never changed.
- 176 automated tests pass. The saved model was rebuilt from the keystroke log (model version 4), because the model's idea of "natural text" comes from the word list.
- Known limits: the counts come from web pages, so the text leans a little commercial ("services", "contact", "price"). American spellings only. With six real words now containing even a rare pair like "bj", made-up words will almost never appear.
- This departs from the brief, which said Google Books counts filtered through SCOWL. One download instead of two; the Mac dictionary stands in for SCOWL.

## Phase 4 results (2026-11-30)

The stage is built: a particle field behind the page, a trail behind the caret, a clone caret with a tether, sound, and one "effects" dial.

**Done-when checks**

| Check | Result |
|---|---|
| No effect pixels in the reading band | Pass. In a scripted 149 wpm run the canvas had 0 lit pixels of 87,840 inside the band, while an equal strip outside it had 21,376. |
| Numbers identical with effects on or off | Pass. Same seed and same key timings gave byte-identical metrics with everything on (effects 100%, sound, clone) and everything off. |
| Smooth frames at 150 wpm | Not measured. The test tab runs in the background, where the browser throttles drawing, so a frame rate from it would mean nothing. What was measured: a key press costs 0.02 ms on average (0.7 ms worst) and the stage's own work is 0.3 ms per frame, against a budget of 8.3 ms at 120 Hz. Needs a look by eye in the front tab. |

**What was built**

- Effects only listen. Typing produces signals (energy, shock, pulse, evenness, flow); effects read them and cannot write anything back.
- The particle canvas sits under the page and fades to nothing within 22 px of the reading band. Trail, clone and tether are thin marks in the gaps between text lines.
- Colour follows speed against your usual pace: blue when slower, warming as you pass it.
- Clone: off, your average, or your best. It always runs at your natural-text pace, even on aimed text.
- One effects dial (0 to 100%). At 0, and when the system asks for reduced motion, the canvas is blank and the trail and clone are hidden.
- Settings are saved. The effects panel opens from the top bar.

**Sound (changed twice the same day after first use)**

1. The first version played a rising run of notes through each word. In use it felt tense.
2. It became one bubble-wrap pop with a 2.4 s reverb. Calm, but then judged too echoey and too sharp.
3. Now there is a choice. The effects panel has seven key sounds and an echo slider; clicking a sound plays it as a short typed word.

| Sound | What it is | Notes it plays |
|---|---|---|
| mechanical | low thump with a soft puff, like a heavy keyboard | none; varies a little per key |
| poppy | pitch falls an octave in 40 ms, like a bubble | none; varies |
| clacky | short bright knock | none; varies a little |
| melody | soft music-box tone | one 24-note looping tune, a note per key |
| piano | a note plus three fading overtones | wanders to a neighbouring note of a five-note scale; comes home at each word end |
| guitar | buzzy tone through a filter that closes in 150 ms | same wandering |
| xylophone | short note an octave up with a quick high ping | same wandering |

- Nothing starts faster than 4 ms (the "too sharp" pop took 2 ms and had a 3 kHz snap), and anything above 2 kHz is faint. Tests hold these.
- Musical sounds never climb: wandering notes go up as often as down. A wrong key plays the home note with no overtones, so it is never out of key.
- Echo: 0 to 100%, default 20%. The room tail is 1.8 s. At 20% the echo 200 ms after a key is about 18 dB below the key (it was 7 dB below before).
- The three sustained flow layers are unchanged, apart from exact 5:4 and 3:2 chord ratios so the chord does not waver.
- Levels (rendered offline, echo 20%): one key peaks at 0.05 to 0.09 depending on the sound; a wrong key is always quieter than a right one. Ten keys a second with all layers in peaks at 0.18 at most (0.33 with echo at 100%), so nothing clips. Sound off gives exact silence.
- Which sound stays, and whether the others are removed, is waiting on the user's ears.

**The band (an eighth choice, the user's idea, same day)**

Typing faster brings in more players instead of making one player busier. Every sound still lands exactly on a key; nothing loops or plays by itself.

| Tempo against your usual | Who is in |
|---|---|
| any | piano on every key |
| 60% | + bass on the first letter of each word |
| 80% | + guitar: right-hand letters go to it, left-hand letters stay with the piano (slightly left and right in the speakers) |
| 100% | + brush on spaces, and a soft held chord |
| 115% | + chime, which takes keys the others are too busy for |
| 130% | full band: the room echo grows by 60% |

- Each instrument has a speed limit (piano and guitar 5 notes a second, chime 3.3, bass 2.9). A key whose instrument is busy goes to another free player, or becomes a quiet tick. So every key is heard, but no instrument rushes.
- Two keys under 70 ms apart count as one gesture: the second is played at 45%.
- A capital or punctuation mark adds a small chime.
- Tempo is the number of correct keys in the last 2.5 s. A player joins after 1.5 s above its line and leaves after 4 s below it. A pause of over 2 s changes nothing.
- A wrong key plays one dull tick, dips the band to 55% for half a second, and restarts the wait for the next player. Fast wrong keys cannot grow the band. Side effect to know: with a mistake more often than every 1.5 s, the band never grows.
- Harmony: everyone plays notes of one chord (D, B minor, G, A in turn). It moves on every 4 words, on a word's first key.
- The three hum layers are silent while the band is chosen; its held chord does that job.
- Clicking "band" in the panel plays a 7-second demo in which players join three times faster than in real use.
- Measured (rendered offline, 114 wpm against a usual 60): the band is full after about 9 s. Loudness grows only a little as players join. Peak measured 0.151 at the default echo and 0.43 with echo at 100%; the band's level was then raised 1.3 times to match a single voice, so about 0.2 and 0.56 now (worked out, not re-measured). Nothing clips. Through the real key handler a key costs 0.1 ms on average (1.6 ms worst).
- 19 tests cover the conductor: every key answered, no instrument over its limit, join and leave timing, pauses, mistakes, chords, same typing gives the same music.
- Not verified: how it sounds. The tier lines, speed limits and levels are first guesses to be tuned by ear.

**Not verified**

- How it sounds. Levels and timing were measured; nobody but the user can judge the feel.
- Frame rate (see table).
- The real system reduced-motion setting; only the "effects at 0" path was tested.

**Departs from the brief**

- No beat grid. The brief said music layers snap to the beat; the layers here are sustained tones driven by flow, with no beat at all.

**Also fixed**

- In a narrow window the top bar pushed its buttons off the edge. Labels now shorten ("% acc", "% con") and the buttons wrap to a second row; the effects panel opens under its button.

---

# Builder notes

Technical detail for whoever builds this. Numbers marked *(estimate)* are design guesses to confirm in the simulator.

## Layout

```
src/core/input/normalize.ts   DOM-like event -> KeyEvent; repeat/composing filter
src/core/input/layout.ts      code -> finger/hand/row; transition class
src/core/session/reducer.ts   deterministic (state, KeyEvent) -> state + CoreEvents
src/core/session/metrics.ts   wpm, raw, accuracy, consistency, rollover, KSPC
src/core/session/align.ts     error classification at word commit
src/core/model/stats.ts       exponentially weighted sufficient stats, lazy posteriors
src/core/model/model.ts       observe(), weakness(), snapshot() with Thompson draw
src/core/gen/lexicon.ts       words, freqs, word -> unit ids
src/core/gen/generator.ts     scoring, sampling, constraints, transforms, pseudo-words
src/core/gen/stream.ts        typed / locked / fluid queue, refill, retarget
src/core/sim/typist.ts        synthetic typist
src/core/events.ts, rng.ts
src/store/db.ts, chunks.ts, rebuild.ts, backup.ts
src/view/line.ts, geometry.ts, keyboard/, stage/ (lazy-loaded), audio/
src/app/                      Svelte shell, HUD, settings, analytics
src/modes/endless.ts
tools/build-lexicon.ts
```

`src/core` compiles with a tsconfig whose `lib` excludes DOM. Folders, not packages. No Web Worker except for replay rebuild. No mode plugin registry until mode 2 exists; define the interface only.

## Metrics

- **WPM** = (characters in correctly typed words, including their spaces ÷ 5) per minute.
- **Raw WPM** = (all typed characters ÷ 5) per minute.
- **Accuracy** = correct keystrokes ÷ all keystrokes. Corrected errors still count against it.
- **Consistency** = `100·(1 − tanh(c + c³/3 + c⁵/5))`, c = coefficient of variation of per-second raw WPM.
- Also: rollover ratio (next key down while previous still held), keystrokes per character, per-word burst, key-gap distribution.

## Typing rules

Free typing, backspace within the current word, commit on space. Classify errors at commit by Damerau–Levenshtein alignment: substitution, omission, insertion, transposition, doubling, adjacent-key slip.

## Input

- Use `event.timeStamp`, not `performance.now()` in the handler.
- Match characters with `event.key`; map fingers with `event.code`.
- Ignore `isComposing` and key repeat. Never require keyup before the next keydown.
- `preventDefault` on Space, `'` and `/`. Warn on CapsLock. Clear the keys-down set on blur.
- Auto-pause after ~3 s idle. Detect Firefox `resistFingerprinting` (16.67 ms timestamps) and warn.

## Storage

- Raw keystroke chunks plus target text are the only truth. Packed typed arrays per session (time in 0.1 ms since session start, code, key, flags), not a row per key. About 21k keydowns per hour, 1–2 MB per hour *(estimate)*.
- Model and aggregates are a cache keyed by `modelVersion`, rebuilt by replay.
- Every session stores its `GeneratorConfig` and an `eligible` flag. Aborted sessions are logged and feed the model.
- Fixed dev port with `strictPort`; call `navigator.storage.persist()`.

## Weakness model

- Speed signal: `y = log(gap)`. Drop gaps over ~2.5 s, the key after an error, corrections, and repeats. Word-initial keystrokes get their own class (they carry planning time).
- **Do not** baseline against a rolling median of recent typing: at "Worst" all text is slow, the median rises and weaknesses vanish. Store raw log-gap stats per unit; compute weakness at read time against a frequency-weighted expected pace plus a per-session offset.
- Shrinkage: `estimate = (Σ wᵢzᵢ + k·prior) / (Σ wᵢ + k)`, k ≈ 5–10. Bigram prior from its letters plus finger-transition class; trigrams shrink toward bigrams.
- Errors: `p = (e + a·p_prior) / (n_eff + a)`, a ≈ 20.
- Forgetting per observation (ρ ≈ 0.97, n_eff cap ~40), not per calendar day. Age only widens uncertainty.
- Flag by lower confidence bound. Combined `W = W_speed + λ·W_err`; show the two parts separately.
- Weight by how common the unit is in real text.
- Choose drill targets by Thompson sampling, one draw per refill. Per-session exposure budget per unit to stop feedback loops. Retire units that stay at target across spaced sessions.

## Generator

- `P(word) ∝ freq(word)^γ · exp(β · S(word))`, where S is the word's aggregate weakness over its units, weighted by the focus toggles. Slider maps to β in [−B, +B]; 0 is natural frequency. Flatten γ at the extremes.
- Cache per-class partial scores so a toggle is a reweight and the slider is one pass plus a prefix sum. Runs on the main thread, synchronously.
- Constraints: no repeat within ~30 words; any one target unit in at most ~25% of words; pseudo-words (order 3–4 Markov) only when fewer than ~15 real words contain the target, capped at ~25%.
- Punctuation, numbers and capitals are transforms on top.
- Seeded random everywhere; same (seed, config, snapshot) gives the same text.
- Lexicon: Google Books / Norvig counts intersected with SCOWL, lowercase only (removes proper nouns).

**As built (Phase 3), `src/core/gen/generator.ts`:** `weight(w) = freq(w) · exp(tilt · clamp(S(w)/0.04, ±1.6))`, `tilt = 2.5 · slider · min(1, keys/3000)`. `S(w)` = mean over the word's key-to-key moves of `soft(letter effect, 1 se) + soft(pair residual, 1 se) + 3·soft(miss excess, 0.02) + (se − least se)`, plus `soft(word residual, 1 se)`; each part only if its focus is on. Absolute scale, not z-scored, so "nothing weak" stays near natural. No γ flattening. No-return gap `round(7 · |tilt|/2.5)` words (1 at natural). Made-up words: order-2 letter chain grown outward from the unit to a natural start and end, for units with `soft(value, 2 se) ≥ 0.1` in fewer than 6 words, share `0.25 · strength · (their score / top-6 score)`. Separate random streams for words, extras and made-up words, so extras never change the word sequence.

## Live re-aim

- Three zones: typed · locked (current word + next 4) · fluid (rest of a ~40-word buffer).
- Refill in batches of 15 when fluid drops below 25 words.
- Slider drag: chips and label update instantly from the cached ranking; fluid zone regenerates at most once per frame with a ~120 ms cross-fade.

**As built (Phase 3):** `Session.truncate(lock)` drops waiting words; `LineView.rewrite(lock, afterCut)` re-lays the current and next line (slider/toggle, lock = 5) or only unseen lines (model learned mid-run). 60 words are kept ready past the last laid-out line. `Observer` + `BlockCommitter` (`src/core/model/observe.ts`) feed the model live: block of 300 observations committed when the next arrives; at run end a leftover ≥ 60 is its own block, a shorter one reuses the previous pace, and with no block before it is dropped. `commitRun` uses the same code, so rebuild equals live. No cross-fade.

## Cold start

First ~3 minutes use a coverage objective (real words that cover all letters and ~15 transition classes). Effective β scales by `min(1, n/3000)`.

Keystrokes until trustworthy *(estimate)*: transition classes ~2k · letters ~3k · top-100 bigrams 10–15k · top-100 trigrams 30–50k · errors 3–4× slower than speed.

## View

- Monospace, self-wrapped lines, one pure `pos(index) → {x, y}` shared by caret, clone and canvas. One animation loop. No DOM measurement per keystroke.
- Typing line and key lighting bypass Svelte with direct class toggles.
- Keyboard is SVG (~60 nodes) with CSS glow decay.
- PixiJS v8: `await app.init()` with `preference: 'webgl'`; no blur/bloom filters at retina, use pre-blurred additive sprites and a fading render texture for trails; resolution capped at 2; own ticker off; lazy-loaded.
- Key sounds fire inside the keydown handler, never quantized.
- One `intensity` scalar read by every effect.

**As built (Phase 4).** `src/core/stage/` holds the pure parts: `signals.ts` (typing to energy, shock, pulse, evenness, flow), `settings.ts`, `voices.ts` (the seven key sounds and the band's instruments as data, and `shaped()` which turns one into a playable hit), `notes.ts` (wandering notes and the tune), `band.ts` (the `Conductor`: given a key, it returns who plays what, now), `pops.ts` (small per-key variety) and `reverb.ts` (the reverb tail). `src/view/stage/stage.ts` is the Pixi canvas, loaded as its own chunk on first use. `src/view/audio/sound.ts` builds the Web Audio graph on the first key press. Its one entry point for keys is `typed()`: a single voice plays the key directly; the band passes it to the conductor and plays the returned beat. Every hit goes to a `keys` bus, which feeds the output directly and through a `ConvolverNode` whose level is the echo setting. To change how a sound feels, edit its entry in `VOICES` or `BAND_VOICES`. To retune the band, edit `TIERS`, `MIN_GAP_MS`, `JOIN_MS`, `LEAVE_MS`, `CHORDS` at the top of `band.ts`. No engine change is needed for either.

## Simulator tests

Synthetic typist: log gap = base + letter + class + planted effects + session offset + noise (SD ≈ 0.35, heavy tail), per-unit error probability, planted effects decay with exposure.

- Recovery: planted top-10 appear in flagged top-15.
- Null typist: false-flag rate under 5%.
- Slider invariance: same typist at −1, 0, +1 gives the same ranking.
- Slow "q" does not outrank slow "e".
- 30-day gap preserves ranking.
- Closed loop: weaknesses exit, no unit dominates, time-to-mastery beats frequency-only sampling.

## Sources

- Dhakal et al. 2018, 136M keystrokes: https://userinterfaces.aalto.fi/136Mkeystrokes/
- Monkeytype formulas: https://github.com/monkeytypegame/monkeytype (`packages/util/src/numbers.ts`)
- Keybr algorithm (read only, AGPL): https://github.com/aradzie/keybr.com
- Word and n-gram counts: https://norvig.com/mayzner.html
- Voltaic benchmarks: https://blog.voltaic.gg/announcing-the-voltaic-season-5-aiming-benchmarks-beta-for-kovaaks/
- Duolingo streaks: https://blog.duolingo.com/how-duolingo-streak-builds-habit
- Juice limits: https://arxiv.org/html/2512.13695
- PixiJS v8 particles: https://pixijs.com/blog/particlecontainer-v8
