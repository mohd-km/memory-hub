import { createContextHub } from '../src/context-hub.js'
import { setTimeout as delay } from 'node:timers/promises'

export function demoState(now = Date.now()) {
  const minute = 60_000
  const day = 24 * 60 * minute
  return {
    tasks: [
      { id: 'notes', title: 'Summarise the workshop notes', status: 'open', category: 'research', subTag: 'notes', createdAt: now - 18 * minute },
      { id: 'checklist', title: 'Draft a checklist for the studio move', status: 'running', category: 'operations', subTag: 'logistics', createdAt: now - 35 * minute, jobId: 'running' },
      { id: 'formats', title: 'Compare formats for the reading group', status: 'queued', category: 'research', subTag: 'reading', createdAt: now - 45 * minute, jobId: 'queued' },
      { id: 'brief', title: 'Extract headings from the sample brief', status: 'failed', category: 'build', subTag: 'docs', createdAt: now - 60 * minute, jobId: 'failed' },
      { id: 'archive', title: 'Rename the photo archive folders by year', status: 'failed', category: 'operations', subTag: 'files', createdAt: now - 90 * minute, jobId: 'interrupted' },
      { id: 'outline', title: 'Outline the next newsletter', status: 'ready', category: 'network', subTag: 'writing', createdAt: now - 120 * minute, jobId: 'completed' },
    ],
    approvals: [
      { id: 'demo-code', type: 'code', blocker: 'auth_gate', category: 'operations', subTag: 'access', title: 'Enter the sample access code', detail: 'Use 042715 to try the code field.', createdAt: now, expiresAt: now + 7 * day },
      { id: 'demo-approve', type: 'approve', blocker: 'high_stakes_choice', category: 'operations', subTag: 'agenda', title: 'Review the workshop agenda', detail: 'Approve the draft or send it back.', createdAt: now, expiresAt: now + 7 * day },
      { id: 'demo-action', type: 'action', blocker: 'outward_comms', category: 'network', subTag: 'writing', title: 'Read the newsletter outline', detail: 'Open the draft and mark it done when you finish.', target: '/#completed', createdAt: now, expiresAt: now + 7 * day },
      { id: 'demo-choice', type: 'choice', blocker: 'high_stakes_choice', category: 'research', subTag: 'notes', title: 'Choose a recap format', detail: 'Pick the shape of the workshop recap.', options: ['Short memo', 'Checklist', 'One-page brief'], createdAt: now, expiresAt: now + 7 * day },
      { id: 'demo-input', type: 'input', blocker: 'spend', category: 'operations', subTag: 'logistics', title: 'Confirm moving supply budget', detail: 'What should go in the first box and what is the budget cap?', createdAt: now, expiresAt: now + 7 * day },
    ],
    jobs: [
      { id: 'running', taskId: 'checklist', category: 'operations', subTag: 'logistics', title: 'Draft a checklist for the studio move', prompt: 'Draft a checklist for the studio move', lane: 'fast', status: 'running', createdAt: now - 12 * minute, updatedAt: now },
      { id: 'queued', availableAt: now + 46_000, taskId: 'formats', category: 'research', subTag: 'reading', title: 'Compare formats for the reading group', prompt: 'Compare formats for the reading group', lane: 'think', status: 'queued', createdAt: now - 8 * minute, updatedAt: now },
      { id: 'failed', taskId: 'brief', category: 'build', subTag: 'docs', title: 'Extract headings from the sample brief', prompt: 'Extract headings from the sample brief', lane: 'fast', status: 'failed', error: 'The simulated model timed out.', createdAt: now - 60 * minute, updatedAt: now - 60 * minute },
      { id: 'interrupted', taskId: 'archive', category: 'operations', subTag: 'files', mode: 'send', title: 'Rename the photo archive folders by year', prompt: 'Execute this task end to end:\n\nRename the photo archive folders by year\n\nVerify the result and report what was completed or what blocked it.', lane: 'fast', status: 'failed', interrupted: true, error: 'The server restarted while this job was running. It may have partly finished, so diagnose it before retrying.', createdAt: now - 90 * minute, updatedAt: now - 70 * minute },
      { id: 'completed', taskId: 'outline', category: 'network', subTag: 'writing', title: 'Outline the next newsletter', prompt: 'Outline the next newsletter', lane: 'fast', status: 'completed', answer: '## Newsletter outline\n\n1. Open with one useful observation from the workshop.\n2. Share a short example readers can try.\n3. Close with the date of the next session.', createdAt: now - 120 * minute, updatedAt: now - 120 * minute },
    ],
    batches: [],
  }
}

