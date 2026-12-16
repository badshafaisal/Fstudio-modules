import { useEffect } from 'react'
import { Download } from 'lucide-react'
import { ToolDeckShell } from '@fstudio/sdk'
import BaseDownloaderModal, { DownloaderPanel } from './DownloaderModal.jsx'
import { useDownloader } from './useDownloader.js'

const syncBus = new EventTarget()
const notifySync = () => syncBus.dispatchEvent(new Event('refresh'))

export function DownloaderModal({
  open,
  onClose,
  currentProject,
  projects,
  projectsRootName,
  onRefreshProjects,
  onNotify,
  onReportJobs,
}) {
  const { jobs, activeJobs, refreshJobs } = useDownloader({
    onJobCompleted: (job) => {
      onRefreshProjects?.()
      if (job?.title) onNotify?.(`Saved: ${job.title}`, 'success')
    },
  })

  useEffect(() => {
    const handler = () => refreshJobs()
    syncBus.addEventListener('refresh', handler)
    return () => syncBus.removeEventListener('refresh', handler)
  }, [refreshJobs])

  useEffect(() => {
    onReportJobs?.({
      count: activeJobs.length,
      percent: Number(activeJobs[0]?.percent || 0),
    })
  }, [activeJobs, onReportJobs])

  return (
    <BaseDownloaderModal
      open={open}
      onClose={onClose}
      currentProject={currentProject}
      projects={projects}
      projectsRootName={projectsRootName}
      jobs={jobs}
      onRefreshJobs={() => {
        refreshJobs()
        notifySync()
      }}
    />
  )
}

export function DownloaderDeck({
  currentProject,
  projects,
  projectsRootName,
  onClose,
}) {
  const { jobs, refreshJobs } = useDownloader()

  useEffect(() => {
    const handler = () => refreshJobs()
    syncBus.addEventListener('refresh', handler)
    return () => syncBus.removeEventListener('refresh', handler)
  }, [refreshJobs])

  return (
    <ToolDeckShell title="URL Downloader" icon={Download} iconClassName="text-info" onClose={onClose}>
      <DownloaderPanel
        currentProject={currentProject}
        projects={projects}
        projectsRootName={projectsRootName}
        jobs={jobs}
        onRefreshJobs={() => {
          refreshJobs()
          notifySync()
        }}
        compact
        autoFocus
      />
    </ToolDeckShell>
  )
}
