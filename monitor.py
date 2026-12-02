"""Loopback-only InfraPanel server: operator-configured HTTP probes, no remote URL input."""
import argparse
from collections import deque
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from http.client import HTTPException
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
from urllib.parse import urlsplit
import threading
import time
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener

ROOT = Path(__file__).resolve().parent
MAX_FILE = 1024 * 1024
ASSETS = {
    '/': ('index.html', 'text/html'), '/app.js': ('app.js', 'text/javascript'),
    '/docs/MANUAL.md': ('docs/MANUAL.md', 'text/plain'),
    '/demo.example.json': ('demo.example.json', 'application/json'),
    '/i18n.js': ('i18n.js', 'text/javascript'), '/topology.js': ('topology.js', 'text/javascript'),
    '/styles.css': ('styles.css', 'text/css'),
    '/topology.example.json': ('topology.example.json', 'application/json'),
}


def timestamp():
    return datetime.now(timezone.utc).isoformat(timespec='seconds')


def read_json(path):
    with Path(path).open('rb') as file:
        raw = file.read(MAX_FILE + 1)
    if len(raw) > MAX_FILE:
        raise ValueError('JSON file exceeds 1 MiB')
    return json.loads(raw)


def load_config(path, topology):
    if not isinstance(topology, dict) or topology.get('version') != 1 or not isinstance(topology.get('services'), list):
        raise ValueError('Expected topology version 1')
    config = read_json(path)
    if not isinstance(config, dict) or config.get('version') != 1:
        raise ValueError('Expected probe configuration version 1')
    interval = config.get('intervalSeconds', 30)
    timeout = config.get('timeoutSeconds', 4)
    if type(interval) is not int or not 5 <= interval <= 3600:
        raise ValueError('intervalSeconds must be an integer between 5 and 3600')
    if type(timeout) is not int or not 1 <= timeout <= 10 or timeout >= interval:
        raise ValueError('timeoutSeconds must be between 1 and 10 and shorter than the interval')
    probes = config.get('probes')
    if not isinstance(probes, dict) or len(probes) > 128:
        raise ValueError('probes must be an object with at most 128 entries')
    ids = {service['id'] for service in topology['services']}
    if len(ids) != len(topology['services']) or any(not isinstance(ident, str) or not ident for ident in ids):
        raise ValueError('Topology service IDs must be unique')
    feeds = config.get('feeds', [])
    if not isinstance(feeds, list) or len(feeds) > 8:
        raise ValueError('feeds must be an array with at most eight entries')

    def validate_url(url):
        if not isinstance(url, str) or not url or len(url) > 2048 or any(ord(char) <= 32 or ord(char) >= 127 for char in url):
            raise ValueError('Invalid probe URL')
        try:
            parsed = urlsplit(url)
            valid_url = (parsed.scheme in {'http', 'https'} and parsed.hostname
                         and parsed.port != 0 and not parsed.username and not parsed.password
                         and '@' not in parsed.netloc and not parsed.fragment and not parsed.query)
        except ValueError:
            valid_url = False
        if not valid_url:
            raise ValueError('Use HTTP(S) URLs without credentials, queries or fragments')

    occupied = set(probes)
    for key, probe in probes.items():
        if key not in ids or not isinstance(probe, dict):
            raise ValueError('Each probe must reference a service ID in the topology')
        validate_url(probe.get('url'))
        expected = probe.get('expected', [200])
        if not isinstance(expected, list) or not expected or any(type(code) is not int or not 200 <= code <= 399 for code in expected):
            raise ValueError('Expected HTTP statuses must be in the range 200–399')
    for feed in feeds:
        if not isinstance(feed, dict):
            raise ValueError('Expected a feed object')
        validate_url(feed.get('url'))
        mapping, states = feed.get('services'), feed.get('states')
        if (not isinstance(mapping, dict) or not mapping or not mapping.keys() <= ids or mapping.keys() & occupied
                or any(not isinstance(value, str) or not value for value in mapping.values())
                or not isinstance(states, dict) or not states or any(value not in ('ok', 'warn', 'down', 'unknown') for value in states.values())):
            raise ValueError('Each feed needs unique topology service IDs and a status mapping')
        occupied.update(mapping)
    return interval, timeout, probes, feeds


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def probe_http(probe, timeout):
    start = time.monotonic()
    code = None
    try:
        opener = build_opener(ProxyHandler({}), NoRedirect())
        request = Request(probe['url'], headers={'User-Agent': 'InfraPanel-Monitor/1'})
        with opener.open(request, timeout=timeout) as response:
            code = response.status
    except HTTPError as error:
        code = error.code
        error.close()
    except (OSError, URLError, HTTPException, ValueError):
        pass
    return {'state': 'ok' if code in probe.get('expected', [200]) else 'down',
            'httpStatus': code, 'latencyMs': round((time.monotonic() - start) * 1000), 'checkedAt': timestamp()}


