"""Exercise the monitor server, HTTP and feed probes, and live browser rendering."""
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import socket
import subprocess
import sys
from tempfile import TemporaryDirectory
from threading import Thread
import time
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
behavior = {'code': 200, 'feed': 'healthy', 'redirected': False}


class Fixture(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def do_GET(self):
        data = b''
        if self.path == '/health':
            self.send_response(behavior['code'])
        elif self.path == '/redirect':
            self.send_response(302)
            self.send_header('Location', f'http://127.0.0.1:{self.server.server_port}/do-not-visit')
        elif self.path == '/feed':
            self.send_response(200)
            data = json.dumps({'timestamp': datetime.now(timezone.utc).isoformat() if behavior['feed'] != 'old' else '2000-01-01T00:00:00Z',
                               'services':[{'id':'upstream', 'state':behavior['feed']}]}).encode()
        else:
            behavior['redirected'] = True
            self.send_response(200)
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)


def wait_for(check, seconds=15):
    until = time.monotonic() + seconds
    while time.monotonic() < until:
        try:
            if value := check():
                return value
        except URLError:
            pass
        time.sleep(.15)
    raise AssertionError('Expected monitor state did not arrive')


def rejected(url, status, headers=None):
    try:
        with urlopen(Request(url, headers=headers or {}), timeout=2):
            pass
    except HTTPError as error:
        assert error.code == status, error
        return
    raise AssertionError(f'Expected HTTP {status}')


