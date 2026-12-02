# InfraPanel

An interactive infrastructure map with animated traffic, dependency details, and EN/LV/RU controls. The included topology and statuses are fictional.

Choose an environment to isolate its resources, or choose a second one to compare them side by side. The same project and view filters apply to both sides. **All environments** restores the aggregate, and **Unclassified** shows nodes without an environment assignment. See `demo.example.json` for environment labels and shared resource membership.

```sh
python3 -m http.server 4176 --bind 127.0.0.1
```

Open `http://127.0.0.1:4176/`. Keep your infrastructure in a separate repository. Copy [`topology.example.json`](topology.example.json) into it as a starting point, then open the resulting file through **Open topology JSON**. The browser does not upload it. See [the manual](docs/MANUAL.md) for the format and verification.

For live monitoring (Python 3.11+), run `python3 monitor.py --topology /path/to/topology.json --probes /path/to/probes.json` and open `http://127.0.0.1:4180/`. Keep both data files outside this repository. The built-in monitor is workstation-only and does not expose a public endpoint.
