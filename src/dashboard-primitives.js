// Eight typed dashboard primitives. A project ships a dashboard.json; the hub validates it
// and shows only the widgets that fit the project's current stage.

export const WIDGET_TYPES = Object.freeze([
  'kpi_strip', 'stage_ladder', 'deadline_bar', 'tracker_table',
  'metric_chart', 'decision_queue', 'signal_callout', 'quick_links',
])

const fail = (message) => Object.assign(new Error(message), { status: 400 })
const isText = (value) => typeof value === 'string' && value.trim().length > 0
const isNumber = (value) => typeof value === 'number' && Number.isFinite(value)
const isDate = (value) => isText(value) && !Number.isNaN(Date.parse(value))
const safeUrl = (value) => isText(value) && /^(https:\/\/|\/)/i.test(value)
const list = (value, label, min = 1) => {
  if (!Array.isArray(value) || value.length < min) throw fail(`${label} needs at least ${min} item${min === 1 ? '' : 's'}.`)
  return value
}

const validators = {
  kpi_strip(widget) {
    for (const item of list(widget.items, 'kpi_strip.items')) {
      if (!isText(item.label) || !(isNumber(item.value) || isText(item.value))) throw fail('Each KPI needs a label and a value.')
    }
  },
  stage_ladder(widget) {
    const stages = list(widget.stages, 'stage_ladder.stages', 2)
    if (!stages.every(isText)) throw fail('Stage names must be text.')
    if (widget.current !== undefined && !stages.includes(widget.current)) throw fail('stage_ladder.current must be one of its stages.')
  },
  deadline_bar(widget) {
    for (const item of list(widget.items, 'deadline_bar.items')) {
      if (!isText(item.label) || !isDate(item.due)) throw fail('Each deadline needs a label and an ISO date.')
    }
  },
  tracker_table(widget) {
    const columns = list(widget.columns, 'tracker_table.columns')
    if (!columns.every(isText)) throw fail('Table columns must be text.')
    for (const row of list(widget.rows, 'tracker_table.rows', 0)) {
      if (!row || typeof row !== 'object' || Array.isArray(row)) throw fail('Each table row must be an object keyed by column.')
    }
  },
  metric_chart(widget) {
    if (!['line', 'bar'].includes(widget.chart || 'line')) throw fail('metric_chart.chart must be line or bar.')
    for (const point of list(widget.points, 'metric_chart.points', 2)) {
      if (!isText(String(point.x ?? '')) || !isNumber(point.y)) throw fail('Chart points need an x label and a numeric y.')
    }
  },
  decision_queue(widget) {
    for (const item of list(widget.items, 'decision_queue.items', 0)) {
      if (!isText(item.question)) throw fail('Each decision needs a question.')
      if (item.options !== undefined && (!Array.isArray(item.options) || !item.options.every(isText))) throw fail('Decision options must be text.')
    }
  },
  signal_callout(widget) {
    if (!['info', 'good', 'warn', 'risk'].includes(widget.tone || 'info')) throw fail('signal_callout.tone must be info, good, warn or risk.')
    if (!isText(widget.message)) throw fail('signal_callout needs a message.')
  },
  quick_links(widget) {
    for (const link of list(widget.links, 'quick_links.links')) {
      if (!isText(link.label) || !safeUrl(link.url)) throw fail('Quick links need a label and an https:// or same-site URL.')
    }
  },
}

export function validateDashboard(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw fail('dashboard.json must be an object.')
  const widgets = list(input.widgets, 'widgets', 0)
  if (widgets.length > 24) throw fail('Keep a dashboard to 24 widgets or fewer.')
  const ids = new Set()
  const clean = widgets.map((widget, index) => {
    if (!widget || !WIDGET_TYPES.includes(widget.type)) throw fail(`Widget ${index + 1} has an unknown type. Use ${WIDGET_TYPES.join(', ')}.`)
    const id = isText(widget.id) ? widget.id.trim() : widget.type + '-' + (index + 1)
    if (ids.has(id)) throw fail(`Widget id ${id} is used twice.`)
    ids.add(id)
    if (widget.stages !== undefined && (!Array.isArray(widget.stages) || !widget.stages.every(isText))) throw fail(`Widget ${id} stages must be a list of stage names.`)
    validators[widget.type](widget)
    return { ...structuredClone(widget), id }
  })
  return { version: 1, ...(isText(input.title) ? { title: input.title.trim() } : {}), widgets: clean }
}

// Stage-adaptive: a widget with no stages list shows at every stage.
export function widgetsForStage(dashboard, stage) {
  const current = String(stage || '').trim().toLowerCase()
  return dashboard.widgets
    .filter((widget) => !widget.stages || widget.stages.some((name) => name.toLowerCase() === current))
    .map((widget) => widget.type === 'stage_ladder' && widget.current === undefined
      ? { ...widget, current: widget.stages.find((name) => name.toLowerCase() === current) }
      : widget)
}

export function sampleDashboard() {
  return validateDashboard({
    title: 'Community seed library',
    widgets: [
      { type: 'stage_ladder', stages: ['idea', 'plan', 'build', 'launch', 'run'] },
      { type: 'kpi_strip', items: [{ label: 'Seed packets', value: 120 }, { label: 'Members', value: 34 }] },
      { type: 'deadline_bar', stages: ['plan', 'build'], items: [{ label: 'Shelf ready', due: '2027-02-01' }] },
      { type: 'tracker_table', stages: ['build', 'launch'], columns: ['Item', 'Owner', 'Status'], rows: [{ Item: 'Labels', Owner: 'Sam', Status: 'Done' }] },
      { type: 'metric_chart', stages: ['launch', 'run'], chart: 'line', points: [{ x: 'Week 1', y: 8 }, { x: 'Week 2', y: 15 }] },
      { type: 'decision_queue', items: [{ question: 'Open on Sundays too?', options: ['Yes', 'Not yet'] }] },
      { type: 'signal_callout', tone: 'good', message: 'Returns are ahead of borrowing this month.' },
      { type: 'quick_links', links: [{ label: 'Seed guide', url: '/docs/seed-guide' }] },
    ],
  })
}
