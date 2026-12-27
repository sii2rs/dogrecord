import { emptyData, type AppData } from './types'

const databaseName = 'inu-no-kiroku'
const storeName = 'app-data'
const recordKey = 'current'

export interface DogRecordStorage {
  load(): Promise<AppData>
  save(data: AppData): Promise<void>
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !window.indexedDB) {
      reject(new Error('このブラウザではIndexedDBを利用できません。'))
      return
    }

    const request = window.indexedDB.open(databaseName, 1)
    request.onupgradeneeded = () => {
      request.result.createObjectStore(storeName)
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('データベースを開けませんでした。'))
    request.onblocked = () => reject(new Error('別のタブを閉じてから、もう一度お試しください。'))
  })
}

export const storage: DogRecordStorage = {
  async load() {
    const database = await openDatabase()
    try {
      return await new Promise((resolve, reject) => {
        const request = database.transaction(storeName, 'readonly').objectStore(storeName).get(recordKey)
        request.onsuccess = () => resolve(request.result ?? structuredClone(emptyData))
        request.onerror = () => reject(request.error ?? new Error('記録を読み込めませんでした。'))
      })
    } finally {
      database.close()
    }
  },

  async save(data) {
    const database = await openDatabase()
    try {
      await new Promise<void>((resolve, reject) => {
        const transaction = database.transaction(storeName, 'readwrite')
        transaction.objectStore(storeName).put(data, recordKey)
        transaction.oncomplete = () => resolve()
        transaction.onabort = transaction.onerror = () =>
          reject(transaction.error ?? new Error('記録を保存できませんでした。'))
      })
    } finally {
      database.close()
    }
  },
}
