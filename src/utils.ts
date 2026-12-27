import type { CalendarEvent, RepeatFrequency } from './types'

export function localDate(date = new Date()): string {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

export function dateWithOffset(days: number): string {
  const date = new Date()
  date.setDate(date.getDate() + days)
  return localDate(date)
}

export function makeId(): string {
  return crypto.randomUUID()
}

export function calculateAge(birthday: string, now = new Date()): string {
  if (!birthday) return '—'
  const born = new Date(`${birthday}T00:00:00`)
  if (Number.isNaN(born.getTime()) || born > now) return '—'
  let years = now.getFullYear() - born.getFullYear()
  let months = now.getMonth() - born.getMonth()
  if (now.getDate() < born.getDate()) months -= 1
  if (months < 0) {
    years -= 1
    months += 12
  }
  if (years > 0) return `${years}歳${months}カ月`
  if (months > 0) return `${months}カ月`
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const days = Math.floor((today.getTime() - born.getTime()) / 86_400_000)
  return `${Math.max(0, days)}日`
}

export function repeatLabel(frequency: RepeatFrequency, intervalDays: number): string {
  if (frequency === 'daily') return '毎日'
  if (frequency === 'weekly') return '毎週'
  if (frequency === 'monthly') return '毎月'
  if (frequency === 'interval') return `${intervalDays}日ごと`
  return '繰り返しなし'
}

function monthlyDate(start: Date, monthOffset: number): Date {
  const monthIndex = start.getMonth() + monthOffset
  const year = start.getFullYear() + Math.floor(monthIndex / 12)
  const month = ((monthIndex % 12) + 12) % 12
  const day = Math.min(start.getDate(), new Date(year, month + 1, 0).getDate())
  return new Date(year, month, day)
}

export function occurrences(event: CalendarEvent, from: string, to: string): string[] {
  const start = new Date(`${event.date}T00:00:00`)
  if (Number.isNaN(start.getTime())) return []
  const first = new Date(`${from}T00:00:00`)
  const last = new Date(`${to}T00:00:00`)
  if (event.repeat === 'none') {
    return start >= first && start <= last ? [event.date] : []
  }

  const dates: string[] = []
  const step = event.repeat === 'weekly' ? 7 : event.repeat === 'interval' ? Math.max(1, event.intervalDays) : 1
  const dayNumber = (date: Date) => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000
  const elapsedDays = Math.max(0, dayNumber(first) - dayNumber(start))
  let index =
    event.repeat === 'monthly'
      ? Math.max(0, (first.getFullYear() - start.getFullYear()) * 12 + first.getMonth() - start.getMonth() - 1)
      : Math.floor(elapsedDays / step)
  for (let count = 0; count < 2000; count += 1, index += 1) {
    const day =
      event.repeat === 'monthly'
        ? monthlyDate(start, index)
        : new Date(start.getFullYear(), start.getMonth(), start.getDate() + index * step)
    if (day > last) break
    if (day >= first) dates.push(localDate(day))
  }
  return dates
}

export function readImage(file: File): Promise<string> {
  if (!['image/avif', 'image/gif', 'image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
    return Promise.reject(new Error('PNG、JPEG、GIF、WebP、AVIF形式の画像を選択してください。'))
  }
  if (file.size > 5 * 1024 * 1024) {
    return Promise.reject(new Error('写真は5MB以下のファイルを選択してください。'))
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => (typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('画像を読み込めませんでした。')))
    reader.onerror = () => reject(new Error('画像を読み込めませんでした。'))
    reader.readAsDataURL(file)
  })
}

export function reminderDate(event: CalendarEvent, occurrenceDate: string): Date | null {
  if (!event.reminderAt) return null
  const originalTime = new Date(`${event.date}T${event.time || '09:00'}:00`)
  const reminder = new Date(event.reminderAt)
  if (Number.isNaN(originalTime.getTime()) || Number.isNaN(reminder.getTime())) return null
  const date = new Date(`${occurrenceDate}T${event.time || '09:00'}:00`)
  date.setTime(date.getTime() - (originalTime.getTime() - reminder.getTime()))
  return date
}
