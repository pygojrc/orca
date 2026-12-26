// Scripted protocol fixture. No proxying, model SDK, shell or filesystem access.
import { createServer } from 'node:http'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'

export const fakeKey = 'orca-invalid-loopback-only'
export const model = 'orca-loopback-fixture'
const args = JSON.stringify({ path: 'proof.txt' })
function chat(body, step, id) {
  const base = { id, model, created: 1, object: 'chat.completion' }
  const message = step.read
    ? {
        role: 'assistant',
        content: null,
        tool_calls: [{ id, type: 'function', function: { name: 'read', arguments: args } }]
      }
    : { role: 'assistant', content: step.text }
  const finish_reason = step.read ? 'tool_calls' : 'stop'
  if (!body.stream) {
    return { ...base, choices: [{ index: 0, message, finish_reason }] }
  }
  const chunk = (delta, finish = null) => ({
    ...base,
    object: 'chat.completion.chunk',
    choices: [{ index: 0, delta, finish_reason: finish }]
  })
  const deltas = step.read
    ? [
        {
          tool_calls: [
            {
              index: 0,
              id,
              type: 'function',
              function: { name: 'read', arguments: args.slice(0, 8) }
            }
          ]
        },
        { tool_calls: [{ index: 0, function: { arguments: args.slice(8) } }] }
      ]
    : [{ content: step.text.slice(0, 3) }, { content: step.text.slice(3) }]
  return [
    chunk({ role: 'assistant' }),
    ...deltas.map((delta) => chunk(delta)),
    chunk({}, finish_reason),
    '[DONE]'
  ]
}
function responses(body, step, id) {
  const base = {
    id: `resp_${id}`,
    object: 'response',
    created_at: 1,
    model,
    status: 'in_progress',
    output: []
  }
  const part = { type: 'output_text', text: step.text, annotations: [] }
  const item = step.read
    ? {
        id: `fc_${id}`,
        type: 'function_call',
        call_id: id,
        name: 'read',
        arguments: args,
        status: 'completed'
      }
    : { id: `msg_${id}`, type: 'message', role: 'assistant', content: [part], status: 'completed' }
  const complete = {
    ...base,
    status: 'completed',
    output: [item],
    usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 }
  }
  if (!body.stream) {
    return complete
  }
  const events = []
  const emit = (type, data) => events.push({ type, sequence_number: events.length, ...data })
  emit('response.created', { response: base })
  emit('response.in_progress', { response: base })
  emit('response.output_item.added', {
    output_index: 0,
    item: { ...item, status: 'in_progress', ...(step.read ? { arguments: '' } : { content: [] }) }
  })
  const loc = { item_id: item.id, output_index: 0 }
  if (step.read) {
    emit('response.function_call_arguments.delta', { ...loc, delta: args })
    emit('response.function_call_arguments.done', { ...loc, arguments: args, name: 'read' })
  } else {
    const position = { ...loc, content_index: 0 }
    emit('response.content_part.added', { ...position, part: { ...part, text: '' } })
    emit('response.output_text.delta', { ...position, delta: step.text })
    emit('response.output_text.done', { ...position, text: step.text })
    emit('response.content_part.done', { ...position, part })
  }
  emit('response.output_item.done', { output_index: 0, item })
  emit('response.completed', { response: complete })
  return events
}

export async function loopbackModel() {
  const steps = [],
    calls = [],
    requests = []
  const server = createServer(async (req, res) => {
    requests.push(`${req.method} ${req.url}`)
    const json = (status, value) => {
      res.writeHead(status, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(value))
    }
    const fail = (status) =>
      json(status, {
        error: { message: `fixture error ${status}`, type: 'fixture_error', code: `mock_${status}` }
      })
    try {
      if (req.headers.authorization !== `Bearer ${fakeKey}`) {
        return fail(401)
      }
      if (req.method === 'GET' && req.url === '/v1/models') {
        return json(200, {
          object: 'list',
          data: [{ id: model, object: 'model', created: 1, owned_by: 'fixture' }]
        })
      }
      const isResponses = req.url === '/v1/responses'
      if (req.method !== 'POST' || (!isResponses && req.url !== '/v1/chat/completions')) {
        return fail(404)
      }
      const chunks = []
      let size = 0
      for await (const bytes of req) {
        size += bytes.length
        if (size > 1048576) {
          return fail(413)
        }
        chunks.push(bytes)
      }
      const body = JSON.parse(Buffer.concat(chunks).toString())
      if (body.model !== model) {
        return fail(400)
      }
      const step = steps.shift()
      if (!step) {
        return fail(409)
      }
      const id = `call_${randomUUID().replaceAll('-', '')}`
      const call = { id, body, path: req.url }
      calls.push(call)
      if (step.status) {
        return fail(step.status)
      }
      if (step.stall) {
        const timer = setTimeout(() => fail(504), 15000)
        res.once('close', () => {
          clearTimeout(timer)
          call.aborted = !res.writableEnded
        })
        return
      }
      const answer = (isResponses ? responses : chat)(body, step, id)
      if (!body.stream) {
        return json(200, answer)
      }
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' })
      for (const event of answer) {
        if (isResponses) {
          res.write(`event: ${event.type}\n`)
        }
        res.write(`data: ${event === '[DONE]' ? event : JSON.stringify(event)}\n\n`)
      }
      res.end()
    } catch {
      if (!res.headersSent) {
        fail(400)
      } else {
        res.destroy()
      }
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const port = server.address().port
  return {
    baseUrl: `http://127.0.0.1:${port}/v1`,
    port,
    calls,
    requests,
    steps,
    async close() {
      const done = once(server, 'close')
      server.close()
      server.closeAllConnections()
      await done
    }
  }
}
