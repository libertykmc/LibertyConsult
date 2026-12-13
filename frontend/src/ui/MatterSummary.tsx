import { useEffect, useRef, useState } from 'react'
import { api } from '../api'
import Button from './Button'

import { useCrm, type AiSummary } from '../context'

export default function MatterSummary({ id }: { id: string }) {
  const { summaries, saveSummary } = useCrm()
  const result = summaries[id]
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const request = useRef<AbortController | null>(null)
  useEffect(() => () => request.current?.abort(), [id])
  async function generate() {
    if (request.current) return
    const controller = new AbortController()
    request.current = controller
    setLoading(true)
    setError('')
    try {
      const value = await api<AiSummary>(
        `/matters/${id}/summary`,
        'POST',
        undefined,
        controller.signal,
      )
      if (!controller.signal.aborted) saveSummary(id, value)
    } catch (e) {
      if (!controller.signal.aborted)
        setError(e instanceof Error ? e.message : 'Не удалось получить сводку.')
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false)
        request.current = null
      }
    }
  }
  return (
    <section className="panel ai-summary" aria-label="ИИ-помощник">
      <div className="ai-summary-heading">
        <div>
          <h3>ИИ-помощник</h3>
          <p>Краткая сводка по описанию, комментариям и задачам обращения.</p>
        </div>
        <Button onClick={() => void generate()} disabled={loading} variant="secondary">
          {loading ? 'Готовим сводку…' : result ? 'Обновить сводку' : 'Сводка по обращению'}
        </Button>
      </div>
      <p className="ai-summary-note">
        По нажатию сведения обращения передаются ИИ через Selectel. Проверьте ответ по исходным
        записям. Содержимое вложений не анализируется.
      </p>
      <div aria-live="polite" aria-busy={loading}>
        {loading && <p role="status">ИИ изучает обращение. Это может занять до двух минут.</p>}
        {error && (
          <p role="alert" className="ai-summary-error">
            {error}
          </p>
        )}
        {result && (
          <>
            <p className="ai-summary-text">{result.summary}</p>
            <p className="ai-summary-note">
              Сформировано: {new Date(result.generated_at).toLocaleString('ru-RU')}. При изменении
              данных обновите сводку.
            </p>
          </>
        )}
      </div>
    </section>
  )
}
