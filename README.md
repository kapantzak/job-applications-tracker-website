# job-applications-tracker-website
Official website of the job-applications-tracker app

## Live demo

`/demo/` serves the app's browse-only demo: its real interface with invented data and no server. The app's release workflow attaches `jobtrack-demo-<tag>.tar.gz` and its `.sha256` to each GitHub release of `kapantzak/job-applications-tracker`. `demo.json` pins the version and checksum:

```json
{ "version": "v1.2.3", "sha256": "<64 hex characters from the release's .sha256 asset>" }
```

`npm run build` (and `npm run demo`) downloads the pinned archive, fails on a checksum mismatch, unpacks it into `public/demo/` (git-ignored) and adds Vercel Web Analytics to its page. `npm run dev` does the same but only warns when the download fails. To show a new app version, update both fields after its release. To try an unreleased demo, build it in the app repository (`npm run build:demo`, then `tar -czf demo.tar.gz -C demo-dist .`) and run `DEMO_ARCHIVE=path/to/demo.tar.gz npm run build`. Deep links such as `/demo/profiles/<slug>/jobs` rely on the rewrite in `vercel.json`, which `astro preview` does not apply.
