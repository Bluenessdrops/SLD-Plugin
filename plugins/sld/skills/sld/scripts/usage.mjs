// Only return counters and allowlisted environment fields for the selected turn.
import { createReadStream, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { createInterface } from 'node:readline'
import { pathToFileURL } from 'node:url'

const missing = { status: '未单独统计' }
const fields = ['input_tokens', 'cached_input_tokens', 'output_tokens', 'total_tokens']
function label(value) {
  return typeof value === 'string' && /^[a-z0-9][a-z0-9._ +:-]{0,70}$/i.test(value) &&
    !/^(?:sk-|gh[pousr]_|github_pat_|bearer )/i.test(value) ? value : 'unknown'
}

export async function snapshot(lines, until = Infinity) {
  let last, start, base, end, invalid, turn
  let session = { client: 'unknown', clientVersion: 'unknown', cliVersion: 'unknown', provider: 'unknown' }
  let models = []
  for await (const line of lines) {
    // Skip messages, tool results and images before parsing.
    if (line.length > 262144 || !/"type"\s*:\s*"(?:event_msg|turn_context|session_meta)"/.test(line.slice(0, 192))) continue
    let record
    try { record = JSON.parse(line) } catch { continue }
    const time = Date.parse(record.timestamp)
    if (!Number.isFinite(time) || !(time <= until)) continue
    const event = record.payload
    if (record.type === 'session_meta') {
      session = { client: label(event?.originator), clientVersion: label(event?.client_version),
        cliVersion: label(event?.cli_version), provider: label(event?.model_provider) }
      continue
    }
    if (record.type === 'turn_context' && start !== undefined && turn && turn === event?.turn_id) {
      const model = label(event.model), effort = label(event.effort ?? event.reasoning_effort)
      if (models.at(-1)?.model !== model || models.at(-1)?.effort !== effort) models.push({ model, effort })
      continue
    }
    if (record.type !== 'event_msg') continue
    if (event?.type === 'task_started') {
      turn = event.turn_id
      models = []
      start = time
      base = last
      end = undefined
      invalid = false
    } else if (event?.type === 'task_complete' || event?.type === 'turn_aborted') {
      start = undefined
    } else if (event?.type === 'token_count') {
      const counters = event.info?.total_token_usage
      if (!counters || !fields.every(k => Number.isSafeInteger(counters[k]))) continue
      // A resumed thread can inherit nonzero counters. Only infer zero for a
      // fresh thread when the first sample matches a single model call.
      if (!last && start !== undefined && fields.every(k => counters[k] === event.info.last_token_usage?.[k])) {
        base = Object.fromEntries(fields.map(k => [k, 0]))
      }
      if (last && fields.some(k => counters[k] < last[k])) invalid = true
      last = counters
      end = time
    }
  }
  if (start === undefined) return missing
  const environment = { ...session, models: models.length ? models : [{ model: 'unknown', effort: 'unknown' }] }
  const sample = { start: new Date(start).toISOString(), environment }
  if (!base || invalid || !(end >= start)) return { ...missing, ...sample }
  const [input, cached, output, total] = fields.map(k => last[k] - base[k])
  if (!total || input < cached || input + output !== total) return { ...missing, ...sample }
  return { ...sample, through: new Date(end).toISOString(),
    seconds: Math.round((end - start) / 1000), total, cached, uncached: input - cached, output }
}

export async function currentThread(until) {
  const id = process.env.CODEX_THREAD_ID
  if (!/^[0-9a-f-]{36}$/i.test(id || '')) return missing
  const root = join(process.env.CODEX_HOME || join(homedir(), '.codex'), 'sessions')
  const files = readdirSync(root, { recursive: true }).filter(file => {
    const name = basename(file)
    return name.startsWith('rollout-') && name.endsWith('.jsonl') &&
      basename(file, '.jsonl').replace(/^rollout-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-/, '').split('_').includes(id)
  })
  const candidates = []
  for (const file of files) {
    const lines = createInterface({ input: createReadStream(join(root, file)), crlfDelay: Infinity })
    const row = await snapshot(lines, until)
    if (row.start) candidates.push(row)
  }
  return candidates.length === 1 ? candidates[0] : missing
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const until = process.argv[2] ? Date.parse(process.argv[2]) : Infinity
  console.log(JSON.stringify(await currentThread(until).catch(() => missing)))
}
