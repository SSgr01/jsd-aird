import { Checkbox, Select, Space, Table, Tag } from 'antd'
import { formatAnalysisNumber as format } from '@/utils/format-analysis-number'
import { ParetoPlot } from './ParetoPlot'
import { useState } from 'react'
import type { DesignRank, DesignTarget, OrthogonalTask } from '@/services/ai-rnd/optimization-task-api'

const metricLabel = ({ name, unit }: DesignTarget) => unit ? `${name}（${unit}）` : name

export function DesignObjectiveAnalysis({ task }: { task: OrthogonalTask }) {
  const [paretoOnly, setParetoOnly] = useState(false)
  const [effectTarget, setEffectTarget] = useState<string>()
  const result = task.multiObjective
  if (!result) return null
  const { target, additionalTargets = [], factors } = task.definition
  const targets = [target, ...additionalTargets]
  const selectedEffect = targets.find(goal => goal.name === effectTarget) ?? target
  const effects = result.effects?.[selectedEffect.name]
  const metrics = Object.entries(result.metrics)
  const observations = new Map(task.observations.map(row => [row.number, row]))
  const reading = (number: number, goal: DesignTarget) => goal === target
    ? observations.get(number)?.value : observations.get(number)?.additionalValues?.[goal.name]
  const robustRanks = new Map(result.robust.map(row => [row.number, row]))
  const combinations = (metrics[0]?.[1].combinations ?? []).slice().sort((a, b) =>
    (robustRanks.get(a.number)?.rank ?? Infinity) - (robustRanks.get(b.number)?.rank ?? Infinity) || a.number - b.number)
  const rankColumns = [
    { title: '名次', render: (_: unknown, row: DesignRank) => row.rank },
    { title: '折中得分', render: (_: unknown, row: DesignRank) => format(row.score) },
    { title: '帕累托', render: (_: unknown, row: DesignRank) => row.pareto ? <Tag color="green">非支配</Tag> : '—' },
  ]
  return <>
    <section className="optimization-sheet">
      <h2>单次实验折中排名</h2>
      <Checkbox checked={paretoOnly} onChange={event => setParetoOnly(event.target.checked)}>仅看帕累托方案</Checkbox>
      <ParetoPlot targets={targets} ranks={paretoOnly ? result.experiments.filter(row => row.pareto) : result.experiments} value={reading} />
      <Table<DesignRank> rowKey="number" size="small" scroll={{ x: 'max-content' }}
        locale={{ emptyText: '暂无读数齐全的实验组' }}
        dataSource={paretoOnly ? result.experiments.filter(row => row.pareto) : result.experiments} columns={[
          { title: '组号', dataIndex: 'number' },
          ...targets.map(goal => ({
            title: metricLabel(goal),
            render: (_: unknown, row: DesignRank) => format(reading(row.number, goal)),
          })),
          ...rankColumns,
        ]} />
    </section>
    {result.effects && <section className="optimization-sheet">
      <h2>因素水平效应</h2>
      <label>评价指标 <Select aria-label="因素效应评价指标" value={selectedEffect.name} onChange={setEffectTarget}
        options={targets.map(goal => ({ value: goal.name, label: metricLabel(goal) }))} /></label>
      {effects?.effects.length ? <Table size="small" pagination={false} rowKey="name" dataSource={effects.effects}
        scroll={{ x: 'max-content' }} columns={[
          { title: '因素', dataIndex: 'name', render: (_, row) => row.unit ? `${row.name}（${row.unit}）` : row.name },
          { title: '各水平实测均值', render: (_, row) => <Space wrap>
            {row.levels.map(level => <span key={level.level}>{level.level} → {format(level.mean)}（{level.count} 组）</span>)}
          </Space> },
          { title: '水平间极差', render: (_, row) => format(row.range) },
        ]} /> : <p className="optimization-muted">可比读数 {effects?.comparable ?? 0}/{task.matrix.length}，待补齐该指标的排组读数。</p>}
    </section>}
    {task.method === 'TAGUCHI' && <section className="optimization-sheet">
      <h2>跨噪声条件的稳健组合排名</h2>
      <Table rowKey="number" size="small" scroll={{ x: 'max-content' }} dataSource={combinations} columns={[
        { title: '内表组合', dataIndex: 'number' },
        { title: '控制条件', render: (_, row) => factors.filter(factor => factor.role === 'CONTROL')
          .map((factor, index) => `${factor.name} ${row.settings[index]}`).join(' · ') },
        ...metrics.map(([name, analysis]) => ({
          title: name, key: name,
          render: (_: unknown, row: typeof combinations[number]) => {
            const item = analysis.combinations.find(c => c.number === row.number)
            if (!item) return '—'
            const contribution = robustRanks.get(row.number)?.contributions?.[name]
            const basis = result.robustCriteria?.[name]
            const goal = targets.find(entry => entry.name === name)
            const worst = goal?.direction === 'MINIMIZE' ? item.maximum : item.minimum
            return <div>
              <div>噪声覆盖 {item.coveredNoise}/{item.plannedNoise} · 可比读数 {item.comparable}/{item.planned}</div>
              {item.rootMeanSquareDeviation != null
                ? <div>均方根偏差 {format(item.rootMeanSquareDeviation)} · 容差内 {item.withinTolerance}</div>
                : <div>信噪比 {format(item.signalToNoise)} dB · 实测范围 {format(item.minimum)} 至 {format(item.maximum)}</div>}
              {contribution && <>
                <div>计分依据 {basis === 'WORST_CASE' ? `最差实测值 ${format(worst)}`
                  : basis === 'TARGET_DEVIATION' ? '均方根偏差' : '信噪比'}</div>
                <div>权重 {format(contribution.weight)} · {contribution.normalizedScore == null
                  ? '组合间无差异' : `归一化 ${format(contribution.normalizedScore)}`}</div>
                <div>加权贡献 {format(contribution.points)} 分</div>
              </>}
            </div>
          },
        })),
        { title: '稳健名次', render: (_, row) => robustRanks.get(row.number)?.rank ?? '待补齐可比读数' },
        { title: '综合稳健分', render: (_, row) => format(robustRanks.get(row.number)?.score) },
      ]} />
      {result.robust.length > 0 && Object.values(result.robust[0]?.contributions ?? {}).every(item => item.normalizedScore == null)
        && <p className="optimization-muted">当前可比组合的各项计分值均无差异，统一计 100 分。</p>}
    </section>}
  </>
}
