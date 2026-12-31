import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import FullCalendar from '@fullcalendar/react'
import dayGridPlugin from '@fullcalendar/daygrid'
import interactionPlugin from '@fullcalendar/interaction'
import jaLocale from '@fullcalendar/core/locales/ja'
import { Chart as ChartJS, CategoryScale, LinearScale, PointElement, LineElement, Tooltip, Filler } from 'chart.js'
import { Line } from 'react-chartjs-2'
import { Activity, Bell, BookHeart, CalendarDays, Camera, Check, ChevronRight, Download, Heart, Home, PawPrint, Pencil, Plus, Scale, Settings, Sparkles, Trash2, Upload, X } from 'lucide-react'
import { age, addDays, addMonths, appSchema, diarySchema, emptyData, eventSchema, formatDate, localDate, occurrences, profileSchema, weightSchema, type AppData, type Diary, type DogEvent, type Profile, type Weight } from './model'
import { loadData, saveData } from './storage'
import { acceptHouseholdInvite, authSessionUser, clearInviteTokenFromUrl, createHouseholdInvite, createSharedWorkspace, getHouseholdMembers, inviteError, inviteTokenFromUrl, loadSharedWorkspace, prepareBackup, refreshSharedPhotoUrls, removeHouseholdMember, saveSharedData, sharingConfigurationError, sharingConfigured, supabase, type HouseholdMember, type Workspace } from './sharing'
import './style.css'
import './sharing.css'
import type { Session } from '@supabase/supabase-js'

ChartJS.register(CategoryScale, LinearScale, PointElement, LineElement, Tooltip, Filler)

type Page = 'home' | 'growth' | 'calendar' | 'diary' | 'settings'
type Dialog = { type: 'profile' } | { type: 'weight', item?: Weight } | { type: 'event', item?: DogEvent, date?: string } | { type: 'eventDetail', item: DogEvent, date: string } | { type: 'diary', item?: Diary } | null
type Update = (data: AppData) => AppData
const uid = () => crypto.randomUUID()
const today = () => localDate()
const nav: { id: Page, label: string, icon: typeof Home }[] = [
  { id: 'home', label: 'ホーム', icon: Home }, { id: 'growth', label: '成長記録', icon: Activity },
  { id: 'calendar', label: 'カレンダー', icon: CalendarDays }, { id: 'diary', label: '日記', icon: BookHeart },
  { id: 'settings', label: '設定', icon: Settings },
]
const categoryColors: Record<DogEvent['category'], string> = { 投薬: '#bd8d77', 通院: '#86a4a0', 予防接種: '#b8a2c2', トリミング: '#d8b478', その他: '#9da994' }
const dateTime = (date: string, time: string) => new Date(`${date}T${time}:00`)
const formatDateTime = (value: string) => new Intl.DateTimeFormat('ja-JP', { year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(value))
const formString = (form: FormData, key: string) => String(form.get(key) ?? '').trim()
function imageFromFile(file: FormDataEntryValue | null, existing = ''): Promise<string> {
  if (!(file instanceof File) || !file.size) return Promise.resolve(existing)
  if (!['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(file.type)) return Promise.reject(new Error('写真は JPEG、PNG、WebP、GIF を選択してください。'))
  if (file.size > 3 * 1024 * 1024) return Promise.reject(new Error('写真は3MB以下にしてください。'))
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('写真を読み込めませんでした。'))
    reader.onerror = () => reject(new Error('写真を読み込めませんでした。'))
    reader.readAsDataURL(file)
  })
}
function errorText(error: unknown): string {
  if (error instanceof Error) return error.message
  return '処理に失敗しました。もう一度お試しください。'
}

