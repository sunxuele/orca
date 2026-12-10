import { useCallback, useEffect, useRef, useState } from 'react'
import type { TeamDashboardPlan } from '../../../../../shared/orchestration/team-dashboard-plans'

const REFRESH_DEBOUNCE_MS = 250

export type TeamDashboardPlansState = {
  plans: TeamDashboardPlan[]
  loading: boolean
  error: boolean
  refresh: () => void
}

/** Read every persisted team plan; refresh on orchestration changes and on demand. */
export function useTeamDashboardPlans(runtimeSelector?: string): TeamDashboardPlansState {
  const [plans, setPlans] = useState<TeamDashboardPlan[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(false)
  const requestId = useRef(0)

  const refresh = useCallback(async (): Promise<void> => {
    const id = ++requestId.current
    setLoading(true)
    try {
      const load = window.api.dashboard?.listTeamPlans
      if (!load) {
        throw new Error('Team tasks are unavailable in this client')
      }
      const next = await load(runtimeSelector ? { runtimeSelector } : undefined)
      if (id === requestId.current) {
        setPlans(next)
        setError(false)
      }
    } catch {
      if (id === requestId.current) {
        setError(true)
      }
    } finally {
      if (id === requestId.current) {
        setLoading(false)
      }
    }
  }, [runtimeSelector])

  useEffect(() => {
    let disposed = false
    let timer: ReturnType<typeof setTimeout> | null = null
    const refreshSoon = (): void => {
      if (disposed) {
        return
      }
      if (timer) {
        clearTimeout(timer)
      }
      timer = setTimeout(() => {
        timer = null
        void refresh()
      }, REFRESH_DEBOUNCE_MS)
    }
    const unsubscribe = window.api.runtime.onOrchestrationSessionWorkersChanged?.(refreshSoon)
    void refresh()
    return () => {
      disposed = true
      if (timer) {
        clearTimeout(timer)
      }
      unsubscribe?.()
    }
  }, [refresh])

  return {
    plans,
    loading,
    error,
    refresh: () => {
      void refresh()
    }
  }
}
