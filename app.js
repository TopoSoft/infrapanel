import { cardW, cardH, types, maxFileSize, validateTopology, projectTopology, inEnvironment, scopeEnvironment, compareEnvironments } from './topology.js'
import { copy, locales } from './i18n.js'

const app = document.querySelector('#app')
const queryParams = new URLSearchParams(location.search)
const demoOnly = queryParams.get('demo') === '1'
const standaloneDemo = demoOnly && queryParams.get('standalone') === '1'
let width, height, groups, services, links, byId, groupById
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')
const state = { locale: Math.max(0, locales.indexOf(document.documentElement.lang)), group: '', query: '', selected: '', paused: reducedMotion.matches, disabled: new Set(), zoom: 1, x: 0, y: 0 }
const t = key => copy[key][state.locale]
const esc = value => String(value).replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[char])
let drag = null
let lastDetailTrigger = null
let example
let managedTopology = null
let architectureTopology = null
let demoCatalog = null
let source = ''
let importSequence = 0
let managed = false
let baseTopology
let selectedProject = ''
let environment = '', compareWith = '', headings = []
let privacy = false
try { privacy = sessionStorage.getItem('infrapanel-privacy') === 'on' } catch { /* Optional preference. */ }
const displayName = (node, project = false) => {
  if (!privacy) return node?.name ?? ''
  const rows = project ? (baseTopology.projectCatalog || baseTopology.projects || []) : baseTopology.services
  const index = rows.findIndex(row=>row.id === (node?.originalId ?? node?.id))
  return `${t(project ? 'privateProject' : 'privateResource')} ${index + 1}`
}
const displayGroup = group => privacy && !baseTopology.projects?.length
  ? `${t('privateZone')} ${baseTopology.groups.findIndex(g=>g.id===group.id.split(':')[0])+1}`
  : group.label[state.locale]
const standardEnvironments = new Map([
  ['dev',['Development','Izstrāde','Разработка']], ['test',['Test','Testēšana','Тест']],
  ['integration',['Integration','Integrācija','Интеграция']], ['stage',['Staging','Pirmsprodukcija','Стейджинг']],
  ['prod',['Production','Produkcija','Продакшен']],
])
const environments = () => [...(baseTopology.environments || []), {id:'unclassified',label:copy.unclassifiedEnvironment}]
const environmentLabel = id => {
  const options = environments()
  const index = options.findIndex(item=>item.id===id)
  if (index < 0) return t('allEnvironments')
  if (privacy && id !== 'unclassified') return standardEnvironments.get(id)?.[state.locale] ?? `${t('environment')} ${index+1}`
  return options[index].label[state.locale]
}
let theme = 'overview', routeId = '', stepIndex = -1
const projectRoutes = (scope = environment) => {
  if (!scope) return (baseTopology.routes || []).filter(r=>(r.project || '') === selectedProject)
  const allowed = new Set(baseTopology.services.filter(node=>inEnvironment(node,scope)).map(node=>node.id))
  return (baseTopology.routes || []).filter(r=>(r.project || '') === selectedProject && r.steps.every(({edge})=>allowed.has(edge[0]) && allowed.has(edge[1])))
}
let scenario = 'current'
const byTheme = () => projectRoutes().filter(r => theme === 'overview' || (theme === 'storage' ? r.category === 'storage' : theme === 'network' && r.category === 'general'))
const themeRoutes = () => byTheme().filter(r => (r.scenario || 'current') === scenario)
const themes = {overview:'overview', network:'networkView', placement:'placementView', storage:'storageView', secrets:'projectSecrets', monitoring:'projectMonitoring', agents:'projectAgents'}
const themeLanes = {network:['dataFlows'], placement:['servers','services','pods','images'], storage:['storage'], secrets:['secrets'], monitoring:['monitoring'], agents:['agents']}
let snapshot = null
let events = []
let offline = false
const liveStates = ['ok', 'warn', 'down', 'pending', 'stale', 'unknown']
const statusClass = status => ({ok:'data', warn:'warning', down:'danger'})[status] || 'neutral'

function serviceStatus(node) {
  if (!managed) return node.status
  const result = snapshot?.services?.[node.statusSource ?? node.id]
  if (offline) return snapshot && !result ? 'unknown' : 'stale'
  return liveStates.includes(result?.state) ? result.state : snapshot ? 'unknown' : 'pending'
}

async function json(url, optional = false) {
  const response = await fetch(url, {cache:'no-store', signal:AbortSignal.timeout(6000)})
  const isJson = response.headers.get('content-type')?.includes('application/json')
  if (optional && (response.status === 404 || (response.ok && !isJson))) return null
  if (!response.ok || !isJson) throw new Error('Unavailable')
  return response.json()
}

async function refreshMonitor() {
  try {
    const [status, history] = await Promise.all([json('./api/status'), json('./api/events')])
    if (!status.services || !Array.isArray(history)) throw new Error('Invalid snapshot')
    snapshot = status
    events = history
    offline = false
  } catch {
    offline = true
  }
  if (managed) updateStatus()
  if (architectureTopology?.kubernetesObservedAt) {
    try {
      const next = await json('./api/architecture')
      if (next.kubernetesObservedAt !== architectureTopology.kubernetesObservedAt) {
        const previous = architectureTopology
        architectureTopology = validateTopology(next)
        if (baseTopology === previous) {
          baseTopology = architectureTopology
          if (selectedProject && !baseTopology.projects?.some(p => p.id === selectedProject)) {
            selectedProject = ''
            theme = 'overview'
            scenario = 'current'
            routeId = ''
            stepIndex = -1
          }
          state.selected = ''
          lastDetailTrigger = null
          setGeometry()
          renderShell()
        }
      }
    } catch { /* Retain the last valid snapshot. Its timestamp determines staleness. */ }
  }
  setTimeout(refreshMonitor, 5000)
}