export function App() {
  const [data, setData] = useState<AppData | null>(null)
  const dataRef = useRef<AppData | null>(null)
  const queue = useRef<Promise<void>>(Promise.resolve())
  const [loadStatus, setLoadStatus] = useState<'loading' | 'local' | 'signed-out' | 'no-household' | 'ready' | 'error'>('loading')
  const [session, setSession] = useState<Session | null>(null)
  const [workspace, setWorkspace] = useState<Workspace | null>(null)
  const workspaceVersion = useRef(0)
  const sessionGeneration = useRef(0)
  const [page, setPage] = useState<Page>('home')
  const [dialog, setDialog] = useState<Dialog>(null)
  const [error, setError] = useState('')
  const [noticeOpen, setNoticeOpen] = useState(false)
  const [range, setRange] = useState('3カ月')
  const [calendarRange, setCalendarRange] = useState({ from: addDays(today(), -42), to: addDays(today(), 42) })

  useEffect(() => {
    if (sharingConfigurationError) {
      setError(sharingConfigurationError)
      setLoadStatus('error')
      return
    }
    if (!sharingConfigured || !supabase) {
      loadData().then(value => {
        dataRef.current = value
        setData(value)
        setLoadStatus('local')
      }).catch(err => {
        setError(`データを読み込めませんでした: ${errorText(err)}`)
        setLoadStatus('error')
      })
      return
    }

    const enterSession = async (nextSession: Session | null) => {
      const generation = ++sessionGeneration.current
      setSession(nextSession)
      setError('')
      if (!nextSession) {
        dataRef.current = null
        setData(null)
        setWorkspace(null)
        setLoadStatus('signed-out')
        return
      }
      setData(null)
      setWorkspace(null)
      setLoadStatus('loading')
      try {
        let current = await loadSharedWorkspace()
        const inviteToken = inviteTokenFromUrl()
        if (!current && inviteToken) {
          await acceptHouseholdInvite(inviteToken)
          clearInviteTokenFromUrl()
          current = await loadSharedWorkspace()
        } else if (inviteToken) {
          clearInviteTokenFromUrl()
        }
        if (generation !== sessionGeneration.current) return
        if (!current) {
          setLoadStatus('no-household')
          return
        }
        workspaceVersion.current = current.workspace.version
        setWorkspace(current.workspace)
        dataRef.current = current.data
        setData(current.data)
        setLoadStatus('ready')
      } catch (err) {
        if (generation !== sessionGeneration.current) return
        setError(inviteError(err))
        setLoadStatus(inviteTokenFromUrl() ? 'no-household' : 'error')
      }
    }

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (event === 'INITIAL_SESSION' || event === 'SIGNED_IN') {
        window.setTimeout(() => { void enterSession(nextSession) }, 0)
      } else if (event === 'SIGNED_OUT') {
        void enterSession(null)
      }
    })
    return () => {
      sessionGeneration.current++
      subscription.unsubscribe()
    }
  }, [])

  useEffect(() => {
    const realtimeClient = supabase
    if (loadStatus !== 'ready' || !workspace || !realtimeClient) return
    const channel = realtimeClient.channel(`household-state-${workspace.id}`)
      .on('postgres_changes', {
        event: 'UPDATE',
        schema: 'public',
        table: 'household_state',
        filter: `household_id=eq.${workspace.id}`,
      }, () => {
        void loadSharedWorkspace().then(current => {
          if (!current || current.workspace.id !== workspace.id || current.workspace.version <= workspaceVersion.current) return
          workspaceVersion.current = current.workspace.version
          setWorkspace(current.workspace)
          dataRef.current = current.data
          setData(current.data)
        }).catch(err => setError(`共有データを再読み込みできませんでした: ${inviteError(err)}`))
      })
      .subscribe()
    return () => { void realtimeClient.removeChannel(channel) }
  }, [loadStatus, workspace?.id])

  useEffect(() => {
    if (loadStatus !== 'ready' || !workspace) return
    const timer = window.setInterval(() => {
      const current = dataRef.current
      if (!current) return
      void refreshSharedPhotoUrls(current).then(refreshed => {
        dataRef.current = refreshed
        setData(refreshed)
      }).catch(err => setError(`共有写真を更新できませんでした: ${inviteError(err)}`))
    }, 45 * 60 * 1000)
    return () => window.clearInterval(timer)
  }, [loadStatus, workspace?.id])

  const update = useCallback((fn: Update): Promise<void> => {
    const operation = queue.current.then(async () => {
      if (!dataRef.current) throw new Error('データの読み込みが完了していません。')
      const next = appSchema.parse(fn(dataRef.current))
      let persisted = next
      if (workspace) {
        const result = await saveSharedData(workspace.id, next, workspaceVersion.current)
        workspaceVersion.current = result.version
        persisted = result.data
        setWorkspace(current => current ? { ...current, version: result.version } : current)
      } else {
        await saveData(next)
      }
      dataRef.current = persisted
      setData(persisted)
    })
    queue.current = operation.catch(() => {})
    return operation
  }, [workspace])
  const safely = useCallback(async (fn: Update) => {
    try { await update(fn); setError(''); return true } catch (err) {
      if (err instanceof Error && err.message.includes('SHARED_DATA_CONFLICT') && workspace) {
        try {
          const latest = await loadSharedWorkspace()
          if (latest) {
            workspaceVersion.current = latest.workspace.version
            setWorkspace(latest.workspace)
            dataRef.current = latest.data
            setData(latest.data)
          }
        } catch (reloadError) {
          setError(`最新の共有データを読み込めませんでした: ${inviteError(reloadError)}`)
          return false
        }
        setError('別の利用者が先に記録を更新しました。最新の内容を読み込みました。もう一度操作してください。')
        return false
      }
      setError(`保存できませんでした: ${errorText(err)}`)
      return false
    }
  }, [update, workspace])

  const onCreateWorkspace = async (name: string) => {
    setLoadStatus('loading')
    setError('')
    try {
      const result = await createSharedWorkspace(name, await loadData())
      clearInviteTokenFromUrl()
      workspaceVersion.current = result.workspace.version
      setWorkspace(result.workspace)
      dataRef.current = result.data
      setData(result.data)
      setLoadStatus('ready')
    } catch (err) {
      setError(inviteError(err))
      setLoadStatus('no-household')
    }
  }
  const onSignOut = async () => {
    if (!supabase) return
    const { error: signOutError } = await supabase.auth.signOut()
    if (signOutError) setError(inviteError(signOutError))
  }
  const downloadBackup = async () => {
    if (!data) return
    try {
      const backup = await prepareBackup(data, workspace?.id)
      const objectUrl = URL.createObjectURL(new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' }))
      const anchor = document.createElement('a')
      anchor.href = objectUrl
      anchor.download = `dogrecord-${today()}.json`
      anchor.click()
      URL.revokeObjectURL(objectUrl)
    } catch (err) {
      setError(`バックアップを書き出せませんでした: ${inviteError(err)}`)
    }
  }

  useEffect(() => {
    if (!data) return
    const check = () => {
      const current = dataRef.current
      if (!current) return
      const now = new Date()
      const from = addDays(localDate(now), -30)
      const to = addDays(localDate(now), 366)
      const pending = current.events.flatMap(event => event.reminder < 0 ? [] : occurrences(event, from, to).flatMap(date => {
        const key = `${event.id}:${date}:${event.reminder}`
        const at = new Date(dateTime(date, event.time).getTime() - event.reminder * 60000)
        if (at > now || at < new Date(now.getTime() - 30 * 86400000) || current.notified.includes(key) || event.completed[date]) return []
        return [{ id: key, text: `${formatDate(date)} ${event.time}「${event.title}」の予定です`, at: at.toISOString(), read: false }]
      }))
      if (pending.length) void safely(previous => {
        const fresh = pending.filter(item => !previous.notified.includes(item.id))
        return { ...previous, notifications: [...fresh, ...previous.notifications], notified: [...previous.notified, ...fresh.map(item => item.id)] }
      })
    }
    check()
    const timer = window.setInterval(check, 30000)
    return () => window.clearInterval(timer)
  }, [data, safely])

  const upcoming = useMemo(() => data?.events.flatMap(event => occurrences(event, today(), addDays(today(), 365)).map(date => ({ event, date })))
    .filter(({ event, date }) => dateTime(date, event.time).getTime() >= Date.now() && !event.completed[date])
    .sort((a, b) => `${a.date}${a.event.time}`.localeCompare(`${b.date}${b.event.time}`)).slice(0, 3) ?? [], [data])
  const sortedWeights = useMemo(() => [...(data?.weights ?? [])].sort((a, b) => a.date.localeCompare(b.date)), [data])
  const latestWeight = sortedWeights.at(-1)
  const latestDiary = useMemo(() => [...(data?.diaries ?? [])].sort((a, b) => b.date.localeCompare(a.date))[0], [data])

  if (loadStatus === 'loading') return <div className="loading">共有スペースを確認しています...</div>
  if (loadStatus === 'signed-out' || loadStatus === 'no-household' || loadStatus === 'error') {
    return <SharingGate
      status={loadStatus}
      error={error}
      hasInvite={Boolean(inviteTokenFromUrl())}
      onCreateWorkspace={onCreateWorkspace}
      onSignOut={onSignOut}
    />
  }
  if (!data) return <div className="loading">{error || 'きろくを読み込んでいます...'}</div>
  const profile = data.profile
  const unread = data.notifications.filter(item => !item.read).length
  const saveAndClose = async (fn: Update) => { if (await safely(fn)) setDialog(null) }
  const deleteItem = (label: string, fn: Update) => { if (window.confirm(`${label}を削除しますか？この操作は取り消せません。`)) void saveAndClose(fn) }
  const markRead = () => { setNoticeOpen(!noticeOpen); if (!noticeOpen && unread) void safely(previous => ({ ...previous, notifications: previous.notifications.map(n => ({ ...n, read: true })) })) }
  const filteredWeights = sortedWeights.filter(w => range === '全期間' || w.date >= addMonths(today(), -({ '1カ月': 1, '3カ月': 3, '6カ月': 6, '1年': 12 }[range] ?? 3)))
  const calendarEvents = data.events.flatMap(event => occurrences(event, calendarRange.from, calendarRange.to).map(date => ({
    id: `${event.id}:${date}`, title: `${event.completed[date] ? '✓ ' : ''}${event.title}`, start: `${date}T${event.time}:00`,
    backgroundColor: categoryColors[event.category], borderColor: categoryColors[event.category], extendedProps: { eventId: event.id, date },
  })))

  return <div className="app-shell">
    <header className="topbar"><div className="topbar-inner">
      <button className="brand" onClick={() => setPage('home')} aria-label="ホームへ"><span className="brand-mark"><PawPrint size={22} fill="currentColor" /></span><span><strong>いぬのきろく</strong><small>OUR LITTLE DAYS</small></span></button>
      <div className="header-right"><span className="header-message">きみと過ごす、毎日をたいせつに。</span><div className="notification-wrap"><button className="icon-button bell" onClick={markRead} aria-label={`お知らせ${unread ? ` ${unread}件` : ''}`}><Bell size={20}/>{unread > 0 && <span className="notification-dot"/>}</button>
        {noticeOpen && <div className="notification-popover"><div className="popover-heading"><strong>お知らせ</strong><button onClick={() => setNoticeOpen(false)} aria-label="閉じる"><X size={17}/></button></div>{data.notifications.length ? data.notifications.map(n => <div className="notification-item" key={n.id}><span>{n.text}</span><small>{formatDateTime(n.at)}</small></div>) : <p className="muted">お知らせはありません</p>}{data.notifications.length > 0 && <button className="text-button" onClick={() => void safely(d => ({ ...d, notifications: [] }))}>お知らせを消去</button>}</div>}
      </div><button className="header-avatar" onClick={() => setDialog({ type: 'profile' })} aria-label="プロフィールを編集">{profile?.photo ? <img src={profile.photo} alt=""/> : <PawPrint size={18}/>}</button></div>
    </div></header>

    <main className="main-content">
      {error && <div className="error-banner" role="alert">{error}<button onClick={() => setError('')} aria-label="閉じる"><X size={16}/></button></div>}
      {unread > 0 && <button className="reminder-banner" onClick={markRead}><Bell size={17}/><span>お知らせが{unread}件あります。 {data.notifications.find(item => !item.read)?.text}</span><ChevronRight size={16}/></button>}
      {page === 'home' && <>
        <div className="welcome"><div><p className="eyebrow"><Sparkles size={14}/> EVERY DAY WITH YOU</p><h1>{profile ? `${profile.name}との、かけがえのない毎日。` : 'きみとの、かけがえのない毎日。'}</h1><p>小さな変化も、特別な思い出も。<br className="mobile-only"/>ここに、ずっと残していこう。</p></div><span className="today-label"><CalendarDays size={16}/> {new Intl.DateTimeFormat('ja-JP', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'short' }).format(new Date())}</span></div>
        <div className="dashboard-grid">
          <section className="hero-card"><div className="hero-copy"><span className="pill"><Heart size={13} fill="currentColor"/> うちの子プロフィール</span><h2>{profile ? `${profile.name}のこと` : 'はじめまして！'}</h2><p>{profile ? 'あなたの大切な家族のこと、\nここで見守っていこう。' : 'まずは、あなたの大切な家族のことを\n教えてください。'}</p><button className="primary-button" onClick={() => setDialog({ type: 'profile' })}>{profile ? 'プロフィールを見る' : 'プロフィールを登録'} <ChevronRight size={16}/></button></div><div className="hero-art">{profile?.photo ? <img className="hero-photo" src={profile.photo} alt={`${profile.name}の写真`}/> : <img src={`${import.meta.env.BASE_URL}dog-illustration.svg`} alt="犬のイラスト"/>}</div><span className="hero-sparkle">✳</span></section>
          <section className="card profile-card"><div className="card-heading"><div><span className="section-kicker">PROFILE</span><h2>うちの子情報</h2></div><button className="small-icon-button" onClick={() => setDialog({ type: 'profile' })} aria-label="プロフィールを編集"><Pencil size={16}/></button></div>
            <div className="profile-summary"><div className="profile-avatar">{profile?.photo ? <img src={profile.photo} alt=""/> : <PawPrint size={30}/>}</div><div><h3>{profile?.name ?? 'お名前を登録'}</h3><span>{profile ? `${profile.breed || '犬種未登録'}  /  ${profile.sex}` : 'プロフィールをつくろう'}</span></div></div>
            <div className="profile-facts"><div><span>年齢</span><strong>{profile ? age(profile.birthday) : '—'}</strong></div><div><span>お誕生日</span><strong>{profile ? formatDate(profile.birthday) : '—'}</strong></div><div><span>最新の体重</span><strong>{latestWeight ? `${latestWeight.weight} kg` : '—'}</strong></div></div>
          </section>
          <section className="card dashboard-card"><div className="card-heading"><div><span className="section-kicker">GROWTH RECORD</span><h2>成長のきろく</h2></div><span className="card-icon green"><Scale size={19}/></span></div><div className="weight-highlight"><div><span>最新の体重</span><p>{latestWeight ? <>{latestWeight.weight}<small> kg</small></> : <span className="dash">— <small>kg</small></span>}</p></div><div className="weight-date">{latestWeight ? `${formatDate(latestWeight.date)}に測定` : 'まだ記録がありません'}</div></div><div className="card-divider"/><button className="card-link" onClick={() => setPage('growth')}>成長記録を見る <ChevronRight size={16}/></button></section>
          <section className="card dashboard-card"><div className="card-heading"><div><span className="section-kicker">UPCOMING</span><h2>これからの予定</h2></div><span className="card-icon peach"><CalendarDays size={19}/></span></div>{upcoming.length ? <div className="upcoming-list">{upcoming.slice(0, 2).map(({ event, date }) => <button className="upcoming-row" key={`${event.id}${date}`} onClick={() => setDialog({ type: 'eventDetail', item: event, date })}><span className="date-box">{formatDate(date)}</span><span><strong>{event.title}</strong><small>{event.time} · {event.category}</small></span><ChevronRight size={16}/></button>)}</div> : <div className="empty-mini"><span className="empty-icon"><CalendarDays size={21}/></span><p>これからの予定はありません<br/><small>大切な予定を登録しましょう</small></p></div>}<div className="card-divider"/><button className="card-link" onClick={() => setPage('calendar')}>カレンダーを見る <ChevronRight size={16}/></button></section>
          <section className="card dashboard-card"><div className="card-heading"><div><span className="section-kicker">MEMORIES</span><h2>最近の日記</h2></div><span className="card-icon yellow"><BookHeart size={19}/></span></div>{latestDiary ? <button className="diary-preview" onClick={() => setPage('diary')}><span>{formatDate(latestDiary.date)} · {latestDiary.condition}</span><strong>{latestDiary.title}</strong><p>{latestDiary.body || '写真と思い出を記録しました。'}</p></button> : <div className="empty-mini"><span className="empty-icon"><BookHeart size={21}/></span><p>まだ日記がありません<br/><small>今日の思い出を残しましょう</small></p></div>}<div className="card-divider"/><button className="card-link" onClick={() => setPage('diary')}>日記を見る <ChevronRight size={16}/></button></section>
        </div>
        <div className="quick-actions"><div><span className="section-kicker">QUICK ACTIONS</span><h2>今日のきろくをつけよう <span>✦</span></h2></div><div className="quick-buttons"><button onClick={() => setDialog({ type: 'weight' })}><span className="quick-icon green"><Scale size={19}/></span><span>体重を記録<small>WEIGHT</small></span><Plus size={16}/></button><button onClick={() => setDialog({ type: 'event' })}><span className="quick-icon peach"><CalendarDays size={19}/></span><span>予定を登録<small>SCHEDULE</small></span><Plus size={16}/></button><button onClick={() => setDialog({ type: 'diary' })}><span className="quick-icon yellow"><BookHeart size={19}/></span><span>日記を書く<small>DIARY</small></span><Plus size={16}/></button></div></div>
      </>}
      {page === 'growth' && <><PageTitle kicker="GROWTH RECORD" title="成長のきろく" description="日々の小さな変化を、いっしょに見守ろう。" action={<button className="primary-button" onClick={() => setDialog({ type: 'weight' })}><Plus size={17}/> 体重を記録</button>}/><section className="card content-card"><div className="section-header"><div><h2>体重の推移</h2><p>毎日の成長をグラフで確認できます</p></div><div className="range-tabs">{['1カ月', '3カ月', '6カ月', '1年', '全期間'].map(item => <button className={range === item ? 'active' : ''} onClick={() => setRange(item)} key={item}>{item}</button>)}</div></div><div className="chart-area">{filteredWeights.length ? <Line data={{ labels: filteredWeights.map(w => w.date), datasets: [{ label: '体重 (kg)', data: filteredWeights.map(w => w.weight), borderColor: '#809d82', backgroundColor: 'rgba(147, 177, 147, .14)', fill: true, tension: .3, pointBackgroundColor: '#809d82', pointRadius: 4 }] }} options={{ responsive: true, maintainAspectRatio: false, scales: { y: { title: { display: true, text: 'kg' }, beginAtZero: false, grid: { color: '#edf0e9' } }, x: { grid: { display: false } } }, plugins: { tooltip: { backgroundColor: '#526b57' } } }}/> : <Empty icon={<Scale/>} text="この期間の体重記録はありません" />}</div></section><section className="card content-card"><div className="section-header"><div><h2>記録一覧</h2><p>これまでの体重のきろく</p></div></div>{sortedWeights.length ? <div className="record-list">{[...sortedWeights].reverse().map(w => <div className="record-row" key={w.id}><span className="record-date">{w.date}</span><strong>{w.weight} <small>kg</small></strong><span className="record-memo">{w.memo || '—'}</span><button className="small-icon-button" onClick={() => setDialog({ type: 'weight', item: w })} aria-label="体重を編集"><Pencil size={16}/></button><button className="small-icon-button danger" onClick={() => deleteItem('体重記録', d => ({ ...d, weights: d.weights.filter(x => x.id !== w.id) }))} aria-label="体重を削除"><Trash2 size={16}/></button></div>)}</div> : <Empty icon={<Scale/>} text="体重を記録してみましょう" />}</section></>}
      {page === 'calendar' && <><PageTitle kicker="SCHEDULE" title="カレンダー" description="大切な予定を、忘れずに。" action={<button className="primary-button" onClick={() => setDialog({ type: 'event' })}><Plus size={17}/> 予定を登録</button>}/><section className="card content-card calendar-card"><div className="legend">{Object.entries(categoryColors).map(([name, color]) => <span key={name}><i style={{ background: color }}/>{name}</span>)}</div><FullCalendar plugins={[dayGridPlugin, interactionPlugin]} initialView="dayGridMonth" locale={jaLocale} height="auto" headerToolbar={{ left: 'prev,next today', center: 'title', right: '' }} buttonText={{ today: '今日' }} events={calendarEvents} datesSet={info => setCalendarRange({ from: localDate(info.start), to: addDays(localDate(info.end), -1) })} dateClick={info => setDialog({ type: 'event', date: info.dateStr })} eventClick={info => { const event = data.events.find(e => e.id === info.event.extendedProps.eventId); if (event) setDialog({ type: 'eventDetail', item: event, date: String(info.event.extendedProps.date) }) }} /></section></>}
      {page === 'diary' && <><PageTitle kicker="MEMORIES" title="日々の日記" description="なんでもない日も、宝物になる。" action={<button className="primary-button" onClick={() => setDialog({ type: 'diary' })}><Plus size={17}/> 日記を書く</button>}/>{data.diaries.length ? <div className="diary-grid">{[...data.diaries].sort((a, b) => b.date.localeCompare(a.date)).map(item => <article className="card diary-card" key={item.id}>{item.photo && <img className="diary-image" src={item.photo} alt={`${item.title}の写真`}/>}<div className="diary-content"><div className="diary-meta"><span>{item.date}</span><span className={`condition ${item.condition === '気になる' ? 'concern' : ''}`}>{item.condition}</span></div><h2>{item.title}</h2><p>{item.body}</p><div className="diary-actions"><button onClick={() => setDialog({ type: 'diary', item })}><Pencil size={15}/> 編集</button><button onClick={() => deleteItem('日記', d => ({ ...d, diaries: d.diaries.filter(x => x.id !== item.id) }))}><Trash2 size={15}/> 削除</button></div></div></article>)}</div> : <section className="card content-card"><Empty icon={<BookHeart/>} text="今日のできごとを日記に残しましょう" /></section>}</>}
      {page === 'settings' && <>
        <PageTitle kicker="SETTINGS" title="設定" description="大切なきろくを、これからも。" />
        {sharingConfigured && workspace
          ? <SharingSettings workspace={workspace} email={authSessionUser(session)} onSignOut={onSignOut}/>
          : <section className="card content-card settings-section"><h2>共有機能</h2><p>記録や写真を招待した人と共有するには、Supabaseのプロジェクト設定が必要です。</p></section>}
        <section className="card content-card settings-section"><h2>プロフィール</h2><p>うちの子の情報を登録・編集します。</p><button className="outline-button" onClick={() => setDialog({ type: 'profile' })}><Pencil size={16}/> プロフィールを編集</button></section>
        <section className="card content-card settings-section"><h2>データのバックアップ</h2><p>記録や写真を含むJSONバックアップを安全な場所に保管してください。</p><div className="settings-actions"><button className="outline-button" onClick={() => void downloadBackup()}><Download size={16}/> バックアップを書き出す</button><label className="outline-button file-button"><Upload size={16}/> バックアップを復元<input type="file" accept=".json,application/json" onChange={async e => { const file = e.target.files?.[0]; e.target.value = ''; if (!file || !window.confirm('現在のすべてのデータをバックアップで置き換えます。よろしいですか？')) return; try { const parsed = appSchema.parse(JSON.parse(await file.text()) as unknown); if (await safely(() => parsed)) window.alert('バックアップを復元しました。') } catch { setError('バックアップの形式が正しくありません。復元は行われませんでした。') } }}/></label></div></section>
        <section className="card content-card settings-section"><h2>お知らせについて</h2><p>通知時刻になると、アプリを開いている間に画面内でお知らせします。閉じている間の通知には対応していません。再度開いたときに直近30日分を確認できます。</p></section>
        {(!workspace || workspace.role === 'owner') && <section className="card content-card settings-section"><h2>すべてのデータを削除</h2><p>この共有スペースに保存されたすべての記録を削除します。参加者全員に反映されます。</p><button className="outline-button danger" onClick={() => deleteItem('すべてのデータ', () => emptyData())}><Trash2 size={16}/> すべて削除</button></section>}
      </>}
      <footer>Made with <Heart size={12} fill="currentColor"/> for your precious family.</footer>
    </main>
    <nav className="bottom-nav" aria-label="メインナビゲーション"><div className="nav-inner">{nav.map(item => <button key={item.id} className={page === item.id ? 'active' : ''} onClick={() => { setPage(item.id); setNoticeOpen(false); window.scrollTo(0, 0) }}><item.icon size={21} strokeWidth={page === item.id ? 2.3 : 1.8}/><span>{item.label}</span></button>)}</div></nav>
    {dialog && <Modal onClose={() => setDialog(null)}><ProfileContext.Provider value={profile}>{error && <div className="form-error" role="alert">{error}</div>}<DialogContent key={dialog.type} dialog={dialog} onClose={() => setDialog(null)} save={saveAndClose} onEditEvent={(item) => setDialog({ type: 'event', item })} onDelete={deleteItem} /></ProfileContext.Provider></Modal>}
  </div>
}

