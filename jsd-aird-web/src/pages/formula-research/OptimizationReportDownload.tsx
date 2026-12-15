import { DownloadOutlined } from '@ant-design/icons'
import { App, Button } from 'antd'
import { useState } from 'react'
import { downloadBlob } from '@/services/files/file-api'

export function OptimizationReportDownload({ build }: { build: () => Promise<File> }) {
  const { message } = App.useApp()
  const [busy, setBusy] = useState(false)

  async function download() {
    setBusy(true)
    try {
      const file = await build()
      downloadBlob(file, file.name)
    } catch (reason) {
      const detail = reason instanceof Error ? reason.message : '请重试。'
      void message.error(`报告导出失败。 ${detail}`)
    } finally {
      setBusy(false)
    }
  }

  return <Button icon={<DownloadOutlined />} loading={busy} onClick={() => void download()}>导出优化报告</Button>
}
