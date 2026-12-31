import { openDB } from 'idb'
import { appSchema, emptyData, type AppData } from './model'

const db = openDB('dogrecord', 1, { upgrade(database) { database.createObjectStore('app') } })
export async function loadData(): Promise<AppData> {
  const value: unknown = await (await db).get('app', 'data')
  return value === undefined ? emptyData() : appSchema.parse(value)
}
export async function saveData(data: AppData): Promise<void> {
  await (await db).put('app', appSchema.parse(data), 'data')
}
