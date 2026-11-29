---
name: syncing-site-with-app
description: Use when asked to update the website to the latest app changes, a new app version or release of job-applications-tracker. Audits the page copy, journey mock, demo video and marketing kit against the app's npm latest release and reports what is outdated, with evidence, before anything is changed.
---

# Syncing the site with the app

This website markets the app in `kapantzak/job-applications-tracker`
(https://github.com/kapantzak/job-applications-tracker). When the app ships, parts of the site
go stale: features, the journey mock, the demo video, and the marketing kit built from it.
This skill finds every stale part and reports it. It does not change anything on its own.

## Contents

- [Which app version is the truth](#which-app-version-is-the-truth)
- [Step 1: run the audit script](#step-1-run-the-audit-script)
- [Step 2: check each surface](#step-2-check-each-surface)
- [Step 3: report](#step-3-report)
- [After approval](#after-approval)
- [Pitfalls](#pitfalls)

## Which app version is the truth

- **Target:** the git tag of the npm `latest` release (`v<version>`). Do not use the head of a
  branch. Why: `npx job-applications-tracker` installs the npm release, so a feature that is
  only on a branch would be a false claim to a visitor (spec decisions 26 and 33 in
  `docs/superpowers/specs/2026-11-21-marketing-site-design.md`).
- **Default branch:** the app's default branch is `main`; it has no `master`. Commits on `main`
  after the target tag count as unreleased. List them in the report as "not on the site yet",
  and do not put them on the site.
- **Baseline:** the version the site describes now. It is recorded once, in the header comment of
  `src/content/site.ts` ("tag vX.Y.Z"). `audit.sh` reads it from there, so keep that wording
  when you update it.
- **Facts:** every factual claim must trace to the app README at the target tag. Use app
  commits, `docs/images/*.png` and source only to see what the UI looks like. Do not use them
  for claims the README does not make.

## Step 1: run the audit script

Run `bash .agents/skills/syncing-site-with-app/audit.sh` from the repo root. The script only
reads; it writes downloads to `.tmp/site-audit/`, which git ignores. It needs `gh` logged in,
plus `npm`, `jq`, `curl` and `git`. `ffprobe` is optional; it reports video length and size.

The script reports:

- the baseline, the target tag and the default branch;
- the released commits between baseline and target, and the files that changed (a direct
  tree diff);
- whether `main` has file changes that are not in the target tag;
- the README diff (`.tmp/site-audit/README.diff`), the README at the target, and `engines`/`bin`
  in `package.json` at both tags;
- whether `public/media/demo.mp4` and `demo-poster.png` are byte-identical to the app's
  `docs/video/` files at the target, and whether `marketing/demo.mp4` matches the site's copy;
- where this repo still mentions the baseline version.

The script checks nothing about meaning: copy, mock screens, captions and crops. Step 2
covers those. If the script fails, fix the cause or report it. Do not guess the facts it would
have collected.

## Step 2: check each surface

Read the app's commit list as well as the README diff. Some UI changes, such as new columns,
a sidebar or dialogs, change what the mock or the video shows without a README change.

| Site surface | Compare against (at the target tag) |
|---|---|
| `src/content/site.ts`: meta, hero, journey steps, trust points, agent steps, install, FAQ | App README. Check every claim and every number: Node version, port, data folder, agents, Gmail tools, the 200-job limit, browser versions. |
| `src/components/journey/**`: mock screens and `mockData.ts` | App UI in `src/ui/` and `docs/images/*.png`. The mock is a simplified copy, so flag only changes a visitor would notice. Comments such as `DashboardScreen.tsx:134` name the app file and version they copy. |
| `public/media/demo.mp4`, `demo-poster.png` | App `docs/video/`. Copy them byte for byte; the site never re-encodes. If the length changes, check `sections.video.caption` ("About a minute and a half"). Check the 1440×900 `width`/`height` in `src/components/Video.astro`. |
| `marketing/`: covers and video copy | Rebuilt by `npm run marketing` from `site.ts` and the site video. A new recording also needs new frame times and crops in `scripts/marketing/render.mjs` (see `marketing/README.md`). |
| `public/og.png` (`scripts/og/`) | Rebuild with `npm run og` only when the hero copy or the brand changes. |
| Version mentions: `site.ts` header, mock comments, `marketing/README.md` decision 4 | `audit.sh` lists them; update them as part of the same change. |

`tests/unit/copy-guard.test.ts` holds the copy rules: banned phrases such as "offline" and
"auto-apply", "no agent setup" only with "Claude Code", an agent-neutral headline, three agent
steps and five journey steps. A new feature that breaks one of these rules is a design decision
for the user. Do not loosen the test to make the copy fit.

## Step 3: report

Give the user numbered findings, ordered by visitor impact (false claims first). For each one:

- what is outdated, with the site evidence (`file:line`);
- the app evidence: README section, commit, or file at the target tag;
- the proposed change, or options with a recommendation when the change involves a design
  choice, such as a new journey step, a new FAQ entry or dropping a claim.

Also list the surfaces you checked and found current, so a missing finding does not look like a
skipped check. Then list the unreleased `main` work. The audit is done when every row in the
Step 2 table has a verdict and `audit.sh` has run cleanly.

## After approval

- Record the approved decisions in the decision list of
  `docs/superpowers/specs/2026-11-21-marketing-site-design.md` before you edit anything.
- Update the baseline in the `site.ts` header to the target tag in the same change.
- Verify with `npm run check`, `npm test`, `npm run build` and `npm run e2e`. Run
  `npm run marketing` (needs `ffmpeg`) whenever the video or the copy the covers use changes.
  Look at the new covers: a stale crop can show a cursor or a caption.
- Re-run `audit.sh`. The media lines must say MATCH, and the baseline must equal the target.

## Pitfalls

- **Three-dot compare across release tags.** App release tags sit on release branches. GitHub's
  `compare/A...B` diffs from an older merge base, so `main` looks ahead of the release when
  their files are identical. `audit.sh` diffs the file trees instead. Do not trust compare
  file lists for this.
- **Downloading binaries through `gh api`.** `gh api` corrupts binary bodies ("short source
  buffer"). Fetch from the file's `download_url`.
- **Re-recording the video yourself.** The app owns the recording (`npm run demo:video` in the
  app repo), and its captions are a storyboard the user approved. If the app's video is stale
  for the target release, report it. Do not record a new one in this repo.