function useTopology(topology, filename = '', live = false, projectId = '') {
  if (topology !== baseTopology) {
    environment = live && topology.environments?.some(e=>e.id==='prod') ? 'prod' : ''
    compareWith = ''
  }
  Object.assign(state, {group:'', query:'', selected:'', disabled:new Set(), zoom:1, x:0, y:0})
  theme = 'overview'
  scenario = 'current'
  routeId = ''
  stepIndex = -1
  baseTopology = topology
  selectedProject = projectId
  managed = live
  source = filename
  lastDetailTrigger = null
  setGeometry()
  renderShell()
}

function geometry(scope) {
  let topology = scope ? {...scopeEnvironment(baseTopology, scope), compact:true} : baseTopology
  if (theme !== 'agents' && topology.projects?.some(p=>p.lanes.agents?.length)) {
    const agents = new Set(topology.projects.flatMap(p=>p.lanes.agents || []))
    topology = {...topology, services:topology.services.filter(n=>!agents.has(n.id)),
      projects:topology.projects.map(p=>({...p, lanes:Object.fromEntries(Object.entries(p.lanes).filter(([lane])=>lane!=='agents'))}))}
  }
  let project = topology.projects?.find(item => item.id === selectedProject)
  if (project && themeLanes[theme]) {
    const scopedRoutes = projectRoutes(scope).filter(r => (r.scenario || 'current') === scenario && (theme === 'storage' ? r.category === 'storage' : theme === 'network' && r.category === 'general'))
    const included = new Set([...themeLanes[theme].flatMap(lane => project.lanes[lane] || []), ...scopedRoutes.flatMap(route => route.steps.flatMap(step => step.edge.slice(0, 2)))])
    if (['network','monitoring'].includes(theme)) {
      const members = new Set(project.lanes.services || [])
      for (const [from,to] of topology.links) {
        if (included.has(from) && members.has(to)) included.add(to)
        if (included.has(to) && members.has(from)) included.add(from)
      }
    }
    project = {...project, compact:true, lanes:Object.fromEntries(Object.entries(project.lanes).map(([lane, nodes]) => [lane, nodes.filter(id => included.has(id))]))}
  }
  if (topology.projects?.length) topology = projectTopology(topology, project, {
    servers:copy.projectServers, secrets:copy.projectSecrets, services:copy.services,
    dataFlows:copy.projectDataFlows, monitoring:copy.projectMonitoring,
    pods:copy.projectPods, images:copy.projectImages, storage:copy.projectStorage, agents:copy.projectAgents,
  })
  return topology
}

function setGeometry() {
  let topology = geometry(environment)
  if (compareWith) topology = compareEnvironments(topology, geometry(compareWith), [environmentLabel(environment),environmentLabel(compareWith)])
  headings = topology.headings || []
  width = topology.width
  height = topology.height
  groups = topology.groups
  services = topology.services
  links = topology.links
  byId = new Map(services.map(service => [service.id, service]))
  groupById = new Map(groups.map(group => [group.id, group]))
}

