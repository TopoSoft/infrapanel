# InfraPanel manual

## Run locally

From the repository root, run `python3 -m http.server 4176 --bind 127.0.0.1`. Open `http://127.0.0.1:4176/` in a current desktop or mobile browser. No build, accounts, or secrets are needed. Expect four zones, 12 sample services, and 15 connections. The health counts are fixtures, not probes.

## Explore

- Select a zone to emphasize it and its direct connections. Use the search box to match service names or roles within the current zone.
- Select a node (or focus it and press Enter) for its status and incoming/outgoing dependencies. Select a dependency to open its details. Close with Escape.
- Drag the canvas to pan. Scroll over the map or use +/− to zoom. Fit map restores the overview.
- Toggle connection types in the legend. Pause flow stops the moving indicators. Reduced-motion mode starts paused.
- Select EN, LV, or RU for interface copy. Service display names and technical roles are sample data.

## Keep topology in a separate repository

1. Select **Download example** or copy `topology.example.json` from the panel repository.
2. Save your edited copy as `topology.json` in an independently versioned repository. Use a private repository if the topology is sensitive. Never commit credentials, even there.
3. Pull or download the file from that repository and select **Open topology JSON**. The local browser tab reads it without sending it to the application server or saving it in browser storage. Reload or select **Restore example** to discard the imported view. Import an updated file to see new changes.

### JSON format (version 1)

- Top-level `version` is `1`. `width` (240–12000) and `height` (180–12000) describe the SVG canvas in layout units.
- `groups`: 1–30 objects with `id`, `icon`, `label` (EN/LV/RU), `color` (`edge`, `app`, `data`, or `ops`), and `x`, `y`, `width`, `height`. Zones are drawn from their top-left coordinates.
- `services`: 1–300 objects with `id`, `group` (zone ID), `name`, `role`, `x`, `y`, `status` (`ok` or `warn`), and optional `description` (EN/LV/RU). Cards are 170 × 62 layout units. Give cards room for links and check the map after moving them.
- `links`: up to 1200 unique `[sourceId, targetId, type]` triples where the service IDs differ and `type` is `traffic`, `data`, or `telemetry`.
- IDs use lowercase letters, digits, hyphens, and underscores, start with a letter or digit, and are at most 48 characters. IDs must be unique within their collection. Coordinates and dimensions are integers, and zones/cards must fit inside the canvas. Maximum file size is 512 KiB. Invalid imports leave the current map intact.

This version has no editor, remote repository integration, telemetry ingest, or tenant accounts. A live service needs authenticated access and server-side tenant scoping before handling private data.

## Verify and recover

With the local server running, install Playwright in an isolated Python environment and run `python -m playwright install chromium` followed by `python tests/browser_smoke.py`. Use `INFRAPANEL_URL` to override the local base URL. If the panel is blank, use HTTP instead of `file://`, verify you started the server from the repository root, and check the browser console for module loading errors. If the port is occupied, choose a free port and update your browser and test URL. If no services match, clear the search and select All infrastructure.
