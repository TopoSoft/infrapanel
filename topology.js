export const cardW = 170
export const cardH = 62
export const types = ['traffic', 'data', 'telemetry', 'membership']
export const maxFileSize = 1024 * 1024
export const projectLanes = ['servers', 'secrets', 'services', 'pods', 'images', 'storage', 'dataFlows', 'monitoring', 'agents']

export function inEnvironment(node, environment) {
  return !environment || (environment === 'unclassified' ? !node.environments?.length : node.environments?.includes(environment))
}

export function scopeEnvironment(topology, environment) {
  const services = topology.services.filter(node => inEnvironment(node, environment))
  const ids = new Set(services.map(node => node.id))
  return {...topology, services, links:topology.links.filter(([from,to])=>ids.has(from) && ids.has(to)),
    projects:topology.projects?.map(project=>({...project, compact:true, lanes:Object.fromEntries(Object.entries(project.lanes).map(([lane,nodes])=>[lane,nodes.filter(id=>ids.has(id))]))}))}
}

export function compareEnvironments(left, right, labels) {
  const result = {width:left.width + right.width + 12, height:Math.max(left.height,right.height)+44, groups:[], services:[], links:[], headings:[]}
  for (const [index, graph] of [left,right].entries()) {
    const x = index ? left.width + 12 : 0
    const suffix = value => `${value}:${index}`
    result.headings.push({x:x+16, label:labels[index], empty:!graph.services.length})
    result.groups.push(...graph.groups.map(g=>({...g,id:suffix(g.id),x:g.x+x,y:g.y+44})))
    result.services.push(...graph.services.map(n=>({...n,id:suffix(n.id),originalId:n.id,statusSource:n.statusSource ?? n.id,group:suffix(n.group),x:n.x+x,y:n.y+44})))
    result.links.push(...graph.links.map(([from,to,type])=>[suffix(from),suffix(to),type]))
  }
  return result
}

export function projectTopology(topology, project, labels) {
  const nodes = new Map(topology.services.map(node => [node.id, node]))
  const categories = new Map()
  if (!project) {
    for (const lane of projectLanes) {
      for (const item of topology.projects) {
        for (const id of item.lanes[lane] || []) if (!categories.has(id)) categories.set(id, lane)
      }
    }
  }
  const groups = [], services = []
  const columns = project ? 5 : 8
  const width = 40 + columns * 198
  let y = 12
  projectLanes.forEach((lane, index) => {
    const members = project ? project.lanes[lane] || [] : [...nodes.keys()].filter(id => (categories.get(id) || 'services') === lane)
    if (!members.length && (project?.compact || topology.compact || ['pods', 'images', 'storage', 'agents'].includes(lane))) return
    const height = 60 + Math.max(1, Math.ceil(members.length / columns)) * 84
    groups.push({id:lane, label:labels[lane], icon:['▤','◈','◇','⬡','▣','▱','⌁','⌗','✦'][index], color:['ops','app','edge','edge','app','data','data','ops','app'][index], x:12, y, width:width-24, height})
    members.forEach((id, i) => services.push({...nodes.get(id), group:lane, x:32 + i % columns * 198, y:y + 52 + Math.floor(i / columns) * 84}))
    y += height + 12
  })
  const ids = new Set(services.map(node => node.id))
  return {width, height:Math.max(180,y), groups, services, links:topology.links.filter(([from,to]) => ids.has(from) && ids.has(to))}
}

const colors = ['edge', 'app', 'data', 'ops']
const text = (value, limit) => typeof value === 'string' && value.trim().length > 0 && value.length <= limit
const localized = (value, limit) => Array.isArray(value) && value.length === 3 && value.every(item => text(item, limit))
const id = value => typeof value === 'string' && /^[a-z0-9][a-z0-9_-]{0,47}$/.test(value)
const size = (value, min, max) => Number.isInteger(value) && value >= min && value <= max
const fits = (item, width, height, outer) => size(item.x, 0, outer.width - width) && size(item.y, 0, outer.height - height)