function renderShell() {
  document.documentElement.lang = locales[state.locale]
  const workspace = t(managed ? 'live' : source ? 'localWorkspace' : 'workspace')
  const projects = baseTopology.projects
  const catalog = baseTopology.projectCatalog
  const names = projects && new Map(baseTopology.services.map(node => [node.id,displayName(node, true)]))
  app.innerHTML = `
    <aside class="sidebar">
      <div class="brand"><div class="mark" aria-hidden="true">⌬</div><div>InfraPanel<small>${workspace}</small></div></div>
      <nav ${catalog ? 'hidden' : ''} ${projects ? 'class="project-nav"' : ''} aria-label="${t('views')}"><div class="eyebrow">${t('views')}</div>
        ${projects ? `<button data-project="" aria-pressed="${!selectedProject}"><span class="nav-icon">◈</span>${t('all')}<b>${baseTopology.services.length}</b></button>
        ${projects.map(project => `<button data-project="${project.id}" aria-pressed="${selectedProject === project.id}"><span class="nav-icon">◇</span><span class="nav-label">${esc(names.get(project.id))}</span></button>`).join('')}` : `<button data-group=""><span class="nav-icon">◈</span>${t('all')}<b>${services.length}</b></button>
        ${baseTopology.groups.map(g => `<button data-group="${g.id}"><span class="nav-icon ${g.color}">${privacy ? '◇' : esc(g.icon)}</span><span class="nav-label">${esc(displayGroup(g))}</span><b>${services.filter(n => n.group.split(':')[0] === g.id).length}</b></button>`).join('')}`}
      </nav>
      <div class="side-foot"><i></i>${t(managed ? 'live' : source ? 'imported' : 'demo')}</div>
    </aside>
    <main>
      <header class="top"><span>${workspace} <b>/</b> ${t('topology')}</span><div class="top-actions">
        <label class="search"><span aria-hidden="true">⌕</span><input type="search" aria-label="${t(catalog ? 'catalogSearch' : 'search')}" placeholder="${t(catalog ? 'catalogSearch' : 'search')}" value="${esc(state.query)}"></label>
        <select aria-label="${t('language')}">${locales.map((l,i) => `<option value="${i}" ${state.locale === i ? 'selected' : ''}>${l.toUpperCase()}</option>`).join('')}</select>
      </div></header>
      <section class="headline"><div class="eyebrow">● &nbsp; ${workspace}</div><h1>${t(catalog ? 'inventory' : 'map')}</h1><p>${t(catalog ? 'catalogIntro' : 'intro')}</p></section>
      ${baseTopology.kubernetesObservedAt ? '<p id="kubernetes-freshness"></p>' : ''}
      <div class="source-bar">
        <button id="privacy" type="button" aria-pressed="${privacy}" aria-describedby="privacy-note">${t('hideSensitive')}</button><span id="privacy-note" ${privacy ? '' : 'hidden'}>${t('privacyNote')}</span>
        ${architectureTopology ? `<button data-map="architecture" aria-pressed="${baseTopology === architectureTopology}">${t('architecture')}</button><button data-map="inventory" aria-pressed="${baseTopology === (demoOnly ? demoCatalog : managedTopology)}">${t('inventory')}</button>` : ''}
        ${demoOnly ? (standaloneDemo ? '' : `<a id="return-to-panel" href="./">${t('returnToPanel')}</a>`) : `<button id="import" type="button">${t('import')}</button><a id="open-demo" href="?demo=1">${t('demoMode')}</a>`}
        <input id="topology-file" type="file" accept=".json,application/json" hidden>
        <a href="./topology.example.json" download>${t('download')}</a>
        ${source ? `<button id="example" type="button">${t('restore')}</button>${privacy ? '' : `<span class="filename">${esc(source)}</span>`}` : ''}
        ${managedTopology && !managed && !architectureTopology ? `<button id="managed" type="button">${t('live')}</button>` : ''}
        <span id="import-error" role="alert" hidden></span>
      </div>
      ${!catalog && baseTopology.environments?.length ? `<div class="source-bar"><label>${t('environment')} <select id="environment"><option value="">${t('allEnvironments')}</option>${environments().map(e=>`<option value="${e.id}" ${environment===e.id?'selected':''}>${esc(environmentLabel(e.id))}</option>`).join('')}</select></label>${environment ? `<label>${t('compareEnvironment')} <select id="compare-environment"><option value="">${t('noComparison')}</option>${environments().filter(e=>e.id!==environment).map(e=>`<option value="${e.id}" ${compareWith===e.id?'selected':''}>${esc(environmentLabel(e.id))}</option>`).join('')}</select></label>` : ''}</div>` : ''}
      <details class="route-panel" id="manual"><summary>${['Documentation','Dokumentācija','Документация'][state.locale]}</summary><p><a href="./docs/MANUAL.md" target="_blank" rel="noopener">InfraPanel manual (EN)</a></p><label>${['Search the manual','Meklēt rokasgrāmatā','Поиск по руководству'][state.locale]} <input id="manual-search" type="search"></label><ul id="manual-results" aria-live="polite"></ul></details>
      ${catalog ? '<div id="project-catalog"></div>' : `<section class="stats ${managed ? 'live-stats' : ''}" aria-label="${t('services')}">
        ${[['services',services.length,'edge','◈'],['links',links.length,'app','⌁'],['ok',0,'data','✓'],['warn',0,'warning','!'],...(managed ? [['down',0,'danger','×'],['unchecked',0,'neutral','?']] : [])].map(([label,count,color,icon])=>`<div class="stat ${color}"><span class="stat-icon" aria-hidden="true">${icon}</span><div><span>${t(label)}</span><strong data-stat="${label}">${count}</strong></div></div>`).join('')}
      </section>
      ${selectedProject || projectRoutes().length ? `<div class="source-bar">${Object.entries(themes).filter(([id]) => id === 'agents' ? baseTopology.projects?.find(p=>p.id===selectedProject)?.lanes.agents?.length : selectedProject || ['overview','storage'].includes(id)).map(([id,label]) => `<button data-theme="${id}" aria-pressed="${theme === id}">${t(label)}</button>`).join('')}</div>${compareWith ? '' : `<section id="routes" class="route-panel" aria-label="${t('routes')}"></section>`}` : ''}
      ${theme === 'agents' ? `<p class="route-panel">${t('agentEvidenceNote')}</p>` : ''}
      <section class="map-panel" aria-label="${t('map')}">
        <div class="map-bar"><strong id="view-title"></strong><div class="legend">
          ${types.filter(type => links.some(link => link[2] === type)).map(type => `<button class="${type}" data-type="${type}"><i></i>${t(type)}</button>`).join('')}
          <button id="motion" ${links.length ? '' : 'hidden'}></button>
        </div></div>
        <div class="canvas">
          <svg id="graph" viewBox="0 0 ${width} ${height}" aria-label="${t('map')}"><defs><clipPath id="node-text"><rect x="48" y="16" width="116" height="34"/></clipPath><marker id="route-arrow" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto"><path d="M0 0 L6 3 L0 6 Z" style="fill:#a6e7ff;stroke:none;opacity:1"/></marker></defs><g id="scene"></g></svg>
          <p id="empty" role="status" hidden>${t('empty')}</p>
          <div class="zoom-controls"><button data-zoom="in" aria-label="${t('zoomIn')}" title="${t('zoomIn')}">+</button><button data-zoom="out" aria-label="${t('zoomOut')}" title="${t('zoomOut')}">−</button><button data-zoom="reset" aria-label="${t('reset')}" title="${t('reset')}">⛶</button></div>
          <aside id="details" aria-label="${t('detail')}" hidden></aside>
        </div>
        <div class="map-foot"><span>${t('hint')}</span><span id="zoom-readout"></span></div>
      </section>
      ${managed ? `<details class="monitor-events"><summary>${t('events')}</summary><p id="monitor-state"></p><ol id="event-list"></ol></details>` : ''}
      <footer>${t(managed ? 'liveFooter' : source ? 'localFooter' : 'footer')}</footer>`}
    </main>`
  if (catalog) { renderCatalog(); return }
  bindCanvas()
  updateView()
}

