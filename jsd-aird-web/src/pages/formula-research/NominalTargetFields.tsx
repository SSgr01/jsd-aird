import { InputNumber, Space, Typography } from 'antd'
import { formatAnalysisNumber as format } from '@/utils/format-analysis-number'

export type NominalTargetValues = { targetValue?: number; tolerance?: number }

export function hasNominalRange({ targetValue, tolerance }: NominalTargetValues) {
  return targetValue != null && tolerance != null && tolerance > 0
    && Number.isFinite(targetValue - tolerance) && Number.isFinite(targetValue + tolerance)
}

export function NominalTargetFields({ value, unit, disabled, onChange }: {
  value: NominalTargetValues; unit?: string; disabled?: boolean; onChange: (next: NominalTargetValues) => void
}) {
  const suffix = unit ? `（${unit}）` : ''
  const { targetValue, tolerance } = value
  return <Space wrap>
    <label>目标值{suffix} <InputNumber aria-label="目标值" value={targetValue ?? null} disabled={disabled}
      onChange={targetValue => onChange({ ...value, targetValue: targetValue ?? undefined })} /></label>
    <label>容差 ±{suffix} <InputNumber aria-label="容差" value={tolerance ?? null} disabled={disabled}
      controls={false} keyboard={false}
      status={tolerance != null && tolerance <= 0 ? 'error' : undefined}
      onChange={tolerance => onChange({ ...value, tolerance: tolerance ?? undefined })} /></label>
    {targetValue != null && tolerance != null && hasNominalRange(value) && <Typography.Text type="secondary">
      达标区间 {format(targetValue - tolerance)} 至 {format(targetValue + tolerance)} {unit}
    </Typography.Text>}
  </Space>
}
