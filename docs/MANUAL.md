# InfraPanel manual

## Run locally

From the repository root, run `python3 -m http.server 4176 --bind 127.0.0.1`. Open `http://127.0.0.1:4176/` in a current desktop or mobile browser. No build, accounts, or secrets are needed. Expect four zones, 12 sample services, and 15 connections. The health counts are fixtures, not probes.

## Explore

**Agents and models** appears for projects with an `agents` lane. This lane is separate from the operational overview. Use it for coordinators, workers, provider catalogs, routing policies and trace evidence. Label code defaults separately from observed execution and assign the relevant environment IDs. Do not copy prompts, response content, credentials, or tenant identifiers into topology data.

Select **Hide sensitive information** before sharing your screen. It replaces project and resource names with numbered labels and hides addresses, runtime evidence, secret pointers, Git remotes, and walkthrough text. The map, links, status indicators, and environment filters remain available. Click the same control to restore the original view. The setting is remembered in the current browser tab. It does not redact the source data or restrict browser/API access. Use **Public sample** instead when sharing the panel itself with an external viewer.

- Open **Documentation** to search the text of this English manual without changing the map filters. It does not index private repositories or runbooks.
- Pick a project to open Overview, Network and access, Deployment placement, Storage and backups, Secrets or Monitoring. Only the project's explicit resources and links are included. `Ctrl+K` focuses search, which matches route text and technical document pointers in node details as well as node text.
- **Public sample** opens the same architecture and project catalog views with fictional data, including project lanes and current, planned and recovery routes. It does not request private APIs. **Back to main panel** returns to the main view in the same tab. This switch is not a security boundary on a private server. Use `python3 monitor.py --demo-only --port 4181` for an independent sample-only server, which has no main panel to return to, refuses all private inventory options and returns 404 for private APIs.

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
- Optional `environments` declares up to 30 `{id, label}` entries with EN/LV/RU labels. Assign each service an `environments` array of declared IDs. List more than one ID for shared resources. Services with no assignment appear under **All environments** and **Unclassified**. `unclassified` is reserved. The comparison shows two independent maps for the selected project, with no links crossing between them.
- `groups`: 1–30 objects with `id`, `icon`, `label` (EN/LV/RU), `color` (`edge`, `app`, `data`, or `ops`), and `x`, `y`, `width`, `height`. Zones are drawn from their top-left coordinates.
- `services`: 1–800 objects with `id`, `group` (zone ID), `name`, `role`, `x`, `y`, `status` (`ok`, `warn`, or `unknown`), and optional `description` (EN/LV/RU). Optional `runtime` contains up to 16 plain-text evidence strings, for example a namespace, an image reference, or a timestamped pod observation. Managed views ignore the file status. Cards are 170 × 62 layout units.
- `links`: up to 3000 unique `[sourceId, targetId, type]` triples where the service IDs differ and `type` is `traffic`, `data`, `telemetry`, or `membership`. Dashed membership links show project structure; moving indicators are decorative and do not represent measured traffic. Cross-zone membership links appear when a connected node is selected or in a project-specific view.
- IDs use lowercase letters, digits, hyphens, and underscores, start with a letter or digit, and are at most 48 characters. IDs must be unique within their collection. Coordinates and dimensions are integers, and zones/cards must fit inside the canvas. Maximum file size is 1 MiB. Invalid imports leave the current map intact.
- A service can include `secretLocations`, up to 12 plain-text pointers of at most 260 characters each, shown in its details. Use only a verified file or password-manager/Vault path. Never put secret values, ciphertext, credential-bearing URLs, or key files in this field or in sample data.
- `secretDeployments` is an optional list of up to 24 delivery records. Each has a `source` path and `destination` (store, cluster, namespace and secret name where applicable), plus optional `server` and `namespace` for the **source**. Leave unverified source fields absent. A Vault KV mount is not a Vault namespace. Example: `{"source":"kv/example/web","destination":"Kubernetes Secret · example-cluster / example / web-runtime"}`.
- Optional `projects` enables a project sidebar. Each entry has a project `id` (a service ID) and `lanes` listing service IDs under `servers`, `secrets`, `services`, `pods`, `images`, `storage`, `dataFlows`, and `monitoring`. Include the project ID itself and don't repeat a node within one project. Shared resources can belong to several projects. Only explicitly listed nodes and links between them appear in a project view. Optional `statusSource` references the service ID whose live probe a monitoring card displays. Snapshot pod readiness belongs in `runtime`, not in live probe status. Catalog cards can include up to 24 plain-text `placements` strings for deployment evidence and access.
- Optional `projectCatalog` in the catalog topology replaces its graph with a hierarchy of cards. Each card has `id`, `name`, `status` (`deployed`, `notDeployed`, or `unverified`), and a `remotes` object mapping names such as `origin` to credential-free HTTPS or `git@host:path` addresses. Add `description`, `purpose`, and `aliases` for details and search. `parent` references another catalog ID; missing parents and cycles are invalid. Use `kind: "group"` with empty `remotes` for a collection without its own repository. A catalog ID need not be a node ID. Keep non-deployed projects out of the architecture file.

