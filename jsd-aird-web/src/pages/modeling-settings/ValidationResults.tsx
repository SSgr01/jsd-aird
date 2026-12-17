import { useState, type ReactNode } from 'react'
import { Button, Drawer, Space, Tabs, Tag } from 'antd'
import { CloseOutlined, EyeOutlined, HistoryOutlined, SettingOutlined, LineChartOutlined } from '@ant-design/icons'
import { algorithms, asRecord, parameterLabels, TrainingEvaluation } from '@/components/ai-rnd/TrainingEvaluation'
import { formatAnalysisNumber } from '@/utils/format-analysis-number'
import type { ModelingWorkbenchRun } from '@/services/ai-rnd/modeling-workbench-api'
import './ValidationResults.css'

const transforms: Record<string, string> = { ORIGINAL: '原方案', MRMR: 'mRMR', ROBUST: '稳健缩放', MRMR_ROBUST: 'mRMR + 稳健缩放', LOG1P: 'log1p X' }
const labels: Record<string,string> = { r2: 'R²', rmse: 'RMSE', mae: 'MAE', logLoss: '概率损失', macroF1: '宏平均 F1', accuracy: '准确率' }
const stops: Record<string,string> = { CANDIDATE_LIMIT: '达到候选上限', CANDIDATES_EXHAUSTED: '候选已全部执行', NO_IMPROVEMENT: '连续无提升', TIME_BUDGET: '达到时间预算' }
const name = (v: unknown) => algorithms[String(v)] ?? String(v ?? '未记录')
function score(key: string, v: unknown) {
  if (typeof v !== 'number' || !Number.isFinite(v)) return '—'
  if (key === 'accuracy' || key === 'macroF1') return (100 * v).toFixed(2) + '%'
  return Math.abs(v) >= 1e9 || v !== 0 && Math.abs(v) < .0001 ? formatAnalysisNumber(v) : v.toFixed(4)
}
function param(key: string, value: unknown) {
  return key === 'maxDepth' && value === 0 ? '不限' : String(value ?? '—')
}
type Props = {
  run: ModelingWorkbenchRun
  actions: ReactNode
  onAdjust: () => void
  onDiagnose: () => void
  onNew: () => void
  children?: ReactNode
}

