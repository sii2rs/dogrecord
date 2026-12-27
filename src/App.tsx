import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import FullCalendar from '@fullcalendar/react'
import dayGridPlugin from '@fullcalendar/daygrid'
import timeGridPlugin from '@fullcalendar/timegrid'
import interactionPlugin from '@fullcalendar/interaction'
import jaLocale from '@fullcalendar/core/locales/ja'
import {
  CategoryScale,
  Chart as ChartJS,
  Filler,
  LinearScale,
  LineElement,
  PointElement,
  Tooltip,
} from 'chart.js'
import { Line } from 'react-chartjs-2'
import { storage } from './storage'
import {
  calculateAge,
  dateWithOffset,
  localDate,
  makeId,
  occurrences,
  readImage,
  reminderDate,
  repeatLabel,
} from './utils'
import {
  emptyData,
  type AppData,
  type CalendarEvent,
  type DiaryEntry,
  type EventCategory,
  type Profile,
  type RepeatFrequency,
  type WeightEntry,
} from './types'
import './App.css'

ChartJS.register(CategoryScale, LinearScale, PointElement, LineElement, Filler, Tooltip)

type Page = 'home' | 'growth' | 'calendar' | 'diary' | 'settings'
type Range = '1カ月' | '3カ月' | '6カ月' | '1年' | '全期間'

const pages: { id: Page; label: string; icon: string }[] = [
  { id: 'home', label: 'ホーム', icon: '⌂' },
  { id: 'growth', label: '成長記録', icon: '↗' },
  { id: 'calendar', label: 'カレンダー', icon: '▦' },
  { id: 'diary', label: '日記', icon: '▤' },
  { id: 'settings', label: '設定', icon: '⚙' },
]

const categoryLabels: Record<EventCategory, string> = {
  medication: '投薬',
  clinic: '通院',
  vaccine: '予防接種',
  grooming: 'トリミング',
  other: 'その他',
}

const categoryColors: Record<EventCategory, string> = {
  medication: '#83977a',
  clinic: '#d09275',
  vaccine: '#8c9db0',
  grooming: '#bb93ac',
  other: '#a89c79',
}

const blankProfile: Profile = { name: '', breed: '', birthday: '', gender: 'unknown', photo: '' }

function formatDate(date: string): string {
  if (!date) return '—'
  const parsed = new Date(`${date}T00:00:00`)
  return Number.isNaN(parsed.getTime())
    ? date
    : new Intl.DateTimeFormat('ja-JP', { year: 'numeric', month: 'long', day: 'numeric' }).format(parsed)
}