function renderCatalog() {
  const query = state.query.trim().toLocaleLowerCase()
  const children = new Map()
  for (const project of baseTopology.projectCatalog) {
    const parent = project.parent || ''
    if (!children.has(parent)) children.set(parent, [])
    children.get(parent).push(project)
  }
  const renderBranch = (project, ancestorMatches = false) => {
    const remotes = Object.entries(project.remotes)
    const aliases = project.aliases || []
    const matches = !query || (privacy ? [displayName(project,true)] : [project.name, project.id, project.description, project.purpose, ...aliases, ...remotes.flat(), ...(project.placements || [])])
      .some(value => value?.toLocaleLowerCase().includes(query))
    const branches = children.get(project.id) || []
    const nested = branches.map(child => renderBranch(child, ancestorMatches || matches)).join('')
    if (!matches && !ancestorMatches && !nested) return ''
    const isGroup = project.kind === 'group'
    const label = isGroup && project.status !== 'deployed' ? 'catalogGroup' : project.status
    const badge = `<span class="catalog-badge ${label}">${t(label)}</span>`
    const title = `${esc(displayName(project,true))} ${badge}`
    const body = privacy ? '' : `${project.description ? `<p>${esc(project.description)}</p>` : ''}
      ${project.purpose ? `<p><strong>${t('catalogPurpose')}:</strong> ${esc(project.purpose)}</p>` : ''}
      ${aliases.length ? `<p><strong>${t('catalogAliases')}:</strong> ${esc(aliases.join(', '))}</p>` : ''}
      ${project.placements?.length ? `<h4>${t('catalogPlacement')}</h4><ul class="secret-locations">${project.placements.map(value => `<li><code>${esc(value)}</code></li>`).join('')}</ul>` : ''}
      ${remotes.length ? `<h4>${t('catalogRemotes')} <span>${remotes.length}</span></h4><dl>${remotes.map(([name, url])=>`<dt>${esc(name)}</dt><dd><code>${esc(url)}</code></dd>`).join('')}</dl>` : isGroup ? '' : `<p>${t('noRemotes')}</p>`}`
    const card = `<article class="catalog-card" data-status="${project.status}" data-catalog-id="${project.id}">${branches.length ? '' : `<h3>${title}</h3>`}${body}</article>`
    return branches.length ? `<li><details class="catalog-branch" data-catalog-branch="${project.id}" open><summary>${title}</summary>${card}${nested ? `<ul class="catalog-tree">${nested}</ul>` : ''}</details></li>` : `<li>${card}</li>`
  }
  const tree = (children.get('') || []).map(project => renderBranch(project)).join('')
  document.querySelector('#project-catalog').innerHTML = tree ? `<ul class="catalog-tree">${tree}</ul>` : `<p role="status">${t('noProjects')}</p>`
}

function pathBetween(a, b) {
  if (a.x === b.x) {
    const x = a.x + cardW / 2
    const down = b.y > a.y
    const skipsNode = services.some(n => n.x === a.x && n.y > Math.min(a.y, b.y) && n.y < Math.max(a.y, b.y))
    if (skipsNode) {
      const right = a.x + cardW + 28 <= width
      const side = right ? a.x + cardW : a.x
      const bend = side + (right ? 28 : -28)
      return `M${side},${a.y + 31} C${bend},${a.y + 31} ${bend},${b.y + 31} ${side},${b.y + 31}`
    }
    return `M${x},${a.y + (down ? cardH : 0)} V${b.y + (down ? 0 : cardH)}`
  }
  const forward = b.x > a.x
  const x = a.x + (forward ? cardW : 0)
  const end = b.x + (forward ? 0 : cardW)
  const y = a.y + cardH / 2
  const endY = b.y + cardH / 2
  const mid = (x + end) / 2
  return `M${x},${y} C${mid},${y} ${mid},${endY} ${end},${endY}`
}