Optional `routes` contains up to 120 named walkthroughs. Each record has an `id`, localized `title` (`[EN, LV, RU]`), category `general` or `storage`, and 1–20 `steps`. Use `project` for a project-scoped topology and omit it for a demo without projects. A step has an exact existing `edge` triple, localized `text`, and optional plain-text `label`. Both endpoints must belong to the owning project. Choose a route to isolate it; use **Explain step by step** then **Previous step** or **Next step**. Storage and backups presents the scoped storage cards and route endpoints. The animation illustrates configuration, not measured traffic.

A route may declare `scenario: "planned"` or `scenario: "recovery"` to be listed separately from current routes. Recovery can set `reverse: true` on a step. Scenarios do not change the infrastructure or confirm readiness. An architecture with `kubernetesObservedAt` displays that timestamp, warns after 15 minutes, and reloads a changed snapshot if the monitor starts with `--reload-architecture`.

## Run live monitoring

Python 3.11+ is required. Start the server with files from the separate inventory checkout:

```sh
python3 monitor.py --topology /path/to/topology.json --probes /path/to/probes.json
```

Add `--architecture /path/to/architecture.json` to open a separate architecture map by default, with a switch back to the full catalog. IDs shared by both views use the same probe result. Keep private maps and pointers in a separate private checkout. The app does not fetch or decrypt the referred files.

Open `http://127.0.0.1:4180/`. This starts polling immediately and serves the private map on loopback. Managed status never uses a static `ok` value. Unconfigured nodes remain unknown. Selecting a node shows the last observed status, time, and, for direct HTTP checks, response code and latency. Under **Status history**, the most recent 20 transitions are shown; the API keeps up to 200 in memory, cleared when the process restarts. The browser updates every five seconds. The collector runs even when the browser is closed, as long as the process stays up. No notifications are sent.

### Probe configuration

The operator supplies a separate `probes.json`, for example:

```json
{
  "version": 1,
  "intervalSeconds": 60,
  "timeoutSeconds": 8,
  "probes": {"cdn": {"url": "https://example.com/", "expected": [200]}},
  "feeds": []
}
```

- `probes` maps topology IDs to HTTP(S) GET endpoints. The default expected code is `200`. The result measures HTTP response availability, not overall subsystem health. The monitor verifies HTTPS certificates, does not follow redirects, does not read direct probe bodies, and rejects URL credentials, queries and fragments. Use dedicated health endpoints when available. Choose targets and network reach as a trusted operator, never from untrusted input.
- Up to eight `feeds` can supply many service statuses with one request each. A feed has `url`, `services` (map of topology ID to upstream ID), and `states` (map from upstream text to `ok`, `warn`, `down`, or `unknown`). The response must have an ISO-8601 `timestamp` with timezone and a `services` array of `{id,state}` records. Missing entries are unknown. Failed or old feed responses are stale rather than marking all upstream services down.
- Intervals range from 5 to 3600 seconds. The socket timeout is 1–10 seconds and shorter than the interval. Up to eight requests run concurrently. A slow cycle is not overlapped by a new cycle. A process restart is required to load changes. Keep configuration access restricted; no credentials are required or stored by the monitor.

`GET /api/topology`, `/api/status`, `/api/events` and `/healthz` are read-only and available to authorized users of the local workstation. The server does not publish probe files or accept target URLs over HTTP. Do not expose it through port forwarding or a public reverse proxy. For shared production use, separately configure an authenticated gateway with TLS and tenant isolation, least-privilege egress, and process supervision. No production deployment is included.

## Verify and recover

With the local server running, install Playwright in an isolated Python environment and run `python -m playwright install chromium` followed by `python tests/browser_smoke.py`. Use `INFRAPANEL_URL` to override the local base URL. If the panel is blank, use HTTP instead of `file://`, verify you started the server from the repository root, and check the browser console for module loading errors. If the port is occupied, choose a free port and update your browser and test URL. If no services match, clear the search and select All infrastructure.

Run `python tests/monitor_smoke.py` to test the collector and live UI without touching any external service. If a probe fails, check whether the actual response code matches `expected`, whether DNS/TLS and network access work from the monitor host, and whether the endpoint needs a different path. If all feed results are stale, verify the upstream HTTP response and timestamp locally. Use `--port` for a free loopback port if 4180 is in use.
