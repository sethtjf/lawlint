# Download page

`/download` is a compatibility URL. It sends the user to the installation docs. Direct CLI archives are linked from that docs page, not from a per-OS picker on `/download`.

## Sub-features

- `download-redirect` serves `/download` as a redirect to `/docs/installation`.
- `download-docs` shows install commands on `/docs/installation`.

## How to get to it (user POV)

- Open `/download`.
- Open `/docs/installation` directly.

## Driving it with verify-lawlint

Preconditions:

- Website doctor passed.

- **Compatibility URL.** `curl -sS "http://127.0.0.1:$PORT/download"`. The document canonical-links or replaces location to `/docs/installation`. Save the HTML as `$VERIFY_DIR/download/download.html`.
- **Install docs.** `curl -sS "http://127.0.0.1:$PORT/docs/installation"`. The body contains the install command `curl -fsSL https://lawlint.com/install.sh | sh` (or the current command from `apps/website/docs`). Save as `$VERIFY_DIR/download/installation.html`.
- **Proof.** The `/download` artifact points at `/docs/installation`, and the installation page contains an install command.

## Gotchas

- `/download` is not a platform-detection page. OS-specific buttons there would be a regression.
- A meta-refresh plus `window.location.replace` can still be HTTP 200. Assert the target URL, not a 3xx status.
- Inline `define:vars` scripts must stay JavaScript. `bun run check:inline-scripts` is the automated check; this drive only proves the user-visible redirect.