function updateView() {
  if (baseTopology.projectCatalog) { renderCatalog(); return }
  const routes = themeRoutes()
  const route = routes.find(item => item.id === routeId)
  const step = route?.steps[stepIndex]
  const routeEdges = new Map((route?.steps || []).map(row => [row.edge.join(':'), row]))
  const routeNodes = new Set((step ? [step] : route?.steps || []).flatMap(row => row.edge.slice(0, 2)))
  const storageNodes = new Set(routes.flatMap(r => r.steps.flatMap(row => row.edge.slice(0, 2))))
  services.filter(n => n.group.split(':')[0] === 'storage' || (compareWith && theme === 'storage')).forEach(n => storageNodes.add(n.id))
  const panel = document.querySelector('#routes')
  if (panel) {
    const focused = document.activeElement?.dataset
    const scenarios = ['current','planned','recovery'].filter(mode => mode === 'current' || byTheme().some(r => r.scenario === mode))
    panel.hidden = !routes.length && theme !== 'storage' && scenarios.length === 1
    panel.innerHTML = `${scenarios.length > 1 ? `<div class="route-actions">${scenarios.map(mode => `<button data-scenario="${mode}" aria-pressed="${scenario === mode}">${t(mode)}</button>`).join('')}</div>` : ''}${scenario !== 'current' ? `<p>${t('scenarioNote')}</p>` : ''}${routes.length ? `<strong>${t('routes')}</strong><div class="route-actions">${routes.map((r,index) => `<button data-route="${r.id}" aria-pressed="${r.id === routeId}">${esc(privacy ? `${t('privateRoute')} ${index+1}` : r.title[state.locale])}</button>`).join('')}${route ? `<button data-route="">${t('allRoutes')}</button><button data-walk="start">${t('explainRoute')}</button>` : ''}</div><small>${t('routeNote')}</small>` : `<p>${t(theme === 'storage' ? 'noStorage' : 'noProjectEvidence')}</p>`}
      ${step ? `<p role="status">${stepIndex + 1}/${route.steps.length}${privacy ? '' : ` · ${esc(step.text[state.locale])}`}</p><div class="route-actions"><button data-walk="prev" ${stepIndex === 0 ? 'disabled' : ''}>${t('previousStep')}</button><button data-walk="next" ${stepIndex + 1 === route.steps.length ? 'disabled' : ''}>${t('nextStep')}</button><button data-walk="end">${t('endWalk')}</button></div>` : ''}`
    if (focused && (focused.route !== undefined || focused.walk)) {
      const control = [...panel.querySelectorAll('button')].find(button => !button.disabled && (focused.walk ? button.dataset.walk === focused.walk : button.dataset.route === focused.route))
      const fallback = step ? panel.querySelector('[data-walk]:not(:disabled):not([data-walk="start"])') : panel.querySelector('button:not(:disabled)')
      const target = focused.walk === 'start' && step ? fallback : control || fallback
      target?.focus({preventScroll:true})
    }
  }
  const query = state.query.trim().toLocaleLowerCase()
  const visible = new Set(services.filter(n => !query || (privacy ? [displayName(n)] : [n.name, n.role, ...(n.runtime || []), ...(n.secretLocations || []), ...(n.secretDeployments || []).flatMap(row => [row.source, row.destination, row.server || '', row.namespace || ''])]).some(value=>value.toLocaleLowerCase().includes(query))).map(n=>n.id))
  if (query && !privacy) for (const candidate of routes) {
    if ([...candidate.title, ...candidate.steps.flatMap(row => [row.label || '', ...row.text])].some(value => value.toLocaleLowerCase().includes(query))) {
      for (const {edge:[from,to]} of candidate.steps) { visible.add(from); visible.add(to) }
    }
  }
  const active = new Set(services.filter(n => (route ? routeNodes.has(n.id) : visible.has(n.id) && (!state.group || n.group.split(':')[0] === state.group)) && (theme !== 'storage' || storageNodes.has(n.id))).map(n=>n.id))
  document.querySelector('#view-title').textContent = theme !== 'overview' ? t(themes[theme]) : selectedProject ? displayName({id:selectedProject, name:baseTopology.services.find(n=>n.id===selectedProject)?.name},true) : state.group ? displayGroup(baseTopology.groups.find(g=>g.id===state.group)) : t('all')
  document.querySelector('#empty').textContent = services.length ? t('empty') : t('noProjectEvidence')
  document.querySelector('#empty').hidden = active.size > 0
  document.querySelectorAll('[data-group]').forEach(b=>b.setAttribute('aria-pressed', b.dataset.group === state.group))
  document.querySelectorAll('[data-type]').forEach(b=>b.setAttribute('aria-pressed', !state.disabled.has(b.dataset.type)))
  const motion = document.querySelector('#motion')
  motion.textContent = t(state.paused ? 'play' : 'pause')
  motion.setAttribute('aria-pressed', state.paused)
  document.querySelector('#scene').innerHTML = `
    ${headings.map(h=>`<text class="environment-heading" x="${h.x}" y="34">${esc(h.label)}${h.empty ? ` · ${t('noProjectEvidence')}` : ''}</text>`).join('')}
    ${groups.map(g=>`<g class="zone ${g.color} ${state.group && state.group !== g.id.split(':')[0] ? 'muted' : ''}" data-zone="${g.id}" transform="translate(${g.x} ${g.y})"><rect width="${g.width}" height="${g.height}" rx="13"/><title>${esc(displayGroup(g))}</title><svg x="17" y="18" width="${g.width - 30}" height="24"><text y="16">${privacy ? '◇' : esc(g.icon)} &nbsp; ${esc(displayGroup(g).toLocaleUpperCase())}</text></svg>${selectedProject && !services.some(node=>node.group===g.id) ? `<text class="unverified-lane" x="22" y="70">${t('noProjectEvidence')}</text>` : ''}</g>`).join('')}
    ${links.map(([from,to,type],i)=> {
      const key = [from,to,type].join(':')
      const routeRow = routeEdges.get(key)
      const current = step?.edge.join(':') === key
      if (!routeRow && (state.disabled.has(type) || (!active.has(from) && !active.has(to)) || (theme === 'storage' && (!storageNodes.has(from) || !storageNodes.has(to))))) return ''
      const a = byId.get(from), b = byId.get(to)
      const related = state.selected === from || state.selected === to
      if (!routeRow && type === 'membership' && a.group !== b.group && !related && !selectedProject) return ''
      const path = routeRow?.reverse ? pathBetween(b,a) : pathBetween(a,b)
      return `<g class="wire ${type} ${routeRow ? 'route-active' : ''} ${current ? 'route-step' : ''} ${route ? (!routeRow || (step && !current) ? 'muted' : '') : state.selected && !related ? 'muted' : ''}"><path d="${path}" ${routeRow ? 'marker-end="url(#route-arrow)"' : ''}/><path class="signal phase-${i % 7}" pathLength="100" d="${path}"/>${!privacy && routeRow?.label ? `<text class="route-label" x="${(a.x+b.x+cardW)/2}" y="${(a.y+b.y+cardH)/2-8}" text-anchor="middle">${esc(routeRow.label)}</text>` : ''}</g>`
    }).join('')}
    ${services.map(n=> {
      const included = active.has(n.id)
      const neighbor = state.selected && links.some(([a,b]) => a === state.selected && b === n.id || b === state.selected && a === n.id)
      const group = groupById.get(n.group)
      return `<g class="node ${group.color} ${included ? '' : 'muted'} ${state.selected === n.id ? 'selected' : ''} ${neighbor ? 'neighbor' : ''}" data-node="${n.id}" role="button" tabindex="${included ? 0 : -1}" ${included ? '' : 'aria-hidden="true"'} aria-label="${esc(displayName(n))}" transform="translate(${n.x} ${n.y})"><title>${esc(displayName(n))}${privacy ? '' : `: ${esc(n.role)}`}</title><rect class="node-box" width="${cardW}" height="${cardH}" rx="9"/><rect class="icon-box" x="12" y="15" width="29" height="31" rx="6"/><text class="node-icon" x="26.5" y="36" text-anchor="middle">${privacy ? '◇' : esc(group.icon)}</text><g clip-path="url(#node-text)"><text class="node-name" x="49" y="28">${esc(displayName(n))}</text><text class="node-role" x="49" y="45">${privacy ? '' : esc(n.role)}</text></g><circle class="status" cx="158" cy="12" r="3"/></g>`
    }).join('')}`
  document.querySelector('#graph').classList.toggle('paused', state.paused)
  applyCamera()
  renderDetails()
  updateStatus()
}

