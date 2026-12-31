import { createClient, type Session } from '@supabase/supabase-js'
import { z } from 'zod'
import { appSchema, type AppData } from './model'

const url = import.meta.env.VITE_SUPABASE_URL
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY
const hasPartialConfig = Boolean(url) !== Boolean(anonKey)

export const sharingConfigured = Boolean(url && anonKey)
export const sharingConfigurationError = hasPartialConfig
  ? 'Supabase のURLと公開キーを両方設定してください。'
  : ''
export const supabase = sharingConfigured ? createClient(url!, anonKey!) : null

const PHOTO_BUCKET = 'dog-photos'
const PHOTO_PREFIX = 'storage://'
const signedUrls = new Map<string, { url: string, expiresAt: number }>()
const refsBySignedUrl = new Map<string, string>()
const knownPhotoRefs = new Set<string>()

const workspaceSchema = z.object({
  id: z.string().uuid(),
  name: z.string().min(1),
  role: z.enum(['owner', 'editor']),
  version: z.number().int().positive(),
  data: appSchema,
})

export type Workspace = Omit<z.infer<typeof workspaceSchema>, 'data'> & { data: AppData }
export type HouseholdMember = { id: string, email: string, role: 'owner' | 'editor' }

function client() {
  if (!supabase) throw new Error('共有機能が設定されていません。')
  return supabase
}

function photoValues(data: AppData): string[] {
  return [data.profile?.photo ?? '', ...data.diaries.map(item => item.photo)].filter(Boolean)
}

function photoRefPath(value: string, householdId: string): string {
  if (!value.startsWith(PHOTO_PREFIX)) throw new Error('共有写真の参照形式が正しくありません。')
  const path = value.slice(PHOTO_PREFIX.length)
  if (!path.startsWith(`${householdId}/`)) throw new Error('別の共有スペースに属する写真は保存できません。')
  return path
}

async function signPhotoRefs(data: AppData): Promise<void> {
  const refs = [...new Set(photoValues(data).filter(value => value.startsWith(PHOTO_PREFIX)))]
  const currentClient = client()
  await Promise.all(refs.map(async ref => {
    const current = signedUrls.get(ref)
    if (current && current.expiresAt > Date.now()) return
    const path = ref.slice(PHOTO_PREFIX.length)
    const { data: signed, error } = await currentClient.storage.from(PHOTO_BUCKET).createSignedUrl(path, 3600)
    if (error) throw error
    signedUrls.set(ref, { url: signed.signedUrl, expiresAt: Date.now() + 3500 * 1000 })
    refsBySignedUrl.set(signed.signedUrl, ref)
    knownPhotoRefs.add(ref)
  }))
}

function displayPhotos(data: AppData): AppData {
  const result = structuredClone(data)
  const display = (value: string) => {
    const ref = value.startsWith(PHOTO_PREFIX) ? value : refsBySignedUrl.get(value)
    if (!ref) return value
    const signed = signedUrls.get(ref)
    if (!signed || signed.expiresAt <= Date.now()) throw new Error('共有写真のURLを更新できませんでした。')
    return signed.url
  }
  if (result.profile) result.profile.photo = display(result.profile.photo)
  for (const diary of result.diaries) diary.photo = display(diary.photo)
  return appSchema.parse(result)
}

export async function refreshSharedPhotoUrls(currentData: AppData): Promise<AppData> {
  const currentClient = client()
  await Promise.all([...knownPhotoRefs].map(async ref => {
    const { data, error } = await currentClient.storage.from(PHOTO_BUCKET)
      .createSignedUrl(ref.slice(PHOTO_PREFIX.length), 3600)
    if (error) throw error
    signedUrls.set(ref, { url: data.signedUrl, expiresAt: Date.now() + 3500 * 1000 })
    refsBySignedUrl.set(data.signedUrl, ref)
  }))
  return displayPhotos(currentData)
}

export async function loadSharedWorkspace(): Promise<{ workspace: Workspace, data: AppData } | null> {
  const { data, error } = await client().rpc('get_my_household')
  if (error) throw error
  if (data === null) return null

  const workspace = workspaceSchema.parse(data)
  await signPhotoRefs(workspace.data)
  return { workspace, data: displayPhotos(workspace.data) }
}

