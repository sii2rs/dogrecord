// @vitest-environment happy-dom
import 'fake-indexeddb/auto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { App } from './main'
import { addDays, formatDate, localDate } from './model'
import { loadData } from './storage'

vi.mock('react-chartjs-2', () => ({ Line: () => <div>体重グラフ</div> }))
afterEach(cleanup)

describe('記録の保存と通知', () => {
  it('プロフィール、体重、繰り返し投薬と日記を保存し、投薬実施を記録する', async () => {
    const view = render(<App/>)
    fireEvent.click(await screen.findByRole('button', { name: /プロフィールを登録/ }))
    let modal = within(screen.getByRole('dialog'))
    fireEvent.change(modal.getByLabelText(/お名前/), { target: { value: 'こむぎ' } })
    fireEvent.change(modal.getByLabelText(/お誕生日/), { target: { value: '2022-05-01' } })
    fireEvent.submit(modal.getByRole('button', { name: /保存する/ }).closest('form')!)
    await screen.findByText('こむぎとの、かけがえのない毎日。')

    fireEvent.click(screen.getByRole('button', { name: /体重を記録/ }))
    modal = within(screen.getByRole('dialog'))
    fireEvent.change(modal.getByLabelText(/体重/), { target: { value: '5.2' } })
    fireEvent.submit(modal.getByRole('button', { name: /保存する/ }).closest('form')!)
    await waitFor(async () => expect((await loadData()).weights[0]?.weight).toBe(5.2))

    fireEvent.click(screen.getByRole('button', { name: /予定を登録/ }))
    modal = within(screen.getByRole('dialog'))
    fireEvent.change(modal.getByLabelText(/予定の名前/), { target: { value: '毎日のお薬' } })
    fireEvent.change(modal.getByLabelText('日付 必須'), { target: { value: addDays(localDate(), 1) } })
    fireEvent.change(modal.getByLabelText(/繰り返し/), { target: { value: 'daily' } })
    fireEvent.click(modal.getByLabelText(/アプリ内で通知する/))
    const reminder = new Date(Date.now() - 60000)
    const reminderValue = `${localDate(reminder)}T${String(reminder.getHours()).padStart(2, '0')}:${String(reminder.getMinutes()).padStart(2, '0')}`
    fireEvent.change(modal.getByLabelText(/最初の通知日時/), { target: { value: reminderValue } })
    fireEvent.submit(modal.getByRole('button', { name: /保存する/ }).closest('form')!)
    await screen.findByText(/お知らせが1件あります/)
    fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${formatDate(addDays(localDate(), 1))}.*毎日のお薬`) }))
    modal = within(screen.getByRole('dialog'))
    fireEvent.click(modal.getByRole('button', { name: /実施済みにする/ }))
    await waitFor(async () => expect((await loadData()).events[0]?.completed[addDays(localDate(), 1)]).toBeTruthy())

    fireEvent.click(screen.getByRole('button', { name: /日記を書く/ }))
    modal = within(screen.getByRole('dialog'))
    fireEvent.change(modal.getByLabelText(/タイトル/), { target: { value: 'お散歩日和' } })
    fireEvent.change(modal.getByLabelText(/日記・体調メモ/), { target: { value: '元気に歩きました' } })
    fireEvent.submit(modal.getByRole('button', { name: /保存する/ }).closest('form')!)
    await screen.findByText('お散歩日和')

    view.unmount()
    render(<App/>)
    await screen.findByText('こむぎとの、かけがえのない毎日。')
    const stored = await loadData()
    expect(stored.weights[0].weight).toBe(5.2)
    expect(stored.events[0].repeat).toBe('daily')
    expect(stored.diaries[0].body).toBe('元気に歩きました')
    expect(stored.notifications).toHaveLength(1)
  })
})
