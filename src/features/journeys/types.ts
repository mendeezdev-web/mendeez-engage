import {
  Clock, GitBranch, Hourglass, LogOut, Send, Shuffle, UserCog, Webhook, Zap,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'

export type BlockType =
  | 'trigger' | 'send' | 'wait' | 'wait-event' | 'condition'
  | 'ab-split' | 'update-profile' | 'webhook' | 'exit'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Cfg = Record<string, any>

export interface FlowNode { id: string; type: BlockType; config: Cfg }
export interface FlowEdge { id: string; source: string; target: string; handle: string }
export interface FlowGraph { nodes: FlowNode[]; edges: FlowEdge[] }

export interface BlockMeta {
  type: BlockType
  label: string
  description: string
  icon: LucideIcon
}

export const BLOCKS: BlockMeta[] = [
  { type: 'trigger', label: 'Trigger', description: 'Starts the journey: event, segment, date or API call', icon: Zap },
  { type: 'send', label: 'Send', description: 'Sends a message on a chosen channel', icon: Send },
  { type: 'wait', label: 'Wait', description: 'Waits a fixed time, or until a time of day', icon: Clock },
  { type: 'wait-event', label: 'Wait for event', description: 'Waits until the customer does something, with a time limit', icon: Hourglass },
  { type: 'condition', label: 'Condition', description: 'Splits the path by a rule (Yes / No)', icon: GitBranch },
  { type: 'ab-split', label: 'A/B split', description: 'Sends a share of customers down each path', icon: Shuffle },
  { type: 'update-profile', label: 'Update profile', description: 'Sets a field or tag on the customer', icon: UserCog },
  { type: 'webhook', label: 'Webhook', description: 'Calls another system, such as the OMS', icon: Webhook },
  { type: 'exit', label: 'Exit', description: 'Ends the journey', icon: LogOut },
]
export const blockMeta = (t: BlockType) => BLOCKS.find((b) => b.type === t)!

export const EVENT_OPTIONS = [
  'Added to Cart', 'Checkout Started', 'Complete Order', 'COD Order Placed', 'Order Approved (OMS)', 'Order Dispatched (OMS)',
  'Courier Status Updated', 'Delivery Attempt Failed', 'Order Delivered', 'Return Received', 'Product Viewed', 'Signed Up',
  'Back in Stock', 'Product Price Dropped', 'Message Replied', 'Link Clicked', 'Order Stage Changed',
]

export const CHANNELS = [
  { value: 'whatsapp', label: 'WhatsApp' },
  { value: 'sms', label: 'SMS' },
  { value: 'email', label: 'Email' },
  { value: 'push', label: 'Web Push' },
] as const

export const TIME_UNITS = [
  { value: 'minutes', label: 'minutes' },
  { value: 'hours', label: 'hours' },
  { value: 'days', label: 'days' },
]

export const TIMEZONES = [
  { value: 'Asia/Karachi', label: 'Asia/Karachi (PKT, UTC+5)' },
  { value: 'Asia/Dubai', label: 'Asia/Dubai (GST, UTC+4)' },
  { value: 'Europe/London', label: 'Europe/London (GMT)' },
  { value: 'UTC', label: 'UTC' },
]

export type EntryType = 'event' | 'one-time' | 'periodic'
export const ENTRY_LABEL: Record<EntryType, string> = {
  event: 'Event Triggered', 'one-time': 'One Time', periodic: 'Periodic',
}

export interface RuleRow { id: string; kind: 'did' | 'didnt' | 'attr'; subject: string; op: string; value: string; window: string }
export interface RuleGroup { id: string; join: 'AND' | 'OR'; rows: RuleRow[] }

export interface JourneySettings {
  entryType: EntryType
  event: string
  oneTimeDate: string // yyyy-MM-dd
  oneTimeTime: string // HH:mm
  periodicFreq: 'daily' | 'weekly' | 'monthly'
  periodicDay: string // weekday name or day-of-month
  periodicTime: string
  allowWhileInOther: boolean
  allowReentry: boolean
  reentryAmount: number
  reentryUnit: string
  segmentMode: 'saved' | 'rules' | 'everyone'
  segmentId: string
  ruleGroups: RuleGroup[]
  goalEvent: string
  goalWindowAmount: number
  goalWindowUnit: string
  exitEvents: string[]
  exitOnGoal: boolean
  startDate: string
  endDate: string
  timezone: string
  quietHoursOn: boolean
  quietStart: string
  quietEnd: string
}

const pad2 = (n: number) => String(n).padStart(2, '0')
const isoOf = (d: Date) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`

/** Defaults for a new journey. Call from an event handler or state initialiser (it reads the clock). */
export const defaultSettings = (entryType: EntryType = 'event'): JourneySettings => {
  const now = new Date()
  return {
    entryType,
    event: 'Added to Cart',
    oneTimeDate: isoOf(new Date(now.getTime() + 3 * 86_400_000)),
    oneTimeTime: '12:00',
    periodicFreq: 'daily',
    periodicDay: 'Monday',
    periodicTime: '12:00',
    allowWhileInOther: true,
    allowReentry: false,
    reentryAmount: 30,
    reentryUnit: 'days',
    segmentMode: 'everyone',
    segmentId: '',
    ruleGroups: [],
    goalEvent: 'Complete Order',
    goalWindowAmount: 1,
    goalWindowUnit: 'days',
    exitEvents: ['Complete Order'],
    exitOnGoal: true,
    startDate: isoOf(now),
    endDate: '',
    timezone: 'Asia/Karachi',
    quietHoursOn: true,
    quietStart: '22:00',
    quietEnd: '09:00',
  }
}

export type JourneyStatus = 'draft' | 'active' | 'paused' | 'archived'

/** One row of the journeys list (GET /api/admin/journeys). */
export interface JourneySummary {
  id: string
  name: string
  type: EntryType
  status: JourneyStatus
  unpublishedChanges: boolean
  trigger: string
  nextRun?: string // "yyyy-MM-dd HH:mm" in the journey's time zone
  start: string
  end?: string
  createdBy: string
  entered: number
  converted: number
  revenue: number
  ctr: number
  cvr: number
  templateId?: string
  aiPrompt?: string
}

/** One journey with its graph (GET /api/admin/journeys/:id). `draftFlow` exists while a live journey has unpublished edits. */
export interface JourneyRecord extends JourneySummary {
  settings: JourneySettings
  flow: FlowGraph
  draftFlow?: FlowGraph
  wizardStep: number // 0 = type chosen, 1..6 = last completed step
}

export interface Issue { nodeId?: string; severity: 'error' | 'warning'; message: string }

export interface NodeCounts {
  reached: number; waiting: number; moved: number
  sent: number; delivered: number; clicked: number; converted: number; dropped: number
}

/** GET /api/admin/journeys/:id/report. Zeros while nobody has entered. */
export interface JourneyReport {
  journeyId: string
  status: JourneyStatus
  totals: {
    entered: number; active: number; completed: number; exited: number; failed: number; converted: number
    sent: number; delivered: number; clicked: number; revenue: number; cost: number; ctr: number | null; cvr: number | null
  }
  daily: { day: string; entered: number; exited: number; converted: number; rate: number }[]
  nodes: Record<string, NodeCounts>
  exitReasons: { reason: string; count: number }[]
}

/** GET /api/admin/journeys/options: pickers read from the segments, templates and event tables. */
export interface JourneyOptions {
  segments: { id: string; name: string; description: string | null; size: number; reach: Record<string, number> }[]
  templates: LibraryTemplate[]
  events: string[]
  customers: number
}
export interface LibraryTemplate { id: string; name: string; channel: string; subject: string | null; preview: string; status: string | null }
