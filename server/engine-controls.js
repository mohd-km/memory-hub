import { ApiError } from './engine.js'

export function engineRoutes(policy, { nodes = [], agents = [], tiers, start, poll, refresh } = {}) {
  const costs = new Map()
  const locked = row => !!(row.ownerLocked || row.owner_locked || row.subscription_policy === 'owner_locked')
  function records() {
    return { Inference: policy.list(), Nodes: nodes, Agents: agents }
  }
  function usage() {
    return Object.entries(records()).flatMap(([group, rows]) => rows.map(row => ({
      group, id: row.id, label: row.label || row.id, ownerLocked: locked(row),
      state: locked(row) ? 'locked' : row.state,
      cost: costs.get(group + ':' + row.id) ?? { monthly: 0, share: 100 },
      canStart: !!(tiers && start && group === 'Nodes' && row.state === 'off' && !locked(row)),
      pendingSignIn: !!(poll && row.pendingSignIn && !locked(row)),
    })))
  }
  function mutable(group, id) {
    const row = records()[group]?.find?.(item => item.id === id)
    if (!row) throw new ApiError(404, 'Unknown account or node.')
    if (locked(row)) throw new ApiError(403, 'This account is read-only.')
    return row
  }
  function update(_, { group, id, state, monthly, share }) {
    const row = mutable(group, id)
    if (!Number.isFinite(monthly) || monthly < 0 || !Number.isFinite(share) || share < 0 || share > 100)
      throw new ApiError(400, 'Check the monthly cost and share.')
    if (group === 'Inference') policy.setState(id, state)
    else {
      const allowed = group === 'Nodes' ? ['online', 'draining', 'off'] : ['active', 'reserve', 'locked']
      if (!allowed.includes(state)) throw new ApiError(400, 'Invalid state.')
      if (group === 'Nodes' && state !== row.state && (state === 'off' || row.state === 'off'))
        throw new ApiError(409, 'Power changes require a separate confirmation.')
      row.state = state
    }
    costs.set(group + ':' + id, { monthly, share })
    return usage()
  }
  return [
    ['GET', /^\/api\/memory\/usage$/, usage],
    ['POST', /^\/api\/memory\/usage\/refresh$/, async () => { await refresh?.(); return usage() }],
    ['PATCH', /^\/api\/memory\/usage$/, update],
    ...(poll ? [['POST', /^\/api\/memory\/accounts\/signin\/poll$/, (_, { id }) => poll(mutable('Agents', id).id)]] : []),
    ...(tiers && start ? [
      ['POST', /^\/api\/memory\/nodes\/tiers$/, (_, { id }) => tiers(mutable('Nodes', id).id)],
      ['POST', /^\/api\/memory\/nodes\/start$/, async (_, { id, tier }) => {
        const node = mutable('Nodes', id)
        if (!(await tiers(id)).includes(tier) || node.state !== 'off')
          throw new ApiError(409, 'Check the selected node and tier.')
        node.state = 'starting'
        try { await start(id, tier); node.state = 'online' }
        catch (error) { node.state = 'failed'; throw error }
        return usage()
      }],
    ] : []),
  ]
}
