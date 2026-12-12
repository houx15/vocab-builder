import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { Icon } from '../../components/Icon'
import { api, call } from '../../lib/api'
import { createAssignment, errMessage, useGroups, useTeacherBase } from '../data'
import { DictationAssignDialog } from './DictationPages'
import { filters, nextStep, statusOf, timeLabel, visibleStudents, type Daily, type Filter, type StudentDay } from '../daily'
import { fmtDuration } from '../format'
import { ParentCard } from '../ParentCard'
import { inputCls, LoadError, Modal, Notice, Spinner, TButton } from '../ui'
import { AssignDialog } from './AssignDialog'
import './today.css'

type View = 'details' | 'assign' | 'card' | 'undo' | 'dictation'

function useToday() {
  const [data, setData] = useState<Daily>()
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const request = useRef<AbortController | null>(null)
  const refresh = useCallback(async (background = false) => {
    if (background && (document.hidden || request.current)) return
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    if (!background) setLoading(true)
    try {
      const daily = await call(api.GET('/daily', { signal: controller.signal }))
      if (!controller.signal.aborted) {
        setData(daily)
        setError('')
      }
    } catch (e) {
      if (!controller.signal.aborted) setError(errMessage(e))
    } finally {
      if (request.current === controller) {
        request.current = null
        setLoading(false)
      }
    }
  }, [])
  useEffect(() => {
    const update = () => void refresh(true)
    update()
    const interval = window.setInterval(update, 30_000)
    window.addEventListener('focus', update)
    document.addEventListener('visibilitychange', update)
    return () => {
      clearInterval(interval)
      window.removeEventListener('focus', update)
      document.removeEventListener('visibilitychange', update)
      request.current?.abort()
      request.current = null
    }
  }, [refresh])
  return { data, loading, error, refresh }
}