function renderDetails() {
  const panel = document.querySelector('#details')
  const node = byId.get(state.selected)
  panel.hidden = !node
  if (!node) { panel.replaceChildren(); return }
  const relations = direction => {
    const index = direction === 'incoming' ? 1 : 0
    const related = links.filter(link => link[index] === node.id)
    return related.length ? related.map(link=>`<button data-related="${esc(link[1-index])}"><i class="${link[2]}"></i>${esc(displayName(byId.get(link[1-index])))}<span>↗</span></button>`).join('') : `<p>${t('noLinks')}</p>`
  }
  panel.innerHTML = `<button class="close" aria-label="${t('close')}">×</button><div class="eyebrow">${t('detail')}</div><h2>${esc(displayName(node))}</h2>${privacy ? '' : `<p>${esc(node.description?.[state.locale] ?? node.role)}</p>`}<span class="badge"></span>${managed ? '<p id="probe-info"></p>' : ''}
    ${!privacy && node.runtime?.length ? `<h3>${t('runtimeDetails')}</h3><ul class="secret-locations">${node.runtime.map(value=>`<li><code>${esc(value)}</code></li>`).join('')}</ul>` : ''}
    ${!privacy && node.secretLocations?.length ? `<h3>${t('secretLocations')}</h3><ul class="secret-locations">${node.secretLocations.map(location=>`<li><code>${esc(location)}</code></li>`).join('')}</ul>` : ''}
    ${!privacy && node.secretDeployments?.length ? `<h3>${t('secretDeployments')}</h3><ul class="secret-locations">${node.secretDeployments.map(row=>`<li><strong>${t('secretSource')}:</strong> <code>${esc(row.source)}</code><br><strong>${t('secretServer')}:</strong> <code>${esc(row.server ?? t('unverifiedSecret'))}</code><br><strong>${t('secretNamespace')}:</strong> <code>${esc(row.namespace ?? t('unverifiedSecret'))}</code><br><strong>${t('secretDestination')}:</strong> <code>${esc(row.destination)}</code></li>`).join('')}</ul>` : ''}
    <h3>${t('incoming')}</h3>${relations('incoming')}<h3>${t('outgoing')}</h3>${relations('outgoing')}`
}

function updateStatus() {
  if (baseTopology.projectCatalog) return
  const freshness = document.querySelector('#kubernetes-freshness')
  if (freshness) {
    const observed = new Date(baseTopology.kubernetesObservedAt)
    const age = Date.now() - observed.getTime()
    freshness.textContent = `${t(age > 15 * 60 * 1000 ? 'kubernetesStale' : 'kubernetesSnapshot')}: ${observed.toLocaleString(locales[state.locale])}`
  }
  const counts = {ok:0,warn:0,down:0,unchecked:0}
  for (const node of services) {
    const status = serviceStatus(node)
    if (['ok','warn','down'].includes(status)) counts[status]++
    else counts.unchecked++
    const dot = document.querySelector(`[data-node="${node.id}"] .status`)
    dot.setAttribute('class', `status ${statusClass(status)}`)
    const label = dot.parentElement.querySelector('title')
    label.textContent = `${displayName(node)}${privacy ? '' : `: ${node.role}`} · ${t(status)}`
  }
  for (const [status,count] of Object.entries(counts)) {
    const stat = document.querySelector(`[data-stat="${status}"]`)
    if (stat) stat.textContent = count
  }
  const node = byId.get(state.selected)
  if (node) {
    const status = serviceStatus(node)
    const badge = document.querySelector('#details .badge')
    badge.className = `badge ${statusClass(status)}`
    badge.textContent = `● ${t(status)}`
    const info = document.querySelector('#probe-info')
    const result = snapshot?.services?.[node.statusSource ?? node.id]
    if (info) info.textContent = result?.checkedAt ? `${t('lastCheck')}: ${new Date(result.checkedAt).toLocaleString(locales[state.locale])}${Number.isFinite(result.latencyMs) ? ` · ${result.latencyMs} ms` : ''}${result.httpStatus ? ` · HTTP ${result.httpStatus}` : ''}` : ''
  }
  if (managed) {
    document.querySelector('#monitor-state').textContent = offline ? t('monitorOffline') : t('liveFooter')
    const eventNodes = new Map(services.map(n=>[n.originalId ?? n.id,n]))
    document.querySelector('#event-list').innerHTML = events.filter(e=>eventNodes.has(e.id) && liveStates.includes(e.from) && liveStates.includes(e.to)).slice(0,20).map(e=>`<li>${esc(new Date(e.at).toLocaleString(locales[state.locale]))} · ${esc(displayName(eventNodes.get(e.id)))}: ${t(e.from)} → ${t(e.to)}</li>`).join('')
  }
}

