# Runbook: screenshot baselines

Written in M25 (checklist 18, "Screenshots of key screens in AR/EN, mobile/desktop compared on each PR").

## What the check compares

`e2e/visual.spec.ts` takes 28 screenshots on every CI run of the `browser` job: seven screens (`landing`, `login`,
`signup`, `dashboard`, `items`, `movement-entry`, `item-card`), each in English and Arabic, in both Playwright projects
(`chromium`, 1280 wide, and `mobile`, a Pixel 7). Each one is compared with its baseline in
`e2e/visual.spec.ts-snapshots/`, named `<screen>-<locale>-<project>.png`, for example `dashboard-ar-mobile.png`.

- A shot passes when at most 1% of its pixels differ (`maxDiffPixelRatio: 0.01` in `playwright.config.ts`).
- Animations are stopped and the text caret is hidden before each shot. The service worker is blocked, so its
  "ready to work offline" banner never appears.
- The seeded data has names and dates that change every run (the company name, project names, item codes, days). Those
  elements are painted over in solid magenta (`moving` in the spec). A magenta box in a baseline is expected.
- The signed-out screens are full-page shots. The signed-in ones are full-page on the desktop and the viewport on the
  phone.

There is one set of baselines, made on the Linux CI runner. Fonts render differently on Windows and macOS, so a
baseline made on a developer machine would fail every CI run. **Never generate or commit a baseline made on your own
machine.** The browser suite is not run locally anyway (`docs/OPERATIONS.md` section 8).

## When a screenshot test fails

Download the `playwright-report-<n>` artifact of the machine that failed (the check's name says which, D-232) and open `index.html`. A failed screenshot test shows three images:
expected, actual and diff (changed pixels in red).

- **A real regression:** the change was not meant to alter that screen (a broken layout, a missing translation, text
  in the wrong direction, an overlap). Fix the code. Do not touch the baseline.
- **An intended change:** the pull request changed that screen on purpose (new copy, a new field, a restyle). Accept it
  with the steps below, in the same pull request.
- **Noise:** the diff is somewhere nothing changed, such as a date, a name with digits, or a value that moves with the
  time of day. A mask is missing: add the element to `moving` in the spec, by a test id, an id or the seeded value, not
  by English text. Then rerun.

## Accepting an intended change (a new baseline)

A missing baseline is written by the run and its test fails, on purpose: `updateSnapshots` is left at Playwright's
default, so a new baseline can never pass silently. The steps:

1. Delete the PNG files of the changed screens from `e2e/visual.spec.ts-snapshots/` and push.
2. The `browser` job fails with "A snapshot doesn't exist ... writing actual" for each deleted file. It uploads the
   whole snapshot directory as the `visual-snapshots-<n>` artifact, one per machine; the one that ran `visual.spec.ts` has the new ones, kept for 14 days.
3. Download it into an empty scratch directory outside the checkout. `gh run download` refuses to write over a file
   that already exists ("error extracting ...: The file exists.", exit 1), and the unchanged baselines are still in
   `e2e/visual.spec.ts-snapshots/`, so a download straight into `e2e/` fails:

   ```sh
   gh run download <run-id> -n visual-snapshots-<n> -D <scratch-dir>
   ```

   `<run-id>` is the number in the run's URL, or take it from `gh run list --branch <branch> --workflow ci.yml`. The
   scratch directory then holds `visual.spec.ts-snapshots/` with every baseline of that run.
4. Copy only the PNGs you deleted in step 1 from `<scratch-dir>/visual.spec.ts-snapshots/` into
   `e2e/visual.spec.ts-snapshots/`, then delete the scratch directory.
5. Open every new PNG. Check that it shows the right screen, in the right language and direction (Arabic reads right to
   left, the sidebar on the right), and that the magenta boxes cover only the moving text.
6. Commit those PNGs. Push. The job must pass.

The very first set of baselines is the one exception: `e2e/visual.spec.ts-snapshots/` does not exist yet, so
`gh run download <run-id> -n visual-snapshots-<n> -D e2e` puts the files straight where the spec looks for them.

**Who approves:** a baseline change is reviewed in the pull request like code: the reviewer opens the new PNGs in the
pull request's file view. The owner approves the merge to `master`, and with it every baseline change.

## Adding a screen

Add it to the spec's `signedOut` or `signedIn` list with a name, a path and what to wait for (a test id or a role, not
English text). List anything on it that changes between runs in `moving`. Push: the run fails and writes four new
baselines (two languages, two projects). Then follow steps 3 to 6 above.

## An unstable screenshot

A shot that differs between two CI runs on the same code is unstable. Look for the cause (a missing mask, a missing
wait) and fix it once. **If it is still unstable after two CI attempts, remove it from the set** (plan ruling 7): take
it out of the spec, delete its PNGs, and list it in the milestone's close-out with what was tried. Do not raise the
diff ratio to hide it.
