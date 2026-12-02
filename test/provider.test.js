import assert from 'node:assert/strict'
import test from 'node:test'
import { createProvider, selectLane } from '../server/provider.js'

test('the router recognises short, long and comparative prompts', () => {
  assert.equal(selectLane('Make a list'), 'fast')
  assert.equal(selectLane('Compare the plans'), 'think')
  assert.equal(selectLane('word '.repeat(60)), 'think')
})

const examples = {
  'openai-compatible': ['/chat/completions', { choices: [{ message: { content: 'OpenAI reply' } }] }, 'authorization'],
  anthropic: ['/messages', { content: [{ type: 'text', text: 'Anthropic reply' }] }, 'x-api-key'],
  gemini: ['/models/think-model:generateContent', {
    candidates: [{ content: { parts: [{ thought: true, text: 'hidden' }, { text: 'Gemini reply' }] } }],
  }, 'x-goog-api-key'],
  ollama: ['/api/chat', { message: { content: 'Ollama reply' } }, 'authorization'],
}

for (const [name, [path, response, header]] of Object.entries(examples)) {
  test(name + ' adapter shapes the request and reads the text', async () => {
    const reply = createProvider({
      LLM_PROVIDER: name, LLM_MODEL: 'base-model', LLM_THINK_MODEL: 'think-model',
      LLM_BASE_URL: 'https://provider.invalid/custom/', LLM_API_KEY: 'test-key',
    }, async (url, options) => {
      const body = JSON.parse(options.body)
      assert.equal(url, 'https://provider.invalid/custom' + path)
      assert(options.headers[header].includes('test-key'))
      assert.equal(options.redirect, 'error')
      assert.equal(options.method, 'POST')
      if (name === 'gemini') assert.equal(body.contents[0].parts[0].text, 'Hello')
      else assert.equal(body.model, 'think-model')
      if (name === 'anthropic') assert.equal(body.messages[0].role, 'user')
      if (name === 'ollama') assert.equal(body.stream, false)
      return Response.json(response)
    })
    assert.match(await reply({ lane: 'think', messages: [{ role: 'user', content: 'Hello' }] }), / reply$/)
  })
}

test('misconfiguration and provider errors return useful local errors', async () => {
  const invalid = createProvider({ LLM_PROVIDER: 'ollama' }, async () => assert.fail('Called fetch'))
  await assert.rejects(invalid({ lane: 'fast', messages: [] }), /LLM_MODEL/)
  const rejected = createProvider({ LLM_PROVIDER: 'ollama', LLM_MODEL: 'local' }, async () => new Response('private response', { status: 401 }))
  await assert.rejects(rejected({ lane: 'fast', messages: [] }), { message: 'The model provider returned HTTP 401.' })
})