function applyCamera() {
  document.querySelector('#scene').setAttribute('transform', `translate(${state.x} ${state.y}) scale(${state.zoom})`)
  document.querySelector('#zoom-readout').textContent = `${Math.round(state.zoom * 100)}%`
}

function zoomAt(factor, x = width / 2, y = height / 2) {
  const next = Math.min(4, Math.max(.65, state.zoom * factor))
  const ratio = next / state.zoom
  state.x = x - (x - state.x) * ratio
  state.y = y - (y - state.y) * ratio
  state.zoom = next
  applyCamera()
}

function bindCanvas() {
  const svg = document.querySelector('#graph')
  const point = event => new DOMPoint(event.clientX,event.clientY).matrixTransform(svg.getScreenCTM().inverse())
  svg.addEventListener('wheel', event => {
    event.preventDefault()
    const p = point(event)
    zoomAt(event.deltaY < 0 ? 1.14 : 1 / 1.14, p.x, p.y)
  }, {passive:false})
  svg.addEventListener('pointerdown', event => {
    if (event.button !== 0 || event.target.closest('[data-node]:not(.muted)')) return
    const p = point(event)
    drag = {id:event.pointerId, x:p.x-state.x,y:p.y-state.y}
    svg.setPointerCapture(event.pointerId)
    svg.classList.add('dragging')
  })
  svg.addEventListener('pointermove', event => {
    if (drag?.id !== event.pointerId) return
    const p = point(event)
    state.x = p.x-drag.x
    state.y = p.y-drag.y
    applyCamera()
  })
  svg.addEventListener('lostpointercapture', () => { drag = null; svg.classList.remove('dragging') })
}

function selectNode(id) {
  state.selected = id
  updateView()
  document.querySelector('.close')?.focus()
}

function closeDetails() {
  state.selected = ''
  updateView()
  const node = lastDetailTrigger && [...document.querySelectorAll('[data-node]')].find(el=>el.dataset.node===lastDetailTrigger && el.getAttribute('tabindex')==='0')
  const focusTarget = node || document.querySelector('.search input')
  focusTarget.focus()
  lastDetailTrigger = null
}

