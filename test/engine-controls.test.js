import test from 'node:test'
import assert from 'node:assert/strict'
import { engineRoutes } from '../server/engine-controls.js'
import { createProviderPolicy } from '../server/provider-policy.js'
import { bindDrag, validateCost } from '../frontend/src/engine-modal.js'

test('both lock spellings block policy and usage edits without exposing private fields', () => {
  for (const key of ['owner_locked', 'ownerLocked']) {
    const row = { id: 'test', [key]: true, privateField: 'sample' }
    const policy = createProviderPolicy({ providers: [row] })
    const routes = engineRoutes(policy, { agents: [row] })
    const items = routes[0][2]()
    assert.equal(items.length, 2)
    assert.equal(policy.select().selected, null)
    assert.throws(() => policy.setState('test', 'active'), /read-only/)
    assert.throws(() => policy.upsert({ id: 'test' }), /read-only/)
    for (const item of items) {
      assert.equal(item.ownerLocked, true)
      assert.ok(!('privateField' in item))
      assert.throws(() => routes[2][2](null, item), /read-only/)
    }
  }
})
test('client and server reject invalid costs before provider state changes', () => {
  const policy = createProviderPolicy({providers: [{id:'test'}]})
  const patch = engineRoutes(policy)[2][2]
  for (const [monthly, share] of [[NaN, 0],[-1, 100],[10, -1],[10, 101]]) {
    assert.throws(() => validateCost(monthly, share))
    assert.throws(() => patch(null, { group:'Inference', id:'test', state:'off', monthly, share }))
  }
  assert.equal(policy.list()[0].state, 'active')
  validateCost(0, 100)
})
test('click keeps its target and horizontal drag captures only beyond threshold', () => {
  let captured, selected, stopped = 0
  const track = { children:[1,2,3], setPointerCapture:id=>{ captured=id }, getBoundingClientRect:()=>({left:0,width:90}) }
  bindDrag(track, i=>{ selected=i })
  const event = { pointerId:3, isPrimary:true, button:0, clientX:5, stopPropagation:()=>stopped++ }
  track.onpointerdown(event)
  track.onpointermove({...event,clientX:7})
  assert.equal(captured, undefined)
  track.onpointermove({...event,clientX:85})
  assert.equal(captured, 3)
  assert.equal(selected, 2)
  assert.equal(stopped, 3)
})
test('invalid tier never starts a node and bootstrap failure is visible', async () => {
  const node = {id:'sample',state:'off'}
  const routes = engineRoutes(createProviderPolicy(), { nodes:[node], tiers:async()=>['small'], start:async()=>{throw Error('offline')} })
  const start = routes.at(-1)[2]
  await assert.rejects(start(null,{id:node.id,tier:'other'}),/tier/)
  assert.equal(node.state,'off')
  await assert.rejects(start(null,{id:node.id,tier:'small'}),/offline/)
  assert.equal(node.state,'failed')
})