type SharingGateProps = {
  status: 'signed-out' | 'no-household' | 'error'
  error: string
  hasInvite: boolean
  onCreateWorkspace: (name: string) => Promise<void>
  onSignOut: () => Promise<void>
}

function SharingGate({ status, error, hasInvite, onCreateWorkspace, onSignOut }: SharingGateProps) {
  const [signUp, setSignUp] = useState(hasInvite)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [householdName, setHouseholdName] = useState('うちの家族')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)

  const submitAuth = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setBusy(true)
    setMessage('')
    try {
      if (!supabase) throw new Error('共有機能の設定が完了していません。')
      if (signUp) {
        const { data, error: authError } = await supabase.auth.signUp({
          email: email.trim(),
          password,
          options: { emailRedirectTo: window.location.href },
        })
        if (authError) throw authError
        if (!data.session) setMessage('確認メールを送信しました。メール内のリンクを開いてください。')
      } else {
        const { error: authError } = await supabase.auth.signInWithPassword({ email: email.trim(), password })
        if (authError) throw authError
      }
    } catch (authError) {
      setMessage(inviteError(authError))
    } finally {
      setBusy(false)
    }
  }

  const submitHousehold = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setBusy(true)
    setMessage('')
    try {
      await onCreateWorkspace(householdName.trim())
    } finally {
      setBusy(false)
    }
  }

  return <main className="sharing-gate">
    <section className="card sharing-gate-card">
      <span className="section-kicker">OUR LITTLE DAYS</span>
      <h1>{status === 'signed-out' ? '共有スペースにログイン' : status === 'no-household' ? '共有スペースの準備' : '共有データを読み込めません'}</h1>
      {hasInvite && <p className="sharing-notice">招待リンクを開いています。招待されたメールアドレスで登録またはログインしてください。</p>}
      {error && <p className="form-error" role="alert">{error}</p>}
      {status === 'signed-out' && <>
        <form onSubmit={submitAuth}>
          <label>メールアドレス<input type="email" required autoComplete="email" value={email} onChange={event => setEmail(event.target.value)}/></label>
          <label>パスワード<input type="password" required minLength={8} autoComplete={signUp ? 'new-password' : 'current-password'} value={password} onChange={event => setPassword(event.target.value)}/></label>
          {signUp && <p className="form-hint">登録後、確認メールのリンクを開いてください。招待リンクから登録する場合は、招待先のメールアドレスを使います。</p>}
          {message && <p className="form-hint" role="status">{message}</p>}
          <div className="modal-actions"><button className="primary-button" disabled={busy}>{busy ? '処理中...' : signUp ? 'アカウントを作成' : 'ログイン'}</button></div>
        </form>
        <button className="text-button" onClick={() => { setSignUp(value => !value); setMessage('') }}>{signUp ? 'すでにアカウントをお持ちの方' : '新しくアカウントを作成'}</button>
      </>}
      {status === 'no-household' && <form onSubmit={submitHousehold}>
        <p>このアカウントはまだ共有スペースに参加していません。新しく作ると、このブラウザに保存された記録と写真が共有スペースにコピーされます。</p>
        <label>共有スペース名<input required maxLength={80} value={householdName} onChange={event => setHouseholdName(event.target.value)}/></label>
        <p className="form-hint">作成した人が管理者になります。招待した利用者は記録や写真を閲覧・編集できます。</p>
        <div className="modal-actions"><button className="primary-button" disabled={busy}>{busy ? '準備中...' : '共有スペースを作成'}</button></div>
      </form>}
      {status === 'error' && <div className="settings-actions">
        <button className="outline-button" onClick={() => window.location.reload()}>再読み込み</button>
        {supabase && <button className="outline-button" onClick={() => void onSignOut()}>ログアウト</button>}
      </div>}
    </section>
  </main>
}

