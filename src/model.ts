import { z } from 'zod'

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
  const [y, m, d] = value.split('-').map(Number)
  const check = new Date(y, m - 1, d)
  return check.getFullYear() === y && check.getMonth() === m - 1 && check.getDate() === d
}, '日付が正しくありません')
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/)
function isPrivateStorageUrl(value: string): boolean {
  try {
    const url = new URL(value)
    const base = new URL(import.meta.env.VITE_SUPABASE_URL)
    return url.origin === base.origin &&
      url.pathname.startsWith('/storage/v1/object/sign/dog-photos/') &&
      url.searchParams.has('token')
  } catch {
    return false
  }
}
const photo = z.string().refine(value => !value ||
  /^data:image\/(jpeg|png|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(value) ||
  /^storage:\/\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.(jpg|png|webp|gif)$/.test(value) ||
  isPrivateStorageUrl(value),
'画像の形式が正しくありません')
const id = z.string().min(1)

export const profileSchema = z.object({
  name: z.string().trim().min(1).max(50), breed: z.string().trim().max(100),
  birthday: date, sex: z.enum(['男の子', '女の子', '不明']), photo,
}).refine(value => value.birthday <= localDate(), '誕生日は今日以前の日付を選んでください')
export const weightSchema = z.object({
  id, date, weight: z.number().finite().positive().max(200), memo: z.string().max(500),
})
export const eventSchema = z.object({
  id, title: z.string().trim().min(1).max(100), category: z.enum(['投薬', '通院', '予防接種', 'トリミング', 'その他']),
  date, time, memo: z.string().max(500),
  repeat: z.enum(['none', 'daily', 'weekly', 'monthly', 'interval']),
  interval: z.number().int().min(1).max(365),
  reminder: z.number().int().min(-1).max(525600),
  completed: z.record(date, z.string().datetime({ offset: true })),
})
export const diarySchema = z.object({
  id, date, title: z.string().trim().min(1).max(100), condition: z.enum(['元気', 'ふつう', '気になる']),
  body: z.string().max(3000), photo,
})
export const appSchema = z.object({
  version: z.literal(1),
  profile: profileSchema.nullable(),
  weights: z.array(weightSchema),
  events: z.array(eventSchema),
  diaries: z.array(diarySchema),
  notifications: z.array(z.object({ id, text: z.string(), at: z.string().datetime({ offset: true }), read: z.boolean() })),
  notified: z.array(z.string()),
}).superRefine((data, ctx) => {
  for (const [name, items] of [['weights', data.weights], ['events', data.events], ['diaries', data.diaries]] as const) {
    if (new Set(items.map(item => item.id)).size !== items.length) ctx.addIssue({ code: 'custom', message: `${name} のIDが重複しています` })
  }
})

export type Profile = z.infer<typeof profileSchema>
export type Weight = z.infer<typeof weightSchema>
export type DogEvent = z.infer<typeof eventSchema>
export type Diary = z.infer<typeof diarySchema>
export type AppData = z.infer<typeof appSchema>
export const emptyData = (): AppData => ({ version: 1, profile: null, weights: [], events: [], diaries: [], notifications: [], notified: [] })

export function localDate(date = new Date()): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}
export function addDays(value: string, days: number): string {
  const [y, m, d] = value.split('-').map(Number)
  return localDate(new Date(y, m - 1, d + days))
}
export function addMonths(value: string, months: number): string {
  const [y, m, d] = value.split('-').map(Number)
  const first = new Date(y, m - 1 + months, 1)
  const last = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate()
  return localDate(new Date(first.getFullYear(), first.getMonth(), Math.min(d, last)))
}
export function age(birthday: string, today = localDate()): string {
  const [y, m, d] = birthday.split('-').map(Number)
  const [ty, tm, td] = today.split('-').map(Number)
  let months = (ty - y) * 12 + tm - m - (td < d ? 1 : 0)
  if (months < 0) months = 0
  return months < 12 ? `${months}カ月` : `${Math.floor(months / 12)}歳${months % 12 ? `${months % 12}カ月` : ''}`
}
export function occurrences(event: DogEvent, from: string, to: string): string[] {
  if (to < event.date || to < from) return []
  if (event.repeat === 'none') return event.date >= from && event.date <= to ? [event.date] : []
  const result: string[] = []
  if (event.repeat === 'monthly') {
    const [y, m] = event.date.split('-').map(Number)
    const [fy, fm] = from.split('-').map(Number)
    let n = Math.max(0, (fy - y) * 12 + fm - m)
    for (let current = addMonths(event.date, n); current <= to; current = addMonths(event.date, ++n)) {
      if (current >= from) result.push(current)
    }
  } else {
    const step = event.repeat === 'daily' ? 1 : event.repeat === 'weekly' ? 7 : event.interval
    const dayNumber = (v: string) => {
      const [y, m, d] = v.split('-').map(Number)
      return Date.UTC(y, m - 1, d) / 86400000
    }
    let n = Math.max(0, Math.ceil((dayNumber(from) - dayNumber(event.date)) / step))
    for (let current = addDays(event.date, n * step); current <= to; current = addDays(event.date, ++n * step)) result.push(current)
  }
  return result
}
export function formatDate(value: string): string {
  const [, m, d] = value.split('-')
  return `${Number(m)}月${Number(d)}日`
}
