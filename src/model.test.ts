import { describe, expect, it } from 'vitest'
import { age, appSchema, emptyData, eventSchema, occurrences } from './model'

const event = eventSchema.parse({ id: '1', title: 'お薬', category: '投薬', date: '2024-01-31', time: '09:00', memo: '', repeat: 'monthly', interval: 1, reminder: -1, completed: {} })
describe('繰り返し予定', () => {
  it('月末の予定は各月の最終日に合わせ、翌月に元の日付へ戻る', () => {
    expect(occurrences(event, '2024-02-01', '2024-04-30')).toEqual(['2024-02-29', '2024-03-31', '2024-04-30'])
  })
  it('指定日数の間隔で、開始日を基準に範囲内の予定を返す', () => {
    expect(occurrences({ ...event, repeat: 'interval', interval: 3 }, '2024-02-01', '2024-02-08')).toEqual(['2024-02-03', '2024-02-06'])
  })
  it('繰り返さない予定は範囲外なら返さない', () => {
    expect(occurrences({ ...event, repeat: 'none' }, '2024-02-01', '2024-02-28')).toEqual([])
  })
})
describe('データの検証', () => {
  it('不正な日付や重複したIDを含むバックアップを拒否する', () => {
    const data = emptyData()
    expect(appSchema.safeParse({ ...data, weights: [{ id: 'a', date: '2024-02-30', weight: 1, memo: '' }] }).success).toBe(false)
    expect(appSchema.safeParse({ ...data, events: [event, event] }).success).toBe(false)
  })
  it('共有写真の参照を受け入れ、外部URLを拒否する', () => {
    const profile = { name: 'こむぎ', breed: '', birthday: '2020-01-01', sex: '不明', photo: 'storage://123e4567-e89b-12d3-a456-426614174000/123e4567-e89b-12d3-a456-426614174001.jpg' }
    expect(appSchema.safeParse({ ...emptyData(), profile }).success).toBe(true)
    expect(appSchema.safeParse({ ...emptyData(), profile: { ...profile, photo: 'https://example.com/dog.jpg' } }).success).toBe(false)
  })
  it('誕生日を迎える前後の年齢を計算する', () => {
    expect(age('2023-05-20', '2024-05-19')).toBe('11カ月')
    expect(age('2023-05-20', '2024-05-20')).toBe('1歳')
  })
})