export async function demoAnswer({ id, title, lane, messages, thread, diagnosis }) {
  await delay(id === 'running' ? 45_000 : lane === 'think' ? 1600 : 800, undefined, { ref: false })
  if (diagnosis) {
    return 'VERDICT: partial\nTwelve of the twenty folders already use the new year names. The other eight still have their old names.'
  }
  const files = [...(messages.at(-1).content.matchAll(/^--- (.+) ---$/gm))].map((match) => match[1])
  if (thread && files.length) {
    return 'I read ' + files.join(', ') + '. The main points are clear. Tell me what you want from it next: a summary, a checklist or a reply draft.'
  }
  if (thread) {
    return ['Write down what a finished result should contain. Start with the smallest version you can review.', 'Check it against your request before adding more detail.'].join('\n\n')
  }
  const prompt = messages.at(-1).content
  if (/studio move/i.test(prompt)) return '## Studio move checklist\n\n- Label each box by room.\n- Keep cables and adapters in a separate bag.\n- Photograph the setup before taking it apart.\n- Pack the tools you will need first in one box.'
  if (/reading group/i.test(prompt)) return '### Two formats to try\n\n- **Roundtable:** Each person brings one passage. This works well with a small group.\n- **Pair discussion:** Start in pairs and share one finding with the room. This scales better.\n\nStart with a roundtable for the first meeting.'
  return ['## A starting point', 'You asked about **' + title.slice(0, 120).replace(/[\\*`_]/g, '') + '**.', '1. Write down what a finished result should contain.\n2. Draft the smallest useful version.\n3. Review it against the original request.', '_Simulated reply from Demo Mode._'].join('\n\n')
}

export function demoContext() {
  const hub = createContextHub()
  const { contextId } = hub.recordTurn({
    channel: 'telegram', role: 'user', title: 'Studio move checklist',
    text: 'Draft a studio move checklist for the volunteers.',
  })
  hub.recordTurn({
    contextId, channel: 'voice', role: 'user', title: 'Packing checklist',
    text: 'Add a section for cables and tools that we will need on the first day.',
  })
  hub.recordTurn({
    contextId, channel: 'web-app', role: 'assistant',
    text: 'Drafted the packing section. The remaining step is to assign owners.',
  })
  return hub
}

export function demoWorkspace() {
  const now = Date.parse('2027-01-01T09:00:00Z')
  return {
    projects: [
      { id: 'seed-library', kind: 'project', title: 'Community seed library', summary: 'A small shelf where neighbours share seeds.', stage: 'build', pillars: ['memory', 'research', 'build', 'network', 'operations'], autonomy: 'manual', createdAt: now },
      { id: 'repair-workshop', kind: 'project', title: 'Repair workshop', summary: 'A Saturday session on clothing repairs.', stage: 'plan', pillars: ['memory', 'operations'], autonomy: 'auto', createdAt: now },
    ],
    notes: [
      { id: 'note-soil', kind: 'note', noteKind: 'research', title: 'Soil moisture basics', body: 'Seeds store best below 8 percent moisture.', createdAt: now },
      { id: 'note-garden-book', kind: 'note', noteKind: 'books', title: 'The Seed Garden', body: 'Chapter 3 covers drying and storage.', createdAt: now },
    ],
    tasks: [
      { id: 'task-labels', kind: 'task', title: 'Print shelf labels', scope: 'project:seed-library', done: false, createdAt: now },
      { id: 'task-read', kind: 'task', title: 'Finish chapter 3', scope: 'notes:books', done: false, createdAt: now },
    ],
    dashboards: {},
  }
}