export function TodayPage() {
  const base = useTeacherBase()
  const { data, loading, error, refresh } = useToday()
  const groups = useGroups().data?.items ?? []
  const [params, setParams] = useSearchParams()
  const [filter, setFilter] = useState<Filter>('all')
  const [group, setGroup] = useState('')
  const [search, setSearch] = useState('')
  const [view, setView] = useState<View>('details')
  const [pending, setPending] = useState(false)
  const [actionError, setActionError] = useState('')
  const [notice, setNotice] = useState('')
  const [expanded, setExpanded] = useState(false)
  const [rules, setRules] = useState<Daily['defaults']>()
  const [saveError, setSaveError] = useState('')

  const saveRules = async () => {
    if (pending || !rules) return
    setPending(true)
    setSaveError('')
    try {
      await call(api.PUT('/daily/defaults', { body: rules }))
      await refresh()
      setRules(undefined)
      setNotice('推荐规则已保存。学生下次加载首页时生效。')
    } catch (e) {
      setSaveError(errMessage(e))
    } finally {
      setPending(false)
    }
  }

  if (!data) return error ? <LoadError message={error} onRetry={() => void refresh()} /> : <Spinner />
  const { students, day, timezone, generatedAt, weakWords } = data
  const quizSize = data.defaults.dictationSize
  const selected = students.find(s => s.studentId === params.get('student'))
  const suggestion = selected && nextStep(selected, quizSize)
  const countWords = selected ? Math.min(quizSize, selected.dictationEligible) : 0
  const roster = group ? students.filter(s => s.groupIds.includes(group)) : students
  const list = visibleStudents(roster, filter, search)
  const count = { all: roster.length, present: 0, todo: 0, done: 0, none: 0 }
  for (const s of roster) {
    count[statusOf(s)]++
    if (s.checkedInAt) count.present++
  }
  const open = (s: StudentDay, mode: View = 'details') => {
    setActionError('')
    setNotice('')
    setParams({ student: s.studentId }, { replace: true })
    setView(mode)
  }
  const close = () => {
    if (pending) return
    setParams({}, { replace: true })
    setActionError('')
    setView('details')
  }
  const mutate = async (s: StudentDay, action: 'checkin' | 'undo' | 'assign' | 'dictation') => {
    if (pending || error) return
    setPending(true)
    setNotice('')
    setActionError('')
    try {
      if (action === 'dictation') {
        if (!countWords || suggestion !== 'dictate') return
        await call(api.POST('/dictations', { body: { studentIds: [s.studentId], title: '课后听写', count: countWords, shuffle: true, pace: 'normal', preview: false } }))
        setNotice('已为' + s.displayName + '布置课后听写。')
      } else if (action === 'assign') {
        if (!s.recommendation) return
        const result = await createAssignment({ unitId: s.recommendation.unitId, studentIds: [s.studentId], dueAt: null })
        setNotice(result.created ? '已为' + s.displayName + '布置「' + s.recommendation.title + '」。' : '这个单元已布置过，无需重复布置。')
      } else {
        await call(api.PUT('/students/{studentId}/checkin', {
          params: { path: { studentId: s.studentId } }, body: { day, checkedIn: action === 'checkin' },
        }))
        if (action === 'checkin') open(s)
        else {
          setParams({}, { replace: true })
          setView('details')
          setNotice('已撤销' + s.displayName + '今天的签到，学习记录和任务不变。')
        }
      }
      await refresh()
    } catch (e) {
      setActionError(errMessage(e))
      await refresh()
    } finally {
      setPending(false)
    }
  }

  const stale = error && <div role="alert" className="daily-warning">刷新失败，当前显示上次数据。<button onClick={() => void refresh()}>重新加载</button></div>
  const feedback = <>{stale}{actionError && <p role="alert" className="daily-warning">{actionError}</p>}
    {notice && <div role="status" className="mb-3"><Notice tone="success">{notice}</Notice></div>}</>
  const disabled = pending || !!error
  return (
    <div className="today">
      <header className="today-header">
        <div>
          <h1>今日任务</h1>
          <p>{new Date(day + 'T12:00:00Z').toLocaleDateString('zh-CN', { timeZone: 'UTC', month: 'long', day: 'numeric', weekday: 'long' })} · {timeLabel(generatedAt, timezone)} 更新</p>
        </div>
        <TButton size="sm" variant="quiet" disabled={disabled} onClick={() => { setSaveError(''); setRules(data.defaults) }}>推荐规则</TButton>
        <TButton size="sm" onClick={() => void refresh()} disabled={loading || pending}><Icon name="review" size={16} />刷新</TButton>
        <Link className="btn bg-grass text-white px-4 inline-flex items-center" to={base + '/assign'}>布置任务</Link>
      </header>
      {rules && <Modal open title="每日推荐规则" onClose={() => { if (!pending) setRules(undefined) }}
        footer={<>
          <TButton variant="quiet" disabled={pending} onClick={() => setRules(undefined)}>取消</TButton>
          <TButton variant="primary" disabled={pending} onClick={() => void saveRules()}>{pending ? '保存中…' : '保存规则'}</TButton>
        </>}>
        <div className="daily-detail grid gap-3">
          <strong>1　先复习到期词，重学错词</strong>
          <p>系统轮换听音选词、看中文选词和看词选义，答错后再学一次。老师不用另行布置。听写做到一半的学生会先看到继续听写的入口。</p>
          <strong>2　完成已有任务，再学新单元</strong>
          <p>需要新任务时，推荐当前册第一个没学完的单元，由老师确认布置。</p>
          <label className="flex items-center gap-2 font-semibold cursor-pointer">
            <input type="checkbox" className="size-5 accent-grass" checked={rules.previewFirst}
              onChange={e => setRules({...rules, previewFirst:e.target.checked})} />
            新单元先点读预习
          </label>
          <p>有配套课文时先推荐第一篇，学生可以跳过。关闭后直接推荐学单词，仍可从「点读预习」进入课文。</p>
          <strong>3　学完后推荐一次短听写</strong>
          <p>至少有 5 个可听写的词时，优先选薄弱词，跳过近 7 天听写正确的词。老师确认后才会发给学生。</p>
          <label>课后听写上限
            <select className={inputCls} value={rules.dictationSize}
              onChange={e => setRules({...rules, dictationSize:Number(e.target.value)})}>
              <option value={5}>5 个词（默认）</option>
              <option value={10}>10 个词</option>
              <option value={0}>不主动推荐听写</option>
            </select>
          </label>
          <p>保存后对你名下的所有学生生效，不改变已布置的任务。</p>
          {saveError && <p className="daily-warning" role="alert">{saveError}</p>}
        </div>
      </Modal>}
      {!selected && feedback}
      <div className="daily-filters" role="group" aria-label="按学生状态筛选">
        {(Object.keys(filters) as Filter[]).map(f =>
          <button key={f} data-filter={f} aria-pressed={filter === f} onClick={() => { setFilter(f); setSearch('') }}>
            <span>{f === 'none' ? '无任务' : filters[f]}</span><b>{count[f]}</b>
          </button>)}
      </div>
      <div className="daily-layout">
        <section className="daily-roster sticker" aria-label="学生今日进度">
          <div className="daily-search">
            <label><Icon name="search" size={19} />
              <input type="search" aria-label="搜索姓名或学号" placeholder="搜索姓名或学号" className={inputCls} value={search}
                onChange={e => { setSearch(e.target.value); setFilter('all'); setGroup('') }} />
            </label>
            <select aria-label="分组" className={inputCls} value={group} onChange={e => { setGroup(e.target.value); setSearch(''); setFilter('all') }}>
              <option value="">全部分组</option>
              {groups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
            </select>
          </div>
          {!students.length ? <div className="daily-empty">还没有学生。<Link to={base + '/students'}>添加或导入学生</Link></div>
            : !list.length ? <div className="daily-empty">没有符合条件的学生。<button onClick={() => { setSearch(''); setGroup(''); setFilter('all') }}>查看全部学生</button></div>
            : <ul>{list.map(s => {
              const state = statusOf(s)
              const remaining = s.tasks.filter(t => !t.done)
              const first = remaining[0] ?? s.tasks[0]
              const review = s.tasks.some(t => t.pendingReview)
              return (
                <li key={s.studentId} className="daily-row" data-state={state}>
                  <button className="daily-info" onClick={() => open(s)} aria-label={'查看' + s.displayName + '今日详情'}>
                    <span><strong>{s.displayName}</strong><small>{s.studentNumber}</small></span>
                    <span>
                      <span className="daily-badge">{!first && s.laterTasks.length ? '已安排后续任务' : filters[state]}{first && ' ' + (s.tasks.length - remaining.length) + '/' + s.tasks.length}</span>
                      {review && <span className="daily-review">待复核</span>}
                      <small>{first ? (first.overdue ? '已逾期 · ' : '') + first.title + (s.tasks.length > 1 ? ' 等' + s.tasks.length + '项' : '') : (s.laterTasks.length ? s.laterTasks[0].title : s.relearnCount ? '有错词需要再学' : nextStep(s, quizSize) === 'dictate' ? '可布置短听写' : s.recommendation ? '可布置推荐单元' : '暂无今日任务')}</small>
                    </span>
                    <span className="daily-learned">{s.words.length} 个词<small>{fmtDuration(s.studyMs)}</small></span>
                  </button>
                  <div className="daily-actions">
                    {s.checkedInAt ? <button className="daily-arrived" onClick={() => open(s, 'undo')} aria-label={'撤销' + s.displayName + '的签到'}><Icon name="check" size={15} />{timeLabel(s.checkedInAt, timezone)}</button>
                      : <TButton size="sm" disabled={disabled} onClick={() => void mutate(s, 'checkin')}>签到</TButton>}
                    <button className="daily-more" onClick={() => open(s)}>详情<Icon name="arrow-right" size={15} /></button>
                  </div>
                </li>
              )
            })}</ul>}
          <details className="daily-help">
            <summary>今天的任务是怎么算的？</summary>
            包括今日到期复习、今天完成的任务、今天到期的任务，以及今天以前到期或没有截止日期的未完成任务。后续任务单独列出，不计入今天的完成数。听写交卷就算完成，老师可稍后复核。签到单独记录。按 {timezone} 统计。
          </details>
        </section>
        <aside className="daily-weak sticker">
          <h2><Icon name="bulb" size={20} />大家容易错的词</h2>
          <p>近 7 天 · 全部学生</p>
          {weakWords.length ? <>
            <ol>{weakWords.slice(0, expanded ? undefined : 6).map((w, i) =>
              <li key={i}><div><strong lang="en">{w.text}</strong><span>{w.missed}/{w.attempted} 人答错</span></div>
                <small>{w.zh}</small>
                <div className="weak-track"><span style={{ width: 100 * w.missed / Math.max(1, w.attempted) + '%' }} /></div>
              </li>)}</ol>
            {weakWords.length > 6 && <button className="daily-more" onClick={() => setExpanded(!expanded)}>{expanded ? '收起' : '查看全部 ' + weakWords.length + ' 个词'}</button>}
            <p>按答错人数统计。同一个学生错多次只算一人，分母为练过这个词的人数。</p>
          </> : <p className="mt-4">这周还没有记录到错词。</p>}
        </aside>
      </div>
      {selected && view === 'details' && <Modal open title={selected.displayName + ' · 今日详情'} onClose={close}
        footer={<>
          <TButton variant="quiet" disabled={pending} onClick={close}>返回列表</TButton>
          <TButton variant="primary" disabled={disabled} onClick={() => setView('card')}>生成家长卡片</TButton>
        </>}>
        {feedback}
        <section className="daily-detail">
          <p>学号 {selected.studentNumber} · {selected.checkedInAt ? timeLabel(selected.checkedInAt, timezone) + ' 已签到' : '今日未签到'}</p>
          {!selected.checkedInAt && <TButton disabled={disabled} onClick={() => void mutate(selected, 'checkin')}>签到</TButton>}
          <h3>今日任务{selected.tasks.length > 0 && ' · 完成 ' + selected.tasks.filter(t => t.done).length + '/' + selected.tasks.length}</h3>
          {selected.tasks.map(t => <div key={t.kind + t.id} className="daily-task">
            <span>{t.title}<small>{t.done ? t.pendingReview ? '已交卷 · 待复核' : '已完成' : (t.overdue ? '已逾期 · ' : '') + (t.started ? '进行中' : '未开始')}</small></span>
            {t.kind === 'dictation' && <Link to={base + '/dictation/review/' + t.id}>{t.pendingReview ? '去复核' : '查看听写'}</Link>}
            {t.kind === 'test' && <Link to={base + '/tests/' + t.id}>查看测试</Link>}
          </div>)}
          {!selected.tasks.length && <p>今天还没有需要完成的任务。</p>}
          {selected.laterTasks.length > 0 && <details open={suggestion === 'later'}>
            <summary>后续任务 {selected.laterTasks.length} 项 · 不计入今天</summary>
            {selected.laterTasks.map(t => <div className="daily-task" key={t.kind+t.id}>
              <span>{t.title}<small>{t.dueAt && new Date(t.dueAt).toLocaleDateString('zh-CN', {timeZone:timezone}) + ' 截止'}</small></span>
              {t.kind === 'dictation' && <Link to={base + '/dictation/review/' + t.id}>查看听写</Link>}
              {t.kind === 'test' && <Link to={base + '/tests/' + t.id}>查看测试</Link>}
            </div>)}
          </details>}
          {suggestion === 'later' && <p className="daily-tip">已经有后续任务，学生可以提前开始。</p>}
          {suggestion === 'review' && <div className="daily-tip">
            <strong>建议先复习和重学</strong>
            <p>{selected.reviewRemaining > 0 && `还有 ${selected.reviewRemaining} 个词待复习。`}{selected.relearnCount > 0 && `${selected.relearnCount} 个词需要再学。`}学生从首页直接开始，无需布置。</p>
          </div>}
          {suggestion === 'continue' && <p className="daily-tip">建议先完成已有任务，不用重复布置。</p>}
          {suggestion === 'unit' && selected.recommendation && <div className="daily-tip">
            <strong>推荐 · {selected.recommendation.title}</strong>
            <p>{selected.recommendation.reason}</p>
            <TButton size="sm" variant="primary" disabled={disabled} onClick={() => void mutate(selected, 'assign')}>确认布置</TButton>
          </div>}
          {suggestion === 'dictate' && <div className="daily-tip">
            <strong>推荐 · 课后听写 {countWords} 个词</strong>
            <p>从已学的词里选出需要巩固的词，准备好纸和笔即可。</p>
            <TButton size="sm" variant="primary" disabled={disabled} onClick={() => void mutate(selected, 'dictation')}>确认布置听写</TButton>
          </div>}
          <div className="flex flex-wrap gap-2">
            <button className="daily-more" disabled={disabled} onClick={() => setView('assign')}>自己选单元</button>
            {selected.dictationEligible > 0 && <button className="daily-more" disabled={disabled} onClick={() => setView('dictation')}>{suggestion === 'dictate' ? '调整听写' : '另选听写'}</button>}
          </div>
          <h3>今日练习 · {selected.words.length} 个词</h3>
          <p>{selected.studyMs ? '计时练习约 ' + fmtDuration(selected.studyMs) : '暂无计时记录'}</p>
          <div className="daily-words">{selected.words.map((word, i) => <span key={i} lang="en">{word}</span>)}</div>
          <details><summary>近 30 天签到 {selected.checkinDays.length} 天</summary>
            <p>{selected.checkinDays.map(d => d.slice(5).replace('-', '/')).join('、') || '暂无签到'}</p>
          </details>
          <Link to={base + '/students/' + selected.studentId}>查看完整学习档案 →</Link>
        </section>
      </Modal>}
      {selected && view === 'undo' && <Modal open title="撤销今日签到" onClose={close}
        footer={<><TButton onClick={close}>取消</TButton><TButton disabled={disabled} onClick={() => void mutate(selected, 'undo')}>确认撤销</TButton></>}>
        {feedback}确定撤销{selected.displayName}今天的签到吗？学习记录和任务不会改变。
      </Modal>}
      {selected && view === 'assign' && <AssignDialog initialStudentIds={[selected.studentId]} initialUnitId={selected.recommendation?.unitId}
        onClose={() => setView('details')} onDone={msg => { setNotice(msg); setView('details'); void refresh() }} />}
      {selected && view === 'dictation' && <DictationAssignDialog studentId={selected.studentId} size={countWords || 5}
        onClose={() => setView('details')} onDone={n => { setNotice('已给 ' + n + ' 名学生布置听写。'); setView('details'); void refresh() }} />}
      {selected && view === 'card' && <ParentCard student={selected} day={day} onClose={() => setView('details')} />}
    </div>
  )
}
