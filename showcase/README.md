# The showcase film

A 38 second motion graphic about Big Agentic Brain. It is one animated SVG, drawn in code, so it can be changed and drawn again. It has no sound and needs no script to play.

| File | What it is |
|---|---|
| `../lib/film-story.mjs` | The story: timing, words, figures, colours and shapes. Plain data and pure functions. |
| `../app/components/landing/FilmSvg.tsx` | Draws the story as one animated SVG. The landing page plays it. |
| `readme-svg.tsx` | Makes that drawing one file that stands alone: fonts inside, no page styles. |
| `../docs/images/showcase.svg` | The file the README shows. |
| `../public/showcase-poster.png` | The closing frame as a still picture. The landing page shows it to people who ask for less motion. |

## Watch it while you edit

Run the app (`pnpm dev`) and open the landing page. The film is the first thing under the top of the page. To see the README's file, open `docs/images/showcase.svg` in a browser.

## Draw the README's file again

```bash
UPDATE_SHOWCASE=1 pnpm vitest run tests/showcase.test.tsx
```

It writes `docs/images/showcase.svg`. Commit it with the source change. The same test fails when the committed file no longer matches the drawing, and it keeps the file small.

The poster is not drawn by this step. When the closing scene changes, open the film in a browser, wait for the last frame, and save a 1280 by 720 picture of it as `public/showcase-poster.png`.

## Change it

On a wide screen the landing page pins the film and its scroll is the film's clock (`lib/film-scroll.ts`).

- **Timing.** The `SCENES` list in `lib/film-story.mjs` holds the start and end of each scene, in seconds. Scenes overlap by 0.4 seconds to cross-fade.
- **Words.** `WORDS` in `lib/film-story.mjs` holds every caption. Keep captions short.
- **Numbers.** `MEASURED` in `lib/film-story.mjs` repeats the figures in the main README. Change both together.
- **Colours and type.** `COLORS` in `lib/film-story.mjs` matches `app/globals.css`. The fonts are the ones the app ships.
- **Moves.** How a scene moves is in `FilmSvg.tsx`. Every animation runs on one clock of 38 seconds, so the film loops by itself.
- **Keep it small.** The file travels with the README. The test holds it under 300 KB.
