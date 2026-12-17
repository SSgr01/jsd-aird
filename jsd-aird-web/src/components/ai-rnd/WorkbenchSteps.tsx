import { CheckCircleFilled } from '@ant-design/icons'
import './workbench-progress.css'

export function WorkbenchSteps<T extends string | number>({ steps, current, label, onChange, numbered }: {
  numbered?: boolean
  steps: ReadonlyArray<{ key: T; label: string; disabled?: boolean; disabledReason?: string; complete?: boolean }>
  current: T
  label: string
  onChange?: (step: T) => void
}) {
  const activeIndex = steps.findIndex(step => step.key === current)
  return <nav className={steps.length > 3 ? 'workbench-steps workbench-steps-wrap' : 'workbench-steps'} aria-label={label}>
    {steps.map(({ key, label: stepLabel, disabled, disabledReason, complete }, index) => <button key={key} type="button" disabled={disabled}
      title={disabled ? disabledReason : undefined}
      aria-current={index === activeIndex ? 'step' : undefined} onClick={() => onChange?.(key)}>
      <span className="workbench-step-number" aria-hidden="true">{numbered ? String(index + 1).padStart(2, '0') : (complete ?? index < activeIndex) ? <CheckCircleFilled /> : index + 1}</span>
      <span>{stepLabel}</span>
    </button>)}
  </nav>
}
