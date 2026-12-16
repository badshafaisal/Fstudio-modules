import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { API_URL } from '@fstudio/sdk'

export function useDownloader({ onJobCompleted } = {}) {
  const [jobs, setJobs] = useState([])
  const seenCompletedRef = useRef(new Set())
  const initializedRef = useRef(false)
  const onJobCompletedRef = useRef(onJobCompleted)
  onJobCompletedRef.current = onJobCompleted

  const refreshJobs = useCallback(async () => {
    try {
      const res = await fetch(`${API_URL}/api/downloader/jobs`)
      if (!res.ok) return
      const data = await res.json()
      const list = data.jobs || []
      setJobs(list)

      if (!initializedRef.current) {
        initializedRef.current = true
        for (const job of list) {
          if (job.status === 'completed') seenCompletedRef.current.add(job.job_id)
        }
        return
      }

      for (const job of list) {
        if (job.status === 'completed' && !seenCompletedRef.current.has(job.job_id)) {
          seenCompletedRef.current.add(job.job_id)
          if (onJobCompletedRef.current) onJobCompletedRef.current(job)
        }
      }
    } catch {
      // Ignore transient errors
    }
  }, [])

  const activeJobs = useMemo(
    () =>
      jobs.filter((j) =>
        ['queued', 'downloading', 'converting', 'proxying'].includes(j.status)
      ),
    [jobs]
  )

  useEffect(() => {
    refreshJobs()
  }, [refreshJobs])

  useEffect(() => {
    if (activeJobs.length === 0) return
    const timer = setInterval(refreshJobs, 1500)
    return () => clearInterval(timer)
  }, [activeJobs.length, refreshJobs])

  return { jobs, activeJobs, refreshJobs }
}
