export const cardW = 170
export const cardH = 62
export const types = ['traffic', 'data', 'telemetry', 'membership']
export const maxFileSize = 512 * 1024

const colors = ['edge', 'app', 'data', 'ops']
const text = (value, limit) => typeof value === 'string' && value.trim().length > 0 && value.length <= limit
const localized = (value, limit) => Array.isArray(value) && value.length === 3 && value.every(item => text(item, limit))
const id = value => typeof value === 'string' && /^[a-z0-9][a-z0-9_-]{0,47}$/.test(value)
const size = (value, min, max) => Number.isInteger(value) && value >= min && value <= max
const fits = (item, width, height, outer) => size(item.x, 0, outer.width - width) && size(item.y, 0, outer.height - height)

export function validateTopology(input) {
  const require = (condition, field) => { if (!condition) throw new Error(field) }
  require(input?.version === 1, 'version')
  require(size(input.width, 240, 12000) && size(input.height, 180, 12000), 'width / height')
  require(Array.isArray(input.groups) && input.groups.length > 0 && input.groups.length <= 30, 'groups')
  require(Array.isArray(input.services) && input.services.length > 0 && input.services.length <= 300, 'services')
  require(Array.isArray(input.links) && input.links.length <= 1200, 'links')
  const groupIds = new Set()
  for (const [i, group] of input.groups.entries()) {
    require(group && id(group.id) && !groupIds.has(group.id) && text(group.icon, 8) && localized(group.label, 60)
      && colors.includes(group.color) && size(group.width, 100, input.width) && size(group.height, 70, input.height)
      && fits(group, group.width, group.height, input), `groups[${i}]`)
    groupIds.add(group.id)
  }
  const serviceIds = new Set()
  for (const [i, service] of input.services.entries()) {
    require(service && id(service.id) && !serviceIds.has(service.id) && groupIds.has(service.group)
      && text(service.name, 100) && text(service.role, 140) && fits(service, cardW, cardH, input)
      && ['ok', 'warn', 'unknown'].includes(service.status) && (service.description === undefined || localized(service.description, 1000))
      && (service.secretLocations === undefined || (Array.isArray(service.secretLocations) && service.secretLocations.length <= 12
        && service.secretLocations.every(value => text(value, 260))))
      && (service.secretDeployments === undefined || (Array.isArray(service.secretDeployments) && service.secretDeployments.length <= 24
        && service.secretDeployments.every(row => row && text(row.source, 260) && text(row.destination, 260)
          && ['server', 'namespace'].every(key => row[key] === undefined || text(row[key], 160))))), `services[${i}]`)
    serviceIds.add(service.id)
  }
  const edges = new Set()
  for (const [i, link] of input.links.entries()) {
    require(Array.isArray(link) && link.length === 3 && serviceIds.has(link[0]) && serviceIds.has(link[1])
      && link[0] !== link[1] && types.includes(link[2]) && !edges.has(link.join(':')), `links[${i}]`)
    edges.add(link.join(':'))
  }
  return input
}
