import { Button, Tabs } from 'antd'
import { ExperimentOutlined } from '@ant-design/icons'
import { useCallback } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'

import { useAuthStore } from '@/stores/auth-store'
import { ModelManagementPage } from '@/pages/model-management'
import { ModelingWorkbenchPage } from '@/pages/modeling-settings'
import { NotFoundPage } from '@/pages/not-found'
import { isCurrentModelCenterQuery } from '@/routes/model-center-location'
import './model-center.css'

export function ModelCenterPage() {
  const [searchParams, setSearchParams] = useSearchParams()
  const navigate = useNavigate()
  const canModels = useAuthStore((state) => state.can('ai.model.read'))
  const canWorkbench = useAuthStore((state) => state.can('ai.modeling.read'))
  const canManageCatalog = useAuthStore((state) => state.can('ai.modeling.manage'))
  const canRegister = useAuthStore((state) => state.can('ai.model.publish'))
  const canTrain = useAuthStore((state) => state.can('ai.training.operate'))
  const targetId = searchParams.get('targetId') ?? undefined
  const requestedTab = searchParams.get('tab')
  const activeTab = requestedTab === 'workbench' && canWorkbench ? 'workbench'
    : canModels ? 'models' : 'workbench'

  const update = useCallback((changes: Record<string, string | undefined>) => {
    const next = new URLSearchParams(searchParams)
    Object.entries(changes).forEach(([key, value]) => value == null ? next.delete(key) : next.set(key, value))
    setSearchParams(next)
  }, [searchParams, setSearchParams])

  const openWorkbench = () => update({ tab: 'workbench', targetId: undefined, modelId: undefined })
  const setTab = (key: string) => update({ tab: key, targetId: undefined, modelId: undefined, runId: undefined })

  if (!isCurrentModelCenterQuery(searchParams)) return <NotFoundPage />

  return <main className="model-center-page">
    {canWorkbench && activeTab !== 'workbench' && <header className="model-center-header">
      <Button type="primary" icon={<ExperimentOutlined />} onClick={openWorkbench}>开始建模</Button>
    </header>}
    <Tabs className="model-center-tabs" activeKey={activeTab} onChange={setTab} items={[
      ...(canModels ? [{ key: 'models', label: '模型列表' }] : []),
      ...(canWorkbench ? [{ key: 'workbench', label: '建模工具' }] : []),
    ]} />
    {activeTab === 'models' && canModels && <ModelManagementPage focusTargetId={targetId} focusModelId={searchParams.get('modelId') ?? undefined}
      onOpenTrainingRun={canWorkbench ? runId => update({ tab: 'workbench', runId, targetId: undefined, modelId: undefined }) : undefined} />}
    {activeTab === 'workbench' && canWorkbench && <ModelingWorkbenchPage initialRunId={searchParams.get('runId') ?? undefined} canManageCatalog={canManageCatalog} canTrain={canTrain} canRegister={canRegister} onGoPredict={id => navigate(`/assistant/performance-prediction?targetId=${encodeURIComponent(id)}`)} onOpenModel={canModels ? (id, modelId) => update({ tab: 'models', targetId: id, modelId, runId: undefined }) : undefined} />}
  </main>
}