export function ValidationResults({ run, actions, onAdjust, onDiagnose, onNew, children }: Props) {
  const [picked, setPicked] = useState<number[]>([])
  const [open, setOpen] = useState(false)
  const [history, setHistory] = useState(false)
  const m = asRecord(run.result?.metrics)
  const plan = asRecord(m.trainingPlan)
  const execution = asRecord(m.searchExecution)
  const test = asRecord(m.independentTest)
  const formal = typeof test.rowCount === 'number'
  const numeric = run.yColumn.kind === 'NUMERIC'
  const keys = numeric ? ['r2','rmse','mae'] : ['accuracy','macroF1','logLoss']
  const primary = String(m.selectionMetric ?? (numeric ? 'mae' : 'logLoss'))
  const maximize = m.selectionDirection ? m.selectionDirection === 'MAXIMIZE' : ['r2','accuracy','macroF1'].includes(primary)
  const candidates = Array.isArray(m.comparison) && m.comparison.length ? m.comparison.map(asRecord) : [{ ...m, algorithm: m.selectedAlgorithm }]
  const failed = Array.isArray(m.failedCandidates) ? m.failedCandidates.map(asRecord) : []
  const total = candidates.length + failed.length
  const methods = [...new Set([...candidates, ...failed].map(row => row.algorithm).filter(Boolean))]
  const folds = String(m.validationFolds ?? '—')
  const cv = (m.validationGrouping === 'ROWS' ? '' : '分组 ') + folds + ' 折 CV'
  const development = run.result?.rowCount ?? run.rowCount
  const dual = asRecord(m.preprocessing).targetTransform === 'DUAL_LOG' || plan.targetTransform === 'DUAL_LOG'
  const selected = m.selectedCandidateId ? candidates.findIndex(row => row.candidateId === m.selectedCandidateId)
    : candidates.findIndex(row => row.algorithm === m.selectedAlgorithm)
  const winner = candidates[selected]
  const title = (i: number) => name(candidates[i]?.algorithm) + (candidates[i]?.candidateId ? ' · ' + candidates[i].candidateId : '')
  const weight = asRecord(winner?.parameters).logWeight
  const stats = [
    ['算法种类',methods.length || '—','实际执行范围'], ['候选模型',total,'实际执行数量'], ['验证折数',folds,cv],
    ['完成模型',candidates.length,'可参与排序'], ['失败模型',failed.length,failed.length ? '未参与排序' : '无失败候选'],
    ['集成模型',dual ? candidates.length : 0,dual ? typeof weight === 'number' ? '原值 ' + Math.round((1-weight)*100) + '% · 对数 ' + Math.round(weight*100) + '%' : '原值与对数融合' : '未启用融合'],
  ]
  const params = (i: number) => asRecord(candidates[i]?.parameters)
  const fields = [...new Set(picked.flatMap(i=>Object.keys(params(i))))]
  const task = [
    ['目标变量',run.yColumn.name],['任务类型',numeric ? '回归' : '分类'],['输入变量',run.xColumns.length + ' 个 X'],
    ['验证策略',cv],['验证样本',development],['主评估指标',labels[primary]],['训练预算',plan.budgetMinutes ? plan.budgetMinutes + ' 分钟' : undefined],
    ['算法范围',methods.map(name).join('、')],['模型上限',plan.maxCandidates],['随机种子',m.splitRule === 'FIXED_FOLDS' ? undefined : m.evaluationSeed],
    ['提前停止',plan.patience ? '连续 ' + plan.patience + ' 组无提升' : undefined],['结束原因',stops[String(execution.stopReason)]],
    ...(m.xTransform ? [['特征处理',transforms[String(m.xTransform)]]] : []),
    ...(Array.isArray(m.selectedFeatures) ? [['筛选保留',m.selectedFeatures.map(code => run.xColumns.find(x => x.code === code)?.name ?? code).join('、')]] : []),
    ['最佳算法',name(m.selectedAlgorithm ?? winner?.algorithm)],['最佳算法参数',Object.entries(params(selected)).map(([k,v])=>(parameterLabels[k] ?? k)+'='+param(k,v)).join('，')],
    ['目标值变换',dual ? '原值与对数融合' : plan.targetTransform === 'LOG1P' ? 'log(1 + Y)' : '原始目标值'],
    ['输入字段',run.xColumns.map(c=>c.name).join('、')],
  ]
  return <div className="validation-results">
    <header><div><h3>候选模型验证结果</h3>
      <small>{formal ? '已独立测试' : '交叉验证'} · 训练集 {development} 条{formal && ' · 测试集 ' + test.rowCount + ' 条'}
        {typeof test.scoredCount === 'number' && test.scoredCount !== test.rowCount && ' · 可评分 ' + test.scoredCount + ' 条'}</small></div>
      <Space wrap><Button icon={<SettingOutlined />} onClick={onAdjust}>调整配置并新建训练任务</Button>
        <Button icon={<HistoryOutlined />} onClick={()=>setHistory(true)}>查看训练过程</Button>
        <Button icon={<LineChartOutlined />} onClick={onDiagnose}>诊断与优化</Button></Space>
    </header>
    <div className="vr-stats">{stats.map(([label,value,note])=><div key={label}><span>{label}</span><b>{value}</b><small>{note}</small></div>)}</div>
    <div className="vr-best"><div><small>{candidates.length > 1 ? '当前最佳模型 · 按验证 ' + labels[primary] + (maximize ? ' 从高到低排名' : ' 从低到高排名')
      : execution.available === 1 && (dual || m.selectedAlgorithm === 'EXTRA_TREES') ? '固定参数 · 1 组候选' : '仅 1 组完成评估'}</small>
      <b>{name(winner?.algorithm ?? m.selectedAlgorithm)}{dual && '（原值与对数融合）'}</b>
      <span>CV {labels[primary]} {score(primary,m[primary])} · 训练 {score(primary,asRecord(m.trainingMetrics)[primary])}</span></div>
      <Tag color="success">训练完成</Tag>
    </div>
    <Tabs className="vr-tabs" tabBarExtraContent={<Space wrap>{actions}</Space>} items={[
      {key:'ranking', label:'验证排行榜 ' + candidates.length, children:<div className="vr-scroll">
        <table aria-label="预测方法对比"><thead><tr><th>排名</th><th>候选模型</th><th>算法参数</th>
          {keys.map(k=><th key={k}>{labels[k]}{k === primary && (maximize ? ' ↓' : ' ↑')}</th>)}<th>折数</th><th>状态</th></tr></thead>
          <tbody>{candidates.map((row,i)=>{
            const best = i === selected
            const train = asRecord(row.trainingMetrics ?? (best ? m.trainingMetrics : undefined))
            return <tr key={i}><td>#{i+1}</td><td><strong>{name(row.algorithm)}</strong>
              <small>{String(row.candidateId ?? '')}{transforms[String(row.xTransform)] && ' · ' + transforms[String(row.xTransform)]}</small></td>
              <td><Button size="small" icon={<EyeOutlined />} aria-label={'查看 '+title(i)+' 参数'} onClick={()=>{
                setPicked(prev=>prev.includes(i) ? prev : [...prev,i].slice(-4))
                setOpen(true)
              }}>查看</Button></td>
              {keys.map(k=><td key={k} className="vr-score">
                <strong title={String(row[k] ?? '')}>CV {score(k,row[k])}</strong>
                <small>Training {score(k,train[k])}</small>
                {formal && <small>Test {best ? score(k,asRecord(test.metrics)[k]) : '—'}</small>}
              </td>)}
              <td>{folds}</td><td>{best ? <Tag color="success">{candidates.length > 1 ? '推荐' : '已选'}</Tag> : '完成'}</td>
            </tr>
          })}</tbody>
        </table></div>},
      {key:'config',label:'训练任务配置',children:<><dl className="vr-config">{task.filter(([,v])=>v != null && v !== '').map(([k,v])=>
        <div key={String(k)}><dt>{String(k)}</dt><dd>{String(v)}</dd></div>)}</dl>{children}</>},
    ]} />
    {open && picked.length > 0 && <section className="vr-params" aria-label="候选模型参数对比">
      <header><strong>参数对比 {picked.length}/4</strong><Space><Button size="small" onClick={()=>setPicked([])}>清空</Button>
        <Button type="text" icon={<CloseOutlined />} aria-label="收起参数对比" onClick={()=>setOpen(false)} /></Space></header>
      <div className="vr-scroll"><table><thead><tr><th>参数</th>{picked.map(i=><th key={i}>{title(i)}
        <Button type="text" size="small" icon={<CloseOutlined />} aria-label={'移除 '+title(i)} onClick={()=>setPicked(prev=>prev.filter(v=>v!==i))}/></th>)}</tr></thead>
        <tbody>{(fields.length ? fields : ['默认参数']).map(k=><tr key={k}><th>{parameterLabels[k] ?? k}</th>
          {picked.map(i=><td key={i}>{param(k,params(i)[k])}</td>)}</tr>)}</tbody></table></div>
    </section>}
    <Drawer title="训练过程" width={660} open={history} onClose={()=>setHistory(false)} extra={<Button onClick={onNew}>开始另一项建模</Button>}>
      <p>{run.yColumn.name} · {cv} · {stops[String(execution.stopReason)] ?? '已完成'}{typeof execution.seconds === 'number' && ' · 搜索耗时 '+execution.seconds+' 秒'}</p>
      {failed.map((row,i)=><p key={i}>{name(row.algorithm)} · {String(row.errorType ?? '执行失败')}</p>)}
      <TrainingEvaluation metrics={m} numeric={numeric} unit={run.yColumn.unit} detailsOnly />
    </Drawer>
  </div>
}