export function validateTopology(input) {
  const require = (condition, field) => { if (!condition) throw new Error(field) }
  require(input?.version === 1, 'version')
  require(input.kubernetesObservedAt === undefined || (text(input.kubernetesObservedAt, 40) && Number.isFinite(Date.parse(input.kubernetesObservedAt))), 'kubernetesObservedAt')
  require(size(input.width, 240, 12000) && size(input.height, 180, 12000), 'width / height')
  require(Array.isArray(input.groups) && input.groups.length > 0 && input.groups.length <= 30, 'groups')
  require(Array.isArray(input.services) && input.services.length > 0 && input.services.length <= 800, 'services')
  require(Array.isArray(input.links) && input.links.length <= 3000, 'links')
  const groupIds = new Set()
  for (const [i, group] of input.groups.entries()) {
    require(group && id(group.id) && !groupIds.has(group.id) && text(group.icon, 8) && localized(group.label, 60)
      && colors.includes(group.color) && size(group.width, 100, input.width) && size(group.height, 70, input.height)
      && fits(group, group.width, group.height, input), `groups[${i}]`)
    groupIds.add(group.id)
  }
  const serviceIds = new Set()
  const environmentIds = new Set()
  if (input.environments !== undefined) {
    require(Array.isArray(input.environments) && input.environments.length <= 30, 'environments')
    for (const env of input.environments) {
      require(env && id(env.id) && env.id !== 'unclassified' && !environmentIds.has(env.id) && localized(env.label, 80), 'environments')
      environmentIds.add(env.id)
    }
  }
  for (const [i, service] of input.services.entries()) {
    require(service && id(service.id) && !serviceIds.has(service.id) && groupIds.has(service.group)
      && text(service.name, 100) && text(service.role, 140) && fits(service, cardW, cardH, input)
      && ['ok', 'warn', 'unknown'].includes(service.status) && (service.description === undefined || localized(service.description, 1000))
      && (service.runtime === undefined || (Array.isArray(service.runtime) && service.runtime.length <= 16 && service.runtime.every(value => text(value, 500))))
      && (service.secretLocations === undefined || (Array.isArray(service.secretLocations) && service.secretLocations.length <= 12
        && service.secretLocations.every(value => text(value, 260))))
      && (service.secretDeployments === undefined || (Array.isArray(service.secretDeployments) && service.secretDeployments.length <= 24
        && service.secretDeployments.every(row => row && text(row.source, 260) && text(row.destination, 260)
          && ['server', 'namespace'].every(key => row[key] === undefined || text(row[key], 160))))), `services[${i}]`)
    serviceIds.add(service.id)
    if (service.environments !== undefined) require(Array.isArray(service.environments) && new Set(service.environments).size === service.environments.length && service.environments.every(env=>environmentIds.has(env)), `services[${i}].environments`)
  }
  const edges = new Set()
  for (const [i, service] of input.services.entries()) {
    require(service.statusSource === undefined || (serviceIds.has(service.statusSource) && service.statusSource !== service.id), `services[${i}].statusSource`)
  }
  for (const [i, link] of input.links.entries()) {
    require(Array.isArray(link) && link.length === 3 && serviceIds.has(link[0]) && serviceIds.has(link[1])
      && link[0] !== link[1] && types.includes(link[2]) && !edges.has(link.join(':')), `links[${i}]`)
    edges.add(link.join(':'))
  }
  if (input.projects !== undefined) {
    require(Array.isArray(input.projects) && input.projects.length <= 150, 'projects')
    const seen = new Set()
    for (const [i, project] of input.projects.entries()) {
      const field = `projects[${i}]`
      require(project && serviceIds.has(project.id) && !seen.has(project.id) && project.lanes && typeof project.lanes === 'object' && !Array.isArray(project.lanes), field)
      require(Object.entries(project.lanes).every(([lane, members]) => projectLanes.includes(lane) && Array.isArray(members) && members.every(id => serviceIds.has(id))), field)
      const members = Object.values(project.lanes).flat()
      require(members.includes(project.id) && new Set(members).size === members.length, field)
      seen.add(project.id)
    }
  }
  if (input.projectCatalog !== undefined) {
    require(Array.isArray(input.projectCatalog) && input.projectCatalog.length <= 150, 'projectCatalog')
    const seen = new Map()
    const repoUrl = /^(?:git@[A-Za-z0-9.-]+:|https:\/\/[A-Za-z0-9.-]+\/)[A-Za-z0-9_./-]+$/
    for (const [i, project] of input.projectCatalog.entries()) {
      const field = `projectCatalog[${i}]`
      require(project && id(project.id) && !seen.has(project.id) && text(project.name, 100)
        && ['deployed','notDeployed','unverified'].includes(project.status)
        && project.remotes && typeof project.remotes === 'object' && !Array.isArray(project.remotes), field)
      const remotes = Object.entries(project.remotes)
      require(remotes.length <= 20 && remotes.every(([name,url]) => text(name, 60) && text(url, 240) && repoUrl.test(url)), field)
      require((project.kind === undefined || (project.kind === 'group' && remotes.length === 0))
        && (project.parent === undefined || id(project.parent))
        && ['description','purpose'].every(key => project[key] === undefined || text(project[key], 500))
        && (project.placements === undefined || (Array.isArray(project.placements) && project.placements.length <= 24 && project.placements.every(value => text(value, 500))))
        && (project.aliases === undefined || (Array.isArray(project.aliases) && project.aliases.length <= 20 && project.aliases.every(alias => text(alias, 100)))), field)
      seen.set(project.id, project.parent)
    }
    for (const project of input.projectCatalog) {
      const visited = new Set()
      for (let cursor = project.id; cursor !== undefined; cursor = seen.get(cursor)) {
        require(seen.has(cursor) && !visited.has(cursor), `projectCatalog parent chain for ${project.id}`)
        visited.add(cursor)
      }
    }
  }
  if (input.routes !== undefined) {
    require(Array.isArray(input.routes) && input.routes.length <= 120, 'routes')
    const scopes = new Map((input.projects || []).map(p => [p.id, new Set(Object.values(p.lanes).flat())]))
    const seen = new Set()
    for (const [i, route] of input.routes.entries()) {
      const field = `routes[${i}]`
      const scope = scopes.get(route?.project)
      require(route && id(route.id) && !seen.has(route.id) && (scope || (!scopes.size && route.project === undefined))
        && ['general', 'storage'].includes(route.category) && localized(route.title, 100)
        && (route.scenario === undefined || ['current','planned','recovery'].includes(route.scenario))
        && Array.isArray(route.steps) && route.steps.length > 0 && route.steps.length <= 20, field)
      seen.add(route.id)
      for (const step of route.steps) {
        require(step && Array.isArray(step.edge) && step.edge.length === 3 && step.edge.every(item => typeof item === 'string')
          && edges.has(step.edge.join(':')) && (!scope || step.edge.slice(0, 2).every(node => scope.has(node)))
          && (step.reverse === undefined || (step.reverse === true && route.scenario === 'recovery'))
          && localized(step.text, 500) && (step.label === undefined || text(step.label, 80)), field)
      }
    }
  }
  return input
}
