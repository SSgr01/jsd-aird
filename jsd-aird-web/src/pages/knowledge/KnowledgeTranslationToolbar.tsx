import { Button, Popover, Select } from 'antd';
import { useState, type ReactNode } from 'react';

import type { Languages } from '@/services/knowledge/pdf-translation-api';
import './knowledge-pdf-translation.css';

export type TranslationMode = '原文' | '译文' | '对照';

const common = ['en', 'zh-CN', 'ja', 'ko'];
const additional = (
  'zh-HK zh-TW pl ru es pt pt-BR fr ms id tk tl vi kk de nl ga it el sv da no is fi uk cs ro hu sk hr et lv lt be mk sq sr sl ca bg mt sw am om ti ht la lo ml gu th my ta te or hy mn ka km bs lb rm tr si uz ky tg ab aa af ak an av ee ay oj oc os pi ba eu br ch ce cv tn nr ng fo fj fy lg kg kl cu gn ia hz ki rn rw gl kr kw kv xh co cr qu ku kj li ln gv mg mh mi nv na ny nn sc se sm sg sn eo gd so st tt ty to tw wa cy ve vo ie ho ig io iu ik ii yo za ts zu'
).split(' ');
const names = new Intl.DisplayNames(['zh-CN'], { type: 'language' });

export const languageName = (code: string) => ({ 'zh-CN': '简体中文', 'zh-HK': '繁体中文（香港）', 'zh-TW': '繁体中文（台湾）' }[code] ?? names.of(code) ?? code);
const extraOptions = additional.map(value => ({ value, label: languageName(value) }))
  .sort((a, b) => a.label.localeCompare(b.label, 'zh-CN'));

export function TranslationLanguageField({ label, value, onChange }: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const [more, setMore] = useState(false);
  const visible = [...new Set([...common, value])];
  const choices = visible.map(code => ({ value: code, label: languageName(code) }));
  const options = more ? [...choices, ...extraOptions.filter(option => !visible.includes(option.value))] : choices;
  return <label>{label}<Select aria-label={label} showSearch variant="filled" value={value}
    getPopupContainer={(trigger: HTMLElement) => trigger.closest<HTMLElement>('.knowledge-translation-options') ?? trigger}
    classNames={{ popup: { root: 'knowledge-translation-dropdown' } }}
    optionFilterProp="label" options={options}
    popupRender={menu => <>{menu}{!more && <div className="knowledge-translation-dropdown-footer">
      <Button type="text" size="small" onMouseDown={event => event.preventDefault()}
        onClick={() => setMore(true)}>加载更多语言</Button>
    </div>}</>}
    onChange={onChange} /></label>;
}

export function KnowledgeTranslationToolbar({ leading, languages, mode, onModeChange, translated, action, options, download }: {
  leading?: ReactNode;
  languages: Languages;
  mode: TranslationMode;
  onModeChange: (mode: TranslationMode) => void;
  translated: boolean;
  action: ReactNode;
  options: ReactNode;
  download?: ReactNode;
}) {
  const code = (value: string) => value === 'zh-CN' ? 'CN' : value.toUpperCase();
  return <div className="knowledge-translation-toolbar">
    <div className="knowledge-translation-leading">{leading}</div>
    {translated && <div className="knowledge-translation-controls" role="group" aria-label="阅读模式">
        <Button type="text" size="small" className="knowledge-translation-mode" title={`原文 · ${languageName(languages.sourceLanguage)}`}
          aria-label="原文" aria-pressed={mode === '原文'} onClick={() => onModeChange('原文')}>{code(languages.sourceLanguage)}</Button>
        <Button type="text" size="small" className="knowledge-translation-mode" title={`译文 · ${languageName(languages.targetLanguage)}`}
          aria-label="译文" aria-pressed={mode === '译文'} onClick={() => onModeChange('译文')}>{code(languages.targetLanguage)}</Button>
        <Button type="text" size="small" className="knowledge-translation-mode" title="左右对照" aria-label="左右对照"
          aria-pressed={mode === '对照'} onClick={() => onModeChange('对照')} icon={<span className="knowledge-translation-split" aria-hidden="true" />} />
    </div>}
    <div className="knowledge-translation-actions">
      {action}
      {options}
      {download}
    </div>
  </div>;
}

export function TranslationOptions({ open, onOpenChange, disabled, children }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  return <Popover trigger="click" placement="bottomRight" open={open} onOpenChange={onOpenChange}
    content={<div className="knowledge-translation-options" onKeyDown={event => {
      if (event.key === 'Escape' && !event.defaultPrevented) onOpenChange(false);
    }}>{children}</div>}>
    <Button size="small" type="text" className="knowledge-translation-options-trigger" title="翻译选项"
      aria-label="翻译选项" aria-expanded={open} disabled={disabled}
      icon={<span className="knowledge-translation-caret" aria-hidden="true" />} />
  </Popover>;
}