async function storePhoto(value: string, householdId: string): Promise<string> {
  if (!value) return ''
  const existingRef = value.startsWith(PHOTO_PREFIX) ? value : refsBySignedUrl.get(value)
  if (existingRef) {
    photoRefPath(existingRef, householdId)
    return existingRef
  }
  if (!value.startsWith('data:image/')) throw new Error('共有する写真の形式が正しくありません。')

  const response = await fetch(value)
  const blob = await response.blob()
  const extension = ({ 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' } as Record<string, string>)[blob.type]
  if (!extension) throw new Error('共有できない写真形式です。')
  const path = `${householdId}/${crypto.randomUUID()}.${extension}`
  const { error } = await client().storage.from(PHOTO_BUCKET).upload(path, blob, {
    contentType: blob.type,
    upsert: false,
  })
  if (error) throw error
  return `${PHOTO_PREFIX}${path}`
}

async function storePhotos(data: AppData, householdId: string): Promise<AppData> {
  const next = structuredClone(appSchema.parse(data))
  if (next.profile) next.profile.photo = await storePhoto(next.profile.photo, householdId)
  for (const diary of next.diaries) diary.photo = await storePhoto(diary.photo, householdId)
  return appSchema.parse(next)
}

export async function createSharedWorkspace(name: string, initialData: AppData): Promise<{ workspace: Workspace, data: AppData }> {
  const { data: householdId, error } = await client().rpc('create_household', { p_name: name })
  if (error) throw error
  if (typeof householdId !== 'string') throw new Error('共有スペースを作成できませんでした。')

  const prepared = await storePhotos(initialData, householdId)
  const { error: saveError } = await client().rpc('save_household_data', {
    p_household_id: householdId,
    p_data: prepared,
    p_expected_version: 1,
  })
  if (saveError) throw saveError

  const workspace = await loadSharedWorkspace()
  if (!workspace) throw new Error('共有スペースを読み込めませんでした。')
  return workspace
}

export async function saveSharedData(householdId: string, data: AppData, expectedVersion: number): Promise<{ version: number, data: AppData }> {
  const prepared = await storePhotos(data, householdId)
  const { data: version, error } = await client().rpc('save_household_data', {
    p_household_id: householdId,
    p_data: prepared,
    p_expected_version: expectedVersion,
  })
  if (error) throw error
  if (typeof version !== 'number') throw new Error('共有データを保存できませんでした。')
  await signPhotoRefs(prepared)
  return { version, data: displayPhotos(prepared) }
}

export async function acceptHouseholdInvite(token: string): Promise<void> {
  const { error } = await client().rpc('accept_household_invite', { p_token: token })
  if (error) throw error
}

export async function createHouseholdInvite(email: string): Promise<string> {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  const token = btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
  const { error } = await client().rpc('create_household_invite', { p_email: email, p_token: token })
  if (error) throw error
  const invite = new URL(window.location.href)
  invite.searchParams.set('invite', token)
  return invite.toString()
}

async function photoDataUrl(ref: string, householdId: string): Promise<string> {
  const path = photoRefPath(ref, householdId)
  const { data, error } = await client().storage.from(PHOTO_BUCKET).download(path)
  if (error) throw error

  const bytes = new Uint8Array(await data.arrayBuffer())
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return `data:${data.type};base64,${btoa(binary)}`
}

export async function prepareBackup(data: AppData, householdId?: string): Promise<AppData> {
  const result = structuredClone(appSchema.parse(data))
  if (!householdId) return result
  const backupPhoto = async (value: string) => {
    const ref = value.startsWith(PHOTO_PREFIX) ? value : refsBySignedUrl.get(value)
    return ref ? photoDataUrl(ref, householdId) : value
  }
  if (result.profile) {
    result.profile.photo = await backupPhoto(result.profile.photo)
  }
  for (const diary of result.diaries) {
    diary.photo = await backupPhoto(diary.photo)
  }
  return result
}

export async function getHouseholdMembers(): Promise<HouseholdMember[]> {
  const { data, error } = await client().rpc('get_household_members')
  if (error) throw error
  return z.array(z.object({
    id: z.string().uuid(),
    email: z.string().email(),
    role: z.enum(['owner', 'editor']),
  })).parse(data)
}

export async function removeHouseholdMember(userId: string): Promise<void> {
  const { error } = await client().rpc('remove_household_member', { p_user_id: userId })
  if (error) throw error
}

export function inviteTokenFromUrl(): string | null {
  return new URLSearchParams(window.location.search).get('invite')
}

export function clearInviteTokenFromUrl(): void {
  const url = new URL(window.location.href)
  url.searchParams.delete('invite')
  window.history.replaceState({}, '', url)
}

export function authSessionUser(session: Session | null): string {
  return session?.user.email ?? ''
}

export function inviteError(error: unknown): string {
  if (!(error instanceof Error)) return '共有処理に失敗しました。'
  const messages: [string, string][] = [
    ['SHARED_DATA_CONFLICT', '別の利用者が先に記録を更新しました。最新の内容を読み込んでから、もう一度操作してください。'],
    ['Editors can delete one record at a time', '共有メンバーは一度に1件ずつ削除できます。'],
    ['Only a household owner can', 'この操作は共有スペースの管理者のみ行えます。'],
    ['Confirm your email address before accepting an invitation', '招待を受ける前に、確認メールのリンクを開いてください。'],
    ['Invitation is invalid, expired, or was sent to a different email address', '招待リンクが無効か期限切れです。招待先のメールアドレスで登録してください。'],
    ['This account already belongs to a shared household', 'このアカウントはすでに別の共有スペースに参加しています。'],
  ]
  return messages.find(([needle]) => error.message.includes(needle))?.[1] ?? error.message
}