function SharingSettings({ workspace, email, onSignOut }: { workspace: Workspace, email: string, onSignOut: () => Promise<void> }) {
  const [inviteEmail, setInviteEmail] = useState('')
  const [inviteUrl, setInviteUrl] = useState('')
  const [members, setMembers] = useState<HouseholdMember[]>([])
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (workspace.role !== 'owner') return
    let active = true
    void getHouseholdMembers().then(value => {
      if (active) setMembers(value)
    }).catch(err => {
      if (active) setError(inviteError(err))
    })
    return () => { active = false }
  }, [workspace.id, workspace.role])

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setBusy(true)
    setError('')
    setMessage('')
    setInviteUrl('')
    try {
      setInviteUrl(await createHouseholdInvite(inviteEmail.trim()))
      setMessage('招待リンクを作成しました。招待先のメールアドレスと一緒に安全な方法で共有してください。')
    } catch (err) {
      setError(inviteError(err))
    } finally {
      setBusy(false)
    }
  }

  const copyInvite = async () => {
    try {
      await navigator.clipboard.writeText(inviteUrl)
      setMessage('招待リンクをコピーしました。')
    } catch {
      setError('リンクをコピーできませんでした。入力欄から手動でコピーしてください。')
    }
  }

  const removeMember = async (member: HouseholdMember) => {
    if (!window.confirm(`「${member.email}」の共有アクセスを解除しますか？すでに相手が保存したデータは取り消せません。`)) return
    setBusy(true)
    setError('')
    try {
      await removeHouseholdMember(member.id)
      setMembers(current => current.filter(item => item.id !== member.id))
      setMessage('共有アクセスを解除しました。')
    } catch (err) {
      setError(inviteError(err))
    } finally {
      setBusy(false)
    }
  }

  return <section className="card content-card settings-section sharing-settings">
    <h2>招待・共有</h2>
    <p>「{workspace.name}」の共有スペースです。招待した人は記録と写真を閲覧・追加・編集・削除できます。招待リンクは7日間有効で、招待先のメールアドレスでの確認が必要です。</p>
    {workspace.role === 'owner' && <form onSubmit={submit}>
      <label>招待する人のメールアドレス<input type="email" required maxLength={254} value={inviteEmail} onChange={event => setInviteEmail(event.target.value)}/></label>
      <button className="outline-button" disabled={busy}>{busy ? '作成中...' : '招待リンクを作成'}</button>
    </form>}
    {inviteUrl && <div className="invite-link"><label>招待リンク<input readOnly value={inviteUrl}/></label><button className="outline-button" onClick={() => void copyInvite()}>リンクをコピー</button></div>}
    {workspace.role === 'owner' && <div className="sharing-members"><h3>参加メンバー</h3>{members.map(member => <div className="sharing-member" key={member.id}><span>{member.email}{member.role === 'owner' ? ' · 管理者' : ' · メンバー'}</span>{member.role === 'editor' && <button className="text-button danger" disabled={busy} onClick={() => void removeMember(member)}>アクセス解除</button>}</div>)}</div>}
    {error && <p className="form-error" role="alert">{error}</p>}
    {message && <p className="form-hint" role="status">{message}</p>}
    <div className="sharing-account"><span>{email} · {workspace.role === 'owner' ? '管理者' : 'メンバー'}</span><button className="text-button" onClick={() => void onSignOut()}>ログアウト</button></div>
  </section>
}