function localDateTime(date = new Date()): string {
  return `${localDate(date)}T${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isSafeImage(value: string): boolean {
  return /^data:image\/(?:avif|gif|jpeg|png|webp);base64,[a-z0-9+/]+={0,2}$/i.test(value)
}

function isValidBackup(value: unknown): value is AppData {
  if (!isRecord(value) || !Array.isArray(value.weights) || !Array.isArray(value.events) || !Array.isArray(value.diaries)) return false
  const profile = value.profile
  if (
    profile !== null &&
    (!isRecord(profile) ||
      typeof profile.name !== 'string' ||
      typeof profile.breed !== 'string' ||
      typeof profile.birthday !== 'string' ||
      !['male', 'female', 'unknown'].includes(String(profile.gender)) ||
      typeof profile.photo !== 'string' ||
      (profile.photo !== '' && !isSafeImage(profile.photo)))
  ) return false
  const validWeights = value.weights.every(
    (item) =>
      isRecord(item) &&
      typeof item.id === 'string' &&
      typeof item.date === 'string' &&
      typeof item.weight === 'number' &&
      Number.isFinite(item.weight) &&
      typeof item.note === 'string',
  )
  const validEvents = value.events.every(
    (item) =>
      isRecord(item) &&
      typeof item.id === 'string' &&
      typeof item.title === 'string' &&
      ['medication', 'clinic', 'vaccine', 'grooming', 'other'].includes(String(item.category)) &&
      typeof item.date === 'string' &&
      typeof item.time === 'string' &&
      typeof item.note === 'string' &&
      ['none', 'daily', 'weekly', 'monthly', 'interval'].includes(String(item.repeat)) &&
      typeof item.intervalDays === 'number' &&
      typeof item.reminderAt === 'string' &&
      isRecord(item.completedOccurrences),
  )
  const validDiaries = value.diaries.every(
    (item) =>
      isRecord(item) &&
      typeof item.id === 'string' &&
      typeof item.date === 'string' &&
      typeof item.title === 'string' &&
      typeof item.mood === 'string' &&
      typeof item.note === 'string' &&
      typeof item.photo === 'string' &&
      (item.photo === '' || isSafeImage(item.photo)),
  )
  return validWeights && validEvents && validDiaries
}

function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <section className={`card ${className}`}>{children}</section>
}

function PageHeading({ eyebrow, title, subtitle }: { eyebrow: string; title: string; subtitle?: string }) {
  return (
    <div className="page-heading">
      <p className="eyebrow">{eyebrow}</p>
      <h1>{title}</h1>
      {subtitle && <p className="page-subtitle">{subtitle}</p>}
    </div>
  )
}

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section className="modal-card" role="dialog" aria-modal="true" aria-labelledby="modal-title">
        <div className="modal-heading">
          <h2 id="modal-title">{title}</h2>
          <button className="icon-button" type="button" aria-label="閉じる" onClick={onClose}>×</button>
        </div>
        {children}
      </section>
    </div>
  )
}

function Photo({ src, className = '' }: { src: string; className?: string }) {
  return src && isSafeImage(src) ? (
    <img className={`photo ${className}`} src={src} alt="愛犬の写真" />
  ) : (
    <div className={`photo-placeholder ${className}`} aria-label="写真はまだありません">🐕</div>
  )
}

function App() {
  const [data, setData] = useState<AppData>(() => structuredClone(emptyData))
  const [page, setPage] = useState<Page>('home')
  const [loaded, setLoaded] = useState(false)
  const [storageReady, setStorageReady] = useState(false)
  const [profileRevision, setProfileRevision] = useState(0)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    storage.load()
      .then((savedData) => {
        setData(savedData)
        setStorageReady(true)
      })
      .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : '記録を読み込めませんでした。'))
      .finally(() => setLoaded(true))
  }, [])

  useEffect(() => {
    if (!loaded || !storageReady) return
    storage.save(data).catch((cause: unknown) => {
      setError(cause instanceof Error ? cause.message : '記録を保存できませんでした。')
    })
  }, [data, loaded, storageReady])

  useEffect(() => {
    if (!message) return
    const timeout = window.setTimeout(() => setMessage(''), 4500)
    return () => window.clearTimeout(timeout)
  }, [message])

  useEffect(() => {
    const checkReminders = () => {
      const now = new Date()
      const today = localDate(now)
      data.events.forEach((event) => {
        occurrences(event, today, today).forEach((date) => {
          if (event.completedOccurrences[date]) return
          const reminder = reminderDate(event, date)
          if (!reminder) return
          const difference = now.getTime() - reminder.getTime()
          const key = `inu-reminder:${event.id}:${date}`
          if (difference < 0 || difference > 60_000 || sessionStorage.getItem(key)) return
          sessionStorage.setItem(key, 'shown')
          setMessage(`お知らせ：${event.title}の予定があります。`)
          if ('Notification' in window && Notification.permission === 'granted') {
            new Notification('いぬのきろく', { body: `${event.title}（${categoryLabels[event.category]}）` })
          }
        })
      })
    }
    checkReminders()
    const interval = window.setInterval(checkReminders, 30_000)
    return () => window.clearInterval(interval)
  }, [data.events])

  const updateProfile = (profile: Profile) => setData((current) => ({ ...current, profile }))

  const exportBackup = () => {
    const file = new Blob([JSON.stringify({ version: 1, exportedAt: new Date().toISOString(), data }, null, 2)], {
      type: 'application/json',
    })
    const url = URL.createObjectURL(file)
    const link = document.createElement('a')
    link.href = url
    link.download = `inu-no-kiroku-${localDate()}.json`
    link.click()
    URL.revokeObjectURL(url)
    setMessage('バックアップを保存しました。')
  }

  const importBackup = async (file?: File) => {
    if (!file) return
    try {
      if (file.size > 25 * 1024 * 1024) throw new Error('バックアップは25MB以下のファイルを選択してください。')
      const parsed: unknown = JSON.parse(await file.text())
      const restored = isRecord(parsed) && 'data' in parsed ? parsed.data : parsed
      if (!isValidBackup(restored)) throw new Error('バックアップの形式が正しくありません。')
      if (!window.confirm('現在の記録をバックアップの内容に置き換えます。よろしいですか？')) return
      setData(restored)
      setProfileRevision((revision) => revision + 1)
      setError('')
      setMessage('バックアップを復元しました。')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'バックアップを読み込めませんでした。')
    }
  }

  if (!loaded) {
    return <div className="loading-screen"><span>🐾</span><p>記録を読み込んでいます…</p></div>
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <a className="brand" href="#" onClick={(event) => { event.preventDefault(); setPage('home') }}>
          <span className="brand-mark">🐾</span>
          <span>いぬのきろく<small>INU NO KIROKU</small></span>
        </a>
        <div className="topbar-right">
          {error && <span className="save-state error-text" role="status">{error}</span>}
          {!error && <span className="save-state"><span className="status-dot" /> 自動保存中</span>}
          <button className="avatar-button" type="button" onClick={() => setPage('settings')} aria-label="設定を開く">
            <Photo src={data.profile?.photo ?? ''} />
          </button>
        </div>
      </header>

      <main className="main-content">
        {page === 'home' && <HomePage data={data} go={setPage} />}
        {page === 'growth' && <GrowthPage data={data} setData={setData} notify={setMessage} />}
        {page === 'calendar' && <CalendarPage data={data} setData={setData} notify={setMessage} />}
        {page === 'diary' && <DiaryPage data={data} setData={setData} />}
        {page === 'settings' && (
          <SettingsPage
            key={profileRevision}
            profile={data.profile ?? blankProfile}
            updateProfile={updateProfile}
            exportBackup={exportBackup}
            importBackup={importBackup}
            notify={setMessage}
          />
        )}
      </main>

      {message && <div className="toast" role="status"><span>✦</span>{message}</div>}
      <nav className="bottom-nav" aria-label="メインメニュー">
        {pages.map((item) => (
          <button
            className={`nav-item ${page === item.id ? 'active' : ''}`}
            type="button"
            key={item.id}
            onClick={() => setPage(item.id)}
            aria-current={page === item.id ? 'page' : undefined}
          >
            <span className="nav-icon">{item.icon}</span>
            <span>{item.label}</span>
          </button>
        ))}
      </nav>
    </div>
  )
}

function HomePage({ data, go }: { data: AppData; go: (page: Page) => void }) {
  const { profile, weights, events, diaries } = data
  const today = localDate()
  const upcoming = useMemo(() => {
    const items = events.flatMap((event) =>
      occurrences(event, today, dateWithOffset(7)).map((date) => ({ event, date })),
    )
    return items
      .filter(({ event, date }) => !event.completedOccurrences[date])
      .sort((a, b) => `${a.date}T${a.event.time}`.localeCompare(`${b.date}T${b.event.time}`))
      .slice(0, 4)
  }, [events, today])
  const latestWeight = [...weights].sort((a, b) => b.date.localeCompare(a.date))[0]

  return (
    <>
      <section className="welcome-banner">
        <div className="welcome-copy">
          <span className="welcome-tag">YOUR DOG'S LITTLE JOURNAL</span>
          <h1>今日もいっしょに、<br /><em>健やかな毎日。</em></h1>
          <p>{profile?.name ? `${profile.name}ちゃんの毎日を、ここに残していきましょう。` : '愛犬の成長と健康を、ここに残していきましょう。'}</p>
          <button className="button button-primary" type="button" onClick={() => go(profile ? 'growth' : 'settings')}>
            {profile ? '成長を記録する' : '愛犬のプロフィールを登録'} <span>→</span>
          </button>
        </div>
        <div className="welcome-art" aria-hidden="true"><span className="sun-shape" /><span className="art-dog">🐕</span><span className="leaf leaf-one">✿</span><span className="leaf leaf-two">✦</span></div>
      </section>

      <div className="home-grid">
        <div className="home-main-column">
          <div className="section-title-row">
            <div><p className="eyebrow">OVERVIEW</p><h2>今日のようす</h2></div>
            <span className="today-label">{formatDate(today)}</span>
          </div>
          <div className="stats-grid">
            <Card className="stat-card">
              <div className="stat-icon soft-green">♡</div>
              <span className="stat-label">年齢</span>
              <strong>{profile ? calculateAge(profile.birthday) : '—'}</strong>
              <small>{profile?.breed || 'プロフィール未登録'}</small>
            </Card>
            <Card className="stat-card">
              <div className="stat-icon soft-peach">⌁</div>
              <span className="stat-label">最新の体重</span>
              <strong>{latestWeight ? `${latestWeight.weight.toFixed(1)}<span> kg</span>` : '—'}</strong>
              <small>{latestWeight ? formatDate(latestWeight.date) : '測定記録はありません'}</small>
            </Card>
            <Card className="stat-card">
              <div className="stat-icon soft-lilac">▤</div>
              <span className="stat-label">日記</span>
              <strong>{diaries.length}<span> 件</span></strong>
              <small>これまでの記録</small>
            </Card>
          </div>

          <Card className="upcoming-card">
            <div className="card-heading">
              <div><p className="eyebrow">NEXT 7 DAYS</p><h2>これからの予定</h2></div>
              <button className="text-button" type="button" onClick={() => go('calendar')}>すべて見る <span>→</span></button>
            </div>
            {upcoming.length ? (
              <div className="upcoming-list">
                {upcoming.map(({ event, date }) => (
                  <div className="upcoming-item" key={`${event.id}-${date}`}>
                    <span className="upcoming-date"><b>{new Date(`${date}T00:00:00`).getDate()}</b><small>{new Intl.DateTimeFormat('ja-JP', { weekday: 'short' }).format(new Date(`${date}T00:00:00`))}</small></span>
                    <span className="category-dot" style={{ background: categoryColors[event.category] }} />
                    <span className="upcoming-name"><strong>{event.title}</strong><small>{categoryLabels[event.category]} · {event.time}</small></span>
                    {date === today && <span className="today-chip">今日</span>}
                  </div>
                ))}
              </div>
            ) : (
              <div className="empty-state compact-empty"><span>☀</span><p>直近の予定はありません</p><button className="text-button" type="button" onClick={() => go('calendar')}>予定を登録する →</button></div>
            )}
          </Card>
        </div>

        <aside className="home-side-column">
          <Card className="profile-card">
            <div className="card-heading"><div><p className="eyebrow">MY BEST FRIEND</p><h2>プロフィール</h2></div><button className="icon-button" type="button" onClick={() => go('settings')} aria-label="プロフィールを編集">↗</button></div>
            <div className="profile-summary">
              <Photo src={profile?.photo ?? ''} className="profile-photo" />
              <div><h3>{profile?.name || '愛犬を登録しましょう'}</h3><p>{profile?.breed || '犬種未登録'}</p></div>
            </div>
            <div className="profile-meta">
              <div><span>お誕生日</span><b>{profile?.birthday ? formatDate(profile.birthday) : '—'}</b></div>
              <div><span>性別</span><b>{profile?.gender === 'male' ? '男の子' : profile?.gender === 'female' ? '女の子' : '—'}</b></div>
              <div><span>年齢</span><b>{profile ? calculateAge(profile.birthday) : '—'}</b></div>
            </div>
          </Card>
          <Card className="quick-card">
            <p className="eyebrow">QUICK ACCESS</p><h2>記録をつける</h2>
            <button type="button" onClick={() => go('growth')}><span className="quick-icon soft-peach">↗</span><span><b>体重を記録</b><small>日々の成長をチェック</small></span><span className="quick-arrow">→</span></button>
            <button type="button" onClick={() => go('calendar')}><span className="quick-icon soft-blue">▦</span><span><b>予定を追加</b><small>通院やお薬の予定</small></span><span className="quick-arrow">→</span></button>
            <button type="button" onClick={() => go('diary')}><span className="quick-icon soft-lilac">▤</span><span><b>日記を書く</b><small>今日の思い出を残す</small></span><span className="quick-arrow">→</span></button>
          </Card>
        </aside>
      </div>
      <p className="footer-note">小さな記録が、大切な毎日をつくります <span>♡</span></p>
    </>
  )
}

function GrowthPage({
  data,
  setData,
  notify,
}: {
  data: AppData
  setData: React.Dispatch<React.SetStateAction<AppData>>
  notify: (message: string) => void
}) {
  const ranges: Range[] = ['1カ月', '3カ月', '6カ月', '1年', '全期間']
  const [range, setRange] = useState<Range>('3カ月')
  const [editingId, setEditingId] = useState('')
  const [form, setForm] = useState(() => ({ date: localDate(), weight: '', note: '' }))
  const [today] = useState(localDate)
  const endDate = new Date(`${today}T00:00:00`)
  const rangeMonths: Record<Range, number> = { '1カ月': 1, '3カ月': 3, '6カ月': 6, '1年': 12, '全期間': 0 }
  const months = rangeMonths[range]
  if (months) {
    const day = endDate.getDate()
    endDate.setDate(1)
    endDate.setMonth(endDate.getMonth() - months)
    endDate.setDate(Math.min(day, new Date(endDate.getFullYear(), endDate.getMonth() + 1, 0).getDate()))
    endDate.setHours(0, 0, 0, 0)
  }
  const filtered = [...data.weights]
    .filter((entry) => range === '全期間' || new Date(`${entry.date}T00:00:00`) >= endDate)
    .sort((a, b) => a.date.localeCompare(b.date))
  const latest = [...data.weights].sort((a, b) => b.date.localeCompare(a.date))[0]
  const values = filtered.map((entry) => entry.weight)

  const resetForm = () => {
    setEditingId('')
    setForm({ date: localDate(), weight: '', note: '' })
  }
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const weight = Number(form.weight)
    if (!form.date || !Number.isFinite(weight) || weight <= 0 || weight > 200) {
      notify('測定日と、0より大きい体重（200kg以下）を入力してください。')
      return
    }
    const entry: WeightEntry = { id: editingId || makeId(), date: form.date, weight, note: form.note.trim() }
    setData((current) => ({
      ...current,
      weights: [...current.weights.filter((item) => item.id !== entry.id), entry].sort((a, b) => a.date.localeCompare(b.date)),
    }))
    resetForm()
    notify('体重を記録しました。')
  }
  const edit = (entry: WeightEntry) => {
    setEditingId(entry.id)
    setForm({ date: entry.date, weight: String(entry.weight), note: entry.note })
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }
  const remove = (entry: WeightEntry) => {
    if (!window.confirm(`${formatDate(entry.date)}の体重記録を削除しますか？`)) return
    setData((current) => ({ ...current, weights: current.weights.filter((item) => item.id !== entry.id) }))
    if (editingId === entry.id) resetForm()
  }

  return (
    <>
      <PageHeading eyebrow="GROWTH & HEALTH" title="成長記録" subtitle="体重の変化を記録して、健やかな成長を見守りましょう。" />
      <div className="growth-summary-grid">
        <Card className="growth-highlight"><div><span className="stat-label">最新の体重</span><strong>{latest ? latest.weight.toFixed(1) : '—'}<small>{latest ? 'kg' : ''}</small></strong><span className="muted">{latest ? formatDate(latest.date) : 'まずは記録してみましょう'}</span></div><span className="growth-decoration">⌁</span></Card>
        <Card className="growth-mini-stat"><span className="stat-label">記録した回数</span><strong>{data.weights.length}<small>回</small></strong><span className="muted">これまでの体重測定</span></Card>
        <Card className="growth-mini-stat"><span className="stat-label">期間内の変化</span><strong>{values.length > 1 ? `${(values.at(-1)! - values[0]!).toFixed(1)}` : '—'}<small>{values.length > 1 ? 'kg' : ''}</small></strong><span className="muted">{range}の記録から</span></Card>
      </div>
      <Card className="chart-card">
        <div className="card-heading chart-heading"><div><p className="eyebrow">WEIGHT TRACKER</p><h2>体重の推移</h2></div><div className="range-tabs" role="group" aria-label="グラフ表示期間">{ranges.map((item) => <button type="button" className={range === item ? 'selected' : ''} key={item} onClick={() => setRange(item)}>{item}</button>)}</div></div>
        {filtered.length ? (
          <div className="chart-wrap">
            <Line
              data={{
                labels: filtered.map((entry) => new Intl.DateTimeFormat('ja-JP', { month: 'numeric', day: 'numeric' }).format(new Date(`${entry.date}T00:00:00`))),
                datasets: [{
                  data: values,
                  borderColor: '#829778',
                  backgroundColor: 'rgba(130, 151, 120, .13)',
                  fill: true,
                  tension: 0.36,
                  borderWidth: 3,
                  pointRadius: 4,
                  pointHoverRadius: 6,
                  pointBackgroundColor: '#fff',
                  pointBorderColor: '#829778',
                  pointBorderWidth: 2,
                }],
              }}
              options={{
                responsive: true,
                maintainAspectRatio: false,
                plugins: { legend: { display: false }, tooltip: { callbacks: { label: (context) => `${context.parsed.y} kg` } } },
                scales: {
                  x: { grid: { display: false }, ticks: { color: '#92988e', maxTicksLimit: 8 } },
                  y: { grid: { color: '#edf0e9' }, ticks: { color: '#92988e', callback: (value) => `${value} kg` }, suggestedMin: Math.max(0, Math.min(...values) - 1) },
                },
              }}
            />
          </div>
        ) : <div className="empty-state chart-empty"><span>⌁</span><p>この期間の体重記録はありません</p><small>下のフォームから、最初の記録を追加しましょう。</small></div>}
      </Card>

      <div className="growth-bottom-grid">
        <Card className="form-card">
          <div className="card-heading"><div><p className="eyebrow">{editingId ? 'EDIT RECORD' : 'NEW RECORD'}</p><h2>{editingId ? '体重を編集' : '体重を記録'}</h2></div><span className="form-heading-icon">＋</span></div>
          <form className="form-stack" onSubmit={submit}>
            <label>測定日<input type="date" max={localDate()} value={form.date} required onChange={(event) => setForm({ ...form, date: event.target.value })} /></label>
            <label>体重 <span className="unit-hint">(kg)</span><div className="input-with-unit"><input type="number" min="0.1" max="200" step="0.1" placeholder="例：8.4" value={form.weight} required onChange={(event) => setForm({ ...form, weight: event.target.value })} /><span>kg</span></div></label>
            <label>メモ <span className="unit-hint">(任意)</span><textarea rows={3} placeholder="食欲や体調など、気づいたことをメモ" value={form.note} onChange={(event) => setForm({ ...form, note: event.target.value })} /></label>
            <div className="form-actions"><button className="button button-primary" type="submit">{editingId ? '変更を保存' : '記録を追加'} <span>→</span></button>{editingId && <button className="button button-quiet" type="button" onClick={resetForm}>キャンセル</button>}</div>
          </form>
        </Card>
        <Card className="history-card">
          <div className="card-heading"><div><p className="eyebrow">ALL RECORDS</p><h2>記録の一覧</h2></div><span className="count-chip">{data.weights.length} 件</span></div>
          {data.weights.length ? (
            <div className="table-wrap"><table><thead><tr><th>測定日</th><th>体重</th><th>メモ</th><th><span className="visually-hidden">操作</span></th></tr></thead><tbody>{[...data.weights].sort((a, b) => b.date.localeCompare(a.date)).map((entry) => <tr key={entry.id}><td>{formatDate(entry.date)}</td><td><b>{entry.weight.toFixed(1)} kg</b></td><td className="note-cell">{entry.note || '—'}</td><td><div className="row-actions"><button type="button" onClick={() => edit(entry)} aria-label="編集">編集</button><button type="button" className="delete-link" onClick={() => remove(entry)} aria-label="削除">削除</button></div></td></tr>)}</tbody></table></div>
          ) : <div className="empty-state compact-empty"><span>♡</span><p>まだ体重記録がありません</p></div>}
        </Card>
      </div>
    </>
  )
}

function CalendarPage({
  data,
  setData,
  notify,
}: {
  data: AppData
  setData: React.Dispatch<React.SetStateAction<AppData>>
  notify: (message: string) => void
}) {
  const [draft, setDraft] = useState<CalendarEvent | null>(null)
  const [selected, setSelected] = useState<{ event: CalendarEvent; date: string } | null>(null)
  const today = localDate()
  const calendarEvents = useMemo(() => data.events.flatMap((event) =>
    occurrences(event, dateWithOffset(-366), dateWithOffset(366)).map((date) => {
      const done = Boolean(event.completedOccurrences[date])
      return {
        id: `${event.id}:${date}`,
        title: `${event.category === 'medication' ? '💊 ' : ''}${event.title}${done ? ' ✓' : ''}`,
        start: `${date}T${event.time || '09:00'}:00`,
        backgroundColor: done ? '#b5c4ad' : categoryColors[event.category],
        borderColor: done ? '#b5c4ad' : categoryColors[event.category],
        extendedProps: { eventId: event.id, occurrenceDate: date },
      }
    }),
  ), [data.events])
  const upcoming = data.events.flatMap((event) =>
    occurrences(event, today, dateWithOffset(30)).map((date) => ({ event, date })),
  ).sort((a, b) => `${a.date}T${a.event.time}`.localeCompare(`${b.date}T${b.event.time}`)).slice(0, 5)

  const createDraft = (date = today) => setDraft({
    id: makeId(),
    title: '',
    category: 'medication',
    date,
    time: '09:00',
    note: '',
    repeat: 'none',
    intervalDays: 1,
    reminderAt: '',
    completedOccurrences: {},
  })

  const saveEvent = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!draft?.title.trim() || !draft.date || !draft.time) {
      notify('予定名、日付、時刻を入力してください。')
      return
    }
    if (draft.repeat === 'interval' && (!Number.isInteger(draft.intervalDays) || draft.intervalDays < 1 || draft.intervalDays > 365)) {
      notify('繰り返し間隔は1〜365日の範囲で入力してください。')
      return
    }
    setData((current) => ({ ...current, events: [...current.events.filter((item) => item.id !== draft.id), draft] }))
    setDraft(null)
    notify('予定を保存しました。')
  }

  const completeOccurrence = (event: CalendarEvent, date: string) => {
    const completed = event.completedOccurrences[date]
      ? Object.fromEntries(Object.entries(event.completedOccurrences).filter(([key]) => key !== date))
      : { ...event.completedOccurrences, [date]: localDateTime() }
    setData((current) => ({
      ...current,
      events: current.events.map((item) => item.id === event.id ? { ...item, completedOccurrences: completed } : item),
    }))
    setSelected({ event: { ...event, completedOccurrences: completed }, date })
    notify(event.completedOccurrences[date] ? '未実施に戻しました。' : '実施済みにしました。')
  }

  const removeEvent = (event: CalendarEvent) => {
    if (!window.confirm(`「${event.title}」を削除しますか？`)) return
    setData((current) => ({ ...current, events: current.events.filter((item) => item.id !== event.id) }))
    setSelected(null)
    notify('予定を削除しました。')
  }

  return (
    <>
      <PageHeading eyebrow="YOUR SCHEDULE" title="カレンダー" subtitle="通院やお薬など、大切な予定を忘れずに。" />
      <div className="calendar-page-grid">
        <Card className="calendar-card">
          <div className="calendar-card-heading"><div><p className="eyebrow">SCHEDULE</p><h2>予定カレンダー</h2></div><button className="button button-primary" type="button" onClick={() => createDraft()}>＋ 予定を追加</button></div>
          <div className="calendar-legend">{Object.entries(categoryLabels).map(([key, label]) => <span key={key}><i style={{ background: categoryColors[key as EventCategory] }} />{label}</span>)}</div>
          <div className="calendar-wrap">
            <FullCalendar
              plugins={[dayGridPlugin, timeGridPlugin, interactionPlugin]}
              initialView="dayGridMonth"
              locale={jaLocale}
              headerToolbar={{ left: 'prev,next today', center: 'title', right: 'dayGridMonth,timeGridWeek' }}
              buttonText={{ today: '今日', month: '月', week: '週' }}
              events={calendarEvents}
              dateClick={(info) => createDraft(info.dateStr.slice(0, 10))}
              eventClick={(info) => {
                const event = data.events.find((item) => item.id === info.event.extendedProps.eventId)
                if (event) setSelected({ event, date: String(info.event.extendedProps.occurrenceDate) })
              }}
              height="auto"
              dayMaxEvents
              eventDisplay="block"
            />
          </div>
        </Card>
        <Card className="calendar-side-card">
          <div className="card-heading"><div><p className="eyebrow">UP NEXT</p><h2>これからの予定</h2></div><span className="upcoming-count">{upcoming.length}</span></div>
          {upcoming.length ? <div className="schedule-list">{upcoming.map(({ event, date }) => <button className="schedule-item" type="button" key={`${event.id}-${date}`} onClick={() => setSelected({ event, date })}><span className="schedule-date"><b>{new Date(`${date}T00:00:00`).getDate()}</b><small>{new Intl.DateTimeFormat('ja-JP', { month: 'short' }).format(new Date(`${date}T00:00:00`))}</small></span><span className="schedule-info"><b>{event.title}</b><small>{event.time} · {categoryLabels[event.category]}</small></span><span className="schedule-arrow">›</span></button>)}</div> : <div className="empty-state compact-empty"><span>☀</span><p>予定はまだありません</p></div>}
          <button className="button button-outline full-width" type="button" onClick={() => createDraft()}>＋ 新しい予定を登録</button>
          <div className="medication-note"><span>♡</span><p>投薬予定は実施済み・未実施を記録できます。</p></div>
        </Card>
      </div>

      {draft && <Modal title={data.events.some((item) => item.id === draft.id) ? '予定を編集' : '予定を登録'} onClose={() => setDraft(null)}>
        <form className="form-stack modal-form" onSubmit={saveEvent}>
          <label>予定の名前<input type="text" maxLength={80} placeholder="例：フィラリアのお薬" value={draft.title} required onChange={(event) => setDraft({ ...draft, title: event.target.value })} /></label>
          <div className="form-row"><label>種類<select value={draft.category} onChange={(event) => setDraft({ ...draft, category: event.target.value as EventCategory })}>{Object.entries(categoryLabels).map(([key, label]) => <option value={key} key={key}>{label}</option>)}</select></label><label>日付<input type="date" value={draft.date} required onChange={(event) => setDraft({ ...draft, date: event.target.value })} /></label></div>
          <div className="form-row"><label>時刻<input type="time" value={draft.time} required onChange={(event) => setDraft({ ...draft, time: event.target.value })} /></label><label>繰り返し<select value={draft.repeat} onChange={(event) => setDraft({ ...draft, repeat: event.target.value as RepeatFrequency })}><option value="none">繰り返しなし</option><option value="daily">毎日</option><option value="weekly">毎週</option><option value="monthly">毎月</option><option value="interval">指定間隔</option></select></label></div>
          {draft.repeat === 'interval' && <label>繰り返す間隔（日）<input type="number" min="1" max="365" value={draft.intervalDays} required onChange={(event) => setDraft({ ...draft, intervalDays: Number(event.target.value) })} /></label>}
          <label>通知日時 <span className="unit-hint">(任意)</span><input type="datetime-local" value={draft.reminderAt} onChange={(event) => setDraft({ ...draft, reminderAt: event.target.value })} /><small className="field-hint">アプリを開いているときに、お知らせを表示します。</small></label>
          <label>メモ <span className="unit-hint">(任意)</span><textarea rows={2} placeholder="持ち物や注意点など" value={draft.note} onChange={(event) => setDraft({ ...draft, note: event.target.value })} /></label>
          <div className="form-actions"><button className="button button-primary" type="submit">予定を保存 <span>→</span></button><button className="button button-quiet" type="button" onClick={() => setDraft(null)}>キャンセル</button></div>
        </form>
      </Modal>}

      {selected && <Modal title={selected.event.title} onClose={() => setSelected(null)}>
        <div className="event-details">
          <span className="event-category-label" style={{ color: categoryColors[selected.event.category] }}>{categoryLabels[selected.event.category]}</span>
          <p className="event-date-detail">{formatDate(selected.date)} · {selected.event.time}</p>
          <p className="event-repeat-detail">{repeatLabel(selected.event.repeat, selected.event.intervalDays)}</p>
          {selected.event.note && <p className="event-note-detail">{selected.event.note}</p>}
          {selected.event.category === 'medication' && <div className={`medication-status ${selected.event.completedOccurrences[selected.date] ? 'done' : ''}`}><span>{selected.event.completedOccurrences[selected.date] ? '✓ 実施済み' : '○ 未実施'}</span>{selected.event.completedOccurrences[selected.date] && <small>投薬日時：{new Intl.DateTimeFormat('ja-JP', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(selected.event.completedOccurrences[selected.date]))}</small>}</div>}
          <div className="form-actions event-actions">
            {selected.event.category === 'medication' && <button className="button button-primary" type="button" onClick={() => completeOccurrence(selected.event, selected.date)}>{selected.event.completedOccurrences[selected.date] ? '未実施に戻す' : '実施済みにする'}</button>}
            <button className="button button-outline" type="button" onClick={() => { setDraft(selected.event); setSelected(null) }}>編集</button>
            <button className="button button-danger" type="button" onClick={() => removeEvent(selected.event)}>削除</button>
          </div>
        </div>
      </Modal>}
    </>
  )
}

function DiaryPage({ data, setData }: { data: AppData; setData: React.Dispatch<React.SetStateAction<AppData>> }) {
  const [draft, setDraft] = useState<DiaryEntry | null>(null)
  const [formError, setFormError] = useState('')
  const startDraft = (entry?: DiaryEntry) => {
    setFormError('')
    setDraft(entry ?? { id: makeId(), date: localDate(), title: '', mood: '元気', note: '', photo: '' })
  }

  const saveEntry = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!draft?.title.trim() || !draft.date) {
      setFormError('日付とタイトルを入力してください。')
      return
    }
    setData((current) => ({ ...current, diaries: [...current.diaries.filter((item) => item.id !== draft.id), draft].sort((a, b) => b.date.localeCompare(a.date)) }))
    setDraft(null)
  }

  const uploadPhoto = async (file?: File) => {
    if (!file || !draft) return
    try {
      setDraft({ ...draft, photo: await readImage(file) })
      setFormError('')
    } catch (cause) {
      setFormError(cause instanceof Error ? cause.message : '写真を読み込めませんでした。')
    }
  }

  const removeEntry = (entry: DiaryEntry) => {
    if (!window.confirm(`「${entry.title}」の日記を削除しますか？`)) return
    setData((current) => ({ ...current, diaries: current.diaries.filter((item) => item.id !== entry.id) }))
  }

  return (
    <>
      <PageHeading eyebrow="LITTLE MOMENTS" title="日記" subtitle="いつもの散歩も、特別な日も。大切な思い出を残しましょう。" />
      <div className="diary-toolbar"><span>これまでの思い出 <b>{data.diaries.length}</b> 件</span><button className="button button-primary" type="button" onClick={() => startDraft()}>＋ 日記を書く</button></div>
      {data.diaries.length ? (
        <div className="diary-grid">{[...data.diaries].sort((a, b) => b.date.localeCompare(a.date)).map((entry) => <article className="diary-card" key={entry.id}>
          <div className="diary-photo-wrap">{entry.photo ? <img className="diary-photo" src={entry.photo} alt={entry.title} /> : <div className="diary-photo-empty"><span>✿</span><small>今日の思い出</small></div>}<span className="diary-mood">{entry.mood}</span></div>
          <div className="diary-content"><p className="diary-date">{formatDate(entry.date)}</p><h2>{entry.title}</h2><p className="diary-note">{entry.note || '今日の記録を残しました。'}</p><div className="diary-footer"><span>♡ {data.profile?.name || 'うちの子'}との日々</span><div className="row-actions"><button type="button" onClick={() => startDraft(entry)}>編集</button><button type="button" className="delete-link" onClick={() => removeEntry(entry)}>削除</button></div></div></div>
        </article>)}</div>
      ) : <Card className="diary-empty"><div className="empty-state"><span>▤</span><h2>日記はまだありません</h2><p>写真や健康状態といっしょに、今日の思い出を残しませんか？</p><button className="button button-primary" type="button" onClick={() => startDraft()}>最初の日記を書く <span>→</span></button></div></Card>}

      {draft && <Modal title={data.diaries.some((item) => item.id === draft.id) ? '日記を編集' : '今日の日記'} onClose={() => setDraft(null)}>
        <form className="form-stack modal-form" onSubmit={saveEntry}>
          <label>日付<input type="date" max={localDate()} required value={draft.date} onChange={(event) => setDraft({ ...draft, date: event.target.value })} /></label>
          <label>タイトル<input type="text" maxLength={80} required placeholder="例：公園でいっぱい走ったよ" value={draft.title} onChange={(event) => setDraft({ ...draft, title: event.target.value })} /></label>
          <label>今日の健康状態<select value={draft.mood} onChange={(event) => setDraft({ ...draft, mood: event.target.value })}><option>元気</option><option>食欲あり</option><option>少し疲れ気味</option><option>通院・療養中</option><option>気になることあり</option></select></label>
          <label>今日のこと<textarea rows={4} placeholder="体調、食事、散歩の様子など" value={draft.note} onChange={(event) => setDraft({ ...draft, note: event.target.value })} /></label>
          <label className="upload-label">写真 <span className="unit-hint">(任意・5MB以下)</span><input type="file" accept="image/avif,image/gif,image/jpeg,image/png,image/webp" onChange={(event) => void uploadPhoto(event.target.files?.[0])} />{draft.photo && isSafeImage(draft.photo) && <img className="upload-preview" src={draft.photo} alt="日記に添付する写真" />}</label>
          {formError && <p className="form-error" role="alert">{formError}</p>}
          <div className="form-actions"><button className="button button-primary" type="submit">日記を保存 <span>→</span></button><button className="button button-quiet" type="button" onClick={() => setDraft(null)}>キャンセル</button></div>
        </form>
      </Modal>}
    </>
  )
}

function SettingsPage({
  profile,
  updateProfile,
  exportBackup,
  importBackup,
  notify,
}: {
  profile: Profile
  updateProfile: (profile: Profile) => void
  exportBackup: () => void
  importBackup: (file?: File) => Promise<void>
  notify: (message: string) => void
}) {
  const [form, setForm] = useState(profile)
  const [photoError, setPhotoError] = useState('')
  const [permission, setPermission] = useState(() => 'Notification' in window ? Notification.permission : 'unsupported')

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!form.name.trim() || !form.birthday || new Date(`${form.birthday}T00:00:00`) > new Date()) {
      notify('名前と、今日以前のお誕生日を入力してください。')
      return
    }
    updateProfile({ ...form, name: form.name.trim(), breed: form.breed.trim() })
    notify('プロフィールを保存しました。')
  }

  const updatePhoto = async (file?: File) => {
    if (!file) return
    try {
      setForm({ ...form, photo: await readImage(file) })
      setPhotoError('')
    } catch (cause) {
      setPhotoError(cause instanceof Error ? cause.message : '写真を読み込めませんでした。')
    }
  }

  const requestNotification = async () => {
    if (!('Notification' in window)) {
      setPermission('unsupported')
      return
    }
    setPermission(await Notification.requestPermission())
  }

  return (
    <>
      <PageHeading eyebrow="YOUR SPACE" title="設定" subtitle="プロフィールやデータの保存について設定できます。" />
      <div className="settings-grid">
        <Card className="settings-profile-card">
          <div className="card-heading"><div><p className="eyebrow">DOG PROFILE</p><h2>愛犬のプロフィール</h2></div><span className="settings-card-icon">♡</span></div>
          <form className="form-stack" onSubmit={submit}>
            <div className="profile-upload-row"><Photo src={form.photo} className="profile-photo settings-photo" /><label className="button button-outline photo-select">写真を選ぶ<input type="file" accept="image/avif,image/gif,image/jpeg,image/png,image/webp" onChange={(event) => void updatePhoto(event.target.files?.[0])} /></label><span className="field-hint">写真は5MB以下</span></div>
            {photoError && <p className="form-error" role="alert">{photoError}</p>}
            <div className="form-row"><label>名前<input type="text" maxLength={40} placeholder="例：むぎ" required value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} /></label><label>犬種<input type="text" maxLength={60} placeholder="例：柴犬" value={form.breed} onChange={(event) => setForm({ ...form, breed: event.target.value })} /></label></div>
            <div className="form-row"><label>お誕生日<input type="date" max={localDate()} required value={form.birthday} onChange={(event) => setForm({ ...form, birthday: event.target.value })} /></label><label>性別<select value={form.gender} onChange={(event) => setForm({ ...form, gender: event.target.value as Profile['gender'] })}><option value="unknown">未設定</option><option value="male">男の子</option><option value="female">女の子</option></select></label></div>
            {form.birthday && <p className="age-preview">いま <b>{calculateAge(form.birthday)}</b> です</p>}
            <button className="button button-primary" type="submit">プロフィールを保存 <span>→</span></button>
          </form>
        </Card>
        <div className="settings-side">
          <Card className="notification-card">
            <div className="card-heading"><div><p className="eyebrow">REMINDERS</p><h2>通知設定</h2></div><span className="settings-card-icon soft-blue">♧</span></div>
            <p className="settings-description">予定の通知日時を設定すると、アプリを開いている間にお知らせします。ブラウザ通知を許可すると通知欄にも表示できます。</p>
            <div className="permission-row"><span><i className={`permission-dot ${permission === 'granted' ? 'allowed' : ''}`} />ブラウザ通知</span><b>{permission === 'granted' ? '許可済み' : permission === 'unsupported' ? 'このブラウザでは利用できません' : permission === 'denied' ? 'ブロック中' : '未設定'}</b></div>
            {permission !== 'granted' && permission !== 'unsupported' && permission !== 'denied' && <button type="button" className="button button-outline full-width" onClick={() => void requestNotification()}>通知を許可する</button>}
            {permission === 'denied' && <p className="field-hint">通知はブラウザのサイト設定から許可できます。</p>}
            <div className="future-note"><span>☁</span><p>通知はアプリを開いている間に動作します。将来的にWeb Push通知へ拡張できる設計です。</p></div>
          </Card>
          <Card className="backup-card">
            <div className="card-heading"><div><p className="eyebrow">YOUR DATA</p><h2>バックアップ</h2></div><span className="settings-card-icon soft-peach">↗</span></div>
            <p className="settings-description">記録をJSONファイルに保存したり、以前のバックアップから復元できます。</p>
            <button type="button" className="button button-primary full-width" onClick={exportBackup}>↓　JSONでバックアップ</button>
            <label className="button button-outline full-width restore-button">↑　バックアップから復元<input type="file" accept=".json,application/json" onChange={(event) => { void importBackup(event.target.files?.[0]); event.target.value = '' }} /></label>
            <p className="field-hint">データはこのブラウザ内（IndexedDB）に保存されます。大切な記録は定期的にバックアップしてください。</p>
          </Card>
        </div>
      </div>
      <div className="privacy-note"><span>🔒</span><p><b>あなたのデータはあなたのもの。</b> 記録はお使いの端末に保存され、外部サーバーには送信されません。</p></div>
    </>
  )
}

export default App
