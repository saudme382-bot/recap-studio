# Recap Studio Hindi

Turns manga, manhwa and manhua pages into a Hindi explanation video. It runs
entirely in the visitor's browser. There is no server to pay for.

## Put it online

Any static web host works. The simplest way:

1. Open https://app.netlify.com/drop on a computer.
2. Drag this folder (or the zip) onto the page.
3. Sign up or log in (free) to keep the site. Until then it is behind a
   temporary password. If the project shows as private, switch it to public.

GitHub Pages also works: put these files in a public repository and turn on
Pages for the main branch.

## What each visitor needs

- Recent Chrome or Edge. A computer is best for long chapters.
- Their own Google API key from https://aistudio.google.com/apikey (18+).
- To copy their own voice: a 10 to 30 second recording and one permission
  sentence, recorded once. Google narrator voices work without any recording.

## Limits

Google's free plan has daily limits. If they run out, the finished parts are
kept in the browser and the next run continues. Voice copying may not be
available in every country or account.

## Run it on your own computer

    python3 -m http.server 8000

Then open http://localhost:8000.

## Libraries and fonts

Mediabunny, pdf.js, JSZip (see `vendor/LICENSE-*.txt`). Anton, Noto Sans and
Noto Sans Devanagari (see `fonts/OFL-*.txt`).