with TemporaryDirectory() as work, ThreadingHTTPServer(('127.0.0.1', 0), Fixture) as fixture:
    Thread(target=fixture.serve_forever, daemon=True).start()
    root = f'http://127.0.0.1:{fixture.server_port}'
    config = Path(work) / 'probes.json'
    architecture_file = Path(work) / 'architecture.json'
    catalog_file = Path(work) / 'topology.json'
    catalog = json.loads((ROOT / 'topology.example.json').read_text())
    catalog['projectCatalog'] = [
        {'id':'cdn', 'name':'Cloudflare', 'status':'deployed', 'remotes':{},
         'placements':['kubectl --context example-cluster -n demo get pods']},
        {'id':'demo-group', 'name':'Demo family', 'status':'unverified', 'kind':'group', 'remotes':{}},
        {'id':'repo-only', 'name':'Repository only', 'status':'notDeployed', 'parent':'demo-group',
         'description':'Fixture repository description', 'purpose':'Exercise catalog hierarchy', 'aliases':['Local tool'],
         'remotes':{'origin':'git@example.test:demo/repo.git', 'upstream':'https://example.test/other/repo.git'}},
    ]
    catalog_file.write_text(json.dumps(catalog))
    architecture = json.loads((ROOT / 'topology.example.json').read_text())
    architecture['services'][0]['name'] = 'Architecture clients'
    architecture['services'][1]['secretLocations'] = ['example/inventory/vault.yml']
    architecture['services'][1]['secretDeployments'] = [{'source': 'kv/example/web', 'server': 'vault.example.test', 'destination': 'Kubernetes Secret · example-cluster / demo / web-runtime'}]
    next(node for node in architecture['services'] if node['id'] == 'workers')['runtime'] = ['Ready: True', 'Node: example-worker']
    architecture['projects'] = [{'id': 'cdn', 'lanes': {'services': ['cdn'], 'dataFlows': ['users'], 'pods': ['workers'],
                                                      'images': ['cache'], 'storage': ['storage']}},
                                {'id': 'api', 'lanes': {'services': ['api']}}]
    architecture['routes'] = [{'id':'archive', 'project':'cdn', 'category':'storage', 'title':['Archive files'] * 3,
                               'steps':[{'edge':['workers','cache','data'], 'label':'Queue', 'text':['Read cache'] * 3},
                                        {'edge':['workers','storage','data'], 'label':'S3', 'text':['Write archive'] * 3}]}]
    architecture['routes'].append({'id':'restore','project':'cdn','category':'storage','scenario':'recovery',
                                   'title':['Restore archive'] * 3,'steps':[{'edge':['workers','storage','data'],
                                                                             'reverse':True,'text':['Restore to sandbox'] * 3}]})
    architecture['kubernetesObservedAt'] = '2000-01-01T00:00:00Z'
    architecture_file.write_text(json.dumps(architecture))
    config.write_text(json.dumps({'version':1, 'intervalSeconds':5, 'timeoutSeconds':1,
                                  'probes':{'cdn':{'url':root+'/health'}, 'users':{'url':root+'/redirect','expected':[302]}},
                                  'feeds':[{'url':root+'/feed','services':{'api':'upstream'},
                                            'states':{'healthy':'ok','degraded':'warn'}}]}))
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        port = sock.getsockname()[1]
    url = f'http://127.0.0.1:{port}'
    process = subprocess.Popen([sys.executable, str(ROOT/'monitor.py'), '--port', str(port),
                                '--topology', str(catalog_file), '--probes', str(config),
                                '--architecture', str(architecture_file), '--reload-architecture'])

    def read(path):
        with urlopen(url + path, timeout=2) as response:
            assert response.headers['Cache-Control'] == 'no-store'
            return json.load(response)

    try:
        wait_for(lambda: read('/healthz'))
        wait_for(lambda: read('/api/status')['services']['cdn']['state'] == 'ok')
        initial = read('/api/status')['services']
        assert initial['api']['state'] == 'ok' and initial['users']['httpStatus'] == 302
        assert 'db' not in initial and not behavior['redirected']
        rejected(url + '/api/topology', 403, {'Host':'external.example'})
        rejected(url + '/.git/config', 404)
        rejected(url + '/probes.json', 404)
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch()
            page = browser.new_page(viewport={'width':1440,'height':1000})
            errors = []
            page.on('pageerror', lambda error: errors.append(str(error)))
            page.goto(url)
            demo_requests = []
            record_request = lambda request: demo_requests.append(request.url)
            page.locator('#open-demo').click()
            page.wait_for_url('**/?demo=1')
            page.on('request', record_request)
            page.reload()
            page.locator('#environment').select_option('prod')
            expect(page.locator('[data-node="atlas"]')).to_have_count(1)
            expect(page.locator('[data-node="beacon"]')).to_have_count(0)
            page.locator('#compare-environment').select_option('dev')
            expect(page.locator('.environment-heading')).to_have_count(2)
            for node in ('atlas:0', 'beacon:1', 'host:0', 'host:1'):
                expect(page.locator(f'[data-node="{node}"]')).to_have_count(1)
            for node in ('atlas:1', 'beacon:0'):
                expect(page.locator(f'[data-node="{node}"]')).to_have_count(0)
            page.locator('#environment').select_option('')
            page.locator('[data-project="atlas"]').click()
            expect(page.locator('[data-zone="pods"]')).to_be_visible()
            expect(page.locator('[data-node="beacon"]')).to_have_count(0)
            expect(page.locator('[data-node="atlas-agent"]')).to_have_count(0)
            page.locator('[data-theme="agents"]').click()
            expect(page.locator('#view-title')).to_have_text('Agents and models')
            expect(page.locator('[data-node="atlas-agent"]')).to_be_visible()
            expect(page.locator('[data-node="atlas-pod"]')).to_have_count(0)
            page.locator('#environment').select_option('prod')
            page.locator('#compare-environment').select_option('dev')
            expect(page.locator('[data-node="atlas-agent:0"]')).to_have_count(1)
            expect(page.locator('[data-node="atlas-agent:1"]')).to_have_count(0)
            page.locator('#environment').select_option('')
            page.locator('[data-theme="overview"]').click()
            page.locator('[data-node="atlas-secret"]').click()
            expect(page.locator('#details')).to_contain_text('kv/atlas/runtime')
            page.locator('#privacy').click()
            expect(page.locator('#privacy')).to_have_attribute('aria-pressed', 'true')
            expect(page.locator('#details h2')).to_have_text('Resource 8')
            expect(page.locator('#details .secret-locations')).to_have_count(0)
            expect(page.locator('[data-node="host"] title')).not_to_contain_text('192.0.2.10')
            expect(page.locator('[data-node="atlas"]')).to_have_attribute('aria-label', 'Resource 1')
            page.locator('[data-map="inventory"]').click()
            expect(page.locator('#project-catalog code')).to_have_count(0)
            page.reload()
            expect(page.locator('#privacy')).to_have_attribute('aria-pressed', 'true')
            page.locator('#privacy').click()
            page.locator('[data-project="atlas"]').click()
            expect(page.locator('[data-node="host"] title')).to_contain_text('192.0.2.10')
            page.locator('[data-theme="storage"]').click()
            page.locator('[data-scenario="planned"]').click()
            expect(page.locator('[data-route="atlas-migration"]')).to_be_visible()
            page.locator('[data-map="inventory"]').click()
            expect(page.locator('[data-catalog-branch="example-suite"] [data-catalog-id="archive-tools"]')).to_be_visible()
            expect(page.locator('[data-catalog-id="atlas"] code')).to_have_count(3)
            assert not any('/api/' in request for request in demo_requests), demo_requests
            page.remove_listener('request', record_request)
            page.locator('#return-to-panel').click()
            page.wait_for_url(url)
            page.locator('#manual summary').click()
            page.locator('#manual-search').fill('secretDeployments')
            expect(page.locator('#manual-results li').first).to_contain_text('secretDeployments')
            page.locator('#manual-search').fill('no-such-manual-entry-123')
            expect(page.locator('#manual-results')).to_have_text('No results')
            page.locator('#manual summary').click()
            expect(page.get_by_role('button', name='Architecture', exact=True)).to_have_attribute('aria-pressed', 'true')
            expect(page.get_by_role('button', name='Architecture clients')).to_be_visible()
            expect(page.locator('#kubernetes-freshness')).to_contain_text('Stale Kubernetes snapshot')
            page.locator('[data-project="cdn"]').click()
            page.get_by_role('button', name='Deployment placement').click()
            expect(page.locator('#scene [data-node="workers"]')).to_have_count(1)
            expect(page.locator('#scene [data-node="storage"]')).to_have_count(0)
            page.get_by_role('button', name='Overview').click()
            expect(page.locator('[data-project="cdn"]')).to_have_attribute('aria-pressed', 'true')
            expect(page.locator('#scene .zone')).to_have_count(8)
            expect(page.locator('#scene .node')).to_have_count(5)
            for lane in ('pods', 'images', 'storage'):
                expect(page.locator(f'#scene [data-zone="{lane}"]')).to_have_count(1)
            page.locator('#scene [data-node="workers"]').focus()
            page.keyboard.press('Enter')
            expect(page.locator('#details')).to_contain_text('Node: example-worker')
            expect(page.locator('#details [data-related="cache"]')).to_have_count(1)
            expect(page.locator('#details [data-related="storage"]')).to_have_count(1)
            expect(page.locator('#scene [data-zone="secrets"]')).to_contain_text('No verified entries')
            page.get_by_role('button', name='Storage and backups').click()
            page.get_by_role('button', name='Archive files').click()
            expect(page.locator('#scene .wire.route-active')).to_have_count(2)
            page.get_by_role('button', name='Explain step by step').click()
            expect(page.get_by_role('status').filter(has_text='Read cache')).to_be_visible()
            page.get_by_role('button', name='Next step').click()
            expect(page.get_by_role('status').filter(has_text='Write archive')).to_be_visible()
            expect(page.locator('#scene .wire.route-step')).to_have_count(1)
            expect(page.get_by_role('button', name='Next step')).to_be_disabled()
            page.get_by_role('button', name='Previous step').click()
            expect(page.get_by_role('status').filter(has_text='Read cache')).to_be_visible()
            page.get_by_role('button', name='End walkthrough').click()
            expect(page.locator('#scene .wire.route-step')).to_have_count(0)
            page.get_by_role('button', name='Recovery', exact=True).click()
            expect(page.get_by_role('button', name='Archive files')).to_have_count(0)
            expect(page.get_by_role('button', name='Restore archive')).to_have_attribute('aria-pressed', 'true')
            page.get_by_role('button', name='Explain step by step').click()
            expect(page.get_by_role('status').filter(has_text='Restore to sandbox')).to_be_visible()
            expect(page.locator('#scene [data-node="api"]')).to_have_count(0)
            page.locator('[data-project="api"]').click()
            expect(page.get_by_role('button', name='Archive files')).to_have_count(0)
            expect(page.locator('#scene .node')).to_have_count(1)
            expect(page.locator('#scene .wire')).to_have_count(0)
            architecture['kubernetesObservedAt'] = '2026-01-01T00:00:00Z'
            updated = architecture_file.with_suffix('.tmp')
            updated.write_text(json.dumps(architecture))
            updated.replace(architecture_file)
            wait_for(lambda: read('/api/architecture')['kubernetesObservedAt'] == architecture['kubernetesObservedAt'])
            expect(page.locator('#kubernetes-freshness')).to_contain_text('2026', timeout=10000)
            expect(page.locator('[data-project="api"]')).to_have_attribute('aria-pressed','true')
            page.locator('[data-project=""]').click()
            expect(page.locator('#scene .node')).to_have_count(12)
            page.get_by_role('button', name='Project catalog').click()
            expect(page.locator('#graph')).to_have_count(0)
            expect(page.locator('[data-catalog-id="cdn"][data-status="deployed"]')).to_be_visible()
            expect(page.locator('[data-catalog-id="cdn"]')).to_contain_text('kubectl --context example-cluster -n demo get pods')
            branch = page.locator('[data-catalog-branch="demo-group"]')
            project = branch.locator('[data-catalog-id="repo-only"][data-status="notDeployed"]')
            expect(project.locator('code')).to_have_text(['git@example.test:demo/repo.git', 'https://example.test/other/repo.git'])
            expect(project).to_contain_text('Fixture repository description')
            expect(project).to_contain_text('Exercise catalog hierarchy')
            branch.locator('summary').click()
            expect(project).to_be_hidden()
            page.get_by_role('searchbox').fill('demo/repo')
            expect(page.locator('[data-catalog-id]')).to_have_count(2)
            expect(project).to_be_visible()
            page.get_by_role('searchbox').fill('Local tool')
            expect(project).to_be_visible()
            assert page.evaluate('''async () => {
                const {validateTopology} = await import('./topology.js');
                const topology = await (await fetch('./api/topology')).json();
                topology.projectCatalog.find(project => project.id === 'demo-group').parent = 'repo-only';
                try { validateTopology(topology); return false } catch (error) { return error.message.includes('parent chain') }
            }''')
            page.get_by_role('button', name='Architecture', exact=True).click()
            expect(page.locator('[data-project="repo-only"], [data-node="repo-only"]')).to_have_count(0)
            page.get_by_role('searchbox').fill('vault.yml')
            expect(page.locator('.node:not(.muted)')).to_have_count(1)
            expect(page.locator('[data-stat="ok"]')).to_have_text('3')
            expect(page.locator('[data-stat="unchecked"]')).to_have_text('9')
            page.locator('#scene [data-node="cdn"]').click()
            expect(page.locator('#details')).to_contain_text('example/inventory/vault.yml')
            expect(page.locator('#details')).to_contain_text('vault.example.test')
            expect(page.locator('#details')).to_contain_text('Not verified')
            expect(page.locator('#details')).to_contain_text('example-cluster / demo / web-runtime')
            expect(page.locator('#probe-info')).to_contain_text('HTTP 200')
            behavior.update(code=503, feed='degraded')
            expect(page.locator('#details .badge')).to_contain_text('Check failed', timeout=20000)
            expect(page.locator('#probe-info')).to_contain_text('HTTP 503')
            expect(page.get_by_role('button', name='Close details')).to_be_focused()
            expect(page.locator('[data-stat="warn"]')).to_have_text('1')
            expect(page.locator('[data-stat="down"]')).to_have_text('1')
            assert any(event['id']=='cdn' and event['from']=='ok' and event['to']=='down' for event in read('/api/events'))
            behavior.update(code=200, feed='old')
            expect(page.locator('#details .badge')).to_contain_text('Healthy', timeout=20000)
            assert read('/api/status')['services']['api']['state'] == 'stale'
            assert not errors, errors
            browser.close()
    finally:
        process.terminate()
        process.wait(5)
        fixture.shutdown()

print('Monitor integration passed: direct checks, HTTP failure and recovery, stale feed, access boundary, live browser updates')