function PageTitle({ kicker, title, description, action }: { kicker: string, title: string, description: string, action?: React.ReactNode }) {
  return <div className="page-title"><div><span className="section-kicker">{kicker}</span><h1>{title}</h1><p>{description}</p></div>{action}</div>
}
function Empty({ icon, text }: { icon: React.ReactNode, text: string }) {
  return <div className="empty-state"><span>{icon}</span><p>{text}</p></div>
}
function Modal({ children, onClose }: { children: React.ReactNode, onClose: () => void }) {
  useEffect(() => { const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }; window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key) }, [onClose])
  return <div className="modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}><div className="modal" role="dialog" aria-modal="true"><button className="modal-close" onClick={onClose} aria-label="閉じる"><X size={20}/></button>{children}</div></div>
}

function DialogContent({ dialog, onClose, save, onEditEvent, onDelete }: { dialog: Exclude<Dialog, null>, onClose: () => void, save: (fn: Update) => Promise<void>, onEditEvent: (item: DogEvent) => void, onDelete: (label: string, fn: Update) => void }) {
  const [formError, setFormError] = useState('')
  const [busy, setBusy] = useState(false)
  const [repeat, setRepeat] = useState(dialog.type === 'event' ? dialog.item?.repeat ?? 'none' : 'none')
  const [category, setCategory] = useState(dialog.type === 'event' ? dialog.item?.category ?? '投薬' : '投薬')
  const [reminderEnabled, setReminderEnabled] = useState(dialog.type === 'event' && (dialog.item?.reminder ?? -1) >= 0)
  const [actualTime, setActualTime] = useState(() => { const d = new Date(); return `${localDate(d)}T${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` })
  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    setFormError('')
    setBusy(true)
    try {
      const f = new FormData(e.currentTarget)
      if (dialog.type === 'profile') {
        const photo = f.get('removePhoto') ? '' : await imageFromFile(f.get('photo'), dialogProfile?.photo)
        const item = profileSchema.parse({ name: formString(f, 'name'), breed: formString(f, 'breed'), birthday: formString(f, 'birthday'), sex: formString(f, 'sex'), photo })
        if (item.birthday > today()) throw new Error('誕生日は今日以前の日付を選んでください。')
        await save(d => ({ ...d, profile: item }))
      } else if (dialog.type === 'weight') {
        const item = weightSchema.parse({ id: dialog.item?.id ?? uid(), date: formString(f, 'date'), weight: Number(formString(f, 'weight')), memo: formString(f, 'memo') })
        await save(d => ({ ...d, weights: [...d.weights.filter(x => x.id !== item.id), item] }))
      } else if (dialog.type === 'event') {
        const date = formString(f, 'date'), time = formString(f, 'time')
        let reminder = -1
        if (reminderEnabled) {
          const reminderAt = new Date(formString(f, 'reminderAt'))
          reminder = (dateTime(date, time).getTime() - reminderAt.getTime()) / 60000
          if (!Number.isInteger(reminder) || reminder < 0 || reminder > 525600) throw new Error('通知日時は予定日時以前、1年以内に設定してください。')
        }
        const item = eventSchema.parse({ id: dialog.item?.id ?? uid(), title: formString(f, 'title'), category, date, time, memo: formString(f, 'memo'), repeat, interval: repeat === 'interval' ? Number(formString(f, 'interval')) : 1, reminder, completed: dialog.item?.completed ?? {} })
        await save(d => ({ ...d, events: [...d.events.filter(x => x.id !== item.id), item] }))
      } else if (dialog.type === 'diary') {
        const photo = f.get('removePhoto') ? '' : await imageFromFile(f.get('photo'), dialog.item?.photo)
        const item = diarySchema.parse({ id: dialog.item?.id ?? uid(), date: formString(f, 'date'), title: formString(f, 'title'), condition: formString(f, 'condition'), body: formString(f, 'body'), photo })
        await save(d => ({ ...d, diaries: [...d.diaries.filter(x => x.id !== item.id), item] }))
      }
    } catch (error) { setFormError(error instanceof Error && error.name !== 'ZodError' ? error.message : '入力内容を確認してください。') }
    finally { setBusy(false) }
  }
  const dialogProfile = React.useContext(ProfileContext)
  if (dialog.type === 'eventDetail') {
    const item = dialog.item
    const done = item.completed[dialog.date]
    return <><span className="section-kicker">SCHEDULE</span><h2 className="modal-title">{item.title}</h2><div className="detail-list"><p><span>種類</span><strong>{item.category}</strong></p><p><span>日時</span><strong>{dialog.date} {item.time}</strong></p><p><span>繰り返し</span><strong>{{ none: 'なし', daily: '毎日', weekly: '毎週', monthly: '毎月', interval: `${item.interval}日ごと` }[item.repeat]}</strong></p>{item.memo && <p><span>メモ</span><strong>{item.memo}</strong></p>}{item.category === '投薬' && <p><span>実施状況</span><strong>{done ? `実施済み（${formatDateTime(done)}）` : '未実施'}</strong></p>}</div>{item.category === '投薬' && <div className="medication-box">{done ? <button className="outline-button" onClick={() => void save(d => ({ ...d, events: d.events.map(e => { if (e.id !== item.id) return e; const completed = { ...e.completed }; delete completed[dialog.date]; return { ...e, completed } }) }))}>未実施に戻す</button> : <><label>実際の投薬日時<input type="datetime-local" value={actualTime} onChange={e => setActualTime(e.target.value)}/></label><button className="primary-button" onClick={() => { const time = new Date(actualTime); if (!actualTime || Number.isNaN(time.getTime())) { setFormError('実際の投薬日時を入力してください。'); return } void save(d => ({ ...d, events: d.events.map(e => e.id === item.id ? { ...e, completed: { ...e.completed, [dialog.date]: time.toISOString() } } : e) })) }}><Check size={16}/> 実施済みにする</button></>}{formError && <p className="form-error">{formError}</p>}</div>}<p className="form-hint">編集・削除は繰り返し予定の全体に適用されます。</p><div className="modal-actions"><button className="outline-button danger" onClick={() => onDelete('予定', d => ({ ...d, events: d.events.filter(e => e.id !== item.id) }))}><Trash2 size={16}/> 削除</button><button className="primary-button" onClick={() => onEditEvent(item)}><Pencil size={16}/> 編集</button></div></>
  }
  const title = dialog.type === 'profile' ? 'うちの子プロフィール' : dialog.type === 'weight' ? '体重を記録' : dialog.type === 'event' ? '予定を登録' : '日記を書く'
  const existingReminder = dialog.type === 'event' && dialog.item && dialog.item.reminder >= 0 ? new Date(dateTime(dialog.item.date, dialog.item.time).getTime() - dialog.item.reminder * 60000) : null
  const reminderValue = existingReminder ? `${localDate(existingReminder)}T${String(existingReminder.getHours()).padStart(2, '0')}:${String(existingReminder.getMinutes()).padStart(2, '0')}` : ''
  return <><span className="section-kicker">OUR LITTLE DAYS</span><h2 className="modal-title">{title}</h2><form onSubmit={submit}>
    {dialog.type === 'profile' && <><label>お名前 <em>必須</em><input name="name" required maxLength={50} defaultValue={dialogProfile?.name} placeholder="例：こむぎ"/></label><label>犬種<input name="breed" maxLength={100} defaultValue={dialogProfile?.breed} placeholder="例：柴犬"/></label><div className="form-grid"><label>お誕生日 <em>必須</em><input name="birthday" type="date" required max={today()} defaultValue={dialogProfile?.birthday}/></label><label>性別<select name="sex" defaultValue={dialogProfile?.sex ?? '不明'}><option>男の子</option><option>女の子</option><option>不明</option></select></label></div><PhotoField existing={dialogProfile?.photo}/></>}
    {dialog.type === 'weight' && <><div className="form-grid"><label>測定日 <em>必須</em><input name="date" type="date" required defaultValue={dialog.item?.date ?? today()}/></label><label>体重（kg） <em>必須</em><input name="weight" type="number" min="0.01" max="200" step="0.01" required defaultValue={dialog.item?.weight} placeholder="例：5.2"/></label></div><label>メモ<textarea name="memo" maxLength={500} defaultValue={dialog.item?.memo} placeholder="体調や気づいたことなど"/></label></>}
    {dialog.type === 'event' && <><label>予定の名前 <em>必須</em><input name="title" required maxLength={100} defaultValue={dialog.item?.title} placeholder="例：フィラリアのお薬"/></label><label>種類<select value={category} onChange={e => setCategory(e.target.value as DogEvent['category'])}>{Object.keys(categoryColors).map(x => <option key={x}>{x}</option>)}</select></label><div className="form-grid"><label>日付 <em>必須</em><input type="date" name="date" required defaultValue={dialog.item?.date ?? dialog.date ?? today()}/></label><label>時刻 <em>必須</em><input type="time" name="time" required defaultValue={dialog.item?.time ?? '09:00'}/></label></div><label>繰り返し<select value={repeat} onChange={e => setRepeat(e.target.value as DogEvent['repeat'])}><option value="none">繰り返さない</option><option value="daily">毎日</option><option value="weekly">毎週</option><option value="monthly">毎月</option><option value="interval">指定した日数ごと</option></select></label>{repeat === 'interval' && <label>繰り返す間隔（日）<input name="interval" type="number" min="1" max="365" required defaultValue={dialog.item?.interval ?? 1}/></label>}<label className="check-label"><input type="checkbox" checked={reminderEnabled} onChange={e => setReminderEnabled(e.target.checked)}/> アプリ内で通知する</label>{reminderEnabled && <><label>最初の通知日時 <em>必須</em><input type="datetime-local" name="reminderAt" required defaultValue={reminderValue}/></label><p className="form-hint">繰り返し予定は、最初の予定と同じ時間差で各回に通知します。</p></>}<label>メモ<textarea name="memo" maxLength={500} defaultValue={dialog.item?.memo}/></label></>}
    {dialog.type === 'diary' && <><label>日付 <em>必須</em><input name="date" type="date" required defaultValue={dialog.item?.date ?? today()}/></label><label>タイトル <em>必須</em><input name="title" required maxLength={100} defaultValue={dialog.item?.title} placeholder="例：はじめての公園"/></label><label>今日の健康状態<select name="condition" defaultValue={dialog.item?.condition ?? '元気'}><option>元気</option><option>ふつう</option><option>気になる</option></select></label><label>日記・体調メモ<textarea name="body" maxLength={3000} rows={5} defaultValue={dialog.item?.body} placeholder="今日のできごとや、体調の変化を記録しましょう"/></label><PhotoField existing={dialog.item?.photo}/></>}
    {formError && <p className="form-error" role="alert">{formError}</p>}<div className="modal-actions"><button type="button" className="outline-button" onClick={onClose}>キャンセル</button><button className="primary-button" disabled={busy} type="submit">{busy ? '保存中...' : '保存する'} <Check size={16}/></button></div>
  </form></>
}
const ProfileContext = React.createContext<Profile | null>(null)
function PhotoField({ existing }: { existing?: string }) {
  return <div className="photo-field"><label><Camera size={16}/> 写真（3MB以下）<input name="photo" type="file" accept="image/jpeg,image/png,image/webp,image/gif"/></label>{existing && <label className="check-label"><input name="removePhoto" type="checkbox"/> 現在の写真を削除</label>}</div>
}

