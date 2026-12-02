import json
import os
from pathlib import Path
from playwright.sync_api import expect, sync_playwright

URL = os.environ.get('INFRAPANEL_URL', 'http://127.0.0.1:4176/')

with sync_playwright() as playwright:
    browser = playwright.chromium.launch()
    page = browser.new_page(viewport={'width': 1440, 'height': 900})
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.goto(URL)
    expect(page.get_by_role('heading', name='Infrastructure map')).to_be_visible()
    expect(page.locator('.node:not(.muted)')).to_have_count(12)
    assert page.locator('.node-name, .node-role').evaluate_all(
        'labels => labels.every(label => { const b = label.getBBox(); return b.x + b.width <= 170 })'
    )
    expect(page.locator('.wire')).to_have_count(15)
    expect(page.locator('.signal').first).to_have_css('animation-play-state', 'running')
    page.get_by_role('button', name='Pause flow').click()
    expect(page.locator('.signal').first).to_have_css('animation-play-state', 'paused')
    page.get_by_role('button', name='Resume flow').click()
    expect(page.locator('.signal').first).to_have_css('animation-play-state', 'running')
    page.get_by_role('button', name='Telemetry').click()
    expect(page.locator('.wire.telemetry')).to_have_count(0)
    page.get_by_role('button', name='Telemetry').click()
    expect(page.locator('.wire.telemetry')).to_have_count(5)

    page.get_by_role('button', name='Application').click()
    expect(page.locator('.node:not(.muted)')).to_have_count(3)
    search = page.get_by_role('searchbox')
    search.fill('PostgreSQL')
    expect(page.get_by_role('status')).to_have_text('No matching services')
    page.get_by_role('button', name='All infrastructure').click()
    expect(page.locator('.node:not(.muted)')).to_have_count(1)
    database = page.get_by_role('button', name='PostgreSQL')
    database.focus()
    page.keyboard.press('Enter')
    expect(page.locator('#details h2')).to_have_text('PostgreSQL')
    page.locator('#details').get_by_role('button', name='API gateway').click()
    expect(page.locator('#details h2')).to_have_text('API gateway')
    page.keyboard.press('Escape')
    expect(page.locator('#details')).to_be_hidden()
    expect(database).to_be_focused()

    page.get_by_role('button', name='Zoom in').click()
    expect(page.locator('#zoom-readout')).to_have_text('125%')
    graph = page.locator('#graph').bounding_box()
    x, y = graph['x'] + 100, graph['y'] + 24
    old_transform = page.locator('#scene').get_attribute('transform')
    page.mouse.move(x, y)
    page.mouse.down()
    page.mouse.move(x + 75, y + 20)
    page.mouse.up()
    assert page.locator('#scene').get_attribute('transform') != old_transform
    page.mouse.wheel(0, -180)
    expect(page.locator('#zoom-readout')).to_have_text('142%')
    page.get_by_role('button', name='Fit map').click()
    expect(page.locator('#scene')).to_have_attribute('transform', 'translate(0 0) scale(1)')
    page.get_by_role('combobox').select_option(label='RU')
    expect(page.get_by_role('heading', name='Карта инфраструктуры')).to_be_visible()
    page.get_by_role('combobox').select_option(label='LV')
    expect(page.get_by_role('heading', name='Infrastruktūras karte')).to_be_visible()
    if path := os.environ.get('INFRAPANEL_SCREENSHOT'):
        page.get_by_role('combobox').select_option(label='EN')
        page.screenshot(path=path, full_page=True)
    page.get_by_role('combobox').select_option(label='EN')
    with page.expect_download() as downloaded:
        page.get_by_role('link', name='Download example').click()
    sample = json.loads(Path(downloaded.value.path()).read_text())
    assert sample['version'] == 1
    requests = []
    page.on('request', lambda request: requests.append(request.url))
    sample['services'][0]['name'] = 'Private <sample> service'
    sample['width'] = 1100
    sample['links'] = [['users', 'cdn', 'membership']]
    sample.pop('routes', None)
    def open_json(data):
        with page.expect_file_chooser() as picker:
            page.get_by_role('button', name='Open topology JSON').click()
        picker.value.set_files({'name': 'other-repo.json', 'mimeType': 'application/json', 'buffer': data})

    open_json(json.dumps(sample).encode())
    expect(page.get_by_role('button', name='Private <sample> service')).to_be_visible()
    expect(page.locator('#graph')).to_have_attribute('viewBox', '0 0 1100 500')
    expect(page.locator('.filename')).to_have_text('other-repo.json')
    signal = page.locator('.wire.membership .signal')
    expect(signal).to_have_css('animation-play-state', 'running')
    page.get_by_role('button', name='Pause flow').click()
    expect(signal).to_have_css('animation-play-state', 'paused')
    open_json(b'{')
    expect(page.get_by_role('alert')).to_contain_text('not valid JSON')
    sample['links'][0][1] = 'missing-service'
    open_json(json.dumps(sample).encode())
    expect(page.get_by_role('alert')).to_contain_text('links[0]')
    expect(page.get_by_role('button', name='Private <sample> service')).to_be_visible()
    page.get_by_role('button', name='Restore example').click()
    expect(page.get_by_role('button', name='Public clients')).to_be_visible()
    assert not requests, requests
    assert not errors, errors

    mobile = browser.new_page(viewport={'width': 390, 'height': 844}, has_touch=True, is_mobile=True, reduced_motion='reduce')
    mobile.goto(URL)
    expect(mobile.get_by_role('button', name='Resume flow')).to_be_visible()
    expect(mobile.locator('.signal').first).to_have_css('animation-play-state', 'paused')
    assert mobile.evaluate('document.documentElement.scrollWidth === innerWidth')
    mobile.get_by_role('button', name='Cloudflare').tap()
    expect(mobile.locator('#details h2')).to_have_text('Cloudflare')
    browser.close()

print('Browser smoke passed: topology, animation, filters, dependencies, keyboard, camera, locales, mobile')
