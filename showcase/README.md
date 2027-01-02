# The showcase

Two things are drawn here in code, in one style: the film, and the README's pictures. Both are animated SVG, with no script, no sound and the fonts inside, so they play on GitHub.

## The README's pictures

`readme-art.mjs` draws every SVG in `../docs/images/readme/`: the hero, one memory for a whole company, the demo, how it works, the results, what runs where, the six small drawings and the buttons. Each one comes for GitHub's light and dark theme, and the big ones for a phone as well. The colours and shapes are the film's (`../lib/film-story.mjs`).

```bash
node showcase/readme-art.mjs
```

Commit the files with the source change. `tests/readme-art.test.ts` fails when they no longer match.

- **Complete without motion.** Each picture is drawn in its final state, and the animation only hides and reveals parts of it. People who ask their system for less motion see that final state.
- **Keep the look.** Paper, ink, flat shapes, one accent at a time. No glow, gradients, robots or stars.
- **Say it in the text too.** Search engines and agents read the README, not the picture, so every fact in a picture also stands next to it.
- **The figures** in the results picture repeat `docs/benefits.md`. Change both together.
- **The demo** is a recorded answer, shortened. Record it again when the sample data changes.
- **The wide dark source comes first** in every `<picture>`. People who force GitHub's dark theme get the first dark source at any width, so a phone picture there would fill a desktop.
- **The screenshots** (`*.webp`) are not drawn. They show a local instance with `BAB_SEED_DEMO=1` and made-up people, in a window of 800 by 630 at double size. Never take them from a real one.
- **Fonts.** `fonts/` holds Urbanist and Inter cut down to the letters the pictures need. A new sign needs a new cut.

## The film

A 38 second motion graphic about Big Agentic Brain. It is one animated SVG, drawn in code, so it can be changed and drawn again. It has no sound and needs no script to play.

| File | What it is |
|---|---|
| `../lib/film-story.mjs` | The story: timing, words, figures, colours and shapes. Plain data and pure functions. |
| `../app/components/landing/FilmSvg.tsx` | Draws the story as one animated SVG. The landing page plays it. |
| `readme-svg.tsx` | Makes that drawing one file that stands alone: fonts inside, no page styles. |
| `../docs/images/showcase.svg` | The file the README shows. |
| `../public/showcase-poster.png` | The closing frame as a still picture. The landing page shows it to people who ask for less motion. |

### Watch it while you edit

Run the app (`pnpm dev`) and open the landing page. The film is the first thing under the top of the page. To see the README's file, open `docs/images/showcase.svg` in a browser.

### Draw the README's file again

```bash
UPDATE_SHOWCASE=1 pnpm vitest run tests/showcase.test.tsx
```

It writes `docs/images/showcase.svg`. Commit it with the source change. The same test fails when the committed file no longer matches the drawing, and it keeps the file small.

The poster is not drawn by this step. When the closing scene changes, open the film in a browser, wait for the last frame, and save a 1280 by 720 picture of it as `public/showcase-poster.png`.

### Change it

On a wide screen the landing page pins the film and its scroll is the film's clock (`lib/film-scroll.ts`).

- **Timing.** The `SCENES` list in `lib/film-story.mjs` holds the start and end of each scene, in seconds. Scenes overlap by 0.4 seconds to cross-fade.
- **Words.** `WORDS` in `lib/film-story.mjs` holds every caption. Keep captions short.
- **Numbers.** `MEASURED` in `lib/film-story.mjs` repeats the figures in the main README. Change both together.
- **Colours and type.** `COLORS` in `lib/film-story.mjs` matches `app/globals.css`. The fonts are the ones the app ships.
- **Moves.** How a scene moves is in `FilmSvg.tsx`. Every animation runs on one clock of 38 seconds, so the film loops by itself.
- **Keep it small.** The file travels with the README. The test holds it under 300 KB.
