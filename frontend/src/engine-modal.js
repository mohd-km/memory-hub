let dispose
function element(tag, text = '') {
  const node = document.createElement(tag)
  node.textContent = text
  return node
}
function button(label, click) {
  const node = element('button', label)
  node.className = 'button secondary'
  node.onclick = click
  return node
}
export function validateCost(monthly, share) {
  if (!Number.isFinite(monthly) || monthly < 0) throw Error('Enter a valid non-negative monthly cost.')
  if (!Number.isFinite(share) || share < 0 || share > 100) throw Error('Share must be between 0 and 100 percent.')
}
export function bindDrag(track, choose) {
  let down
  track.onpointerdown = event => {
    event.stopPropagation()
    if (event.isPrimary && event.button === 0) down = { id: event.pointerId, x: event.clientX }
  }
  track.onpointermove = event => {
    if (event.pointerId !== down?.id) return
    event.stopPropagation()
    if (!down.drag && Math.abs(event.clientX - down.x) < 6) return
    if (!down.drag) track.setPointerCapture(event.pointerId)
    down.drag = true
    const box = track.getBoundingClientRect()
    const n = track.children.length
    choose(Math.max(0, Math.min(n - 1, Math.floor(n * (event.clientX - box.left) / box.width))))
  }
  track.onpointerup = track.onpointercancel = event => {
    event.stopPropagation()
    if (event.pointerId === down?.id) down = null
  }
}
function panel(title) {
  const dialog = element('dialog')
  dialog.className = 'engine-panel'
  dialog.setAttribute('aria-label', title)
  const alert = element('p')
  alert.setAttribute('role', 'alert')
  dialog.append(button('Close', () => dialog.close()), element('h2', title), alert)
  document.body.append(dialog)
  dialog.showModal()
  return { dialog, alert }
}
export function openEngine() {
  dispose?.()
  const controller = new AbortController()
  const { signal } = controller
  const root = panel('Engine')
  const list = element('div')
  let child, timer
  function close() {
    controller.abort()
    clearTimeout(timer)
    child?.dialog.remove()
    root.dialog.remove()
  }
  dispose = close
  root.dialog.onclose = close
  async function request(path, body, method = 'POST', timeout = 15000) {
    let response
    try {
      response = await fetch('/api/memory/' + path, { method, signal: AbortSignal.any([signal, AbortSignal.timeout(timeout)]),
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    } catch (error) {
      throw Error(error.name === 'TimeoutError' ? 'Request timed out.' : 'Cannot reach the local server.')
    }
    const result = await response.json().catch(() => ({}))
    if (!response.ok) throw Object.assign(Error(result.error || 'Server error ' + response.status), { status: response.status })
    return result
  }
  async function poll(row) {
    try {
      const result = await request('accounts/signin/poll', { id: row.id })
      if (result.done) return load()
    } catch (error) {
      if (error.status === 404 || signal.aborted) return
      root.alert.textContent = error.message
    }
    if (!signal.aborted) timer = setTimeout(() => poll(row), 3000)
  }
  function edit(row) {
    const view = child = panel(row.label)
    view.dialog.onclose = () => view.dialog.remove()
    let state = row.state
    const choices = { Inference: ['active', 'reserve', 'off'], Agents: ['active', 'reserve', 'locked'],
      Nodes: ['online', 'draining'].includes(state) ? ['online', 'draining'] : [state] }[row.group]
    const track = element('div')
    track.className = 'states'
    function choose(i) {
      state = choices[i]
      Array.from(track.children).forEach((node, j) => node.setAttribute('aria-pressed', String(i === j)))
    }
    choices.forEach((value, i) => track.append(button(value, () => choose(i))))
    choose(choices.indexOf(state))
    bindDrag(track, choose)
    view.dialog.append(track)
    function field(name, value) {
      const label = element('label', name)
      const input = element('input')
      input.type = 'number'
      input.step = 'any'
      input.value = value
      label.append(input)
      view.dialog.append(label)
      return input
    }
    const price = field('Monthly cost (USD)', row.cost.monthly)
    const portion = field('Share (%)', row.cost.share)
    const save = button('Save', async () => {
      try {
        const monthly = price.valueAsNumber, share = portion.valueAsNumber
        validateCost(monthly, share)
        save.disabled = true
        render(await request('usage', { group: row.group, id: row.id, state, monthly, share }, 'PATCH'))
        view.dialog.close()
      } catch (error) { view.alert.textContent = error.message }
      finally { save.disabled = false }
    })
    view.dialog.append(save)
  }
  async function spin(row) {
    const view = child = panel('Start ' + row.label)
    view.dialog.onclose = () => view.dialog.remove()
    const select = element('select')
    select.setAttribute('aria-label', 'Server tier')
    const confirm = button('Confirm Spin-Up', async () => {
      confirm.disabled = true
      try {
        render(await request('nodes/start', { id: row.id, tier: select.value }))
        view.dialog.close()
      } catch (error) { view.alert.textContent = error.message }
    })
    confirm.disabled = true
    view.dialog.append(select, confirm)
    try {
      for (const tier of await request('nodes/tiers', { id: row.id })) select.add(new Option(tier, tier))
      confirm.disabled = !select.options.length
    } catch (error) { view.alert.textContent = error.message }
  }
  function render(rows) {
    if (signal.aborted) return
    list.replaceChildren()
    clearTimeout(timer)
    root.alert.textContent = ''
    for (const group of ['Inference', 'Nodes', 'Agents']) {
      const section = element('section')
      section.append(element('h3', group))
      const items = rows.filter(row => row.group === group)
      if (!items.length) section.append(element('p', 'None configured'))
      for (const row of items) {
        section.append(element('p', row.label + ' · ' + (row.ownerLocked ? 'Read-only locked account' : row.state)))
        if (row.ownerLocked) continue
        section.append(button('Edit ' + row.label, () => edit(row)))
        if (row.canStart) section.append(button('Start ' + row.label, () => spin(row)))
      }
      list.append(section)
    }
    const pending = rows.find(row => row.pendingSignIn)
    if (pending) timer = setTimeout(() => poll(pending), 3000)
  }
  async function load(refresh = false) {
    try {
      render(await (refresh ? request('usage/refresh', {}, 'POST', 45000) : request('usage', undefined, 'GET')))
    } catch (error) { root.alert.textContent = error.message }
  }
  root.dialog.append(button('Refresh', () => load(true)), list)
  load()
}
