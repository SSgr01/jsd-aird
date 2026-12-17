import { Collapse, Table, Typography } from 'antd'
import type { ExplorationField } from '@/services/ai-rnd/modeling-workbench-api'
import './feature-rankings.css'

const axes = [
  ['strength', '目标关联强度'], ['mi', '互信息 · nat'], ['mrmr', 'mRMR 特征选择得分'],
] as const

export function FeatureRankings({ fields, nameFor, sampleCount, recommendation }: {
  fields: ExplorationField[]
  nameFor: (code: string) => string
  sampleCount: number
  recommendation: (field: ExplorationField) => string
}) {
  const flagged = fields.filter(f => f.iqr?.count)
  const format = (v: number) => Number(v.toPrecision(6)).toString()
  return <>
    <h4>特征关联与筛选</h4>
    <div className="wb-rankings">
      {axes.map(([key, title]) => {
        const ordered = fields.filter(f => f[key] != null).sort((a, b) => key === 'mrmr'
          ? a.mrmrRank! - b.mrmrRank! : Math.abs(b[key]!) - Math.abs(a[key]!))
        const ceiling = Math.max(1, ...ordered.map(f => Math.abs(f[key]!)))
        return <section key={key}>
          <h5>{title}<small>{ordered.length} 项</small></h5>
          <div tabIndex={0} role="region" aria-label={title}>
            {ordered.map(f => {
              const score = f[key]!
              const name = nameFor(f.code)
              return <div className="wb-rank" key={f.code} title={name + ' · ' + score}>
                <span>{key === 'mrmr' && f.mrmrRank + '. '}{name}</span>
                <i><b data-negative={score < 0} style={{ width: Math.abs(score) * 100 / ceiling + '%' }} /></i>
                <output>{key !== 'mi' && score > 0 && '+'}{score.toFixed(3)}</output>
              </div>
            })}
            {!ordered.length && <Typography.Text type="secondary">暂无可用得分</Typography.Text>}
          </div>
        </section>
      })}
    </div>
    <Collapse ghost items={[{
      key: 'fields', label: `字段语义画像与单变量特征重要性（${fields.length} 项）`,
      children: <Table size="small" rowKey="code" dataSource={fields} scroll={{ x: 770 }}
        pagination={{ pageSize: 8, hideOnSinglePage: true, showSizeChanger: false }} columns={[
          { title: '字段', render: (_, f) => nameFor(f.code) },
          { title: '数据类型', dataIndex: 'dataType' },
          { title: '语义识别', dataIndex: 'semantic' },
          { title: '不同值', render: (_, f) => f.distinct + ' · ' + (100 * f.distinct / sampleCount).toFixed(1) + '%' },
          { title: '偏度', render: (_, f) => f.profileSkew?.toFixed(2) ?? '—' },
          { title: '关联强度', render: (_, f) => f.strength == null ? '—' : f.measure + ' ' + f.strength.toFixed(3) },
          { title: '建议', render: (_, f: ExplorationField) => recommendation(f) },
        ]} />,
    }, {
      key: 'outliers', label: `IQR 异常复核（${flagged.length} 项字段，未自动排除）`,
      children: <Table size="small" dataSource={flagged} rowKey="code" pagination={{ pageSize: 8, hideOnSinglePage: true }}
        expandable={{ expandedRowRender: f => <>
          {f.iqr!.count > f.iqr!.rows.length && <p>显示前 {f.iqr!.rows.length} 条</p>}
          <Table size="small" dataSource={f.iqr!.rows} rowKey="rowId" pagination={{ pageSize: 6, hideOnSinglePage: true }}
            columns={[{ title: '记录', dataIndex: 'label' }, { title: '原始值', dataIndex: 'value' }]} />
        </> }} columns={[
          { title: '字段', render: (_, f) => nameFor(f.code) },
          { title: '下界', render: (_, f) => format(f.iqr!.lower) },
          { title: '上界', render: (_, f) => format(f.iqr!.upper) },
          { title: '疑似异常', render: (_, f) => f.iqr!.count + ' 条 · ' + (100 * f.iqr!.count / sampleCount).toFixed(1) + '%' },
        ]} />,
    }]} />
  </>
}
