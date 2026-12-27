export type Profile = {
  name: string
  breed: string
  birthday: string
  gender: 'male' | 'female' | 'unknown'
  photo: string
}

export type WeightEntry = {
  id: string
  date: string
  weight: number
  note: string
}

export type EventCategory = 'medication' | 'clinic' | 'vaccine' | 'grooming' | 'other'
export type RepeatFrequency = 'none' | 'daily' | 'weekly' | 'monthly' | 'interval'

export type CalendarEvent = {
  id: string
  title: string
  category: EventCategory
  date: string
  time: string
  note: string
  repeat: RepeatFrequency
  intervalDays: number
  reminderAt: string
  completedOccurrences: Record<string, string>
}

export type DiaryEntry = {
  id: string
  date: string
  title: string
  mood: string
  note: string
  photo: string
}

export type AppData = {
  profile: Profile | null
  weights: WeightEntry[]
  events: CalendarEvent[]
  diaries: DiaryEntry[]
}

export const emptyData: AppData = {
  profile: null,
  weights: [],
  events: [],
  diaries: [],
}