app.addEventListener('click', event => {
  if (event.target.closest('#privacy')) {
    privacy = !privacy
    try { sessionStorage.setItem('infrapanel-privacy', privacy ? 'on' : 'off') } catch { /* Optional preference. */ }
    state.query = ''
    setGeometry()
    renderShell()
    document.querySelector('#privacy').focus()
    return
  }
  const project = event.target.closest('[data-project]')
  if (project) {
    useTopology(baseTopology, source, managed, project.dataset.project)
    document.querySelector(`[data-project="${project.dataset.project}"]`).focus()
    return
  }
  const map = event.target.closest('[data-map]')
  if (map) {
    importSequence++
    useTopology(map.dataset.map === 'architecture' ? architectureTopology : demoOnly ? demoCatalog : managedTopology, '', !demoOnly)
    document.querySelector(`[data-map="${map.dataset.map}"]`).focus()
    return
  }
  const themeButton = event.target.closest('[data-theme]')
  const scenarioButton = event.target.closest('[data-scenario]')
  if (scenarioButton) {
    scenario = scenarioButton.dataset.scenario
    routeId = themeRoutes()[0]?.id || ''
    stepIndex = -1
    state.selected = ''
    setGeometry()
    renderShell()
    document.querySelector(`[data-scenario="${scenario}"]`)?.focus()
    return
  }
  const routeButton = event.target.closest('[data-route]')
  const walkButton = event.target.closest('[data-walk]')
  if (themeButton || routeButton || walkButton) {
    if (themeButton) {
      theme = themeButton.dataset.theme
      scenario = 'current'
      routeId = ''
      stepIndex = -1
      Object.assign(state, {selected:'', group:'', x:0, y:0, zoom:1})
      lastDetailTrigger = null
      setGeometry()
      renderShell()
      document.querySelector(`[data-theme="${theme}"]`).focus()
      return
    } else if (routeButton) {
      routeId = routeButton.dataset.route
      stepIndex = -1
    } else {
      const route = themeRoutes().find(row => row.id === routeId)
      if (!route) return
      stepIndex = ({start:0, end:-1, prev:Math.max(0, stepIndex - 1), next:Math.min(route.steps.length - 1, stepIndex + 1)})[walkButton.dataset.walk]
    }
    state.selected = ''
    lastDetailTrigger = null
    updateView()
    return
  }
  if (event.target.closest('#import')) document.querySelector('#topology-file').click()
  if (event.target.closest('#managed')) { importSequence++; useTopology(managedTopology, '', true); document.querySelector('#import').focus() }
  if (event.target.closest('#example')) { importSequence++; useTopology(example); document.querySelector('#import').focus() }
  const group = event.target.closest('[data-group]')
  const type = event.target.closest('[data-type]')
  const zoom = event.target.closest('[data-zoom]')
  const node = event.target.closest('[data-node]:not(.muted)')
  const related = event.target.closest('[data-related]')
  if (group) {
    state.group = group.dataset.group
    state.selected = ''
    if (managed) {
      const zone = groupById.get(state.group)
      if (zone) {
        const zoom = Math.min(4, width / (zone.width + 90), height / (zone.height + 70))
        Object.assign(state, {zoom, x:width/2-(zone.x+zone.width/2)*zoom, y:height/2-(zone.y+zone.height/2)*zoom})
      } else Object.assign(state, {x:0,y:0,zoom:1})
    }
    updateView()
  }
  if (type) { const key = type.dataset.type; state.disabled.has(key) ? state.disabled.delete(key) : state.disabled.add(key); updateView() }
  if (zoom) {
    if (zoom.dataset.zoom === 'reset') { Object.assign(state,{x:0,y:0,zoom:1}); applyCamera() }
    else zoomAt(zoom.dataset.zoom === 'in' ? 1.25 : .8)
  }
  if (event.target.closest('#motion')) {
    state.paused = !state.paused
    document.querySelector('#graph').classList.toggle('paused', state.paused)
    const button = document.querySelector('#motion')
    button.textContent = t(state.paused ? 'play' : 'pause')
    button.setAttribute('aria-pressed', state.paused)
  }
  if (node) { lastDetailTrigger = node.dataset.node; selectNode(node.dataset.node) }
  if (related) {
    state.group = ''
    state.query = ''
    if (managed) Object.assign(state, {x:0,y:0,zoom:1})
    document.querySelector('.search input').value = ''
    selectNode(related.dataset.related)
  }
  if (event.target.closest('.close')) closeDetails()
})
app.addEventListener('keydown', event => {
  if (event.key === 'Escape' && state.selected) closeDetails()
  if ((event.key === 'Enter' || event.key === ' ') && event.target.matches('[data-node]')) {
    event.preventDefault()
    lastDetailTrigger = event.target.dataset.node
    selectNode(lastDetailTrigger)
  }
})
let manualRequest
app.addEventListener('input', async event => {
  if (event.target.id === 'manual-search') {
    const input = event.target
    const results = document.querySelector('#manual-results')
    const query = input.value.trim().toLocaleLowerCase()
    results.replaceChildren()
    if (!query) return
    try {
      manualRequest ||= fetch('./docs/MANUAL.md').then(response => {
        if (!response.ok) throw new Error('Manual unavailable')
        return response.text()
      }).catch(error => { manualRequest = null; throw error })
      const manual = await manualRequest
      if (!input.isConnected || input.value.trim().toLocaleLowerCase() !== query) return
      const matches = manual.split('\n').filter(line => line.toLocaleLowerCase().includes(query)).slice(0, 20)
      results.replaceChildren(...(matches.length ? matches : [['No results','Nav rezultātu','Нет результатов'][state.locale]]).map(line => {
        const row = document.createElement('li')
        row.textContent = line
        return row
      }))
    } catch {
      if (input.isConnected && input.value.trim().toLocaleLowerCase() === query) results.textContent = ['Manual unavailable','Rokasgrāmata nav pieejama','Руководство недоступно'][state.locale]
    }
    return
  }
  if (event.target.matches('input[type="search"]')) { state.query = event.target.value; state.selected = ''; updateView() }
})
document.addEventListener('keydown', event => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault()
    document.querySelector('input[type="search"]')?.focus()
  }
})
app.addEventListener('change', async event => {
  if (['environment','compare-environment'].includes(event.target.id)) {
    const id = event.target.id
    if (id === 'environment') {
      environment = event.target.value
      if (!environment || environment === compareWith) compareWith = ''
    } else compareWith = event.target.value
    Object.assign(state,{selected:'',group:'',zoom:1,x:0,y:0})
    lastDetailTrigger = null
    scenario = 'current'; routeId = ''; stepIndex = -1
    setGeometry(); renderShell(); document.getElementById(id)?.focus()
    return
  }
  if (event.target.id === 'topology-file') {
    const file = event.target.files[0]
    event.target.value = ''
    if (!file) return
    const sequence = ++importSequence
    let field = ''
    try {
      if (file.size > maxFileSize) throw new Error(t('size'))
      let candidate
      try { candidate = JSON.parse(await file.text()) }
      catch { throw new Error(t('json')) }
      try { validateTopology(candidate) }
      catch (error) { field = error.message; throw new Error(t('invalid')) }
      if (sequence !== importSequence) return
      useTopology(candidate, file.name)
      document.querySelector('#import').focus()
    } catch (error) {
      if (sequence !== importSequence) return
      const output = document.querySelector('#import-error')
      output.textContent = field && !privacy ? `${error.message}: ${field}` : error.message
      output.hidden = false
    }
    return
  }
  if (!event.target.matches('select')) return
  state.locale = Number(event.target.value)
  setGeometry()
  renderShell()
  document.querySelector('.top select').focus()
})
reducedMotion.addEventListener('change', event => { state.paused = event.matches; if (byId) updateView() })
try {
  if (demoOnly) {
    const sample = validateTopology(await json('./demo.example.json'))
    const {projectCatalog, ...architecture} = sample
    architectureTopology = architecture
    demoCatalog = sample
    useTopology(architectureTopology)
  } else {
    example = validateTopology(await json('./topology.example.json'))
    const configured = await json('./api/topology', true)
    if (configured !== null) managedTopology = validateTopology(configured)
    if (managedTopology) {
      const architecture = await json('./api/architecture', true)
      if (architecture !== null) architectureTopology = validateTopology(architecture)
      useTopology(architectureTopology || managedTopology, '', true)
      void refreshMonitor()
    } else useTopology(example)
  }
} catch {
  app.setAttribute('role', 'alert')
  app.textContent = t('startupError')
}