def probe_feed(feed, timeout, interval):
    try:
        opener = build_opener(ProxyHandler({}), NoRedirect())
        request = Request(feed['url'], headers={'User-Agent':'InfraPanel-Monitor/1', 'Accept':'application/json'})
        with opener.open(request, timeout=timeout) as response:
            raw = response.read(MAX_FILE + 1)
        if len(raw) > MAX_FILE:
            raise ValueError('Feed exceeds size limit')
        data = json.loads(raw)
        checked = datetime.fromisoformat(data['timestamp'])
        age = (datetime.now(timezone.utc) - checked).total_seconds()
        if age > max(60, interval * 2) or age < -30:
            raise ValueError('Feed timestamp outside freshness window')
        rows = {item['id']: item['state'] for item in data['services']}
        return {key: {'state':feed['states'].get(rows.get(source), 'unknown'), 'checkedAt':checked.isoformat()}
                for key, source in feed['services'].items()}
    except (OSError, HTTPException, ValueError, TypeError, KeyError, AttributeError):
        return {key: {'state':'stale'} for key in feed['services']}


class Monitor:
    def __init__(self, interval, timeout, probes, feeds):
        self.interval, self.timeout, self.probes = interval, timeout, probes
        self.feeds = feeds
        self.results = {key: {'state': 'pending'} for key in [*probes, *(key for feed in feeds for key in feed['services'])]}
        self.events = deque(maxlen=200)
        self.lock = threading.Lock()
        self.stop = threading.Event()
        self.cycle = None

    def run(self):
        with ThreadPoolExecutor(max_workers=8) as pool:
            while not self.stop.is_set():
                start = time.monotonic()
                pending = {key: pool.submit(probe_http, probe, self.timeout) for key, probe in self.probes.items()}
                feed_jobs = [pool.submit(probe_feed, feed, self.timeout, self.interval) for feed in self.feeds]
                updates = {key: future.result() for key, future in pending.items()}
                for future in feed_jobs:
                    updates.update(future.result())
                with self.lock:
                    for key, result in updates.items():
                        previous = self.results[key]['state']
                        if previous != result['state']:
                            self.events.append({'id': key, 'from': previous, 'to': result['state'], 'at': timestamp()})
                    self.results = updates
                    self.cycle = start
                self.stop.wait(max(0, self.interval - (time.monotonic() - start)))

    def snapshot(self):
        with self.lock:
            stale_after = 2 * max(self.interval, ((len(self.probes) + len(self.feeds) + 7) // 8) * self.timeout)
            stale = self.cycle is not None and time.monotonic() - self.cycle > stale_after
            services = {key: {**result, 'state': 'stale'} for key, result in self.results.items()} if stale else self.results
            return {'services': services, 'intervalSeconds': self.interval}

    def history(self):
        with self.lock:
            return list(reversed(self.events))


def handler_for(topology, monitor, port, architecture=None, *, demo=False, architecture_path=None):
    last_architecture = architecture
    last_mtime = None
    refresh_lock = threading.Lock()

    def architecture_payload():
        nonlocal last_architecture, last_mtime
        if architecture_path:
            with refresh_lock:
                try:
                    stamp = Path(architecture_path).stat().st_mtime_ns
                    if stamp != last_mtime:
                        candidate = read_json(architecture_path)
                        if candidate.get('version') != 1 or not isinstance(candidate.get('services'), list):
                            raise ValueError('Invalid refresh')
                        last_architecture, last_mtime = candidate, stamp
                except (OSError, ValueError, AttributeError):
                    pass
        return last_architecture

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def do_GET(self):
            if self.headers.get('Host') not in {f'127.0.0.1:{port}', f'localhost:{port}'}:
                self.send_error(403)
                return
            path = urlsplit(self.path).path
            if demo and path == '/' and self.path != '/?demo=1&standalone=1':
                self.send_response(302)
                self.send_header('Location', '/?demo=1&standalone=1')
                self.end_headers()
            elif path in ASSETS:
                name, content_type = ASSETS[path]
                self.reply((ROOT / name).read_bytes(), content_type)
            elif demo:
                self.send_error(404)
            elif self.path == '/api/topology':
                self.reply(json.dumps(topology).encode(), 'application/json')
            elif self.path == '/api/architecture' and architecture is not None:
                self.reply(json.dumps(architecture_payload()).encode(), 'application/json')
            elif self.path == '/api/status':
                self.reply(json.dumps(monitor.snapshot()).encode(), 'application/json')
            elif self.path == '/api/events':
                self.reply(json.dumps(monitor.history()).encode(), 'application/json')
            elif self.path == '/healthz':
                self.reply(b'{"status":"ok"}', 'application/json')
            else:
                self.send_error(404)

        def reply(self, body, content_type):
            self.send_response(200)
            self.send_header('Content-Type', f'{content_type}; charset=utf-8')
            self.send_header('Content-Length', str(len(body)))
            self.send_header('Cache-Control', 'no-store')
            self.send_header('X-Content-Type-Options', 'nosniff')
            self.send_header('Cross-Origin-Resource-Policy', 'same-origin')
            self.send_header('X-Frame-Options', 'DENY')
            self.end_headers()
            self.wfile.write(body)

    return Handler


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--topology')
    parser.add_argument('--probes')
    parser.add_argument('--demo-only', action='store_true', help='Serve only bundled public sample assets, with no private API')
    parser.add_argument('--reload-architecture', action='store_true', help='Read atomic architecture updates without restarting')
    parser.add_argument('--architecture', help='Optional topology for the default architecture view')
    parser.add_argument('--port', type=int, default=4180)
    args = parser.parse_args()
    if not 1024 <= args.port <= 65535:
        parser.error('port must be in the range 1024–65535')
    if args.demo_only:
        if args.topology or args.probes or args.architecture or args.reload_architecture:
            parser.error('--demo-only cannot load private inventory')
        with ThreadingHTTPServer(('127.0.0.1', args.port), handler_for(None, None, args.port, demo=True)) as server:
            server.serve_forever()
        return
    if not args.topology or not args.probes or (args.reload_architecture and not args.architecture):
        parser.error('Monitor requires --topology and --probes; reload also requires --architecture')
    try:
        topology = read_json(args.topology)
        architecture = read_json(args.architecture) if args.architecture else None
        if args.architecture and (not isinstance(architecture, dict) or architecture.get('version') != 1):
            raise ValueError('Expected architecture topology version 1')
        interval, timeout, probes, feeds = load_config(args.probes, topology)
    except (OSError, ValueError, KeyError, TypeError):
        parser.error('Invalid topology/probe configuration. Check the manual and service IDs.')
    monitor = Monitor(interval, timeout, probes, feeds)
    with ThreadingHTTPServer(('127.0.0.1', args.port), handler_for(topology, monitor, args.port, architecture,
                             architecture_path=args.architecture if args.reload_architecture else None)) as server:
        thread = threading.Thread(target=monitor.run, daemon=True)
        thread.start()
        print(f'InfraPanel at http://127.0.0.1:{args.port}/ ({len(probes)} HTTP checks, {len(feeds)} feeds)', flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
        finally:
            monitor.stop.set()


if __name__ == '__main__':
    main()
