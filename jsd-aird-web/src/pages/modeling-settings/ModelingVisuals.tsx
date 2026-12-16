import { BarChartOutlined, DatabaseOutlined, FundProjectionScreenOutlined, PieChartOutlined } from '@ant-design/icons'
import { Collapse, Table } from 'antd'
import { EvaluationBars } from '@/components/ai-rnd/EvaluationBars'
import { formatAnalysisNumber } from '@/utils/format-analysis-number'
import type { ModelingWorkbenchRun } from '@/services/ai-rnd/modeling-workbench-api'
import type { HistoryDataset } from '@/services/ai-rnd/optimization-api'
import type { WorkbenchDataChecks } from '@/services/ai-rnd/workbench-data-checks'

const labels: Record<string, string> = { mae: 'MAE', rmse: 'RMSE', r2: 'R²', logLoss: '概率损失', accuracy: '准确率', macroF1: '宏平均 F1' }
function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}
function numeric(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

export function ModelingSplitBar({ development, test, excluded = 0, planned = false }: {
  development: number; test: number; excluded?: number; planned?: boolean
}) {
  const parts = [
    { name: '开发集', value: development, tone: 'development' },
    { name: '独立测试', value: test, tone: 'test' },
    ...(excluded ? [{ name: '已排除', value: excluded, tone: 'excluded' }] : []),
  ]
  const total = development + test + excluded
  return <div className="modeling-split">
    <div className="modeling-split-track" role="img" aria-label={parts.map(part => `${part.name} ${part.value}${planned ? '%' : ' 条'}`).join('，')}>
      {parts.filter(part => part.value > 0).map(part => <span key={part.tone} data-tone={part.tone} style={{ width: `${part.value / total * 100}%` }} />)}
    </div>
    <div className="modeling-split-legend">{parts.map(part => <span key={part.tone}><i data-tone={part.tone} /><span>{part.name}</span><b>{part.value}{planned ? '%' : ' 条'}</b></span>)}</div>
  </div>
}

export function ModelingDataProfile({ checks, columns }: {
  checks: WorkbenchDataChecks
  columns: HistoryDataset['columns']
}) {
  const columnByCode = new Map(columns.map(column => [column.code, column]))
  const fields = checks.fields.filter(field => field.role === 'X').map(field => ({
    ...field, kind: columnByCode.get(field.code)?.kind,
  }))
  const numberCount = fields.filter(field => field.kind === 'NUMERIC').length
  const categoryCount = fields.filter(field => field.kind === 'CATEGORICAL').length
  const coverage = [...fields].sort((a, b) => b.distinctCount - a.distinctCount).slice(0, 6)
  const missing = fields.reduce((total, field) => total + field.missingCount, 0)
  const invalid = fields.reduce((total, field) => total + field.invalidCount, 0)
  return <>
    <div className="evaluation-card-grid">
      <section className="evaluation-score-card modeling-stage-chart" aria-label="样本完整性">
        <h5><DatabaseOutlined aria-hidden />样本完整性</h5>
        <EvaluationBars ceiling={checks.selectedRowCount} bars={[
          { label: '完整记录', value: checks.usableRowCount, text: `${checks.usableRowCount} 条`, tone: 'model' },
          { label: '不完整记录', value: checks.excludedRowCount, text: `${checks.excludedRowCount} 条`, tone: 'reference' },
        ]} />
        <small>已选 {checks.selectedRowCount} 条。X 有 {missing} 个缺失值、{invalid} 个无效值。</small>
      </section>
      <section className="evaluation-score-card modeling-stage-chart" aria-label="输入字段构成">
        <h5><PieChartOutlined aria-hidden />输入字段构成</h5>
        <EvaluationBars ceiling={fields.length} bars={[
          { label: '数值', value: numberCount, text: `${numberCount} 列`, tone: 'model' },
          { label: '类别', value: categoryCount, text: `${categoryCount} 列`, tone: 'test' },
        ]} />
        <small>{checks.constantXColumns.length} 个输入字段在完整记录中只有一种取值。</small>
      </section>
      {coverage.length > 0 && <section className="evaluation-score-card modeling-stage-chart" aria-label="输入字段取值覆盖">
        <h5><BarChartOutlined aria-hidden />输入字段取值覆盖</h5>
        <EvaluationBars ceiling={checks.usableRowCount} bars={coverage.map(field => ({
          id: field.code, label: field.name, value: field.distinctCount, text: `${field.distinctCount} 种`, tone: 'model',
        }))} />
        <small>按完整记录统计{coverage.length < fields.length ? `，显示取值最多的 ${coverage.length} 列` : ''}。</small>
      </section>}
    </div>
    <Collapse className="modeling-stage-details" ghost items={[{
      key: 'fields', label: `原始输入明细（${fields.length} 列）`,
      children: <Table size="small" rowKey="code" pagination={{ pageSize: 8, hideOnSinglePage: true, showSizeChanger: false }}
        dataSource={fields} scroll={{ x: 560 }} columns={[
          { title: '输入字段', dataIndex: 'name' },
          { title: '类型', render: (_, field) => field.kind === 'NUMERIC' ? '数值' : field.kind === 'CATEGORICAL' ? '类别' : '—' },
          { title: '不同取值数', dataIndex: 'distinctCount' },
          { title: '缺失数', dataIndex: 'missingCount' }, { title: '无效值数', dataIndex: 'invalidCount' },
        ]} />,
    }]} />
  </>
}

export function ModelingResultGraphics({ run }: { run: ModelingWorkbenchRun }) {
  const metrics = run.result?.metrics ?? {}
  const test = object(metrics.independentTest)
  const formal = numeric(test.rowCount)
  const evaluated = formal ? object(test.metrics) : metrics
  const reference = formal ? object(test.baselineMetrics) : object(metrics.baselineMetrics)
  const metric = String(metrics.selectionMetric ?? (run.yColumn.kind === 'NUMERIC' ? 'mae' : 'logLoss'))
  const maximize = metrics.selectionDirection
    ? metrics.selectionDirection === 'MAXIMIZE'
    : ['r2', 'accuracy', 'macroF1'].includes(metric)
  const unit = ['mae', 'rmse'].includes(metric) ? run.yColumn.unit ?? '' : ''
  const value = evaluated[metric]
  const baseline = reference[metric]
  const usable = [value, baseline].filter(numeric)
  const bound = Math.max(...usable.map(Math.abs), 1e-12)
  const negative = usable.some(item => item < 0)
  const scored = numeric(test.scoredCount) ? test.scoredCount : test.rowCount
  const residuals = (Array.isArray(test.rows) ? test.rows : []).map(object)
    .flatMap(row => numeric(row.residual) ? [{ label: String(row.label ?? row.rowNumber), value: row.residual, key: String(row.rowNumber) }] : [])
    .sort((a, b) => Math.abs(b.value) - Math.abs(a.value))
  const top = residuals.slice(0, 6)
  const extreme = Math.max(...top.map(row => Math.abs(row.value)), 1e-12)
  const display = (item: unknown, suffix = '') => numeric(item) ? `${formatAnalysisNumber(item)}${suffix ? ` ${suffix}` : ''}` : '—'
  return <>
    <div className="modeling-visual-grid">
      <section className="modeling-visual-card">
        <div className="modeling-visual-title"><BarChartOutlined /><h4>{formal ? '独立测试' : '交叉验证'} · {labels[metric] ?? metric}</h4><span>{maximize ? '越高越好' : '越低越好'}</span></div>
        <div className="modeling-comparison-value">{display(value, unit)}</div>
        <div className="modeling-comparison-rows">
          {[{ name: formal ? '最终模型' : '所选配置', value }, { name: '参考基线', value: baseline }].map((row, index) => {
            const length = numeric(row.value) ? Math.abs(row.value) / bound * (negative ? 50 : 100) : 0
            const left = negative ? (numeric(row.value) && row.value < 0 ? 50 - length : 50) : 0
            return <div key={row.name} className="modeling-comparison-row">
              <span>{row.name}</span>
              <div className="modeling-chart-track" data-centered={negative || undefined} aria-hidden="true">
                <i data-tone={index ? 'baseline' : 'development'} style={{ left: `${left}%`, width: `${length}%` }} />
              </div>
              <b>{display(row.value)}</b>
            </div>
          })}
        </div>
        {formal && <small className="modeling-chart-note">{numeric(scored) ? `${scored} 条可评分记录` : '独立留出集'}{numeric(test.groupCount) ? ` · ${test.groupCount} 个独立组` : ''}</small>}
      </section>
      <section className="modeling-visual-card">
        <div className="modeling-visual-title"><DatabaseOutlined /><h4>实际样本划分</h4></div>
        <ModelingSplitBar development={run.result?.rowCount ?? run.rowCount} test={numeric(test.rowCount) ? test.rowCount : 0} excluded={run.result?.excludedRowCount} />
        <div className="modeling-context-line"><FundProjectionScreenOutlined /><span>{run.yColumn.name}{run.yColumn.unit ? ` · ${run.yColumn.unit}` : ''}</span></div>
      </section>
    </div>
    {top.length > 0 && <section className="modeling-visual-card modeling-residual-card">
      <div className="modeling-visual-title"><BarChartOutlined /><h4>独立测试残差</h4><span>{residuals.length > top.length ? `绝对残差最大的 ${top.length} 条 · ` : ''}实测 − 预测</span></div>
      {top.map(row => {
        const width = Math.abs(row.value) / extreme * 50
        return <div className="modeling-comparison-row" key={row.key}>
          <span title={row.label}>{row.label}</span>
          <div className="modeling-chart-track" data-centered="true" aria-hidden="true"><i data-tone={row.value < 0 ? 'test' : 'development'} style={{ left: `${row.value < 0 ? 50 - width : 50}%`, width: `${width}%` }} /></div>
          <b>{row.value > 0 ? '+' : ''}{display(row.value, run.yColumn.unit ?? '')}</b>
        </div>
      })}
    </section>}
  </>
}
