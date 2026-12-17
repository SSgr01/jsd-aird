window.__ModuleLoader__.load({ id: '@jsd-aird/enterprise-plugin', factory: require => {
  const React = require('react'), h = React.createElement;
  const { useEffect, useState, useRef } = React;
  const onboardingUI = (()=>{/** Enterprise users enter the workspace without the upstream preview announcement. */
function registerEnterpriseOnboarding(scope, {React}) {
  function SkipPreviewNotice({complete}) {
    const finished = React.useRef(false);
    React.useEffect(() => {
      if (finished.current) return;
      finished.current = true;
      complete();
    }, [complete]);
    return null;
  }
  scope.slots.inject('settings.onboarding', () => scope.slots.register({
    name:'settings.onboarding', id:'welcome-notice', priority:-1000, order:-100,
  }, SkipPreviewNotice));
}
;return {registerEnterpriseOnboarding};})();
  const enterpriseTheme = {"tokens":{"--dsw-alias-bg-base":{"light":"#f4effb","dark":"#171717"},"--dsw-alias-bg-layer-1":{"light":"#fcfbff","dark":"#202020"},"--dsw-alias-bg-layer-2":{"light":"#f3f1f9","dark":"#262626"},"--dsw-alias-bg-layer-3":{"light":"#e6e0f0","dark":"#333333"},"--dsw-alias-bg-overlay":{"light":"#ffffff","dark":"#262626"},"--dsw-alias-bg-document-preview":{"light":"#e6e0f0","dark":"#141414"},"--dsw-alias-label-document-preview":{"light":"#1f2a44","dark":"#d4d4d4"},"--dsw-alias-border-l1":{"light":"#d8d2e7","dark":"#333333"},"--dsw-alias-border-l2":{"light":"#c2b5df","dark":"#404040"},"--dsw-alias-border-l2-darkmode-thin":{"light":"#c2b5df","dark":"#404040"},"--dsw-alias-border-l3":{"light":"#c2b5df","dark":"#404040"},"--dsw-alias-border-l4":{"light":"#9e8cc6","dark":"#737373"},"--dsw-alias-brand-primary":{"light":"#6a4ed9","dark":"#e5e5e5"},"--dsw-alias-brand-primary-new-colorprimary-new-color":{"light":"#6a4ed9","dark":"#e5e5e5"},"--dsw-alias-onboarding-accent":{"light":"#6a4ed9","dark":"#e5e5e5"},"--dsw-alias-brand-primary-invert":{"light":"#ffffff","dark":"#262626"},"--dsw-alias-button-primary-fill":{"light":"#6a4ed9","dark":"#f5f5f5"},"--dsw-alias-button-primary-hover":{"light":"#5739c1","dark":"#dedede"},"--dsw-alias-button-info-fill":{"light":"#6a4ed9","dark":"#e5e5e5"},"--dsw-alias-button-info-hover":{"light":"#472ea6","dark":"#ffffff"},"--dsw-alias-button-ghost-active-border":{"light":"#737373","dark":"#a3a3a3"},"--dsw-alias-interactive-bg-hover":{"light":"rgb(106 78 217 / 8%)","dark":"rgb(255 255 255 / 8%)"},"--dsw-alias-interactive-bg-hover-solid":{"light":"#f7f4fc","dark":"#262626"},"--dsw-alias-interactive-bg-hover-accent":{"light":"#eee8ff","dark":"#333333"},"--dsw-alias-interactive-bg-active":{"light":"#eee8ff","dark":"#333333"},"--dsw-alias-label-primary":{"light":"#1f2a44","dark":"#f5f5f5"},"--dsw-alias-label-primary-bluish":{"light":"#1f2a44","dark":"#f5f5f5"},"--dsw-alias-label-primary-dimmed":{"light":"#4a5678","dark":"#d4d4d4"},"--dsw-alias-label-dimmed":{"light":"#4a5678","dark":"#949494"},"--dsw-alias-label-primary-foreground":{"light":"#ffffff","dark":"#171717"},"--dsw-alias-label-primary-inverted":{"light":"#ffffff","dark":"#262626"},"--dsw-alias-label-secondary":{"light":"#4a5678","dark":"#d4d4d4"},"--dsw-alias-label-tertiary":{"light":"#4a5678","dark":"#bdbdbd"},"--dsw-alias-label-caption":{"light":"#4a5678","dark":"#bdbdbd"},"--dsw-alias-label-deep-diving":{"light":"#4a5678","dark":"#e5e5e5"},"--dsw-alias-label-deep-diving-shimmer":{"light":"#4a5678","dark":"#d4d4d4"},"--dsw-alias-link":{"light":"#1f2a44","dark":"#f5f5f5"},"--dsw-alias-menu-icon":{"light":"#4a5678","dark":"#d4d4d4"},"--dsw-alias-markdown-citation":{"light":"#eee8ff","dark":"#333333"},"--dsw-alias-markdown-code-block":{"light":"#f3f1f9","dark":"#202020"},"--dsw-alias-markdown-code-block-banner":{"light":"#e6e0f0","dark":"#262626"},"--dsw-alias-markdown-inline-code":{"light":"#eee8ff","dark":"#333333"},"--dsw-alias-markdown-tag":{"light":"#eee8ff","dark":"#333333"},"--dsw-alias-scrollbar-bg-l1":{"light":"#c9c1dd","dark":"#525252"},"--dsw-alias-scrollbar-bg-l2":{"light":"#c9c1dd","dark":"#525252"},"--dsw-alias-scrollbar-hover-l1":{"light":"#9e8cc6","dark":"#a3a3a3"},"--dsw-alias-scrollbar-hover-l2":{"light":"#9e8cc6","dark":"#a3a3a3"},"--dsw-alias-state-business-primary":{"light":"#6a4ed9","dark":"#e5e5e5"},"--dsw-alias-state-business-tertiary":{"light":"#eee8ff","dark":"#333333"},"--dsw-alias-state-done-primary":{"light":"#6a4ed9","dark":"#e5e5e5"},"--dsw-alias-state-error-primary":{"light":"#b84a55","dark":"#ee969f"},"--dsw-alias-state-error-secondary":{"light":"#d97a84","dark":"#c96d78"},"--dsw-alias-state-success-primary":{"light":"#347552","dark":"#85cda5"},"--dsw-alias-state-success-secondary":{"light":"#559b74","dark":"#65ae87"},"--dsw-alias-state-success-tertiary":{"light":"#eaf4ed","dark":"#233c30"},"--dsw-alias-state-warn-primary":{"light":"#92671f","dark":"#e0b96d"},"--dsw-alias-state-warn-secondary":{"light":"#b58a43","dark":"#bf9955"},"--dsw-alias-state-warn-tertiary":{"light":"#faf2e5","dark":"#403522"},"--dsw-alias-state-warn-label":{"light":"#92671f","dark":"#e0b96d"},"--dsw-specific-bubble":{"light":"#eee8ff","dark":"#262626"},"--dsw-specific-bubble-highlight":{"light":"#e6ddfa","dark":"#404040"},"--dsw-specific-input-major":{"light":"#fcfbff","dark":"#202020"},"--dsw-specific-selector":{"light":"#f7f4fc","dark":"#262626"},"--dsw-specific-sidebar-fill":{"light":"#ffffff","dark":"#1c1c1c"},"--dsw-specific-sidebar-nav-item-active":{"light":"#eee8ff","dark":"#333333"},"--dsw-specific-sidebar-nav-item-active-accent":{"light":"#eee8ff","dark":"#333333"},"--dsw-specific-tip":{"light":"#f7f4fc","dark":"#262626"},"--dsw-menu-surface-fill":{"light":"#ffffff","dark":"#262626"},"--dsw-alias-menu-group-header-fill":{"light":"#f3f1f9","dark":"#262626"},"--dsw-alias-illustration-background":{"light":"#f3f1f9","dark":"#262626"},"--dsw-alias-illustration-backing":{"light":"#c2b5df","dark":"#525252"},"--dsw-alias-illustration-surface":{"light":"#e6e0f0","dark":"#333333"},"--dsw-alias-illustration-detail":{"light":"#c2b5df","dark":"#737373"},"--dsw-alias-illustration-shadow":{"light":"#d8d2e7","dark":"#202020"},"--dsw-alias-illustration-inset":{"light":"#f4effb","dark":"#404040"}},"css":"/* The native settings shell owns the canvas. One full-width column uses a\n   16px inset for controls and 24px between sections; memory text gets the space. */\n.jsd-memory-settings {\n  container: jsd-memory / inline-size;\n  width: 100%; max-width: 760px;\n  color: var(--dsw-alias-label-primary);\n  font: 14px/1.6 var(--dsw-font-family);\n  padding-bottom: 8px;\n}\n.jsd-memory-header { margin-bottom: 20px; }\n.jsd-memory-header > div { display: flex; align-items: center; justify-content: space-between; gap: 16px; }\n.jsd-memory-settings h2 { margin: 0; font-size: 24px; line-height: 32px; font-weight: 600; letter-spacing: -.02em; }\n.jsd-memory-header > p { margin: 8px 0 0; color: var(--dsw-alias-label-secondary); font-size: 13px; line-height: 22px; text-wrap: pretty; }\n.jsd-memory-privacy { color: var(--dsw-alias-label-secondary); font-size: 12px; white-space: nowrap; }\n.jsd-memory-controls { padding-inline: 16px; border: 1px solid var(--dsw-alias-border-l2); border-radius: 10px; background: var(--dsw-alias-bg-layer-1); }\n.jsd-memory-switch { display: flex; align-items: center; justify-content: space-between; gap: 24px; min-height: 72px; padding-block: 14px; box-sizing: border-box; }\n.jsd-memory-controls .jsd-memory-switch + .jsd-memory-switch { border-top: 1px solid var(--dsw-alias-border-l1); }\n.jsd-memory-switch-copy { min-width: 0; }\n.jsd-memory-switch strong { display: block; font-weight: 500; line-height: 22px; }\n.jsd-memory-switch p { margin: 3px 0 0; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 20px; text-wrap: pretty; }\n.jsd-memory-toggle::after { content: ''; position: absolute; inset: -12px -4px; }\n.jsd-memory-settings .jsd-memory-button, .jsd-session-memory .jsd-memory-button {\n  display: inline-flex; align-items: center; justify-content: center; flex: none; gap: 6px;\n  min-height: 34px; padding: 5px 12px; box-sizing: border-box;\n  border: 1px solid var(--dsw-alias-border-l2); border-radius: 6px;\n  background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary);\n  font: 500 13px/22px var(--dsw-font-family); cursor: pointer;\n  transition: background-color 140ms ease, color 140ms ease, border-color 140ms ease;\n}\n.jsd-memory-settings .jsd-memory-button:hover:not(:disabled), .jsd-session-memory .jsd-memory-button:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); }\n.jsd-memory-settings .jsd-memory-button:active:not(:disabled), .jsd-session-memory .jsd-memory-button:active:not(:disabled) { transform: translateY(1px); }\n.jsd-memory-settings .jsd-memory-primary { background: var(--dsw-alias-button-primary-fill); border-color: transparent; color: var(--dsw-alias-label-primary-foreground); }\n.jsd-memory-settings .jsd-memory-primary:hover:not(:disabled) { background: var(--dsw-alias-button-primary-hover); }\n.jsd-memory-settings .jsd-memory-text-button, .jsd-session-memory .jsd-memory-text-button { background: transparent; border-color: transparent; color: var(--dsw-alias-label-secondary); padding-inline: 8px; }\n.jsd-memory-settings .jsd-memory-text-button:hover:not(:disabled) { color: var(--dsw-alias-label-primary); }\n.jsd-memory-settings .jsd-memory-danger:hover:not(:disabled) { color: var(--dsw-alias-state-error-primary); }\n.jsd-memory-settings .jsd-memory-button:disabled, .jsd-session-memory .jsd-memory-button:disabled { color: var(--dsw-alias-label-secondary); background: var(--dsw-alias-bg-layer-2); cursor: default; }\n.jsd-memory-settings .jsd-memory-text-button:disabled, .jsd-session-memory .jsd-memory-text-button:disabled { background: transparent; }\n.jsd-memory-settings :focus-visible, .jsd-session-memory :focus-visible { outline: 2px solid var(--jsd-focus); outline-offset: 3px; }\n.jsd-memory-notice { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding-top: 8px; color: var(--dsw-alias-label-secondary); font-size: 12px; }\n.jsd-memory-notice p { margin: 0; }\n.jsd-memory-collection { margin-top: 24px; }\n.jsd-memory-list-heading { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 12px; }\n.jsd-memory-list-heading > div { display: flex; align-items: baseline; gap: 10px; }\n.jsd-memory-settings h3 { margin: 0; font-size: 15px; line-height: 24px; font-weight: 600; }\n.jsd-memory-count { color: var(--dsw-alias-label-secondary); font-size: 12px; font-variant-numeric: tabular-nums; white-space: nowrap; }\n.jsd-memory-list { list-style: none; padding: 0; margin: 0; }\n.jsd-memory-entry { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: start; gap: 8px 12px; padding-block: 18px; border-bottom: 1px solid var(--dsw-alias-border-l1); }\n.jsd-memory-entry:first-child { padding-top: 12px; }\n.jsd-memory-entry[data-editing] { grid-template-columns: minmax(0, 1fr); }\n.jsd-memory-entry-body { min-width: 0; }\n.jsd-memory-entry-heading { display: flex; align-items: center; flex-wrap: wrap; gap: 12px; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 20px; }\n.jsd-memory-status { display: inline-flex; align-items: center; gap: 5px; }\n.jsd-memory-status-dot { display: inline-block; flex: none; width: 5px; height: 5px; border-radius: 50%; background: currentColor; }\n.jsd-memory-status[data-state='ACTIVE'] .jsd-memory-status-dot, .jsd-memory-status[data-state='SUCCEEDED'] .jsd-memory-status-dot,\n.jsd-memory-receipt[data-state='SUCCEEDED'] .jsd-memory-status-dot { color: var(--dsw-alias-state-success-primary); }\n.jsd-memory-status[data-state='FAILED'], .jsd-memory-receipt[data-state='FAILED'] .jsd-memory-status-dot { color: var(--dsw-alias-state-error-primary); }\n.jsd-memory-status[data-state='PENDING'] .jsd-memory-status-dot, .jsd-memory-status[data-state='UNKNOWN'] .jsd-memory-status-dot { color: var(--dsw-alias-state-warn-primary); }\n.jsd-memory-entry-text { margin: 6px 0 8px; white-space: pre-wrap; overflow-wrap: anywhere; text-wrap: pretty; line-height: 24px; }\n.jsd-memory-entry-meta { display: flex; align-items: center; flex-wrap: wrap; gap: 6px 14px; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 20px; }\n.jsd-memory-entry-meta time { font-variant-numeric: tabular-nums; }\n.jsd-memory-settings .jsd-memory-source { min-height: 24px; padding: 0; border-radius: 3px; font-size: 12px; font-weight: 400; }\n.jsd-memory-settings .jsd-memory-source:hover:not(:disabled) { background: transparent; text-decoration: underline; text-underline-offset: 3px; }\n.jsd-memory-entry-actions { display: flex; align-items: center; margin: -5px -8px 0 0; }\n.jsd-memory-feedback { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 4px 12px; margin-bottom: 12px; padding: 8px 12px; border-radius: 6px; background: var(--dsw-alias-bg-layer-2); font-size: 12px; line-height: 22px; }\n.jsd-memory-feedback > span { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }\n.jsd-memory-feedback small { color: var(--dsw-alias-label-secondary); font-size: 12px; }\n.jsd-memory-feedback .jsd-memory-button { min-height: 26px; padding-block: 1px; }\n.jsd-memory-error { color: var(--dsw-alias-state-error-primary); }\n.jsd-memory-editor { margin-block: 12px 16px; padding: 16px; border: 1px solid var(--dsw-alias-border-l2); border-radius: 8px; background: var(--dsw-alias-bg-layer-1); }\n.jsd-memory-editor label { display: block; font-size: 13px; font-weight: 500; }\n.jsd-memory-editor textarea { display: block; width: 100%; min-height: 100px; box-sizing: border-box; margin-top: 10px; padding: 10px 12px; border: 1px solid var(--dsw-alias-border-l2); border-radius: 6px; background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); font: 400 14px/24px var(--dsw-font-family); resize: vertical; }\n.jsd-memory-editor textarea::placeholder { color: var(--dsw-alias-label-secondary); }\n.jsd-memory-editor-footer { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 12px; margin-top: 12px; }\n.jsd-memory-editor-footer > span { color: var(--dsw-alias-label-secondary); font-size: 12px; }\n.jsd-memory-editor-footer > div { display: flex; justify-content: flex-end; gap: 4px; margin-left: auto; }\n.jsd-memory-empty { padding: 24px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 8px; background: var(--dsw-alias-bg-layer-1); }\n.jsd-memory-empty h4 { margin: 0; font-size: 14px; line-height: 24px; font-weight: 500; }\n.jsd-memory-empty p { margin: 6px 0 0; color: var(--dsw-alias-label-secondary); font-size: 13px; line-height: 22px; text-wrap: pretty; }\n.jsd-memory-empty .jsd-memory-example { margin-top: 16px; padding: 10px 12px; border-radius: 5px; background: var(--dsw-alias-bg-layer-2); font-size: 12px; }\n.jsd-memory-loading { padding-inline: 16px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 10px; }\n.jsd-memory-loading > div { display: flex; flex-direction: column; gap: 10px; padding-block: 20px; }\n.jsd-memory-loading > div + div { border-top: 1px solid var(--dsw-alias-border-l1); }\n.jsd-memory-loading span { width: 96px; height: 12px; border-radius: 3px; background: var(--dsw-alias-bg-layer-3); }\n.jsd-memory-loading span + span { width: 70%; height: 10px; }\n.jsd-memory-settings .jsd-memory-more { display: flex; margin: 16px auto 0; }\n.jsd-session-memory { min-width: 0; color: var(--dsw-alias-label-primary); font: 14px/22px var(--dsw-font-family); }\n\n/* WorkBuddy reference: sidebar page, quiet expert cards, role detail and composer menu. */\n.jsd-expert-page { height: 100%; min-width: 0; overflow-y: auto; container-type: inline-size; background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); font: 14px/1.6 var(--dsw-font-family); }\n.jsd-expert-page-header { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 24px 32px 20px; padding-left: max(32px, var(--dsh-frame-leading-clearance, 0px)); }\n.jsd-expert-page h1 { display: flex; align-items: center; gap: 8px; font-size: 20px; font-weight: 600; margin: 0; }\n.jsd-expert-page input, .jsd-expert-quick input { border: 1px solid var(--dsw-alias-border-l2); border-radius: 8px; padding: 8px 12px; color: inherit; background: var(--dsw-alias-bg-layer-1); font: inherit; min-width: 0; }\n.jsd-expert-page-header input { width: 240px; }\n.jsd-experts { max-width: 1240px; margin: auto; padding: 16px 32px 32px; }\n.jsd-expert-heading { display: flex; align-items: center; justify-content: space-between; gap: 16px; }\n.jsd-expert-heading h2 { font-size: 16px; margin: 0 0 4px; }\n.jsd-expert-heading p { color: var(--dsw-alias-label-secondary); font-size: 13px; margin: 0; }\n.jsd-expert-button { display: inline-flex; align-items: center; justify-content: center; gap: 6px; min-height: 32px; padding: 5px 10px; border: 1px solid transparent; border-radius: 7px; background: transparent; color: var(--dsw-alias-label-primary); font: inherit; font-size: 13px; cursor: pointer; text-align: left; }\n.jsd-expert-button:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); }\n.jsd-expert-button:disabled { opacity: .55; cursor: default; }\n.jsd-collaboration-retry { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }\n.jsd-collaboration-retry select { min-height: 32px; max-width: 100%; padding: 3px 8px; border: 1px solid var(--dsw-alias-border-l2); border-radius: 6px; background: transparent; color: inherit; font: inherit; }\n.jsd-expert-button:focus-visible, .jsd-expert-page input:focus-visible, .jsd-expert-quick input:focus-visible, .jsd-expert-role summary:focus-visible { outline: 2px solid var(--jsd-focus); outline-offset: 2px; }\n.jsd-expert-primary { background: var(--dsw-alias-button-primary-fill); color: var(--dsw-alias-label-primary-foreground); }\n.jsd-expert-primary:hover:not(:disabled) { background: var(--dsw-alias-button-primary-hover); }\n.jsd-expert-views { display: flex; gap: 2px; padding: 2px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 8px; flex-shrink: 0; }\n.jsd-expert-views .jsd-expert-button[aria-pressed=\"true\"], .jsd-expert-categories .jsd-expert-button[aria-pressed=\"true\"] { background: var(--dsw-alias-interactive-bg-active); }\n.jsd-expert-categories { display: flex; gap: 4px; align-items: center; margin: 24px 0 18px; flex-wrap: wrap; }\n.jsd-expert-grid { display: grid; grid-template-columns: repeat(3,minmax(0,1fr)); gap: 16px; }\n.jsd-expert-card { min-width: 0; padding: 14px; border: 1px solid var(--dsw-alias-border-l2); border-radius: 12px; background: var(--dsw-alias-bg-layer-1); }\n.jsd-expert-card-top, .jsd-expert-card-bottom { display: flex; gap: 8px; align-items: center; justify-content: space-between; }\n.jsd-expert-card-title { padding: 0; gap: 10px; min-width: 0; justify-content: flex-start; }\n.jsd-expert-card-title > span:last-child { min-width: 0; }\n.jsd-expert-card-title strong { font-size: 14px; font-weight: 600; display: block; }\n.jsd-expert-card-title small { display: block; font-size: 12px; color: var(--dsw-alias-label-secondary); }\n.jsd-expert-card .jsd-expert-pin { padding: 0; min-width: 28px; font-size: 19px; color: var(--dsw-alias-label-secondary); }\n.jsd-expert-card > p { color: var(--dsw-alias-label-secondary); font-size: 13px; margin: 12px 0 10px; min-height: 21px; }\n.jsd-expert-card-bottom { justify-content: flex-end; border-top: 1px solid var(--dsw-alias-border-l1); padding-top: 8px; margin-top: 12px; }\n.jsd-expert-card-bottom > .jsd-expert-button { border-color: var(--dsw-alias-border-l2); padding-inline: 14px; }\n.jsd-expert-tags { display: flex; flex-wrap: wrap; gap: 5px; }\n.jsd-expert-tags > span { color: var(--dsw-alias-label-secondary); background: var(--dsw-alias-interactive-bg-hover); padding: 2px 6px; border-radius: 4px; font-size: 13px; }\n.jsd-expert-avatar { display: inline-flex; align-items: center; justify-content: center; width: 44px; height: 44px; flex: 0 0 auto; border-radius: 13px; background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-secondary); }\n.jsd-expert-avatar svg { display: block; width: 25px; height: 25px; }\n.jsd-expert-avatar-small { width: 22px; height: 22px; border-radius: 7px; }\n.jsd-expert-avatar-small svg { width: 15px; height: 15px; stroke-width: 1.8; }\n.jsd-expert-dialog { width: min(620px,100%); max-height: 100%; background: var(--dsw-alias-bg-layer-1); }\n.jsd-expert-content { min-height: 0; overflow-y: auto; overscroll-behavior: contain; }\n.jsd-expert-detail { color: var(--dsw-alias-label-primary); font: 14px/1.6 var(--dsw-font-family); }\n.jsd-expert-identity { display: flex; gap: 12px; align-items: center; }\n.jsd-expert-identity > div { flex: 1; min-width: 0; }\n.jsd-expert-identity h3 { font-size: 20px; margin: 0; line-height: 30px; }\n.jsd-expert-identity p { font-size: 12px; color: var(--dsw-alias-label-secondary); margin: 2px 0 0; }\n.jsd-expert-detail .jsd-expert-avatar { width: 56px; height: 56px; font-size: 16px; }\n.jsd-expert-summary { margin: 20px 0 12px; }\n.jsd-expert-meta { display: flex; gap: 24px; border-block: 1px solid var(--dsw-alias-border-l1); padding: 14px 0; margin-top: 20px; color: var(--dsw-alias-label-secondary); font-size: 12px; }\n.jsd-expert-detail h4 { font-size: 14px; margin: 24px 0 6px; }\n.jsd-expert-note { color: var(--dsw-alias-label-secondary); font-size: 12px; margin: 8px 0 12px; }\n.jsd-expert-examples { display: grid; gap: 8px; }\n.jsd-expert-examples .jsd-expert-button { justify-content: space-between; gap: 16px; padding: 12px; background: var(--dsw-alias-interactive-bg-hover); border-radius: 10px; font-size: 13px; line-height: 1.6; }\n.jsd-expert-examples .jsd-expert-button > span:last-child { color: var(--dsw-alias-label-secondary); flex-shrink: 0; }\n.jsd-expert-role { color: var(--dsw-alias-label-secondary); font-size: 13px; margin-top: 24px; }\n.jsd-expert-role summary { cursor: pointer; }\n.jsd-expert-role p { margin-top: 8px; white-space: pre-wrap; }\n.jsd-expert-config dl { display: grid; grid-template-columns: 72px minmax(0,1fr); gap: 14px 16px; margin: 16px 0; font-size: 13px; }\n.jsd-expert-config dt { color: var(--dsw-alias-label-secondary); }\n.jsd-expert-config dd { margin: 0; overflow-wrap: anywhere; }\n.jsd-expert-config dd p { margin: 4px 0 0; color: var(--dsw-alias-label-secondary); font-size: 12px; }\n.jsd-expert-config ul { margin: 0; padding-left: 16px; }\n.jsd-expert-config li + li { margin-top: 6px; }\n.jsd-expert-empty { padding: 32px 16px; text-align: center; border: 1px solid var(--dsw-alias-border-l1); border-radius: 10px; }\n.jsd-expert-error { padding: 10px 12px; margin: 8px 0 16px; border: 1px solid var(--dsw-alias-border-l2); border-radius: 6px; color: var(--dsw-alias-state-error-primary); }\n.jsd-expert-selector { display: flex; align-items: center; min-width: 0; }\n.jsd-expert-selector > span { font-size: 12px; color: var(--dsw-alias-label-secondary); }\n.jsd-expert-selector .jsd-expert-button { white-space: nowrap; font-size: 12px; padding: 4px 6px; }\n.jsd-expert-selector .jsd-expert-clear, .jsd-expert-picker-row .jsd-expert-clear {\n  width: 18px; height: 18px; min-height: 18px; padding: 0; margin: 0;\n  flex: 0 0 18px; gap: 0; border: 0; border-radius: 50%;\n  color: var(--dsw-alias-label-secondary); background: transparent; box-shadow: none; opacity: 0; pointer-events: none;\n  transition: opacity .12s ease;\n}\n.jsd-expert-selector .jsd-expert-clear svg, .jsd-expert-picker-row .jsd-expert-clear svg { width: 12px; height: 12px; flex: none; }\n.jsd-expert-selector[data-selected='true'] { gap: 2px; padding-inline-end: 2px; }\n.jsd-expert-selector > .jsd-expert-clear { position: static; margin-inline-start: -2px; }\nbody[data-jsd-workbench] [data-composer-card] .jsd-expert-selector > .jsd-expert-clear {\n  background: transparent; color: var(--dsw-alias-label-secondary); box-shadow: none;\n}\n.jsd-expert-selector:hover > .jsd-expert-clear,\n.jsd-expert-selector:focus-within > .jsd-expert-clear,\n.jsd-expert-picker-row:hover > .jsd-expert-clear,\n.jsd-expert-picker-row:focus-within > .jsd-expert-clear { opacity: .65; pointer-events: auto; }\n.jsd-expert-selector .jsd-expert-clear:hover:not(:disabled), .jsd-expert-picker-row .jsd-expert-clear:hover:not(:disabled),\n.jsd-expert-clear:focus-visible { opacity: 1; background: transparent; }\n.jsd-expert-picker-row { position: relative; }\n.jsd-expert-picker-row[data-current='true'] > div > button { padding-inline-end: 32px; }\n.jsd-expert-picker-row > .jsd-expert-row-clear { position: absolute; inset-inline-end: 8px; top: 50%; transform: translateY(-50%); }\n@media (pointer: coarse) {\n  .jsd-expert-selector .jsd-expert-clear, .jsd-expert-picker-row .jsd-expert-clear { opacity: .65; pointer-events: auto; }\n}\n.jsd-expert-quick-menu { width: 300px; max-width: calc(100vw - 32px); }\n.jsd-expert-quick { padding: 4px; font: 13px/1.6 var(--dsw-font-family); }\n.jsd-expert-quick input { width: 100%; margin-bottom: 8px; }\n.jsd-expert-quick p { padding-inline: 8px; }\n.jsd-expert-welcome { color: var(--dsw-alias-label-primary); font: 14px/1.6 var(--dsw-font-family); padding: 12px 0; }\n.jsd-expert-welcome .jsd-expert-identity { margin-bottom: 16px; }\n.jsd-expert-welcome p { color: var(--dsw-alias-label-secondary); font-size: 12px; }\n@container (max-width: 1050px) { .jsd-expert-grid { grid-template-columns: repeat(2,minmax(0,1fr)); } }\n@container (max-width: 640px) {\n  .jsd-expert-page-header { padding: 24px 20px 16px; padding-left: max(20px, var(--dsh-frame-leading-clearance, 0px)); flex-wrap: wrap; }\n  .jsd-expert-page-header input { width: 100%; }\n  .jsd-experts { padding: 12px 20px 24px; }\n  .jsd-expert-heading { align-items: flex-start; flex-direction: column; gap: 12px; }\n  .jsd-expert-grid { grid-template-columns: minmax(0,1fr); }\n  .jsd-expert-categories { flex-wrap: nowrap; overflow-x: auto; scrollbar-width: none; }\n  .jsd-expert-categories::-webkit-scrollbar { display: none; }\n  .jsd-expert-categories .jsd-expert-button { flex-shrink: 0; }\n}\n@media (max-width: 640px) {\n  .jsd-expert-button { min-height: 44px; }\n  .jsd-expert-identity { flex-wrap: wrap; }\n  .jsd-expert-detail .jsd-expert-primary { width: 100%; }\n}\n.jsd-session-memory > p { margin: 0; color: var(--dsw-alias-label-secondary); }\n.jsd-session-memory .jsd-memory-switch { min-height: 64px; padding-block: 10px; gap: 16px; }\n.jsd-session-memory .jsd-memory-switch + .jsd-memory-switch { border-top: 1px solid var(--dsw-alias-border-l1); }\n.jsd-session-memory .jsd-memory-feedback { margin: 8px 0 0; overflow-wrap: anywhere; }\n@container jsd-memory (max-width: 520px) {\n  .jsd-memory-header > div { gap: 12px; }\n  .jsd-memory-settings h2 { font-size: 22px; }\n  .jsd-memory-controls { padding-inline: 14px; }\n  .jsd-memory-switch { gap: 16px; }\n  .jsd-memory-switch-copy { max-width: calc(100% - 52px); }\n  .jsd-memory-entry { grid-template-columns: minmax(0, 1fr); gap: 4px; }\n  .jsd-memory-entry-actions { justify-self: end; margin-top: -6px; }\n  .jsd-memory-empty { padding: 18px; }\n  .jsd-memory-editor { padding: 14px; }\n  .jsd-memory-editor-footer > span { flex-basis: 100%; }\n}\n@media (max-width: 520px) {\n  .jsd-memory-settings .jsd-memory-button, .jsd-session-memory .jsd-memory-button { min-height: 44px; }\n  .jsd-memory-settings .jsd-memory-source { min-height: 44px; }\n  .jsd-memory-notice { align-items: flex-start; }\n}\n@media (prefers-reduced-motion: reduce) {\n  .jsd-memory-settings .jsd-memory-button, .jsd-session-memory .jsd-memory-button { transition: none; }\n  .jsd-memory-settings .jsd-memory-button:active:not(:disabled), .jsd-session-memory .jsd-memory-button:active:not(:disabled) { transform: none; }\n}\n/* Enterprise visual layer. Select native public data attributes and our own\n   slots only; upstream CSS-module names and interaction state stay untouched. */\n/* Keep one primary action while the native submission awaits acknowledgement.\n   The sending button stays in place and becomes Stop when admission completes. */\nbody[data-jsd-workbench] [data-composer-card] button:has(> svg > rect):has(~ button[data-sending]) {\n  display: none;\n}\n/* The server does not expose desktop Explorer or physical transcript moves. */\nbody[data-jsd-workbench] div:has(> [data-dsham-open-explorer=\"true\"]),\nbody[data-jsd-workbench] .dsham_moveSessionWrap {\n  display: none;\n}\nbody[data-jsd-workbench] {\n  --dsh-font-family-text-default: 'Noto Sans SC Variable', 'Microsoft YaHei UI', 'PingFang SC', 'Segoe UI', sans-serif;\n  --dsw-font-family-brand: var(--dsw-font-family);\n  --dsw-radius-panel: 20px;\n  --jsd-focus: var(--dsw-alias-brand-primary);\n  --jsd-action: var(--dsw-alias-button-primary-fill);\n  --jsd-action-hover: var(--dsw-alias-button-primary-hover);\n  --jsd-action-active: #472ea6;\n  --jsd-on-action: var(--dsw-alias-label-primary-foreground);\n  --jsd-composer-shadow: rgb(70 46 119 / 5%);\n  --jsd-workspace-wash:\n    linear-gradient(180deg, transparent 0%, rgb(249 250 255 / 8%) 22%, rgb(249 250 255 / 50%) 58%, #f9faff 86%),\n    linear-gradient(90deg, #cfd6fd 0%, #cfd6fd 18%, #ddd0ff 84%, #ddd0ff 100%);\n}\n\nbody[data-jsd-workbench][data-ds-dark-theme] {\n  --jsd-focus: #e5e5e5;\n  --jsd-action: #f5f5f5;\n  --jsd-action-hover: #dedede;\n  --jsd-action-active: #d4d4d4;\n  --jsd-on-action: #171717;\n  --jsd-composer-shadow: rgb(0 0 0 / 18%);\n  --jsd-workspace-wash: none;\n}\n\nbody[data-jsd-workbench] [data-conversation-content] {\n  background-image: var(--jsd-workspace-wash);\n  background-attachment: fixed;\n}\n\nbody[data-jsd-workbench] [data-conversation-content]:has([data-chat-flow-kind]) {\n  background-image: none;\n}\n\n/* Strong state marks retain inverse ink. The primary-button foreground must\n   not turn a checked switch thumb or a completed step into unreadable marks. */\nbody[data-jsd-workbench] :is([role='switch'], [role='checkbox']) {\n  --dsw-alias-label-primary-foreground: var(--dsw-alias-label-primary-inverted);\n}\nbody[data-jsd-workbench] span[data-state='done'][aria-hidden='true']:has(> svg) {\n  color: var(--dsw-alias-label-primary-inverted);\n}\n\n/* Native send/stop controls have fixed white glyphs upstream. Match only their\n   public composer/ARIA contract, never generated CSS-module class names. */\nbody[data-jsd-workbench] [data-composer-card] button:not([aria-expanded]):not(.jsd-expert-clear):is([aria-busy], :has(> svg > rect[width='10'][height='10'])),\nbody[data-jsd-workbench] .jsd-continue-action {\n  color: var(--jsd-on-action);\n  background: var(--jsd-action);\n  box-shadow: none;\n}\nbody[data-jsd-workbench] [data-composer-card] button:not([aria-expanded]):not(.jsd-expert-clear):is([aria-busy], :has(> svg > rect[width='10'][height='10'])):hover:not(:disabled),\nbody[data-jsd-workbench] .jsd-continue-action:hover:not(:disabled) {\n  background: var(--jsd-action-hover);\n}\nbody[data-jsd-workbench] [data-composer-card] button:not([aria-expanded]):not(.jsd-expert-clear):is([aria-busy], :has(> svg > rect[width='10'][height='10'])):active:not(:disabled),\nbody[data-jsd-workbench] .jsd-continue-action:active:not(:disabled) {\n  background: var(--jsd-action-active);\n}\n\nbody[data-jsd-workbench] [data-composer-card] {\n  --dsw-elevation-stroke-color: var(--dsw-alias-border-l2);\n  box-shadow: 0 4px 24px var(--jsd-composer-shadow), 0 0 0 1px var(--dsw-alias-border-l2);\n  transition: box-shadow 160ms ease;\n}\n\nbody[data-jsd-workbench] [data-composer-card]:focus-within {\n  box-shadow: 0 4px 24px var(--jsd-composer-shadow), 0 0 0 1px var(--jsd-focus), 0 0 0 4px color-mix(in srgb, var(--jsd-focus) 12%, transparent);\n}\n\n.jsd-brand-mark {\n  display: inline-flex;\n  flex: none;\n  color: var(--dsw-alias-state-business-primary);\n}\n\n.jsd-brand-mark img { display: block; }\n.jsd-welcome-description { display: none; }\n.jsd-business-tool .jsd-tool-header {\n  flex: 1;\n  min-width: 0;\n  overflow: hidden;\n  font-size: var(--dsh-content-font-size-secondary, 13px);\n  line-height: calc(24px + var(--dsh-content-font-delta, 0px));\n}\n.jsd-business-tool .jsd-tool-header-content { min-width: 0; overflow: hidden; }\n.jsd-tool-summary {\n  display: block;\n  flex: 1;\n  min-width: 0;\n  overflow: hidden;\n  white-space: nowrap;\n  text-overflow: ellipsis;\n}\n.jsd-tool-content {\n  padding: 8px 24px;\n  font: var(--dsh-content-font-size, 14px)/1.75 var(--dsw-font-family);\n  overflow-wrap: anywhere;\n}\n.jsd-tool-content p { margin: 0 0 8px; }\n.jsd-brand-name { font-weight: 600; letter-spacing: -.02em; }\n.jsd-page-title {\n  margin: 0 20px 0 0;\n  padding-inline-start: max(0px, calc(var(--dsh-frame-leading-clearance, 0px) - 20px));\n  font: 600 18px/30px var(--dsw-font-family);\n  color: var(--dsw-alias-label-primary);\n  white-space: nowrap;\n}\n\n.jsd-starters {\n  display: grid;\n  grid-template-columns: repeat(2, minmax(0, 1fr));\n  gap: 12px;\n  margin-block: 12px;\n  margin-inline: var(--dsh-composer-side-clearance, 16px);\n}\n.jsd-starters button {\n  display: grid;\n  align-content: start;\n  justify-items: start;\n  gap: 8px;\n  min-width: 0;\n  padding: 20px 18px;\n  border: 1px solid var(--dsw-alias-border-l2);\n  border-radius: 12px;\n  background: var(--dsw-alias-bg-layer-1);\n  color: var(--dsw-alias-label-primary);\n  font: inherit;\n  text-align: left;\n  cursor: pointer;\n  transition: border-color 160ms ease, box-shadow 160ms ease;\n}\n.jsd-starters button:hover {\n  border-color: var(--jsd-focus);\n  box-shadow: 0 3px 12px var(--jsd-composer-shadow);\n}\n.jsd-starters button:focus-visible {\n  outline: 2px solid var(--jsd-focus);\n  outline-offset: 3px;\n}\n.jsd-starters button:disabled { opacity: .5; cursor: default; }\n.jsd-starter-art { display: block; width: 36px; height: 36px; margin-bottom: 10px; }\n.jsd-starter-art svg { display: block; width: 100%; height: 100%; }\n.jsd-starters strong { font-size: 14px; line-height: 20px; font-weight: 500; }\n.jsd-starter-description { color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 20px; text-wrap: pretty; }\n\n.jsd-nav {\n  display: grid;\n  grid-template-columns: minmax(0, 1fr);\n  width: 100%;\n  padding: 10px 4px;\n  border-top: 1px solid var(--dsw-alias-border-l1);\n  box-sizing: border-box;\n}\n\n.jsd-nav a {\n  display: flex;\n  align-items: center;\n  gap: 8px;\n  min-height: 42px;\n  padding: 0 8px;\n  border-radius: var(--dsw-radius-sm);\n  color: var(--dsw-alias-label-secondary);\n  font-size: 14px;\n  line-height: 22px;\n  text-decoration: none;\n  transition: background-color 160ms ease, color 160ms ease;\n}\n\n.jsd-nav a:hover {\n  color: var(--dsw-alias-label-primary);\n  background: var(--dsw-alias-interactive-bg-hover);\n}\n\n.jsd-nav a:focus-visible,\n.jsd-resource a:focus-visible,\n.jsd-continue-action:focus-visible {\n  outline: 2px solid var(--jsd-focus);\n  outline-offset: 2px;\n}\n\n.jsd-nav[data-wide='false'] { grid-template-columns: 1fr; padding-inline: 0; }\n.jsd-nav[data-wide='false'] a { justify-content: center; padding: 0; }\n.jsd-nav svg { flex: none; width: 16px; height: 16px; }\n\n.jsd-resource {\n  padding: 24px;\n  font: var(--dsh-content-font-size, 14px)/1.8 var(--dsw-font-family);\n  overflow: auto;\n  height: 100%;\n  box-sizing: border-box;\n  color: var(--dsw-alias-label-primary);\n}\n.jsd-resource h2 { margin: 0 0 12px; font-size: 20px; font-weight: 600; }\n.jsd-resource pre { font: inherit; white-space: pre-wrap; overflow-wrap: anywhere; }\n.jsd-resource section { margin-block: 20px; }\n.jsd-resource a { color: var(--dsw-alias-link); }\n.jsd-resource small { color: var(--dsw-alias-label-secondary); }\n.jsd-original { height: 100%; min-height: 0; display: flex; flex-direction: column; overflow: hidden; container-type: inline-size; }\n.jsd-original-pdf { display: flex; flex: 1; min-height: 0; flex-direction: column; }\n.jsd-original-pdf[hidden] { display: none; }\n.jsd-pdf-panes { display: flex; flex: 1; min-width: 0; min-height: 0; }\n.jsd-pdf-panes > .jsd-original-pdf { min-width: 0; }\n.jsd-pdf-panes[data-comparing] > .jsd-original-pdf + .jsd-original-pdf {\n  border-inline-start: 1px solid var(--dsw-alias-border-l1);\n}\n.jsd-pdf-panes[data-comparing] > .jsd-original-pdf + .jsd-original-pdf [data-document-zoom-controls] {\n  display: none;\n}\n.jsd-pdf-pane-label {\n  padding: 4px 10px;\n  font-size: 12px;\n  color: var(--dsw-alias-label-secondary);\n}\n.jsd-translation-modes .jsd-pdf-mode-button { display: grid; place-items: center; width: 28px; height: 26px; padding: 0; }\n.jsd-compare-button > span { display: block; width: 14px; height: 11px; border: 1px solid currentColor; border-radius: 2px; }\n.jsd-compare-button > span::before { content: \"\"; display: block; width: 1px; height: 100%; margin: auto; background: currentColor; }\n.jsd-translation-modes { display: inline-flex; gap: 2px; padding: 2px; border: 1px solid var(--dsw-alias-border-l2); border-radius: 6px; }\n.jsd-translation-modes button, .jsd-translation-action { padding: 3px 7px; border-radius: 4px; }\n.jsd-translation-modes button, .jsd-translation-actions button { border: 0; background: transparent; color: inherit; font: inherit; cursor: pointer; }\n.jsd-translation-modes button:hover { background: var(--dsw-alias-interactive-bg-hover); }\n.jsd-translation-modes button[aria-pressed=\"true\"], .jsd-translation-action:hover:not(:disabled) {\n  background: var(--dsw-alias-interactive-bg-hover);\n}\n.jsd-translation-actions .jsd-translation-action:disabled { color: var(--dsw-alias-label-secondary); cursor: default; }\n.jsd-pdf-languages { position: relative; border-inline-start: 1px solid var(--dsw-alias-border-l1); }\n.jsd-pdf-languages summary {\n  display: grid;\n  place-items: center;\n  width: 25px;\n  height: 26px;\n  border-radius: 4px;\n  list-style: none;\n  cursor: pointer;\n}\n.jsd-pdf-languages summary::-webkit-details-marker { display: none; }\n.jsd-pdf-languages summary:hover, .jsd-pdf-languages[open] summary {\n  background: var(--dsw-alias-interactive-bg-hover);\n}\n.jsd-pdf-languages summary span {\n  width: 5px;\n  height: 5px;\n  margin-block-start: -3px;\n  border: solid currentColor;\n  border-width: 0 1px 1px 0;\n  transform: rotate(45deg);\n}\n.jsd-pdf-language-form {\n  position: absolute;\n  z-index: 2;\n  inset-block-start: calc(100% + 6px);\n  inset-inline-end: 0;\n  display: grid;\n  gap: 8px;\n  width: 168px;\n  padding: 10px;\n  border: 1px solid var(--dsw-alias-border-l2);\n  border-radius: 6px;\n  background: var(--dsw-alias-bg-layer-1);\n}\n.jsd-pdf-language-form label, .jsd-pdf-language-field { display: grid; grid-template-columns: 4em minmax(0,1fr); align-items: center; gap: 8px; }\n.jsd-pdf-language-field > div { position: relative; }\n.jsd-pdf-language-form .jsd-pdf-language-trigger {\n  width: 100%;\n  text-align: start;\n}\n.jsd-pdf-language-trigger::after { content: \"⌄\"; float: inline-end; }\n.jsd-pdf-language-menu {\n  position: absolute;\n  z-index: 3;\n  inset-inline-end: 0;\n  inset-block-start: calc(100% + 4px);\n  min-width: max(100%, 136px);\n  padding: 4px;\n  border: 1px solid var(--dsw-alias-border-l2);\n  border-radius: 6px;\n  background: var(--dsw-alias-bg-layer-1);\n}\n.jsd-pdf-language-items { max-height: min(210px, 36vh); overflow: auto; }\n.jsd-pdf-language-menu button { display: block; width: 100%; text-align: start; }\n.jsd-pdf-language-form .jsd-pdf-language-menu button:not(:hover):not([aria-pressed=\"true\"]) { background: transparent; }\n.jsd-pdf-language-form .jsd-pdf-more-languages { border-top: 1px solid var(--dsw-alias-border-l2); }\n.jsd-translation-actions .jsd-translation-action {\n  display: grid;\n  place-items: center;\n  min-width: 68px;\n  height: 26px;\n  padding: 0 6px;\n  white-space: nowrap;\n  background: var(--dsw-alias-interactive-bg-hover);\n}\n.jsd-pdf-language-form select, .jsd-pdf-page-range input {\n  min-width: 0;\n  padding: 4px;\n  border: 1px solid var(--dsw-alias-border-l2);\n  border-radius: 4px;\n  background: var(--dsw-alias-bg-layer-1);\n  color: inherit;\n  font: inherit;\n}\n.jsd-pdf-page-range { display: grid; grid-template-columns: minmax(0,1fr) auto minmax(0,1fr); align-items: center; gap: 6px; }\n.jsd-pdf-language-form button {\n  justify-self: end;\n  background: var(--dsw-alias-interactive-bg-hover);\n}\n.jsd-pdf-language-form button:disabled { opacity: .5; cursor: default; }\n.jsd-pdf-batch-progress {\n  display: flex;\n  align-items: center;\n  flex-wrap: wrap;\n  gap: 8px;\n  padding: 5px 16px;\n  border-bottom: 1px solid var(--dsw-alias-border-l1);\n  color: var(--dsw-alias-label-secondary);\n  font-size: 12px;\n  font-variant-numeric: tabular-nums;\n}\n.jsd-pdf-batch-progress button {\n  padding: 2px 4px;\n  border: 0;\n  background: transparent;\n  color: var(--dsw-alias-link);\n  font: inherit;\n  cursor: pointer;\n}\n.jsd-translation-feedback { padding: 4px 12px; font-size: 12px; color: var(--dsw-alias-label-secondary); }\n.jsd-pdf-translation-confirmation {\n  box-sizing: border-box;\n  width: min(360px, calc(100vw - 32px));\n  padding: 18px;\n  border: 1px solid var(--dsw-alias-border-l2);\n  border-radius: 8px;\n  background: var(--dsw-alias-bg-layer-1);\n  color: var(--dsw-alias-label-primary);\n  font-size: 13px;\n}\n.jsd-pdf-translation-confirmation::backdrop { background: rgb(0 0 0 / 25%); }\n.jsd-pdf-translation-confirmation h2 { margin: 0; font-size: 16px; }\n.jsd-pdf-translation-confirmation p { margin: 8px 0 16px; }\n.jsd-pdf-translation-confirmation > div { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; }\n.jsd-pdf-translation-confirmation button {\n  min-height: 30px;\n  padding: 4px 10px;\n  border: 1px solid var(--dsw-alias-border-l2);\n  border-radius: 4px;\n  background: transparent;\n  color: inherit;\n  font: inherit;\n  cursor: pointer;\n}\n.jsd-pdf-translation-confirmation button:last-child { background: var(--dsw-alias-interactive-bg-hover); }\n.jsd-original-toolbar {\n  display: grid;\n  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);\n  align-items: center;\n  gap: 8px;\n  padding: 12px 16px;\n  border-bottom: 1px solid var(--dsw-alias-border-l1);\n  background: var(--dsw-alias-bg-layer-1);\n  font-size: 13px;\n}\n.jsd-original-toolbar > .jsd-translation-modes { grid-column: 2; justify-self: center; }\n.jsd-translation-actions {\n  grid-column: 3;\n  display: flex;\n  align-items: center;\n  gap: 2px;\n  justify-self: end;\n}\n@container (max-width: 380px) {\n  .jsd-original-toolbar { grid-template-columns: minmax(0, 1fr) auto; }\n  .jsd-original-toolbar > .jsd-translation-modes { grid-column: 1 / -1; grid-row: 2; }\n  .jsd-translation-actions { grid-column: 2; grid-row: 1; }\n}\n.jsd-chat-translation {\n  display: inline-flex;\n  align-items: center;\n  flex-wrap: wrap;\n  gap: 4px 8px;\n  margin-block-start: 4px;\n  padding: 2px 6px;\n  border-radius: var(--dsw-radius-sm);\n  background: var(--dsw-alias-interactive-bg-hover);\n  font-size: 12px;\n}\n.jsd-translation-meter {\n  display: inline-flex;\n  align-items: center;\n  gap: 6px;\n  padding-inline: 6px;\n  font-size: 12px;\n  font-variant-numeric: tabular-nums;\n  white-space: nowrap;\n}\n.jsd-translation-meter progress {\n  width: 40px;\n  height: 4px;\n  accent-color: currentColor;\n}\n.jsd-chat-translation > button {\n  border: 0;\n  background: transparent;\n  color: inherit;\n  font: inherit;\n  cursor: pointer;\n}\n.jsd-original-toolbar .jsd-original-download {\n  display: inline-grid;\n  flex: none;\n  align-self: center;\n  place-items: center;\n  width: 24px;\n  height: 24px;\n  border-radius: var(--dsw-radius-sm);\n  color: var(--dsw-alias-label-secondary);\n  text-decoration: none;\n}\n.jsd-original-toolbar .jsd-original-download:hover {\n  background: var(--dsw-alias-interactive-bg-hover);\n  color: var(--dsw-alias-label-primary);\n}\n.jsd-original-download:focus-visible {\n  outline: 2px solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));\n  outline-offset: -2px;\n}\n/* Keep the native primary action's layout seat; the empty paused state uses\n   the input extension to place Continue in that same seat. */\nbody[data-jsd-workbench] [data-composer-card]:has(.jsd-continue-action) button[aria-busy]:disabled:not([aria-expanded]):not(.jsd-continue-action) {\n  visibility: hidden;\n}\n.jsd-continue-action {\n  position: absolute;\n  right: 8px;\n  bottom: 8px;\n  z-index: 1;\n  display: grid;\n  place-items: center;\n  width: 34px;\n  height: 34px;\n  padding: 0;\n  border: 0;\n  border-radius: 999px;\n  corner-shape: round;\n  background: var(--jsd-action);\n  color: var(--jsd-on-action);\n  cursor: pointer;\n}\n.jsd-continue-action > svg:not(.jsd-continue-spinner) { transform: scale(1.5); }\n.jsd-continue-action:hover:not(:disabled) { background: var(--jsd-action-hover); }\n.jsd-continue-action:disabled { opacity: .4; cursor: default; }\n.jsd-continue-action[aria-busy='true']:disabled { opacity: 1; cursor: progress; }\n.jsd-continue-spinner { animation: jsd-continue-spin 800ms linear infinite; }\n@keyframes jsd-continue-spin { to { transform: rotate(360deg); } }\n\n/* Group the empty welcome and input in the native composer's slots.\n   Keep the input mounted and keep active conversations under native geometry.\n   Public slot/data attributes are used instead of generated CSS-module names. */\n@media (min-width: 1024px) {\n  body[data-jsd-workbench] { margin: 0; padding: 0; box-sizing: border-box; background: var(--dsw-alias-bg-base); }\n  body[data-jsd-workbench] #root {\n    box-sizing: border-box;\n    height: 100dvh;\n    min-height: 0;\n    overflow: hidden;\n    border: 0;\n    border-radius: 0;\n    box-shadow: none;\n  }\n  body[data-jsd-workbench] #root > div { height: 100%; min-height: 0; }\n  body[data-jsd-workbench] [data-conversation-content] { background-color: var(--dsw-alias-bg-layer-1); }\n  body[data-jsd-workbench] [data-content-phase='hero'] { --dsh-composer-card-max-width: 700px; }\n  body[data-jsd-workbench] [data-content-phase='hero'] [data-conversation-scroll] { justify-content: flex-start; }\n  body[data-jsd-workbench] [data-content-phase='hero'] [data-composer-seat] { flex: 1; }\n  body[data-jsd-workbench] [data-content-phase='hero'] [data-chain-overlay-fallback='conversation.composer'] > div {\n    flex: 1;\n    min-height: 580px;\n    justify-content: center;\n    padding: 20px 0 32px;\n  }\n  body[data-jsd-workbench] [data-content-phase='hero'] [data-chain-overlay-fallback='conversation.composer'] > div > div:has([data-slot='conversation.hero.brand.mark']) {\n    height: auto;\n    flex: none;\n    margin: 0;\n  }\n  body[data-jsd-workbench] [data-content-phase='hero'] [data-chain-overlay-fallback='conversation.composer'] > div:has(.jsd-starters) > div:has([data-slot='conversation.hero.brand.mark']) { margin-bottom: 16px; }\n  body[data-jsd-workbench] div:has(> span > [data-slot='conversation.hero.brand.mark']) { flex-direction: column; gap: 24px; font-size: 24px; line-height: 34px; font-weight: 600; }\n  body[data-jsd-workbench] .jsd-hero-mark { padding: 12px; border-radius: 24px; background: var(--dsw-alias-bg-layer-1); box-shadow: 0 8px 32px var(--jsd-composer-shadow); }\n  body[data-jsd-workbench] .jsd-hero-mark img { width: 48px; height: 48px; }\n  body[data-jsd-workbench] .jsd-starters { flex: none; margin-block: 0 16px; padding-bottom: 0; gap: 12px; }\n  .jsd-starters .jsd-welcome-description { display: block; grid-column: 1 / -1; margin: -4px 0 20px; color: var(--dsw-alias-label-secondary); font-size: 14px; line-height: 24px; text-align: center; }\n  body[data-jsd-workbench] .jsd-starters button { gap: 8px; min-height: 126px; padding: 18px; border-color: var(--dsw-alias-border-l1); border-radius: 14px; box-shadow: 0 3px 14px var(--jsd-composer-shadow); }\n  body[data-jsd-workbench] .jsd-starters button:hover:not(:disabled) { border-color: var(--dsw-alias-border-l4); background: var(--dsw-alias-bg-layer-1); box-shadow: 0 6px 24px var(--jsd-composer-shadow); }\n  .jsd-starters .jsd-starter-art { width: 30px; height: 30px; margin-bottom: 4px; }\n  body[data-jsd-workbench] [data-composer-card] { border-radius: 16px; }\n  body[data-jsd-workbench] [data-slot='sidebar.brand.mark'] .jsd-brand-mark { margin-inline-end: 8px; }\n  body[data-jsd-workbench] .jsd-brand-name { font-size: 14px; }\n  body[data-jsd-workbench] .jsd-page-title { font-size: 14px; font-weight: 500; color: var(--dsw-alias-label-secondary); }\n}\n\n@media (max-width: 767px) {\n  .jsd-starters { grid-template-columns: minmax(0, 1fr); gap: 8px; margin-block: 6px; }\n  .jsd-starters button { grid-template-columns: 32px minmax(0, 1fr); align-items: center; gap: 1px 12px; padding: 12px 14px; }\n  .jsd-starter-art { grid-row: span 2; width: 30px; height: 30px; margin: 0; }\n  .jsd-page-title { font-size: 16px; margin-right: 8px; }\n  .jsd-resource { padding: 16px; }\n  .jsd-nav a { min-height: 44px; }\n}\n\n@media (prefers-reduced-motion: reduce) {\n  body[data-jsd-workbench] [data-composer-card], .jsd-nav a, .jsd-starters button { transition: none; }\n  .jsd-continue-spinner { animation: none; }\n}\n\n/* Citation chrome stays inline; the native message owns all layout and media. */\n.jsd-cited-answer { display: contents; }\nbody[data-jsd-workbench] .jsd-cited-answer code[data-dsh-markdown-file-mention] {\n  display: inline;\n  font: inherit;\n  font-size: inherit !important;\n  background: none;\n  border: 0;\n  padding: 0;\n}\nbody[data-jsd-workbench] :is(\n  a[data-dsh-web-source],\n  a.jsd-source-link,\n  button[data-ref-chip=\"file\"]\n) {\n  display: inline-block;\n  box-sizing: border-box;\n  max-width: min(100%, 28em);\n  overflow: hidden;\n  text-overflow: ellipsis;\n  color: var(--dsw-alias-label-secondary, inherit);\n  background: var(--dsw-alias-interactive-bg-hover, rgba(128,128,128,.12));\n  border: 0;\n  border-radius: 5px;\n  cursor: pointer;\n  font-family: inherit;\n  font-size: .78em;\n  font-weight: 400;\n  line-height: 1.65;\n  font-variant-numeric: tabular-nums;\n  white-space: nowrap;\n  vertical-align: middle;\n  text-decoration: none;\n  padding: 1px 7px;\n  margin-inline: 2px;\n\n  & > svg { display: none; }\n  &:hover { color: var(--dsw-alias-label-primary, inherit); text-decoration: none; }\n  &:focus-visible {\n    text-decoration: none;\n    outline: 2px solid var(--dsw-alias-label-secondary, currentColor);\n    outline-offset: 2px;\n  }\n}\nbody[data-jsd-workbench] [data-web=\"fetch\"] > a[data-dsh-web-source] {\n  align-self: flex-start;\n}\nbody[data-jsd-workbench] .jsd-briefing-period,\nbody[data-jsd-workbench] .jsd-briefing-entry-error {\n  font-size: 12px;\n  line-height: 1.7;\n  white-space: normal;\n  overflow-wrap: anywhere;\n}\n\n/* The experiment and spectrum pickers share the native modal and workbench tokens. */\n.jsd-business-picker-tabs {\n  display: flex; flex: none; gap: 4px; margin: 0 24px 14px; padding: 3px;\n  align-self: flex-start; max-width: calc(100% - 48px); overflow-x: auto;\n  border-radius: 8px; background: var(--dsw-alias-bg-layer-2);\n}\n.jsd-business-picker-tabs button {\n  flex: none; min-width: 66px; min-height: 32px; padding: 4px 12px; border: 1px solid transparent;\n  border-radius: 6px; color: var(--dsw-alias-label-secondary); background: transparent;\n  font: inherit; font-size: 13px; white-space: nowrap; cursor: pointer;\n}\n.jsd-business-picker-tabs button[aria-selected=\"true\"] {\n  border-color: var(--dsw-alias-border-l2);\n  color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-layer-1); font-weight: 500;\n}\n.jsd-business-picker-tabs button:hover:not([aria-selected=\"true\"]):not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); }\n.jsd-business-picker-tabs button:focus-visible { outline: 2px solid var(--jsd-focus); outline-offset: -2px; }\n.jsd-business-picker-panel:not([hidden]) { display: flex; flex-direction: column; min-height: 0; overflow: hidden; }\n.jsd-spectrum-dialog {\n  width: min(816px, 100%); max-height: 100%; gap: 0; padding: 0;\n  background: var(--dsw-alias-bg-layer-1);\n}\n.jsd-spectrum-picker { min-height: 0; overflow: hidden; }\n.jsd-spectrum-picker > :first-child { flex: none; padding: 18px 20px 14px 24px; }\n.jsd-spectrum-picker > :first-child h2 { font-size: 20px; font-weight: 600; line-height: 28px; }\n.jsd-spectrum-picker > :first-child button { width: 32px; height: 32px; }\n.jsd-spectrum-picker > div + div { min-height: 0; margin: 0; padding: 0; }\n.jsd-spectrum-workspace { min-height: 0; overflow: auto; overscroll-behavior: contain; }\n.jsd-spectrum-filters {\n  display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 10rem) auto;\n  gap: 8px; padding: 0 24px 14px;\n}\n.jsd-spectrum-workspace :is(.jsd-spectrum-filters, .jsd-spectrum-filter-fields) :is(input, select) {\n  box-sizing: border-box; width: 100%; min-width: 0; min-height: 40px; padding: 7px 11px;\n  border: 1px solid var(--dsw-alias-border-l2); border-radius: 8px; font: inherit; font-size: 14px; color: inherit;\n  background: var(--dsw-alias-bg-layer-1);\n}\n.jsd-spectrum-workspace input::placeholder { color: var(--dsw-alias-label-secondary); opacity: 1; }\n.jsd-spectrum-filter-actions { display: flex; gap: 6px; }\n.jsd-spectrum-filter-actions button { min-width: 40px; min-height: 40px; padding: 0 8px; border-color: var(--dsw-alias-border-l2); white-space: nowrap; }\n.jsd-spectrum-filter-toggle { justify-content: flex-start; min-width: 88px; }\n.jsd-spectrum-filter-toggle[aria-expanded=\"true\"] { background: var(--dsw-alias-interactive-bg-hover); }\n.jsd-spectrum-filter-count { min-width: 1ch; color: var(--dsw-alias-label-secondary); font-variant-numeric: tabular-nums; }\n.jsd-spectrum-filter-fields:not([hidden]) {\n  display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px 12px; padding: 0 24px 14px;\n}\n.jsd-spectrum-filter-fields label { display: grid; min-width: 0; gap: 4px; color: var(--dsw-alias-label-secondary); font-size: 12px; }\n.jsd-spectrum-filter-fields label :is(input, select) { color: var(--dsw-alias-label-primary); }\n.jsd-spectrum-filter-group { grid-column: 1 / -1; min-width: 0; padding: 0; margin: 0; border: 0; }\n.jsd-spectrum-filter-group legend { padding: 0; margin-bottom: 5px; font-size: 12px; color: var(--dsw-alias-label-primary); }\n.jsd-spectrum-filter-group > div { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }\n.jsd-spectrum-search { position: relative; min-width: 0; }\n.jsd-spectrum-search > svg {\n  position: absolute; inset-inline-start: 12px; top: 12px; color: var(--dsw-alias-label-secondary);\n  pointer-events: none;\n}\n.jsd-spectrum-filters .jsd-spectrum-search > svg + input { padding-inline-start: 36px; }\n.jsd-spectrum-picker :is(input, select):focus-visible { outline: 2px solid var(--jsd-focus); outline-offset: -2px; }\n.jsd-spectrum-results {\n  display: flex; flex-direction: column; min-width: 0; min-height: 0;\n  height: clamp(238px, 42dvh, 342px); border-top: 1px solid var(--dsw-alias-border-l2);\n}\n.jsd-spectrum-results[data-compact=\"true\"] { height: 194px; }\n.jsd-spectrum-pane-header {\n  display: flex; flex: none; align-items: center; justify-content: space-between; gap: 12px;\n  min-height: 43px; padding: 0 20px; color: var(--dsw-alias-label-secondary);\n  font-size: 12px; font-variant-numeric: tabular-nums;\n}\n.jsd-spectrum-pane-header h3 { margin: 0; color: var(--dsw-alias-label-primary); font-size: 13px; font-weight: 600; }\n.jsd-spectrum-results > .jsd-spectrum-pane-header { justify-content: flex-start; gap: 10px; padding-inline-start: 22px; }\n.jsd-spectrum-results-total { margin-inline-start: auto; white-space: nowrap; }\n.jsd-spectrum-chart-list {\n  flex: 1; min-height: 0; overflow: auto; overscroll-behavior: contain; scrollbar-gutter: stable; padding: 0 7px 8px 12px;\n}\n.jsd-spectrum-chart {\n  box-sizing: border-box; display: flex; align-items: flex-start; gap: 10px; min-height: 48px; margin: 1px 0;\n  padding: 9px 10px; border-radius: 7px; cursor: pointer;\n}\n.jsd-spectrum-chart:hover, .jsd-spectrum-chart[data-selected=\"true\"] { background: var(--dsw-alias-interactive-bg-hover); }\n.jsd-spectrum-chart[data-selected=\"true\"]:hover { background: var(--dsw-alias-interactive-bg-active); }\n.jsd-spectrum-chart:has(input:disabled) { cursor: default; }\n.jsd-spectrum-chart > input, .jsd-spectrum-page-checkbox { flex: none; width: 15px; height: 15px; }\n.jsd-spectrum-chart > input { margin: 3px 0 0; }\n.jsd-spectrum-page-checkbox { margin: 0; cursor: pointer; }\n.jsd-spectrum-page-checkbox:disabled { cursor: default; }\n.jsd-spectrum-picker input[type=\"checkbox\"] { accent-color: var(--dsw-alias-button-primary-fill); }\n.jsd-spectrum-chart > span { min-width: 0; }\n.jsd-spectrum-chart strong, .jsd-spectrum-chart small { display: block; overflow-wrap: anywhere; }\n.jsd-spectrum-chart strong { font-size: 14px; line-height: 20px; font-weight: 500; }\n.jsd-spectrum-chart small, .jsd-spectrum-hint, .jsd-spectrum-empty { color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 1.6; }\n.jsd-spectrum-chart small { margin-top: 2px; }\n.jsd-spectrum-empty { margin: 0; padding: 12px 8px; }\n.jsd-spectrum-pagination button {\n  flex: none; min-width: 30px; min-height: 30px; padding: 3px; color: var(--dsw-alias-label-secondary);\n}\n.jsd-spectrum-pagination {\n  display: flex; flex: none; align-items: center; justify-content: flex-end; gap: 7px;\n  padding: 2px 16px 5px; color: var(--dsw-alias-label-secondary); font-size: 12px; font-variant-numeric: tabular-nums;\n}\n.jsd-spectrum-footer {\n  box-sizing: border-box; display: flex; flex: none; align-items: center; justify-content: space-between; gap: 10px 16px;\n  min-height: 63px; padding: 10px 24px; border-top: 1px solid var(--dsw-alias-border-l2);\n  background: var(--dsw-alias-bg-layer-1);\n}\n.jsd-spectrum-footer-summary { min-width: 0; display: grid; gap: 2px; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 1.5; }\n.jsd-spectrum-actions { display: flex; flex: none; align-items: center; gap: 6px; }\n.jsd-spectrum-actions button { min-height: 38px; padding: 6px 14px; white-space: nowrap; }\n.jsd-spectrum-actions .jsd-expert-primary { min-width: 92px; }\n.jsd-spectrum-notice {\n  display: flex; align-items: center; gap: 8px; margin: 0 24px 12px; padding: 8px 10px;\n  border-radius: 7px; background: var(--dsw-alias-bg-layer-2); font-size: 13px; line-height: 1.5;\n}\n.jsd-spectrum-notice > span { min-width: 0; overflow-wrap: anywhere; }\n.jsd-spectrum-notice button { flex: none; }\n.jsd-spectrum-entry-error { font-size: 13px; line-height: 1.7; color: var(--dsw-alias-label-primary); }\n.jsd-spectrum-original { display: block; width: 100%; height: auto; object-fit: contain; }\n.jsd-spectrum-facts { display: grid; grid-template-columns: auto minmax(0,1fr); gap: 8px 16px; font-size: 13px; line-height: 1.7; margin-block: 20px; }\n.jsd-spectrum-facts dt { color: var(--dsw-alias-label-secondary); }\n.jsd-spectrum-facts dd { margin: 0; overflow-wrap: anywhere; }\n.jsd-spectrum-source-page { margin: 24px 0; }\n.jsd-spectrum-source-page figcaption { display: flex; align-items: center; justify-content: space-between; gap: 12px; font-size: 13px; margin-bottom: 10px; }\n.jsd-spectrum-source-page img { display: block; width: 100%; height: auto; border: 1px solid var(--dsw-alias-border-l2); border-radius: 6px; background: white; }\n.jsd-spectrum-picker button:disabled { opacity: .45; cursor: default; }\n@media (max-width: 640px) {\n  .jsd-business-picker-tabs { margin: 0 16px 12px; max-width: calc(100% - 32px); }\n  .jsd-business-picker-tabs button { min-width: 52px; padding-inline: 8px; }\n  .jsd-spectrum-picker > :first-child { padding: 14px 12px 12px 16px; }\n  .jsd-spectrum-picker > :first-child h2 { font-size: 18px; }\n  .jsd-spectrum-filters { grid-template-columns: minmax(0, 1fr) auto; padding: 0 16px 12px; }\n  .jsd-spectrum-search { grid-column: 1 / -1; }\n  .jsd-spectrum-filter-fields:not([hidden]) { grid-template-columns: repeat(2, minmax(0, 1fr)); padding: 0 16px 12px; }\n  .jsd-spectrum-results { height: clamp(169px, 37dvh, 285px); }\n  .jsd-spectrum-results[data-compact=\"true\"] { height: 155px; }\n  .jsd-spectrum-pane-header { min-height: 39px; padding: 0 16px; }\n  .jsd-spectrum-footer { min-height: 60px; flex-wrap: wrap; padding: 8px 16px; }\n  .jsd-spectrum-actions { margin-inline-start: auto; }\n  .jsd-spectrum-notice { margin-inline: 16px; }\n}\n\n.jsd-starter-owner { color: var(--dsw-alias-label-tertiary); font-size: 12px; line-height: 18px; }\n.jsd-starter-note { grid-column: 1 / -1; margin: 0; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 20px; text-align: center; }\n.jsd-starters[data-task-starts] button { grid-template-columns: minmax(0, 1fr); }\n.jsd-expert-summary { cursor: pointer; color: var(--dsw-alias-label-secondary); font-size: 12px; }\n\n\n/* Business lists and expert selection share a compact, flat working surface. */\n.jsd-expert-grid { display: flex; flex-direction: column; gap: 0; border-top: 1px solid var(--dsw-alias-border-l1); }\n.jsd-expert-card {\n  display: grid;\n  grid-template-columns: minmax(200px, 240px) minmax(0, 1fr) auto;\n  column-gap: 20px;\n  row-gap: 6px;\n  padding: 16px 0;\n  border: 0;\n  border-bottom: 1px solid var(--dsw-alias-border-l1);\n  border-radius: 0;\n  box-shadow: none;\n}\n.jsd-expert-card-top { grid-column: 1; grid-row: 1 / 3; align-self: start; }\n.jsd-expert-card > p { grid-column: 2; margin: 0; min-height: 0; overflow-wrap: anywhere; }\n.jsd-expert-card .jsd-expert-tags { grid-column: 2; }\n.jsd-expert-card .jsd-expert-tags > span { padding: 0; background: transparent; font-size: 12px; }\n.jsd-expert-card .jsd-expert-tags > span + span::before { content: '·'; margin-right: 5px; }\n.jsd-expert-card-bottom { grid-column: 3; grid-row: 1 / 3; margin: 0; padding: 0; border: 0; align-self: center; }\n.jsd-expert-card .jsd-expert-avatar { width: 32px; height: 32px; border-radius: 0; background: transparent; }\n.jsd-expert-page-header input { max-width: 100%; }\n.jsd-expert-error { border: 0; border-left: 2px solid var(--dsw-alias-border-l2); background: transparent; overflow-wrap: anywhere; }\nbody[data-jsd-workbench] .jsd-starters button {\n  min-height: 68px;\n  padding: 12px;\n  border-radius: 6px;\n  border-color: var(--dsw-alias-border-l1);\n  box-shadow: none;\n}\nbody[data-jsd-workbench] .jsd-starters button:hover:not(:disabled) { box-shadow: none; }\nbody[data-jsd-workbench] .jsd-hero-mark { padding: 0; border-radius: 0; box-shadow: none; }\n@container (max-width: 720px) {\n  .jsd-expert-card { grid-template-columns: minmax(0, 1fr) auto; column-gap: 12px; }\n  .jsd-expert-card-top { grid-column: 1 / -1; grid-row: 1; }\n  .jsd-expert-card > p, .jsd-expert-card .jsd-expert-tags { grid-column: 1; }\n  .jsd-expert-card-bottom { grid-column: 2; grid-row: 2 / 4; }\n}\n@media (max-width: 767px) {\n  body[data-jsd-workbench] .jsd-starters button { min-height: 60px; }\n  .jsd-expert-card-bottom > .jsd-expert-button { min-height: 44px; }\n}\n\n/* Keep all expert and general starter cards structurally consistent. */\nbody[data-jsd-workbench] .jsd-starters[data-task-starts] button { align-content: start; gap: 6px; min-height: 100px; }\nbody[data-jsd-workbench] .jsd-starters[data-task-starts] button strong { font-size: 14px; line-height: 20px; }\nbody[data-jsd-workbench] .jsd-starters[data-task-starts] .jsd-starter-description { line-height: 20px; }\n.jsd-translation-reader-frame {\n  display: block;\n  width: 100%;\n  height: 100%;\n  flex: 1 1 auto;\n  min-height: 0;\n  border: 0;\n}\n\n.jsd-presentation-preview {\n  container-type: inline-size;\n  display: flex;\n  flex: 1 1 0;\n  flex-direction: column;\n  min-height: 0;\n  min-width: 0;\n}\n\n.jsd-presentation-toolbar {\n  display: grid;\n  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);\n  align-items: center;\n  min-height: 38px;\n  gap: 4px 8px;\n  padding: 3px 8px;\n  border-bottom: 1px solid var(--dsw-alias-border-l1);\n  font: 13px/22px var(--dsw-font-family);\n}\n\n.jsd-presentation-toolbar > .jsd-translation-modes {\n  grid-column: 2;\n  justify-self: center;\n}\n\n.jsd-presentation-download {\n  grid-column: 3;\n  justify-self: end;\n  display: inline-flex;\n  align-items: center;\n  gap: 4px;\n  padding-inline: 4px;\n  color: inherit;\n  white-space: nowrap;\n}\n\n@container (max-width: 280px) {\n  .jsd-presentation-download {\n    grid-column: 1 / -1;\n  }\n}\n\n.jsd-presentation-panes {\n  display: grid;\n  flex: 1 1 0;\n  min-height: 0;\n  grid-template-columns: minmax(0, 1fr);\n}\n\n.jsd-presentation-panes[data-view=\"comparison\"] {\n  grid-template-columns: repeat(2, minmax(0, 1fr));\n}\n\n.jsd-presentation-pane {\n  min-height: 0;\n  min-width: 0;\n  overflow: hidden;\n}\n\n.jsd-presentation-panes[data-view=\"comparison\"] > .jsd-presentation-pane + .jsd-presentation-pane {\n  border-inline-start: 1px solid var(--dsw-alias-border-l1);\n}\n\n.jsd-presentation-status {\n  display: grid;\n  justify-items: center;\n  padding: 16px;\n}\n\n.jsd-translation-dock-marker { display: none; }\n.jsd-translation-transcript {\n  flex: 0 0 auto;\n  align-self: center;\n  width: var(--dsh-chat-content-width, calc(100% - 32px));\n  max-width: calc(100% - 24px);\n  padding-block: 12px;\n  min-width: 0;\n}\n\n.jsd-chat-translation-results {\n  display: flex;\n  flex-direction: column;\n  align-items: flex-start;\n  gap: 4px;\n  padding: 8px 0;\n}\n\n.jsd-chat-translation-results .jsd-chat-translation {\n  margin: 0;\n  overflow-wrap: anywhere;\n}\n\n.jsd-chat-translation-results a {\n  color: inherit;\n}\n\n[data-content-phase='hero'] [data-conversation-scroll]:has(> .jsd-translation-transcript) {\n  justify-content: flex-start;\n}\n\nbody[data-jsd-workbench] [data-content-phase='hero'] [data-conversation-scroll]:has(> .jsd-translation-transcript) [data-composer-seat] {\n  flex: 0 0 auto;\n  margin-top: auto;\n}\n\nbody[data-jsd-workbench] [data-content-phase='hero'] [data-conversation-scroll]:has(> .jsd-translation-transcript) [data-chain-overlay-fallback='conversation.composer'] > div {\n  min-height: 0;\n  padding-block: 8px 12px;\n}\n\n[data-content-phase='hero'] [data-conversation-scroll]:has(> .jsd-translation-transcript)\n  [data-chain-overlay-fallback='conversation.composer'] > div > div:has([data-slot='conversation.hero.brand.mark']),\n[data-content-phase='hero'] [data-conversation-scroll]:has(> .jsd-translation-transcript)\n  [data-chain-overlay-fallback='conversation.composer'] > div > div:has([data-slot='conversation.hero.brand.mark']) + div,\n[data-conversation-scroll]:has(> .jsd-translation-transcript) .jsd-starters {\n  display: none;\n}\n.jsd-translation-links {\n  margin: 0;\n  padding-inline-start: 1.25em;\n  overflow-wrap: anywhere;\n}\n.jsd-collab-summary {\n  --collab-inset: 16px;\n  --collab-line: var(--dsw-alias-border-l1);\n  container-type: inline-size;\n  min-width: 0;\n  margin-block: 16px 8px;\n  color: var(--dsw-alias-label-primary);\n  font: 400 13px/1.6 var(--dsw-font-family);\n  letter-spacing: 0;\n  overflow-wrap: anywhere;\n}\n.jsd-collab-group {\n  background: var(--dsw-alias-bg-layer-1);\n  border: 1px solid var(--collab-line);\n  border-radius: 8px;\n  overflow: clip;\n}\n.jsd-collab-group + .jsd-collab-group { margin-top: 8px; }\n.jsd-collab-line, .jsd-collab-identity, .jsd-collab-steps, .jsd-collab-step,\n.jsd-collab-count, .jsd-collab-chevron, .jsd-collab-gap strong {\n  display: flex;\n  align-items: center;\n}\n.jsd-collab-line {\n  flex-wrap: wrap;\n  justify-content: space-between;\n  gap: 8px 16px;\n  padding: 12px var(--collab-inset);\n  background: var(--dsw-alias-bg-base);\n}\n.jsd-collab-identity { gap: 10px; min-width: 0; }\n.jsd-collab-identity .jsd-expert-avatar {\n  width: 28px;\n  height: 28px;\n  border-radius: 7px;\n  background: var(--dsw-alias-state-success-tertiary);\n  color: var(--dsw-alias-state-success-primary);\n}\n.jsd-collab-identity .jsd-expert-avatar svg { width: 18px; height: 18px; }\n.jsd-collab-identity strong { font-size: 15px; font-weight: 600; }\n.jsd-collab-result { color: var(--dsw-alias-label-secondary); font-variant-numeric: tabular-nums; }\n.jsd-collab-process { padding: 9px var(--collab-inset); color: var(--dsw-alias-label-secondary); font-size: 12px; }\n.jsd-collab-line { cursor: pointer; list-style: none; }\n.jsd-collab-line::-webkit-details-marker { display: none; }\n.jsd-collab-line:hover { background: var(--dsw-alias-interactive-bg-hover); }\n.jsd-collab-line:focus-visible { outline: 2px solid var(--dsw-alias-state-success-primary); outline-offset: -3px; }\n.jsd-collab-sources, .jsd-collab-gap { border-top: 1px solid var(--collab-line); }\n.jsd-collab-sources { padding-block-start: 8px; }\n.jsd-collab-chevron { flex: none; margin-inline-start: auto; transition: transform .18s ease; }\n.jsd-collab-group[open] .jsd-collab-chevron { transform: rotate(180deg); }\n.jsd-collab-excerpt {\n  margin: 2px var(--collab-inset) 14px;\n  padding-inline-start: 12px;\n  border-inline-start: 2px solid var(--dsw-alias-border-l2);\n  color: var(--dsw-alias-label-secondary);\n}\n.jsd-collab-excerpt strong { display: block; color: var(--dsw-alias-label-primary); font-weight: 600; }\n.jsd-collab-excerpt p, .jsd-collab-gap p { white-space: pre-wrap; margin: 0; line-height: 1.8; }\n.jsd-collab-excerpt dl {\n  display: grid;\n  grid-template-columns: fit-content(25%) minmax(0, 1fr);\n  gap: 6px 16px;\n  margin: 0;\n  line-height: 1.75;\n}\n.jsd-collab-excerpt dt { color: var(--dsw-alias-label-tertiary); }\n.jsd-collab-excerpt dd { margin: 0; color: var(--dsw-alias-label-primary); white-space: pre-wrap; }\n.jsd-collab-excerpt > * + :is(dl, p) { margin-block-start: 8px; }\n.jsd-collab-excerpt a {\n  display: inline-flex;\n  align-items: center;\n  gap: 5px;\n  margin-top: 6px;\n  min-height: 24px;\n  color: var(--dsw-alias-label-primary);\n  font-weight: 500;\n  text-decoration: none;\n}\n.jsd-collab-excerpt a:hover { text-decoration: underline; text-underline-offset: 3px; }\n.jsd-collab-gap { padding: 12px var(--collab-inset) 14px; }\n.jsd-collab-gap strong { gap: 6px; margin-bottom: 5px; font-weight: 600; }\n.jsd-collab-gap ol { margin: 0; padding-inline-start: 21px; }\n.jsd-collab-gap li { padding-inline-start: 3px; line-height: 1.8; }\n.jsd-collab-gap li::marker { color: var(--dsw-alias-label-tertiary); font-variant-numeric: tabular-nums; }\n.jsd-collab-gap li + li { margin-top: 4px; }\n@container (max-width: 420px) {\n  .jsd-collab-group { --collab-inset: 12px; }\n  .jsd-collab-line { column-gap: 8px; padding-block: 10px; }\n  .jsd-collab-identity { width: 100%; gap: 8px; }\n  .jsd-collab-steps { gap: 4px 6px; }\n  .jsd-collab-step + .jsd-collab-step::before { width: 12px; margin-inline-end: 1px; }\n  .jsd-collab-sources summary { gap: 8px; }\n  .jsd-collab-title { padding-inline-start: 8px; line-height: 1.55; }\n  .jsd-collab-count { gap: 5px; }\n  .jsd-collab-excerpt { border-inline-start: 0; padding-inline-start: 0; }\n  .jsd-collab-excerpt dl { grid-template-columns: minmax(0, 1fr); row-gap: 2px; }\n  .jsd-collab-excerpt dd + dt { margin-top: 6px; }\n}\n@container (max-width: 280px) {\n  .jsd-collab-excerpt dl { line-height: 1.6; }\n  .jsd-collab-excerpt dd + dt { margin-top: 4px; }\n}\n@media (prefers-reduced-motion: reduce) {\n  .jsd-collab-chevron, .jsd-collab-sources summary { transition: none; }\n}\n\n.translation-multi {\n  display: grid;\n  gap: 12px;\n  min-width: 0;\n  color: inherit;\n  font-size: 13px;\n  line-height: 1.45;\n}\n.translation-multi-toolbar, .translation-multi-file, .translation-multi-languages,\n.translation-multi-fields, .translation-multi-footer {\n  display: flex;\n  align-items: center;\n  flex-wrap: wrap;\n  gap: 8px 12px;\n}\n.translation-multi-toolbar { justify-content: space-between; }\n.translation-multi-footer { justify-content: flex-end; }\n.translation-multi-list {\n  list-style: none;\n  margin: 0;\n  padding: 0;\n  max-height: min(42vh, 350px);\n  overflow: auto;\n  border-block: 1px solid color-mix(in srgb, currentColor 14%, transparent);\n}\n.translation-multi-row { padding: 9px 2px; overflow-wrap: anywhere; }\n.translation-multi-row + .translation-multi-row {\n  border-top: 1px solid color-mix(in srgb, currentColor 12%, transparent);\n}\n.translation-multi-name { flex: 1 1 150px; }\n.translation-multi-status { color: color-mix(in srgb, currentColor 76%, transparent); }\n.translation-multi-error, .translation-multi-status[data-error='true'] { color: #b64c40; }\n.translation-multi-field { display: grid; gap: 3px; }\n.translation-multi input[type='number'] { width: 78px; }\n.translation-multi select, .translation-multi input[type='number'] {\n  max-width: 12rem;\n  min-height: 30px;\n  border: 1px solid color-mix(in srgb, currentColor 25%, transparent);\n  border-radius: 5px;\n  background: Canvas;\n  color: CanvasText;\n  font: inherit;\n  padding: 2px 6px;\n}\n.translation-multi-options { margin: 5px 0 0 25px; }\n.translation-multi-options > summary { cursor: pointer; width: fit-content; }\n.translation-multi-fields { align-items: end; margin-top: 5px; }\n.translation-multi-select { width: 9rem; }\n.translation-multi a, .translation-multi-link {\n  color: var(--app-primary, var(--dsw-alias-link, #262626));\n  background: transparent;\n  border: 0;\n  cursor: pointer;\n  padding: 0;\n  font: inherit;\n}\n.translation-multi-primary {\n  min-height: 32px;\n  padding: 2px 12px;\n  border: 0;\n  border-radius: 6px;\n  background: var(--app-action, var(--dsw-alias-button-primary-fill, #171717));\n  color: var(--app-on-action, var(--dsw-alias-label-primary-foreground, #fff));\n  cursor: pointer;\n  font: inherit;\n}\n.translation-multi-primary:not(:disabled):hover {\n  background: var(--app-action-hover, var(--dsw-alias-button-primary-hover, #303030));\n}\n.translation-multi-primary:disabled { opacity: .5; cursor: default; }\n"};
  const sourceLinks = (()=>{/** Presentation only: retain immutable destinations and use the native Markdown renderer. */
const paperField = /^([ \t]{0,3}(?:>[ \t]*)?(?:[-*][ \t]+)?)(?:\\\*\\\*|\*\*)(题名|标题|作者|期刊|年份|DOI|限制)([：:])(?:\\\*\\\*|\*\*)[ \t]*(\S.*)$/i;

function normalizeAnswerMarkdownLine(line) {
  const heading = line.replace(/^([ \t]{0,3}#{1,6}[ \t]+\d+)\\\.(?=[ \t])/, '$1.');
  const bibliography = heading.replace(paperField, (_, prefix, field, punctuation, value) => {
    const body = value.replace(/\\$/, '  ').replace(/^&#(?:x([0-9a-f]{4})|(\d{4,5}));(?=[^\s])/i, (entity, hex, decimal) => {
      const point = hex ? parseInt(hex, 16) : Number(decimal);
      return point >= 0x3400 && point <= 0x9fff ? String.fromCodePoint(point) : entity;
    });
    return prefix + '**' + field + punctuation + '** ' + body;
  });
  if (/^[ \t]*>/.test(bibliography)) return bibliography;
  return bibliography.replace(/\x60+[^`\n]*\x60+|\[[^\]\n]*\]\([^\n]*?\)|(?<=[\p{L}\p{N}])\*\*"([^"*\n]+)"\*\*/gu,
    (match, quoted) => quoted === undefined ? match : '"**' + quoted + '**"');
}

function normalizeAnswerMarkdown(text) {
  let fence;
  return text.split('\n').map(line => {
    const marker = /^[ \t]{0,3}(?:>[ \t]*)?(\x60{3,}|~{3,})(.*)$/.exec(line);
    if (marker) {
      if (!fence) fence = marker[1];
      else if (marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) fence = undefined;
      return line;
    }
    return fence ? line : normalizeAnswerMarkdownLine(line);
  }).join('\n');
}

function shortSourceTitle(value = '') {
  return String(value).replace(/\.pdf$/i,'').replace(/^(?:PMC\d+|W\d+)[_\s-]+/i,'')
    .replace(/_?sub_?(\d+)_?sub_?/gi,'$1').replace(/[_\s]+/g,' ').trim().slice(0,64) || '论文';
}
function legacyCitationId(value, origin) {
  try {
    const url=new URL(value,origin), current=new URL(origin);
    const localPreview=url.hostname===current.hostname && url.protocol===current.protocol
      && ['localhost','127.0.0.1','[::1]'].includes(url.hostname);
    if (url.origin!==current.origin && !localPreview) return null;
    if (url.pathname!=='/agent/' || url.hash || [...url.searchParams].length!==1) return null;
    const id=url.searchParams.get('e');
    return /^(?:e)?[a-f0-9]{24}$/.test(id || '') ? 'e'+id.slice(-24) : null;
  } catch { return null; }
}
function originalAddress(value, origin) {
  try {
    const url=new URL(String(value).replace(/\\([&()])/g,'$1'),origin), id='[0-9a-f-]{36}';
    const current = new URL(origin);
    if (url.origin !== current.origin) {
      const localPreview = url.hostname === current.hostname && url.protocol === current.protocol
        && ['localhost','127.0.0.1','[::1]'].includes(url.hostname);
      if (!localPreview || url.username || url.password) return null;
      url.port = current.port;
    }
    if(new RegExp('^/api/v1/agents/business/images/SPECTRUM/'+id+'$').test(url.pathname)
      && url.searchParams.has('ref') && /^[1-9]\d*$/.test(url.searchParams.get('page')||'')) return url;
    if(new RegExp('^/api/v1/knowledge/documents/'+id+'/versions/'+id+'/content$').test(url.pathname)) return url;
    if(new RegExp('^/api/v1/agents/private-sources/'+id+'/content$').test(url.pathname)
      && new RegExp('^'+id+'$').test(url.searchParams.get('version_id')||'')) return url;
  } catch {}
  return null;
}

function workspaceFileDestination(href) {
  const match=/^file:\/\/(?:localhost)?(\/workspaces\/[^?#]+)(#[^\r\n]*)?$/i.exec(href);
  if(!match || !match[1].startsWith('/workspaces/')) return undefined;
  const [,path,fragment='']=match;
  const filePath=fragment ? path : path.replace(/:\d+(?::\d+|-\d+)?$/,'');
  try {
    const segments=filePath.slice(1).split('/').map(segment=>decodeURIComponent(segment));
    if(segments.some(segment=>!segment || segment==='.' || segment==='..' || /[\\/\x00-\x1f\x7f]/.test(segment)))return undefined;
  } catch { return undefined; }
  return path+fragment;
}

function labelText(value) {return String(value).replace(/[\[\]`\r\n]/g,' ').trim();}
function sourceLinkLabel(label, url) {
  const page=new URLSearchParams(url.hash.slice(1)).get('page');
  let topic=labelText(label).replace(/(?:\s*[·・]\s*)?(?:原文\s*[·・]?\s*)?第\s*\d+\s*页\s*$/,'').trim();
  if(!topic || /^(?:https?:|\/api\/|原文$|总入口$|同上链接$)/.test(topic)) topic='论文原文';
  topic=shortSourceTitle(topic);
  return topic+(page&&/^[1-9]\d*$/.test(page)?' · 第'+page+'页':'');
}
function normalizeOriginalLinks(text, origin='http://localhost', renderLink, renderOtherLink, renderImage) {
  let base=null, fence=false;
  const address=String.raw`(?:jsd-resource:[A-Za-z0-9_-]{1,2048}|(?:https?:\/\/|\/(?:api\/v1|projects|experiments)\/)(?:\\[^\r\n]|[^\s<>\x60\x00()\\]|\((?:[^()\s]|\([^()\s]*\))*\))+)`;
  const definitionPattern=new RegExp(String.raw`^(\s{0,3}\[(?:\\.|[^\]\\])+\]:[ \t]*<?)(${address})(?=>|\s|$)`);
  const wrappedLinkPattern=new RegExp(String.raw`^\[(?:\\.|[^\]\\])+\]\((${address})\)$`);
  return String(text).split('\n').map(line=>{
    if(/^\s*(```|~~~)/.test(line)){fence=!fence;return line;}
    if(fence) return line;
    if(renderOtherLink && /^\s{0,3}\[(?:\\.|[^\]\\])+\]:/.test(line)) return line.replace(
      definitionPattern,(all,prefix,target)=>prefix+businessDestination(target,origin));
    if(/^#{1,6}\s/.test(line)) base=null;
    // A new top-level literature entry starts a different source scope.
    if(/^[-*]\s/.test(line)&&!/#page=/.test(line)) base=null;
    const protectedLinks=[];
    const raw=value=>{const token='\u0000SOURCE'+protectedLinks.length+'\u0000';protectedLinks.push(value);return token;};
    const save=(label,url,title)=>raw(renderLink ? renderLink(label,url,title) : '['+labelText(label)+']('+url.href+')');
    // Preserve code except when the model quotes a complete spectrum evidence link.
    line=line.replace(/(`+)([^`]*?)\1|!\[(?:\\.|[^\]\\])*\]\((?:\\.|[^)\\])*\)/g,
      (value,ticks,body)=>{
        if(!ticks)return raw(renderImage?.(value) ?? value);
        if(/^`#page=[1-9]\d*`$/.test(value))return value;
        if(ticks==='`') {
          const target=wrappedLinkPattern.exec(body)?.[1];
          const url=target && originalAddress(target,origin);
          if(url?.pathname.startsWith('/api/v1/agents/business/images/SPECTRUM/')) {
            const locator=new URLSearchParams(url.hash.slice(1));
            if(locator.get('page')===url.searchParams.get('page')
              && /^[eq]?[a-f0-9]{24}$/.test(locator.get('evidence')||'')) {
              try {
                const ref=JSON.parse(url.searchParams.get('ref'));
                if(typeof ref?.revision==='string' && ref.revision.trim())return body;
              } catch {}
            }
          }
        }
        return raw(value);
      });
    // A streaming Markdown destination must finish before it becomes a citation.
    line=line.replace(/\[(?:\\.|[^\]\\\n])*\]\([^\n)]*$/g,raw);
    const linkPattern=new RegExp(String.raw`(📄[ \t]*)?\[((?:\\.|[^\]\\\n])*)\]\(\s*<?(${address})>?(?:[ \t]+(?:"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'))?\s*\)`,'g');
    line=line.replace(linkPattern,(all,icon='',label,target,title,singleTitle)=>{
      if(legacyCitationId(target,origin)) return raw(all.slice(icon.length));
      const url=originalAddress(target,origin);
      if(!url) {
        const rendered=renderOtherLink?.(label,target,title||singleTitle);
        return raw(rendered == null ? all : icon+rendered);
      }
      if(!url.hash)base=url;
      return icon+save(renderLink ? label : sourceLinkLabel(label,url),url,title||singleTitle);
    });
    if(renderOtherLink) line=line.replace(/<(https?:\/\/[^\s<>]+)>/g,(all,target)=>raw(renderOtherLink('',target) ?? all));
    line=line.replace(new RegExp(address,'g'),target=>{
      // Sentence punctuation is prose, not part of a bare URL. Explicit Markdown
      // destinations above retain their exact punctuation and query strings.
      const clean=renderOtherLink ? target.replace(/[.,;!?，。；！？、：）]+$/u,'') : target;
      const suffix=target.slice(clean.length);
      const url=originalAddress(clean,origin);
      if(!url)return raw((renderOtherLink?.('',clean) ?? clean)+suffix);
      if(!url.hash)base=url;
      return save(sourceLinkLabel('论文原文',url),url)+suffix;
    });
    line=line.replace(/([^；;\n]*?)[：:]\s*(?:同上链接\s*)?`?#page=([1-9]\d*)`?/g,(all,prefix,page)=>{
      // Keep list/indent structure outside the clickable description.
      const match=prefix.match(/^(\s*(?:[-*]\s+)?)(.*)$/), topic=match?.[2]?.trim();
      if(!base||!topic||topic.includes('\u0000'))return all;
      const url=new URL(base);url.hash='page='+page;
      return (match?.[1]||'')+save(topic+' · 第'+page+'页',url);
    });
    // An unbound fragment is not a navigable source: show a readable unresolved location.
    line=line.replace(/`?#page=([1-9]\d*)`?/g,(_all,page)=>'第'+page+'页（来源待确认）');
    return line.replace(/\u0000SOURCE(\d+)\u0000/g,(_all,index)=>protectedLinks[Number(index)]);
  }).join('\n');
}

function internalRecord(target,origin='http://localhost') {
  if(!target)return false;
  try {
    const url=new URL(target,origin);
    return /^\/api\/v1\/agents\/business\/(?:records|query|compute)(?:\/|$)/.test(url.pathname);
  } catch {return false;}
}

function businessDestination(target,origin) {
  if(!target.startsWith('/') || !(originalAddress(target,origin)||describeSourceLink('',target,origin)))return target;
  return new URL(origin).origin+target;
}

// Only known, same-origin business routes may resolve a name through our API.
// External sites are labelled locally; displaying a citation never fetches them.
function describeSourceLink(label, target, origin='http://localhost', title, names=new Map()) {
  if(/^jsd-resource:[A-Za-z0-9_-]{1,2048}$/.test(target)) {
    return {kind:'business',url:target,title:labelText(title||label)||'业务资料',
      label:explicitCitationLabel(label,title)};
  }
  let url;
  try { url=new URL(String(target).replace(/\\([&()])/g,'$1'),origin); } catch { return null; }
  if(!/^https?:$/.test(url.protocol))return null;
  const project=url.origin===new URL(origin).origin
    && url.pathname.match(/^\/projects\/([a-f0-9-]{36})\/?$/i);
  const clean=value=>labelText(String(value||'').replace(/\\([\\[\]*_`])/g,'$1').replace(/\*\*|__/g,'')).replace(/\s+/g,' ').trim();
  const authored=clean(label);
  const meaningful=authored&&!/^(?:https?:\/\/|\/|\d+$|来源$|链接$)/i.test(authored);
  if(url.origin===new URL(origin).origin) {
    const id='[a-f0-9-]{36}';
    const record=new RegExp('^/api/v1/agents/business/records/[A-Z_]+/'+id+'$').test(url.pathname)&&url.searchParams.has('ref');
    const query=url.pathname==='/api/v1/agents/business/query'&&url.searchParams.has('q')&&url.searchParams.has('snapshot_hash');
    const compute=new RegExp('^/api/v1/agents/business/compute/[A-Za-z_-]+/'+id+'$').test(url.pathname)&&url.searchParams.has('revision');
    const experiment=new RegExp('^/experiments/'+id+'/?$').test(url.pathname);
    if(record||query||compute||experiment)return {kind:'business',url:url.href,
      title:clean(title)||(meaningful?authored:'业务资料'),label:meaningful?authored:'业务资料'};
  }
  if(project) {
    const endpoint='/api/v1/projects/'+project[1];
    const name=names.get(endpoint);
    return {kind:'project',url:url.href,endpoint,title:name|| (meaningful ? authored : '项目详情'),
      label:name ? '项目 · '+name : meaningful ? authored : '项目详情'};
  }
  // Leave unrelated internal API/file links and in-page navigation to native UI.
  if(url.origin===new URL(origin).origin || !/^https?:\/\//i.test(target))return null;
  const hostname=url.hostname.replace(/^www\./i,'');
  const sourceTitle=clean(title);
  return {kind:'web',url:url.href,title:sourceTitle|| (meaningful ? authored : hostname),
    label:meaningful ? authored : sourceTitle||hostname};
}

function markdownSourceLabel(value) {
  // A fetched business name is plain text, never Markdown instructions or HTML.
  return String(value).replace(/\s+/g,' ').replace(/[\\`*_{}\[\]<>!~|]/g,'\\$&');
}

function explicitCitationLabel(label, title) {
  // Labels come from the reference itself, never nearby prose, headings, or a
  // subject dictionary. Missing locator metadata cannot be invented by the UI.
  const clean=value=>labelText(String(value||'').replace(/\\([\\\[\]*_`])/g,'$1').replace(/\*\*|__/g,''))
    .replace(/(?:\s*[·・]\s*)?(?:第\s*\d+\s*页|p\s*\d+)\s*$/i,'').replace(/\s+/g,' ').trim();
  const useful=value=>value&&!/^(?:\d+|原文|论文|论文原文|来源|总入口|同上链接)$/.test(value)&&!/^(?:https?:|\/api\/)/.test(value);
  const named=clean(label), sourceTitle=clean(title);
  const value=useful(named)?named:useful(sourceTitle)?sourceTitle:'内容标签缺失';
  const limit=/[\u3400-\u9fff]/.test(value)?14:28;
  return value.length>limit ? value.slice(0,limit-1).trimEnd()+'…' : value;
}

/** A display projection only; stored answers and immutable evidence URLs are untouched. */
function projectSourceBlocks(blocks, origin='http://localhost', names=new Map()) {
  const sources=[], links=[], byDocument=new Map(), citations=[], otherCitations=[], spectrumImages=[];
  const projected=blocks.map(block=>{
    if(block.kind!=='text') return block;
    const labels={endDate:'截止日期',startDate:'开始日期',owner:'负责人'};
    const prose=block.text.includes('/api/v1/agents/business/') && !block.text.includes('```')
      ? block.text.replace(/^《[^\n]+》(?:原文|的 [^\n]+ 原表摘录) \[[^\n]*?\]\(([^\s]+)\)\r?\n\r?\n(?:> [^\n]*\n)+\r?\n/g,
          (preview,target)=>internalRecord(target,origin) && target.includes('#evidence=')?'':preview)
        .replace(/`?\bquantity\\?_semantics\b`?/g,'数量说明')
        .replace(/\bPRODUCTION\s+库存域/g,'生产库存范围')
        .replace(/\bPRODUCTION\s*(?:库存)?域/g,'生产库存范围')
      : block.text;
    const display=normalizeAnswerMarkdown(prose).replace(/^(>\s*[-*]\s*)(endDate|startDate|owner)(?=[:：])/gm,
      (_,prefix,key)=>prefix+labels[key]).replace(/(\*\*待核对\*\*\s*1\) [^\n]+)/g,
        list=>list.replace(/；\s*(?=\d+\) )/g,'\n'));
    const text=normalizeOriginalLinks(display,origin,(label,url,linkTitle)=>{
      const key=url.origin+url.pathname+(url.searchParams.has('version_id') ? '?version_id='+url.searchParams.get('version_id') : '');
      let source=byDocument.get(key);
      const title=labelText(String(linkTitle||label).replace(/\\([\\\[\]*_`])/g,'$1').replace(/\*\*|__/g,''))
        .replace(/(?:\s*[·・]\s*)?(?:原文\s*[·・]?\s*)?第\s*\d+\s*页\s*$/,'')
        .replace(/\.pdf$/i,'').replace(/^(?:PMC\d+|W\d+)[_\s-]+/i,'').replace(/[_\s]+/g,' ').trim();
      const informative=title && !/^(?:\[?\d+\]?$|https?:|\/api\/|原文$|论文原文$|总入口$|同上链接$)/.test(title);
      if(!source){
        source={number:sources.length+1,title:informative ? title : '论文原文',locations:[]};
        byDocument.set(key,source);sources.push(source);
      } else if(informative && (source.title==='论文原文'||title.length>source.title.length)) source.title=title;
      if(!source.locations.some(item=>item.url===url.href)) {
        const page=new URLSearchParams(url.hash.slice(1)).get('page');
        source.locations.push({url:url.href,page:page&&/^[1-9]\d*$/.test(page) ? Number(page) : null});
      }
      const page=new URLSearchParams(url.hash.slice(1)).get('page');
      const topic=explicitCitationLabel(label,source.title);
      const tag=topic+(page&&/^[1-9]\d*$/.test(page) ? ' · p'+page : '');
      const token='\u0000CITE'+citations.length+'\u0000';
      citations.push({source,url:url.href,topic,tag});return token;
    },(label,target,title)=>{
      if(internalRecord(target,origin))return '';
      const link=describeSourceLink(label,target,origin,title,names);
      if(!link)return null;
      if(!links.some(item=>item.url===link.url))links.push(link);
      const token='\u0000LINK'+otherCitations.length+'\u0000';
      otherCitations.push({url:link.url,text:'['+markdownSourceLabel(explicitCitationLabel(link.label,link.title))+']('+businessDestination(target,origin)+')'});
      return token;
    },image=>{
      const match=/^!\[([^\]\r\n]*)\]\((?:\.\/)?spectrum-([a-f0-9-]{36})-page-([1-9]\d*)\.png\)$/.exec(image);
      if(!match)return image;
      const [,alt,id,page]=match;
      const token='\u0000SPECTRUM_IMAGE'+spectrumImages.length+'\u0000';
      spectrumImages.push({image,alt,id,page});
      return token;
    });
    // Opaque retrieval IDs following a real citation are diagnostics, not prose.
    const readable=text.replace(/(\u0000CITE\d+\u0000)[ \t]*[（(]\s*`?q[a-f0-9]{24}`?(?:[、,，;；\s]+`?q[a-f0-9]{24}`?)*\s*[）)]/g,'$1')
      // Source-only parentheses are redundant around a chip. Ordinary prose,
      // scientific notation, programs and parentheses inside URLs stay intact.
      .replace(/\([ \t]*(\u0000(?:CITE|LINK)\d+\u0000(?:[ \t,，;；、]*\u0000(?:CITE|LINK)\d+\u0000)*)[ \t]*\)/g,'$1')
      .replace(/（[ \t]*(\u0000(?:CITE|LINK)\d+\u0000(?:[ \t,，;；、]*\u0000(?:CITE|LINK)\d+\u0000)*)[ \t]*）/g,'$1');
    // Only adjacent references collapse; all immutable targets remain in the
    // projection metadata and the stored answer retains the original references.
    const compact=readable.replace(/\u0000CITE\d+\u0000(?:[ \t]*(?:\n[ \t]*)?\u0000CITE\d+\u0000)*/g,run=>{
      const seen=new Set();
      return [...run.matchAll(/\u0000CITE(\d+)\u0000/g)].flatMap(match=>{
        const {source,url,tag}=citations[Number(match[1])],key=source.number+':'+tag;
        if(seen.has(key)) return [];
        seen.add(key);
        return ['['+labelText(tag)+']('+url+')'];
      }).join(' ');
    }).replace(/\u0000LINK\d+\u0000(?:[ \t]*\u0000LINK\d+\u0000)*/g,run=>{
      const seen=new Set();
      return [...run.matchAll(/\u0000LINK(\d+)\u0000/g)].flatMap(match=>{
        const citation=otherCitations[Number(match[1])];
        if(seen.has(citation.url))return [];
        seen.add(citation.url);return [citation.text];
      }).join(' ');
    });
    return compact===block.text ? block : {...block,text:compact};
  });
  if(!spectrumImages.length)return {blocks:projected,sources,links};
  const pageLinks=new Map();
  for(const citation of citations) {
    const url=new URL(citation.url);
    const id=/^\/api\/v1\/agents\/business\/images\/SPECTRUM\/([a-f0-9-]{36})$/.exec(url.pathname)?.[1];
    const page=url.searchParams.get('page'), fragment=new URLSearchParams(url.hash.slice(1));
    if(!id || page!==fragment.get('page') || !/^[eq]?[a-f0-9]{24}$/.test(fragment.get('evidence')||''))continue;
    let ref;
    try { ref=JSON.parse(url.searchParams.get('ref')); } catch { continue; }
    if(ref?.type!=='SPECTRUM' || ref.id!==id || typeof ref.revision!=='string' || !ref.revision.trim())continue;
    const key=id+':'+page, previous=pageLinks.get(key);
    if(!pageLinks.has(key))pageLinks.set(key,{url:url.href,revision:ref.revision});
    else if(previous?.revision!==ref.revision)pageLinks.set(key,null);
  }
  const restored=projected.map(block=>{
    if(block.kind!=='text' || !block.text.includes('\u0000SPECTRUM_IMAGE'))return block;
    const text=block.text.replace(/\u0000SPECTRUM_IMAGE(\d+)\u0000/g,(token,index)=>{
      const entry=spectrumImages[Number(index)];
      if(!entry)return token;
      const {image,alt,id,page}=entry;
      const source=pageLinks.get(id+':'+page);
      return source ? '[!['+markdownSourceLabel(alt || '图谱原图')+']('+source.url+')]('+source.url+')' : image;
    });
    return text===block.text ? block : {...block,text};
  });
  return {blocks:restored,sources,links};
}

/** Resolve only references included in the authorized answer payload. */
function withVerifiedCitations(text, citations, origin) {
  const authorized = new Map(citations.map(citation => [citation.evidenceId, citation]));
  return text.replace(/\[E:([a-zA-Z0-9_-]+)\]/g, (_, id) => {
    const citation = authorized.get(id);
    if (!citation) return '';
    if(internalRecord(citation.url,origin))return '';
    const source = originalAddress(citation.url, origin)
      || describeSourceLink(citation.title, citation.url, origin);
    const url = source instanceof URL ? source : source?.url && new URL(source.url, origin);
    const title = labelText(citation.title).replace(/[\\*]/g, '');
    if (!url || url.origin !== origin || !title) return title ? '（' + title + '）' : '';
    const fragment = new URLSearchParams(url.hash.slice(1));
    fragment.set('evidence', id);
    url.hash = fragment.toString();
    return '[' + title + '](' + url.href.replace(/[()]/g, char => char === '(' ? '%28' : '%29') + ')';
  });
}

function createCitedAnswer(React) {
  const h = React.createElement;
  const sourceTitles = new Map();
  const titleAtPage = (title, address) => {
    const page = new URLSearchParams(address.hash.slice(1)).get('page');
    if (!/^[1-9]\d*$/.test(page || '')) return title;
    const suffix = new RegExp('(?:\\s*[·・]\\s*)?(?:第\\s*' + page + '\\s*页|p\\s*' + page + ')$', 'i');
    return title.replace(suffix, '').trimEnd() + ' · 第 ' + page + ' 页';
  };

  return function CitedAnswer({blocks, origin, render, compact = false, receipt = null, additionalSources = []}) {
    const [names, setNames] = React.useState(() => new Map());
    const projection = React.useMemo(() => projectSourceBlocks(blocks, origin, names), [blocks, origin, names]);
    const {sources, links} = projection;
    const endpoints = [...new Set(links.filter(link => link.endpoint).map(link => link.endpoint))].join(',');
    React.useEffect(() => {
      let active = true;
      for (const endpoint of endpoints.split(',').filter(Boolean)) {
        if (!sourceTitles.has(endpoint)) sourceTitles.set(endpoint, fetch(endpoint, {credentials: 'same-origin'})
          .then(response => response.ok ? response.json() : null)
          .then(value => typeof value?.data?.name === 'string' ? value.data.name.replace(/\s+/g, ' ').trim() : '')
          .catch(() => ''));
        void sourceTitles.get(endpoint).then(name => {
          if (active && name) setNames(previous => previous.get(endpoint) === name ? previous
            : new Map([...previous, [endpoint, name]]));
        });
      }
      return () => { active = false; };
    }, [endpoints]);

    const content = render(projection.blocks);
    if (!blocks.some(block => block.kind === 'text') && !additionalSources.length) return content;
    const showSourceTitle = event => {
      const link = event.target.closest?.('a[data-jsd-citation="paper"]');
      const address = link && originalAddress(link.href, origin);
      const id = address?.pathname.match(/^\/api\/v1\/knowledge\/documents\/([a-f0-9-]{36})\/versions\//)?.[1];
      if (!id) return;
      if (!sourceTitles.has(id)) sourceTitles.set(id, fetch('/api/v1/knowledge/documents/' + id, {credentials: 'same-origin'})
        .then(response => response.ok ? response.json() : null)
        .then(value => value?.data?.title ? shortSourceTitle(value.data.title) : '')
        .catch(() => ''));
      void sourceTitles.get(id).then(title => {
        if (!title || !link.isConnected) return;
        link.title = titleAtPage(title, address);
        link.setAttribute('aria-label', '查看 ' + link.textContent.trim() + '：' + link.title);
      });
    };
    const annotate = node => {
      const selector = compact ? 'a[href]:not([download])' : 'a[data-dsh-markdown-link][href]:not([download])';
      node?.querySelectorAll(selector).forEach(link => {
        if(internalRecord(link.href,origin)){
          link.hidden=true;
          link.removeAttribute('href');
          return;
        }
        if (link.closest('code,pre,[data-markdown-variant="compact"],.operation-assistant-sources') || link.querySelector('img')) return;
        if (legacyCitationId(link.href, origin)) {
          link.setAttribute('data-jsd-citation', 'paper');
          link.removeAttribute('target');
          link.title = link.textContent.trim() || '论文原文';
          link.setAttribute('aria-label', '查看论文原文：' + link.title);
          return;
        }
        const item = sources.find(candidate => candidate.locations.some(place => place.url === link.href));
        const address = originalAddress(link.href, origin);
        const other = address ? null : links.find(candidate => candidate.url === link.href)
          ?? describeSourceLink(link.textContent, link.href, origin, link.title, names);
        if (other) {
          link.title = other.title + '\n' + other.url;
          link.setAttribute('aria-label', '查看' + (other.kind === 'project' ? '项目：'
            : other.kind === 'business' ? '业务资料：' : '网页来源：') + other.title);
          link.setAttribute('data-jsd-citation', other.kind);
        } else if (address) {
          const title = titleAtPage(item?.title || link.textContent.trim() || '原文', address);
          link.title = title;
          link.setAttribute('aria-label', '查看 ' + link.textContent.trim() + '：' + title);
          link.setAttribute('data-jsd-citation', 'paper');
          if (compact) {
            link.target = '_blank';
            link.rel = 'noopener noreferrer';
          }
        }
      });
    };
    const locations = compact ? [...new Map([
      ...sources.flatMap(source => source.locations.map(location => [location.url, source.title])),
      ...additionalSources.filter(source=>!internalRecord(source.url,origin)).map(source => [source.url, source.title]),
    ])] : [];
    return h('div', {className: 'jsd-cited-answer', ref: annotate,
      onPointerOverCapture: showSourceTitle, onFocusCapture: showSourceTitle},
      content,
      locations.length > 0 && h('ul', {className: 'operation-assistant-sources', 'aria-label': '知识库来源'},
        locations.map(([href, title]) => h('li', {key: href},
          h('a', {href, target: '_blank', rel: 'noopener noreferrer'}, titleAtPage(title, new URL(href, origin)))))),
      receipt);
  };
}
;return {internalRecord,normalizeOriginalLinks,sourceLinkLabel,originalAddress,legacyCitationId,workspaceFileDestination,createCitedAnswer};})();
  const browserCrypto = (()=>{/** Verify image bytes even on LAN HTTP, where SubtleCrypto is unavailable. */
function sha256Hex(buffer, cryptoApi = globalThis.crypto) {
  const hex = bytes => Array.from(bytes, value => value.toString(16).padStart(2, '0')).join('');
  if (typeof cryptoApi?.subtle?.digest === 'function') {
    return cryptoApi.subtle.digest('SHA-256', buffer).then(value => hex(new Uint8Array(value)));
  }
  // FIPS 180-4 SHA-256. This fallback is only for content integrity, not keys or signatures.
  const input = new Uint8Array(buffer);
  const padded = new Uint8Array(Math.ceil((input.length + 9) / 64) * 64);
  padded.set(input); padded[input.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(padded.length - 8, Math.floor(input.length / 0x20000000));
  view.setUint32(padded.length - 4, (input.length * 8) >>> 0);
  const k = [
    0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
    0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
    0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
    0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
    0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
    0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
    0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
    0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2,
  ];
  const state = new Uint32Array([0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19]);
  const words = new Uint32Array(64);
  const rotate = (value, count) => (value >>> count) | (value << (32 - count));
  for (let offset = 0; offset < padded.length; offset += 64) {
    for (let i = 0; i < 16; i++) words[i] = view.getUint32(offset + i * 4);
    for (let i = 16; i < 64; i++) {
      const x = words[i - 15], y = words[i - 2];
      words[i] = words[i - 16] + (rotate(x,7) ^ rotate(x,18) ^ (x >>> 3))
        + words[i - 7] + (rotate(y,17) ^ rotate(y,19) ^ (y >>> 10));
    }
    let [a,b,c,d,e,f,g,h] = state;
    for (let i = 0; i < 64; i++) {
      const t1 = (h + (rotate(e,6) ^ rotate(e,11) ^ rotate(e,25)) + ((e & f) ^ (~e & g)) + k[i] + words[i]) >>> 0;
      const t2 = ((rotate(a,2) ^ rotate(a,13) ^ rotate(a,22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
      h=g; g=f; f=e; e=(d+t1)>>>0; d=c; c=b; b=a; a=(t1+t2)>>>0;
    }
    [a,b,c,d,e,f,g,h].forEach((value, i) => {state[i] += value;});
  }
  return Array.from(state, value => value.toString(16).padStart(8, '0')).join('');
}

/** RFC 4122 v4 using secure random bytes, available on ordinary LAN HTTP. */
function generateBrowserUUID(cryptoApi = globalThis.crypto) {
  if (typeof cryptoApi?.randomUUID === 'function') return cryptoApi.randomUUID();
  if (typeof cryptoApi?.getRandomValues !== 'function') throw new Error('当前浏览器不支持安全随机数生成，请升级浏览器后重试。');
  const bytes = cryptoApi.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, value => value.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;
}
;return {sha256Hex,generateBrowserUUID};})();
  const memoryUI = (()=>{const {generateBrowserUUID}=browserCrypto;

/** Browser settings and session controls. All authority is checked by Control. */
function registerMemoryUI(scope,{React,api,Switch,Modal,Toast}) {
  const h=React.createElement, {useState,useEffect,useRef,useSyncExternalStore}=React;
  const settingsListeners=new Set(), sessionListeners=new Set();
  let dialogSession=null, memoryAvailable;
  function showSessionMemory(sessionId) {
    dialogSession=sessionId;
    for(const listener of sessionListeners)listener();
  }
  const subscribeSession=listener=>{sessionListeners.add(listener);return()=>sessionListeners.delete(listener);};
  const call=async(body,signal)=>{
    let value;
    try {value=await api('memory',body,signal);}
    catch(e){if(e.code==='MEMORY_NOT_ENABLED')memoryAvailable=false;throw e;}
    memoryAvailable=true;
    if(['initialize','set-settings'].includes(body.action))for(const listener of settingsListeners)listener(value);
    return value;
  };
  const status={PENDING:'整理中',SUCCEEDED:'已保存',ACTIVE:'已保存',UNKNOWN:'待核对',FAILED:'未能完成',CANCELLED:'已停止'};
  const category={preference:'偏好',decision:'确认的决定',experience:'工作经验'};
  const errorMessage=error=>({MEMORY_REVISION_CHANGED:'记忆已被更新，请刷新后再编辑。',MEMORY_BUDGET_EXCEEDED:'今日记忆处理额度已用尽，作业会保留等待。',
    MEMORY_SOURCE_EXCLUDED:'该来源已停止参与记忆。',MEMORY_NOT_ENABLED:'记忆服务尚未启用。'}[error.code] || error.message || '暂时无法读取记忆，请稍后重试。');
  const action=(label,onClick,props={})=>h('button',{type:'button',onClick,...props,className:'jsd-memory-button '+(props.className || '')},label);
  const pending=value=>['PENDING','UNKNOWN'].includes(value);
  const dateLabel=value=>value && !Number.isNaN(Date.parse(value))
    ? new Intl.DateTimeFormat('zh-CN',{month:'short',day:'numeric'}).format(new Date(value)) : '';
  function Toggle({label,description,checked,onChange,disabled}) {
    return h('div',{className:'jsd-memory-switch'},h('div',{className:'jsd-memory-switch-copy'},h('strong',null,label),h('p',null,description)),
      h(Switch,{label,checked:!!checked,disabled,onChange,className:'jsd-memory-toggle'}));
  }
  async function openSource(entry) {
    const {source}=await call({action:'source',entry_id:entry.id,content_revision:entry.content_revision});
    if(source.session_id)await scope.uiWorkspace.openSession(source.session_id);
  }
  function MemorySection() {
    const [settings,setSettings]=useState(),[rows,setRows]=useState([]),[cursor,setCursor]=useState(null);
    const [busy,setBusy]=useState(false),[error,setError]=useState(''),[receipt,setReceipt]=useState();
    const [editing,setEditing]=useState(),[text,setText]=useState(''),[adding,setAdding]=useState(false),key=useRef();
    const alive=useRef(true),loading=useRef(false),pages=useRef(1);
    async function load(append=false,refresh=false) {
      if(loading.current)return;
      loading.current=true;setBusy(true);setError('');
      try {
        const prefs=await call({action:'initialize'});
        const entries=[];
        let next=append?cursor:null,read=0;
        do {
          const page=await call({action:'list',limit:20,...(next?{cursor:next}:{})});
          entries.push(...page.entries);next=page.next_cursor;read++;
        } while(refresh && next && read<pages.current);
        let updatedReceipt;
        if(receipt && ['PENDING','UNKNOWN'].includes(receipt.status)) {
          updatedReceipt=entries.find(entry=>entry.operation_id===receipt.operation_id)?.receipt
            || await call({action:'status',operation_id:receipt.operation_id});
        }
        if(alive.current) {
          pages.current=append?pages.current+1:read;
          setSettings(prefs);setRows(old=>append?[...old,...entries]:entries);setCursor(next);
          if(updatedReceipt)setReceipt(old=>old?.operation_id===updatedReceipt.operation_id?updatedReceipt:old);
        }
      } catch(e) {if(alive.current)setError(errorMessage(e));}
      finally {loading.current=false;if(alive.current)setBusy(false);}
    }
    useEffect(()=>{alive.current=true;void load();return()=>{alive.current=false;};},[]);
    useEffect(()=>{
      if(!rows.some(row=>['PENDING','UNKNOWN'].includes(row.receipt?.status)) && !['PENDING','UNKNOWN'].includes(receipt?.status))return;
      const timer=setTimeout(()=>void load(false,true),4000);return()=>clearTimeout(timer);
    },[rows,receipt]);
    async function change(patch) {
      setBusy(true);setError('');
      try {setSettings(await call({action:'set-settings',revision:settings.revision,patch}));}
      catch(e){setError(errorMessage(e));}finally{setBusy(false);}
    }
    async function mutate(body) {
      setBusy(true);setError('');
      try {
        if (body.action === 'remember') {
          key.current ||= generateBrowserUUID();
          body = {...body,idempotency_key:key.current};
        }
        const result=await call(body);setReceipt(result);setEditing(undefined);setAdding(false);setText('');key.current=undefined;
        await load();
      } catch(e){setError(errorMessage(e));}finally{setBusy(false);}
    }
    function add() {setEditing(undefined);setText('');setAdding(true);key.current=undefined;setError('');}
    function edit(entry) {setAdding(false);setEditing(entry);setText(entry.text);setError('');}
    function save(event) {
      event.preventDefault();
      return mutate(editing ? {action:'correct',entry_id:editing.id,revision:editing.revision,text}
        :{action:'remember',category:'preference',text});
    }
    function editor() {
      return h('form',{className:'jsd-memory-editor',onSubmit:save},
        h('label',null,editing?'更正记忆':'添加记忆',h('textarea',{value:text,onChange:e=>setText(e.target.value),required:true,maxLength:12000,rows:3,
          autoFocus:true,placeholder:'写下希望助手长期记住的工作偏好…','aria-label':editing?'更正记忆内容':'偏好内容'})),
        h('div',{className:'jsd-memory-editor-footer'},h('span',null,'保存后可随时更正或遗忘。'),
          h('div',null,action('取消',()=>{setEditing(undefined);setAdding(false);},{disabled:busy,className:'jsd-memory-text-button'}),
            h('button',{type:'submit',className:'jsd-memory-button jsd-memory-primary',disabled:busy || !text.trim()},busy?'保存中…':'保存记忆'))));
    }
    return h('div',{className:'jsd-memory-settings','data-ui':'memory'},
      h('header',{className:'jsd-memory-header'},h('div',null,h('h2',null,'个人记忆'),h('span',{className:'jsd-memory-privacy'},'仅本人可见')),
        h('p',null,'保存工作偏好与确认的决定，让之后的对话少一些重复。')),
      error && h('div',{role:'alert',className:'jsd-memory-feedback jsd-memory-error'},h('span',null,error),action('重试',()=>load(),{disabled:busy,className:'jsd-memory-text-button'})),
      !settings && !error && h('div',{className:'jsd-memory-loading',role:'status','aria-label':'正在读取记忆设置'},
        h('div',null,h('span'),h('span')),h('div',null,h('span'),h('span'))),
      settings && h(React.Fragment,null,
        h('section',{className:'jsd-memory-controls','aria-label':'记忆设置'},
          h(Toggle,{label:'读取个人记忆',description:'在新对话中参考已保存的偏好与历史。',checked:settings.read_enabled,disabled:busy,onChange:value=>change({read_enabled:value})}),
          h(Toggle,{label:'自动整理记忆',description:'整理新对话中的偏好和决定，离开页面后继续。',checked:settings.auto_enabled,disabled:busy,onChange:value=>change({auto_enabled:value})})),
        !settings.notice_seen && h('aside',{className:'jsd-memory-notice'},h('p',null,'两项开关独立生效，记忆随时可更正或遗忘。'),
          action('知道了',()=>change({notice_seen:true}),{disabled:busy,className:'jsd-memory-text-button'})),
        h('section',{className:'jsd-memory-collection','aria-label':'已保存的记忆'},
          h('div',{className:'jsd-memory-list-heading'},h('div',null,h('h3',null,'已保存的记忆'),
            h('span',{className:'jsd-memory-count'},rows.length+(cursor?' +':'')+' 条')),
            action('添加记忆',add,{disabled:busy || adding || !!editing,className:adding || editing?'':'jsd-memory-primary'})),
          receipt && h('div',{role:'status',className:'jsd-memory-feedback jsd-memory-receipt','data-state':receipt.status},
            h('span',null,h('span',{className:'jsd-memory-status-dot','aria-hidden':true}),receipt.summary,
              receipt.usage_pending && h('small',null,'用量待核对')),
            pending(receipt.status) && action('检查进度',async()=>{
              try {setReceipt(await call({action:'status',operation_id:receipt.operation_id}));await load();}catch(e){setError(errorMessage(e));}
            },{disabled:busy,className:'jsd-memory-text-button'})),
          adding && editor(),
          !rows.length && !adding && h('div',{className:'jsd-memory-empty'},
            h('h4',null,'把常用的工作约定留在这里'),h('p',null,'添加一条偏好，或在对话中告诉助手需要长期记住的事。'),
            h('p',{className:'jsd-memory-example'},'例如：研发回答先列结论，再列依据。')),
          h('ul',{className:'jsd-memory-list'},rows.map(entry=>h('li',{key:entry.id,className:'jsd-memory-entry','data-editing':editing?.id===entry.id || undefined},
            h('div',{className:'jsd-memory-entry-body'},
              h('div',{className:'jsd-memory-entry-heading'},h('span',null,category[entry.category]),
                h('span',{className:'jsd-memory-status','data-state':entry.receipt?.status || entry.status},
                  h('span',{className:'jsd-memory-status-dot','aria-hidden':true}),status[entry.receipt?.status || entry.status] || '待核对')),
              editing?.id===entry.id ? editor() : h('p',{className:'jsd-memory-entry-text'},entry.text || '正在整理，完成后即可查看。'),
              h('div',{className:'jsd-memory-entry-meta'},
                entry.source.session_id ? action('原始会话'+(entry.source.turn?' · 第 '+entry.source.turn+' 轮':''),()=>openSource(entry).catch(e=>setError(errorMessage(e))),
                  {disabled:busy || entry.status!=='ACTIVE',className:'jsd-memory-source jsd-memory-text-button','aria-label':'查看原始会话'})
                  : h('span',null,'本人添加'),
                dateLabel(entry.updated_at) && h('time',{dateTime:entry.updated_at,title:new Date(entry.updated_at).toLocaleString('zh-CN')},dateLabel(entry.updated_at)))),
            editing?.id!==entry.id && h('div',{className:'jsd-memory-entry-actions'},
              action('编辑',()=>edit(entry),{disabled:busy || !entry.text,className:'jsd-memory-text-button'}),
              action('遗忘',()=>mutate({action:'forget',entry_id:entry.id,revision:entry.revision}),{disabled:busy,className:'jsd-memory-text-button jsd-memory-danger'}))))),
          cursor && action('加载更多',()=>load(true),{disabled:busy,className:'jsd-memory-more'}))));
  }
  function FirstUseNotice() {
    const [prefs,setPrefs]=useState(),[dismissed,setDismissed]=useState(false),saving=useRef(false);
    useEffect(()=>{
      settingsListeners.add(setPrefs);
      const controller=new AbortController();
      void call({action:'initialize'},controller.signal).catch(()=>{});
      return()=>{controller.abort();settingsListeners.delete(setPrefs);};
    },[]);
    if(!prefs || prefs.notice_seen || dismissed || (!prefs.read_enabled && !prefs.auto_enabled))return null;
    async function notice(disable) {
      if(saving.current)return;
      saving.current=true;
      try {
        await call({action:'set-settings',revision:prefs.revision,patch:{notice_seen:true,...(disable?{read_enabled:false,auto_enabled:false}:{})}});
        if(disable)scope.contextMenus.notify('已关闭个人记忆',true);
      } catch(e){setDismissed(true);scope.contextMenus.notify(errorMessage(e),false);}
      finally{saving.current=false;}
    }
    return h(Toast,{text:'个人记忆会保留工作偏好和确认的决定，供之后的会话参考。',holdMs:10000,onDone:()=>setDismissed(true),
      actions:[{label:'知道了',prefix:' ',onClick:()=>notice(false)},{label:'关闭个人记忆',prefix:' · ',onClick:()=>notice(true)}]});
  }
  function SessionMemory({sessionId}) {
    const [value,setValue]=useState(),[prefs,setPrefs]=useState(),[error,setError]=useState(''),[busy,setBusy]=useState(false);
    const [attempt,retry]=useState(0);
    useEffect(()=>{
      const controller=new AbortController();
      setError('');
      settingsListeners.add(setPrefs);
      void Promise.all([call({action:'initialize'},controller.signal),call({action:'session-settings',session_id:sessionId},controller.signal)])
        .then(([,settings])=>{if(!controller.signal.aborted)setValue(settings);})
        .catch(e=>{if(!controller.signal.aborted)setError(errorMessage(e));});
      return()=>{controller.abort();settingsListeners.delete(setPrefs);};
    },[sessionId,attempt]);
    async function update(patch) {
      setBusy(true);setError('');
      try {setValue(await call({action:'set-session',session_id:sessionId,patch}));}
      catch(e){setError(errorMessage(e));}finally{setBusy(false);}
    }
    const ready=value && prefs;
    return h(Modal,{open:true,title:'本会话记忆',closeLabel:'关闭',description:'更改只对这个会话生效。',onClose:()=>showSessionMemory(null),backdropBlur:false},
      h('div',{className:'jsd-session-memory','data-ui':'session-memory'},
        !ready && !error && h('p',{role:'status'},'正在读取会话设置…'),
        ready && h('div',null,
          h(Toggle,{label:'本会话读取记忆',description:prefs.read_enabled?'允许使用本人已授权的记忆。':'全局读取已关闭。',checked:prefs.read_enabled && value.read_enabled,disabled:busy || !prefs.read_enabled,onChange:read_enabled=>update({read_enabled})}),
          h(Toggle,{label:'本会话参与整理',description:prefs.auto_enabled?'关闭后，本会话不再产生新增记忆。':'全局自动整理已关闭。',checked:value.participate,disabled:busy,onChange:participate=>update({participate})})),
        error && h('div',{role:'alert',className:'jsd-memory-feedback jsd-memory-error'},h('span',null,error),
          !ready && action('重试',()=>retry(count=>count+1),{className:'jsd-memory-text-button'}))));
  }
  function MemoryOverlay() {
    const sessionId=useSyncExternalStore(subscribeSession,()=>dialogSession);
    return h(React.Fragment,null,h(FirstUseNotice),sessionId && h(SessionMemory,{key:sessionId,sessionId}));
  }
  function MemoryIcon() {
    return h('svg',{width:16,height:16,viewBox:'0 0 16 16',fill:'none',stroke:'currentColor',
      strokeWidth:1.25,strokeLinecap:'round',strokeLinejoin:'round','aria-hidden':true},
      h('rect',{x:4,y:2.5,width:9,height:11,rx:1.5}),
      h('path',{d:'M2.75 5h2.5m-2.5 3h2.5m-2.5 3h2.5M7.5 6h3m-3 3h2'}));
  }
  scope.slots.inject('settings.section',()=>scope.slots.register({name:'settings.section',id:'memory',order:20,label:()=> '记忆'},MemorySection));
  scope.slots.inject('shell.overlay',()=>scope.slots.register({name:'shell.overlay',id:'personal-memory'},MemoryOverlay));
  scope.slots.inject('contextMenu.icon',()=>scope.slots.register({name:'contextMenu.icon',key:'enterprise.personal-memory'},MemoryIcon));
  scope.slots.inject('settings.section.icon',()=>scope.slots.register({name:'settings.section.icon',id:'memory'},MemoryIcon));
  for(const target of ['sessionHeader','session'])scope.effect(()=>scope.contextMenus.register({
    id:'enterprise.personal-memory',target,order:400,
    resolve:({sessionId})=>sessionId && memoryAvailable!==false ? [{id:'settings',label:'本会话记忆',
      icon:{key:'enterprise.personal-memory'},run:()=>showSessionMemory(sessionId)}] : [],
  }));
}
;return {registerMemoryUI};})();
  const briefingEntry = (()=>{/** Validate only navigation identifiers; authorization remains with Control. */
function readBriefingEntry(address) {
  const url = new URL(address, 'http://local');
  const kind = url.searchParams.get('briefing');
  const run_id = url.searchParams.get('run');
  if (!['project-morning','research-weekly','experiment-review'].includes(kind)
      || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(run_id || '')) return null;
  return {kind,run_id};
}
;return {readBriefingEntry};})();
  const expertsUI = (()=>{const {internalRecord}=sourceLinks;

/** WorkBuddy-style discovery on native main/menu/modal seats; execution stays native. */
function registerExpertsUI(scope,{React,api,Modal,Menu,MenuItemButton,DisclosureRow,tasks,icons={}}) {
  const h=React.createElement,{useState,useEffect,useSyncExternalStore}=React;
  const PANEL='enterprise-experts',listeners=new Set();
  let dialog=null;
  const subscribe=listener=>{listeners.add(listener);return()=>listeners.delete(listener);};
  const show=value=>{dialog=value;for(const listener of listeners)listener();};
  const action=(label,onClick,props={})=>h('button',{type:'button',...props,onClick,
    className:'jsd-expert-button '+(props.className || '')},label);
  const feedback=error=>({EXPERT_REQUIRES_NEW_SESSION:'请新建会话使用其他专家。',
    SYS_NOT_FOUND:'此专家已不可用，请刷新专家中心。',OPERATION_FORBIDDEN:'此专家已停用，请选择其他专家。'}[error.code] || error.message);
  function ExpertIcon({size=18}) {
    return h('svg',{width:size,height:size,viewBox:'0 0 20 20',fill:'none',stroke:'currentColor',strokeWidth:1.4,'aria-hidden':true},
      h('rect',{x:3,y:5,width:14,height:11,rx:3}),h('path',{d:'M10 2v3M6 16v2m8-2v2M1 9v3m18-3v3M7 12h6'}),
      h('circle',{cx:7,cy:9,r:.6}),h('circle',{cx:13,cy:9,r:.6}));
  }
  function ClearIcon() {
    return h('svg',{viewBox:'0 0 12 12',width:12,height:12,'aria-hidden':true},
      h('circle',{cx:6,cy:6,r:5,fill:'currentColor'}),
      h('path',{d:'m4.4 4.4 3.2 3.2m0-3.2-3.2 3.2',fill:'none',stroke:'var(--dsw-alias-bg-layer-1)',strokeWidth:1.1,strokeLinecap:'round'}));
  }
  function Avatar({expert,small=false}) {
    const paths={
      'spectrum-assistant':[['path',{d:'M3 3v18h18M5 17l3-2 2 1 3-11 3 13 2-6 3-1'}]],
      'project-assistant':[['rect',{x:3.5,y:5,width:17,height:15,rx:2.5}],['path',{d:'M8 3v4m8-4v4M4 10h16M8 14h2m-2 3h2m4-3h2m-2 3h2'}]],
      'customer-assistant':[['path',{d:'M7 16.5 3.5 20v-5A8 8 0 0 1 3 12c0-4.4 4-8 9-8s9 3.6 9 8-4 8-9 8c-1.2 0-2.4-.2-3.5-.6'}],['circle',{cx:12,cy:9.5,r:2}],['path',{d:'M8 16c.6-2.6 7.4-2.6 8 0'}]],
      'experiment-assistant':[['path',{d:'M9 3h6m-5 0v6l-5.5 9.2A2.5 2.5 0 0 0 6.7 22h10.6a2.5 2.5 0 0 0 2.2-3.8L14 9V3M8 15h8'}],['circle',{cx:10,cy:18,r:.7,fill:'currentColor',stroke:'none'}],['circle',{cx:14.5,cy:19,r:.7,fill:'currentColor',stroke:'none'}]],
      'quality-assistant':[['path',{d:'m12 2 8 3.5v6c0 4.6-3.3 8-8 10.5-4.7-2.5-8-5.9-8-10.5v-6L12 2Z'}],['path',{d:'m8 11.5 2.7 2.7L16 9'}]],
      'production-assistant':[['path',{d:'M3 21V10l6 3V8l6 3V4h4l2 17H3Z'}],['path',{d:'M7 17h1m4 0h1m4 0h1M15 7h4'}]],
      'materials-advisor':[['path',{d:'m12 3 7.8 4.5v9L12 21l-7.8-4.5v-9L12 3Zm0 0v7m7.8-2.5-6 3.5m6 5.5-6-3.5M12 21v-7m-7.8 2.5 6-3.5m-6-5.5 6 3.5'}],['circle',{cx:12,cy:12,r:2}]],
      'technical-assistant':[['path',{d:'M12 5.5C8 2.8 4.5 3.5 3 4v15c3.3-1 6-.5 9 1.5 3-2 5.7-2.5 9-1.5V4c-1.5-.5-5-1.2-9 1.5Zm0 0v15M6.5 8l2 .5m-2 3 2 .5m7-3.5 2-.5m-2 4 2-.5'}]],
      'data-assistant':[['rect',{x:3,y:3,width:18,height:18,rx:3}],['path',{d:'M3 9h18M9 9v12m6-12v12M3 15h18M7 6h.01m3 0h.01'}]],
    };
    return h('span',{className:'jsd-expert-avatar'+(small?' jsd-expert-avatar-small':''),'data-expert':expert.id,'aria-hidden':true},
      h('svg',{viewBox:'0 0 24 24',fill:'none',stroke:'currentColor',strokeWidth:1.65,strokeLinecap:'round',strokeLinejoin:'round'},
        (paths[expert.id] || paths['project-assistant']).map(([tag,props],index)=>h(tag,{key:index,...props}))));
  }
  function PinIcon({pinned}) {
    return h('svg',{width:16,height:16,viewBox:'0 0 20 20',fill:pinned?'currentColor':'none',stroke:'currentColor',strokeWidth:1.2,'aria-hidden':true},
      h('path',{d:'m10 2 2.5 5.1 5.6.8-4 4 .9 5.6-5-2.7-5 2.7.9-5.6-4-4 5.6-.8Z'}));
  }
  function useExpert(sessionId) {
    const [state,setState]=useState({sessionId:null,expert:null,loading:true}),[attempt,retry]=useState(0);
    useEffect(()=>{
      const controller=new AbortController();
      setState({sessionId,expert:null,loading:true});
      api('experts',{action:'session',session_id:sessionId},controller.signal)
        .then(value=>{if(!controller.signal.aborted)setState({sessionId,expert:value.expert,loading:false});})
        .catch(error=>{if(!controller.signal.aborted)setState({sessionId,expert:null,loading:false,error:feedback(error)});});
      return()=>controller.abort();
    },[sessionId,attempt]);
    return {...(state.sessionId===sessionId?state:{expert:null,loading:true}),retry:()=>retry(n=>n+1)};
  }
  function useCatalog() {
    const [catalog,setCatalog]=useState(null),[error,setError]=useState(''),[attempt,retry]=useState(0);
    useEffect(()=>{
      const controller=new AbortController();
      setError('');
      api('experts',{action:'list'},controller.signal).then(value=>{if(!controller.signal.aborted)setCatalog(value);})
        .catch(error=>{if(!controller.signal.aborted)setError(feedback(error));});
      return()=>controller.abort();
    },[attempt]);
    return {catalog,setCatalog,error,setError,retry:()=>retry(n=>n+1)};
  }
  async function summon(expert,prompt) {
    const value=await api('experts',expert?{action:'summon',expert_id:expert.id}:{action:'general'});
    const reference=scope.sessions.retain(value.session_id,{source:'enterprise-expert'});
    try {
      const binding=await reference.ready;
      scope.uiWorkspace.openSession(value.session_id);
      if(prompt && (!binding || scope.conversation.input.requestDraftInitialization(binding,
        {prompt,whenDraftExists:'append'})!=='applied')) throw new Error('专家会话已创建，示例未填入，请打开会话后重试。');
    } finally {reference.release();}
    show(null);
  }
  function ErrorNotice({error,retry,busy}) {
    return error && h('div',{role:'alert',className:'jsd-expert-error'},error,' ',action('重试',retry,{disabled:busy}));
  }
  function WorkConfig({config,skills}) {
    if(!config)return null;
    const {scope:workScope,checks,delivery,pending}=config;
    const names={'project-diagnosis':'项目诊断','meeting-actions':'会议行动项整理','work-briefing':'工作简报编制',
      'customer-requirements':'客户需求整理与比较','business-reply':'业务回复起草','record-validation':'记录整理与核验',
      'experiment-comparison':'实验对比','jsd-experiment-reading':'JSD 实验解读','quality-review':'检测质量核对与文件草稿','production-reconciliation':'生产库存与数量核对',
      'formulation-analysis':'配方分析','research-design':'竞争假设与实验设计','literature-review':'文献调研与研读',
      'technical-comparison':'论文专利与技术路线比较','table-preparation':'表格整理','jsd-experiment-converter':'实验记录标准化转换','spectrum-analysis':'图谱解读与来源核对'};
    return h('section',{className:'jsd-expert-config','aria-label':'默认工作设置'},
      h('h4',null,'默认工作设置'),
      h('dl',null,
        h('dt',null,'工作范围'),h('dd',null,workScope.domains.join('、'),h('p',null,workScope.selection)),
        h('dt',null,'共享技能'),h('dd',null,skills.map(name=>names[name] || name).join('、')),
        h('dt',null,'重点核验'),h('dd',null,checks.required_fields.map(field=>field.label).join('、') || '按实际业务模板核验'),
        Object.keys(checks.unit_targets).length>0 && h(React.Fragment,null,
          h('dt',null,'默认单位'),h('dd',null,Object.values(checks.unit_targets).join('、'))),
        h('dt',null,'检查规则'),h('dd',null,h('ul',null,checks.rules.map(text=>h('li',{key:text},text)))),
        h('dt',null,'默认交付'),h('dd',null,delivery.sections.join('＋'),
          h('p',null,'平台通用结构 · 草稿，按当前任务选用。')),
        pending.length>0 && h(React.Fragment,null,h('dt',null,'待提供'),h('dd',null,pending.join('；')))),
      h('p',{className:'jsd-expert-note'},'公司统一维护。未提供的标准会标记待确认。'));
  }
  function ExpertDetail({expert,sessionId}) {
    const [busy,setBusy]=useState(false),[error,setError]=useState('');
    const lastPrompt=React.useRef();
    async function start(prompt) {
      lastPrompt.current=prompt;
      setBusy(true);setError('');
      try {await summon(expert,prompt);}catch(error){setError(feedback(error));}finally{setBusy(false);}
    }
    return h(Modal,{open:true,title:'专家详情',closeLabel:'关闭专家详情',className:'jsd-expert-dialog',
      contentClassName:'jsd-expert-content',backdropBlur:false,onClose:()=>{if(!busy)show(null);}},
      h('article',{className:'jsd-expert-detail','data-expert-detail':true},
        h('div',{className:'jsd-expert-identity'},h(Avatar,{expert}),h('div',null,h('h3',null,expert.name),h('p',null,'公司专家')),
          action(busy?'正在准备…':expert.enabled?'召唤专家':'已停用',()=>start(),{disabled:busy || !expert.enabled,className:'jsd-expert-primary'})),
        h('p',{className:'jsd-expert-summary'},expert.summary),
        h('div',{className:'jsd-expert-tags'},expert.capabilities.map(text=>h('span',{key:text},text))),
        h('div',{className:'jsd-expert-meta'},h('span',null,expert.category)),
        h(ErrorNotice,{error,retry:()=>start(lastPrompt.current),busy}),
        h('h4',null,'专家帮你做'),h('p',{className:'jsd-expert-note'},'选择一个任务示例，填入草稿后即可开始。'),
        h('div',{className:'jsd-expert-examples'},expert.examples.map(text=>
          action(h(React.Fragment,null,h('span',null,text),h('span',{'aria-hidden':true},'↗')),()=>start(text),
            {key:text,disabled:busy || !expert.enabled,title:'新建专家会话并填入可编辑草稿'}))),
        h(WorkConfig,{config:expert.work_config,skills:expert.skills}),
        h('details',{className:'jsd-expert-role'},h('summary',null,'专家职责'),h('p',null,expert.instructions)),
        h('p',{className:'jsd-expert-note'},sessionId?'使用其他专家会新开会话，当前草稿和附件会保留。':'可使用你获准访问的资料和主动上传的文件。')));
  }
  function ExpertCenter() {
    const {catalog,setCatalog,error,setError,retry}=useCatalog();
    const [query,setQuery]=useState(''),[category,setCategory]=useState('全部'),[view,setView]=useState('全部');
    const [busy,setBusy]=useState(false);
    async function pin(expert) {
      setBusy(true);setError('');
      try {setCatalog(await api('experts',{action:'pin',expert_id:expert.id,pinned:!catalog.pinned.includes(expert.id)}));}
      catch(error){setError(feedback(error));}finally{setBusy(false);}
    }
    async function start(expert) {
      setBusy(true);setError('');
      try {await summon(expert);}catch(error){setError(feedback(error));}finally{setBusy(false);}
    }
    const categories=['全部',...new Set((catalog?.experts || []).map(row=>row.category))];
    const ids=view==='常用'?catalog?.pinned:view==='最近'?catalog?.recent:null;
    const ordered=ids?ids.map(id=>catalog.experts.find(row=>row.id===id)).filter(Boolean):(catalog?.experts || []);
    const rows=ordered
      .filter(row=>category==='全部' || row.category===category)
      .filter(row=>[row.name,row.summary,...row.capabilities].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
    return h('section',{className:'jsd-expert-page','data-expert-center':true},
      h('header',{className:'jsd-expert-page-header'},h('h1',null,h(ExpertIcon,{size:22}),'专家中心'),
        h('input',{type:'search',value:query,onChange:e=>setQuery(e.target.value),placeholder:'搜索专家','aria-label':'搜索专家'})),
      h('div',{className:'jsd-experts'},
        h('div',{className:'jsd-expert-heading'},h('div',null,h('h2',null,'公司专家'),h('p',null,'找到懂你业务的专家，把工作交给它。')),
          h('div',{className:'jsd-expert-views',role:'group','aria-label':'专家列表'},['全部','常用','最近'].map(name=>
            action(name,()=>setView(name),{key:name,'aria-pressed':view===name})))),
        h('div',{className:'jsd-expert-categories',role:'group','aria-label':'专业领域'},categories.map(name=>
          action(name,()=>setCategory(name),{key:name,'aria-pressed':category===name}))),
        h(ErrorNotice,{error,retry,busy}),
        !catalog ? h('p',{role:'status'},error?'专家列表暂时不可用。':'正在加载公司专家…') : !rows.length ? h('div',{className:'jsd-expert-empty'},
          h('p',null,query?'没有匹配的专家，请试试其他关键词。':view==='常用'?'还没有常用专家。':view==='最近'?'使用过的专家会显示在这里。':'此领域暂无专家。'),
          action('浏览全部专家',()=>{setView('全部');setCategory('全部');setQuery('');})) :
        h('div',{className:'jsd-expert-grid'},rows.map(expert=>h('article',{key:expert.id,className:'jsd-expert-card'},
          h('div',{className:'jsd-expert-card-top'},
            action(h(React.Fragment,null,h(Avatar,{expert}),h('span',null,h('strong',null,expert.name),h('small',null,expert.category))),
              ()=>show({expert}),{className:'jsd-expert-card-title','aria-label':'查看 '+expert.name+' 详情',disabled:busy}),
            action(h(PinIcon,{pinned:catalog.pinned.includes(expert.id)}),()=>pin(expert),{disabled:busy,'aria-pressed':catalog.pinned.includes(expert.id),
              'aria-label':(catalog.pinned.includes(expert.id)?'取消常用：':'设为常用：')+expert.name,className:'jsd-expert-pin'})),
          h('p',null,expert.summary),
          h('div',{className:'jsd-expert-tags'},expert.capabilities.slice(0,2).map(text=>h('span',{key:text},text))),
          h('div',{className:'jsd-expert-card-bottom'},
            action(expert.enabled?'召唤':'已停用',()=>start(expert),{disabled:busy || !expert.enabled})))))));
  }
  function Overlay() {
    const current=useSyncExternalStore(subscribe,()=>dialog);
    return current && h(ExpertDetail,{key:current.expert.id,...current});
  }
  function QuickPicker({expert,sessionId,onClose}) {
    const {catalog,error,retry}=useCatalog(),[query,setQuery]=useState(''),[busy,setBusy]=useState(false),[failure,setFailure]=useState('');
    const all=catalog?.experts || [],term=query.trim().toLowerCase();
    const ids=[...new Set([expert?.id,...(catalog?.pinned || []),...(catalog?.recent || []),...all.map(row=>row.id)].filter(Boolean))];
    const suggested=term?all.filter(row=>[row.name,row.summary,...row.capabilities].join(' ').toLowerCase().includes(term)):
      ids.map(id=>all.find(row=>row.id===id)).filter(Boolean);
    const rows=expert && !suggested.some(row=>row.id===expert.id) && !term?[expert,...suggested]:suggested;
    const pending=React.useRef(false);
    async function start(row) {
      if(row?.id===expert?.id){onClose();return;}
      if(pending.current)return;
      pending.current=true;
      setBusy(true);setFailure('');
      try {await summon(row);onClose();}catch(error){setFailure(feedback(error));}finally{pending.current=false;setBusy(false);}
    }
    return h('div',{className:'jsd-expert-quick'},
      h('input',{type:'search',value:query,onChange:e=>setQuery(e.target.value),placeholder:'搜索专家','aria-label':'快速搜索专家',
        onKeyDown:e=>{if(e.key!=='Escape' && e.key!=='ArrowDown' && e.key!=='ArrowUp' && e.key!=='Tab')e.stopPropagation();}}),
      h(ErrorNotice,{error:error || failure,retry:()=>{setFailure('');retry();},busy}),
      !catalog && !error && h('p',{role:'status'},'正在加载专家…'),
      catalog && !rows.length && h('p',{role:'status'},'没有匹配的专家'),
      rows.map(row=>h('div',{key:row.id,className:'jsd-expert-picker-row','data-current':row.id===expert?.id},
        h(MenuItemButton,{icon:h(Avatar,{expert:row,small:true}),current:row.id===expert?.id,
          disabled:busy || !row.enabled,onSelect:()=>start(row)},row.name,catalog?.pinned.includes(row.id)?' · 常用':''),
        row.id===expert?.id && action(h(ClearIcon),()=>start(null),{className:'jsd-expert-clear jsd-expert-row-clear',
          role:'menuitem',disabled:busy,'aria-label':'取消选择'+row.name,title:'取消选择'}))),
      expert && h(MenuItemButton,{onSelect:()=>{onClose();show({expert,sessionId});}},'查看当前专家详情'),
      h(MenuItemButton,{separatorBefore:true,onSelect:()=>{onClose();scope.layout.selectPanel(PANEL);}},'↗ 召唤更多专家'),
      sessionId && h('p',{className:'jsd-expert-note'},'切换专家会新开会话'));
  }
  function Selector({sessionId,events}) {
    const {expert,error,retry,loading}=useExpert(sessionId),[open,setOpen]=useState(false);
    const [clearing,setClearing]=useState(false),[clearError,setClearError]=useState('');
    const pending=React.useRef(false);
    const endedTurn=useSyncExternalStore(listener=>events?.subscribe(listener) || (()=>{}),()=>{
      const boundary=events?.getSnapshot().entries.findLast(row=>row.type==='event'
        && ['turn/start','turn/end'].includes(row.event.type))?.event;
      return boundary?.type==='turn/end'?boundary.data.turn:null;
    });
    const [named,setNamed]=useState(null);
    useEffect(()=>{
      setNamed(null);
      if (endedTurn===null || expert || !sessionId) return;
      const controller=new AbortController();
      api('run-state',{session_id:sessionId},controller.signal).then(({run})=>{
        if (!controller.signal.aborted && run?.named_expert?.turn===endedTurn)
          setNamed({sessionId,turn:endedTurn,name:run.named_expert.name});
      }).catch(()=>{});
      return ()=>controller.abort();
    },[sessionId,endedTurn,expert]);
    async function clear() {
      if(pending.current)return;
      pending.current=true;setClearing(true);setClearError('');setOpen(false);
      try {await summon(null);}catch(error){setClearError(feedback(error));}
      finally{pending.current=false;setClearing(false);}
    }
    return h('div',{className:'jsd-expert-selector','data-selected':Boolean(expert)},
      h(Menu,{open,onClose:()=>setOpen(false),side:'top',portal:true,autoFocus:false,listClassName:'jsd-expert-quick-menu',
        anchor:action(h(React.Fragment,null,expert?h(Avatar,{expert,small:true}):h(ExpertIcon),h('span',null,expert?.name || '智能协作'),
          h('svg',{width:10,height:10,viewBox:'0 0 12 12',fill:'none',stroke:'currentColor',strokeWidth:1.2,'aria-hidden':true},
            h('path',{d:'m3 4.5 3 3 3-3',strokeLinecap:'round',strokeLinejoin:'round'}))),
          ()=>setOpen(!open),{disabled:loading || clearing,'aria-label':expert?'当前专家：'+expert.name+'，选择专家':'选择专家','aria-expanded':open})},
        open && h(QuickPicker,{expert,sessionId,onClose:()=>setOpen(false)})),
      expert && action(h(ClearIcon),clear,
        {disabled:loading || clearing,'aria-label':'取消专家选择',title:'取消专家选择',className:'jsd-expert-clear','data-pending':clearing}),
      expert?.enabled===false && h('span',{role:'status'},'已停用'),
      !expert && named?.sessionId===sessionId && named.turn===endedTurn &&
        h('span',{className:'jsd-tool-summary'},'本轮 · '+named.name),
      clearError && action('重试',clear,{title:clearError}),
      error && action('重试',retry,{title:error}));
  }
  function RetryWithExpert({sessionId,callId,onClose}) {
    const {catalog,error}=useCatalog();
    const [expertId,setExpertId]=useState(''),[busy,setBusy]=useState(false),[failure,setFailure]=useState('');
    const pending=React.useRef(false);
    async function submit(event) {
      event.preventDefault();
      if (!expertId || pending.current) return;
      pending.current=true;setBusy(true);setFailure('');
      try {
        const result=await api('experts',{action:'retry',session_id:sessionId,call_id:callId,expert_id:expertId});
        await scope.uiWorkspace.openSession(result.session_id);
        onClose();
      } catch (cause) {
        setFailure(cause.code==='EXPERT_RETRY_UNAVAILABLE'?'本轮仍在运行或原始请求不可用。':feedback(cause));
      } finally {
        pending.current=false;setBusy(false);
      }
    }
    return h('form',{onSubmit:submit,className:'jsd-collaboration-retry'},
      h('select',{'aria-label':'改用专家',value:expertId,disabled:busy || !catalog,onChange:event=>setExpertId(event.target.value)},
        h('option',{value:''},catalog?'选择专家':'正在加载专家…'),
        (catalog?.experts || []).filter(expert=>expert.enabled).map(expert=>h('option',{key:expert.id,value:expert.id},expert.name))),
      h('button',{type:'submit',disabled:busy || !expertId,className:'jsd-expert-button'},busy?'正在重试…':'开始重试'),
      action('取消',onClose,{disabled:busy}),
      (failure || error) && h('span',{role:'alert'},failure || error));
  }
  const statuses={selected:'已参考专家规则',completed:'核对结束',no_evidence:'未取得原文依据',incomplete:'专家核对未完成',stopped:'专家核对未完成',blocked:'前置依据不足',running:'核对中'};
  function displayQuote(text) {
    const labels={endDate:'截止日期',startDate:'开始日期',owner:'负责人'};
    return (text || '').replace(/^([-*]\s*)(endDate|startDate|owner)(?=[:：])/gm,(_,prefix,key)=>prefix+labels[key]);
  }
  function displayGap(gap) {
    return (gap || '').trim().replace(/\b(?:business_search|business_read|business_links|knowledge_search|report_research_finding|collaborate_experts|delegate_research|tool_search|evidence_read|document_read)\b/g,'资料核对');
  }
  const collabIcon=(name,size=16)=>icons[name] && h(icons[name],{size,'aria-hidden':true});
  function collaborationGroups(calls) {
    const experts=new Map();
    // Consultation and delivery can arrive together or as separate calls in one turn.
    function group(name,role) {
      const key=role || name;
      if (!experts.has(key)) experts.set(key,{name:name===role?null:name,role,steps:[],sources:new Map(),gaps:new Set(),records:false});
      return experts.get(key);
    }
    for (const call of calls.values()) {
      const rows=call.meta?.collaboration ? call.meta.tasks || [] : [];
      for (const row of rows) {
        group(row.name,row.role).steps.push({status:row.status,reason:row.stop_reason,task:row.task});
      }
      const excerpts=rows.flatMap(row=>(row.sources||[]).map(src=>({...src,expert:row.name})));
      for (const item of [...call.findings,...excerpts]) {
        const expert=group(item.expert,rows.find(row=>row.name===item.expert)?.role);
        if (internalRecord(item.url)) {
          expert.records=true;
          if(!rows.length && !expert.steps.length)expert.steps.push({status:call.finished?'incomplete':'running'});
          continue;
        }
        if (item.gap?.trim()) expert.gaps.add(item.gap.trim());
        const key=item.url || item.evidence_id;
        if (!key || !item.quote?.trim()) continue;
        if (!expert.sources.has(key)) expert.sources.set(key,{title:item.title,url:item.url,quotes:new Set()});
        expert.sources.get(key).quotes.add(item.quote);
        if (!rows.length && !expert.steps.length) expert.steps.push({status:call.finished?'incomplete':'running'});
      }
    }
    return experts;
  }
  function outcome(steps,count,pending,records) {
    const checks=steps.filter(step=>step.status!=='selected');
    if (!checks.length) return statuses.selected;
    if (checks.some(s=>s.status==='running'))return statuses.running;
    const unfinished=checks.find(s=>!['completed','no_evidence'].includes(s.status));
    if(unfinished) return (unfinished.reason==='timeout'?'核对超时':statuses[unfinished.status]||statuses.incomplete)
      +(count?' · 已取得 '+count+' 个来源':'');
    if(count)return '已核对 · '+count+' 个来源'+(pending || checks.some(s=>s.status==='no_evidence')?'，仍有待确认项':'');
    if(records)return '已核对业务记录';
    return checks.some(s=>s.status==='no_evidence')?statuses.no_evidence:'核对结束，暂无可展示原文';
  }
  function CollaborationQuote({quote}) {
    const text=displayQuote(quote);
    const fields=text.trim().replace(/\r?\n…(?=\r?\n|$)/g,' …').split(/\r?\n/)
      .map(line=>line.match(/^[-*]\s+([^:：]{1,12})[:：]\s*(.+)$/));
    if (fields.length<2 || !fields.every(Boolean)) return h('p',null,text);
    return h('dl',null,fields.map(([,label,value],i)=>h(React.Fragment,{key:i},
      h('dt',null,label),h('dd',null,value))));
  }
  function CollaborationSources({sources}) {
    if (!sources.size) return null;
    const items=[...sources.values()];
    return h('div',{className:'jsd-collab-sources'},
      items.map(({title,url,quotes},i)=>h('div',{key:i,className:'jsd-collab-excerpt'},
        h('strong',null,title || '原文摘录'),
        [...quotes].map((quote,j)=>h(CollaborationQuote,{key:j,quote})),
        /^(?:https?:\/\/|\/(?!\/))/.test(url) && h('a',{href:url,target:'_blank',rel:'noreferrer'},
          collabIcon('link',14),'打开原件'))));
  }
  function CollaborationGaps({gaps,answers}) {
    const pending=[...gaps].filter(gap=>!answers.some(text=>text.includes(gap))).flatMap(gap=>{
      const text=displayGap(gap);
      const list=text.split(/[；;\n]\s*(?=\d+[)）])/);
      return list.length>1 && /^1[)）]/.test(text)?list.map(line=>line.replace(/^\d+[)）]\s*/,'')):[text];
    });
    return pending.length>0 && h('div',{className:'jsd-collab-gap'},
      h('strong',null,'待核对'),
      pending.length===1?h('p',null,pending[0]):h('ol',null,pending.map((text,i)=>h('li',{key:i},text))));
  }
  function CollaborationSummary({turn,events}) {
    const read=()=>events?.getSnapshot();
    const snapshot=useSyncExternalStore(listener=>events?.subscribe(listener) || (()=>{}),read,read);
    const calls=new Map();
    const answers=[];
    for (const entry of snapshot?.entries || []) {
      if (entry.type!=='event') continue;
      const {type,data}=entry.event;
      if (type==='assistant/message' && data.turn===turn.turn)
        for (const part of data.message?.content || []) if (part.type==='text') answers.push(part.text);
      if (type==='tool/call' && data.turn===turn.turn && ['collaborate_experts','delegate_research'].includes(data.name))
        calls.set(data.callId,{findings:[]});
      if (type==='tool/result') {
        const call=calls.get(data.message?.toolCallId);
        if (call) {call.meta=data.meta;call.finished=true;}
      }
      if (type==='plugin:jsd-aird/research-finding' && data.turn===turn.turn) calls.get(data.callId)?.findings.push(data);
    }
    const groups=collaborationGroups(calls);
    if (!groups.size) return null;
    return h('section',{className:'jsd-collab-summary','aria-label':'专家协作'},
      [...groups].map(([id,{name,role,steps,sources,gaps,records}])=>{
        const pending=[...gaps].some(gap=>!answers.some(text=>text.includes(gap)));
        const label=outcome(steps,sources.size,pending,records);
        if(records && !sources.size && !pending && steps.every(step=>!step.reason))
          return h('div',{key:id,className:'jsd-collab-line'},
            h('span',{className:'jsd-collab-identity'},
              role?.endsWith('-assistant') || role==='materials-advisor'?h(Avatar,{expert:{id:role},small:true}):collabIcon('team',20),
              h('strong',null,name || '协作专家')),
            h('span',{className:'jsd-collab-result'},label));
        return h('details',{key:id,className:'jsd-collab-group'},
          h('summary',{className:'jsd-collab-line'},
            h('span',{className:'jsd-collab-identity'},
              role?.endsWith('-assistant') || role==='materials-advisor'?h(Avatar,{expert:{id:role},small:true}):collabIcon('team',20),
              h('strong',null,name || '协作专家')),
            h('span',{className:'jsd-collab-result'},label),
            h('span',{className:'jsd-collab-chevron'},collabIcon('expand'))),
          h('div',{className:'jsd-collab-process'},steps.map((step,index)=>{
            const reason=step.reason==='timeout'?'超时':step.reason==='cancelled'?'已取消':'';
            return h('div',{key:index},statuses[step.status]||statuses.incomplete,
              reason?'（'+reason+'）':'',step.status!=='selected' && step.task?.trim() ? h('p',null,displayGap(step.task)) : null);
          })),
          h(CollaborationSources,{sources}),
          h(CollaborationGaps,{gaps,answers}));
      }));
  }
  scope.slots.inject('conversation.chat.turnTail',()=>scope.slots.register({
    name:'conversation.chat.turnTail',id:'enterprise-collaboration-summary',
    inject:sessionId=>({events:scope.sessions.binding?.(sessionId)?.eventSource}),
  },CollaborationSummary));
  function CollaborationResult({block,phase,sessionId,callId,useDisclosure,events}) {
    const {expanded,toggle}=useDisclosure();
    const [choosing,setChoosing]=useState(false);
    const getSnapshot=()=>events?.getSnapshot();
    const snapshot=useSyncExternalStore(listener=>events?.subscribe(listener) || (()=>{}),getSnapshot,getSnapshot);
    const findings=(snapshot?.entries || []).filter(row=>row.type==='event'
      && row.event.type==='plugin:jsd-aird/research-finding' && row.event.data.callId===callId).map(row=>row.event.data);
    const rows=phase==='result' && block.meta?.collaboration && Array.isArray(block.meta.tasks)?block.meta.tasks:[];
    const status=statuses;
    const mode=rows.length ? block.meta.mode : undefined;
    const title=mode==='consult'?'已加载专家规则':mode==='delegate'?'已委派专家':
      mode==='parallel' || mode==='sequence'?'专家协作':'智能协作';
    return h(React.Fragment,null,h(DisclosureRow,{className:'jsd-business-tool',contentClassName:'jsd-tool-header',
      contentLayoutClassName:'jsd-tool-header-content',title,open:expanded,onToggle:toggle,
      expandable:phase==='result',expandOnRowClick:true,running:phase!=='result',
      collapsedContent:h('span',{className:'jsd-tool-summary'},rows.length?' · '+rows.map(row=>
        ['completed','selected'].includes(row.status)?row.name:row.name+'（'+(status[row.status] || '未完成')+'）').join('、'):
        phase==='result'?' · 未完成':' · 处理中')},
      h('div',{className:'jsd-tool-content'},rows.map((row,index)=>h('section',{key:index},
        h('strong',null,row.name+' · '+(status[row.status] || '未完成')),
        !/[a-z]+_[a-z]+/i.test(row.task || '') && h('p',null,row.task))),
        block.meta?.retryable && (choosing?h(RetryWithExpert,{sessionId,callId,onClose:()=>setChoosing(false)}):
          action('换专家在新会话重试',()=>setChoosing(true),{disabled:!sessionId})))),
      findings.filter(item=>!internalRecord(item.url)).map(item=>h('blockquote',{key:item.evidence_id+item.quote},
        h('strong',null,item.expert+' · 原文摘录'),
        h('p',{style:{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}},displayQuote(item.quote)),
        item.gap && h('p',null,'待核对 · '+displayGap(item.gap)),
        /^(?:https?:\/\/|\/(?!\/))/.test(item.url) ? h('a',{href:item.url,target:'_blank',rel:'noreferrer'},item.title) : item.title)));
  }
  scope.slots.inject('main',()=>scope.slots.register({name:'main',key:PANEL},ExpertCenter));
  scope.slots.inject('sidebar.panellist',()=>scope.slots.register({name:'sidebar.panellist',id:PANEL,order:-20,label:()=> '专家中心'},ExpertIcon));
  scope.slots.inject('shell.overlay',()=>scope.slots.register({name:'shell.overlay',id:PANEL},Overlay));
  scope.slots.inject('conversation.input.left',()=>scope.slots.register({name:'conversation.input.left',id:'enterprise-expert-selector',order:-20,
    inject:sessionId=>({sessionId,events:scope.sessions.binding?.(sessionId)?.eventSource}),
  },Selector));
  if (DisclosureRow) for (const key of ['collaborate_experts','delegate_research'])
    scope.slots.inject('tool.call.toolview',()=>scope.slots.register({
      name:'tool.call.toolview',key,inject:sessionId=>({sessionId,events:scope.sessions.binding?.(sessionId)?.eventSource}),
    },CollaborationResult));
  return {useExpert,startTask:id=>tasks.startWorkbenchTask(id,summon),fillTask:(sessionId,prompt)=>{
    const binding=scope.sessions.binding(sessionId);
    if(!binding || scope.conversation.input.requestDraftInitialization(binding,{prompt,whenDraftExists:'append'})!=='applied')return false;
    scope.conversation.input.for(scope.sessions.scope(sessionId)).focus();return true;
  }};
}
;return {registerExpertsUI};})();
  const addUsage = (()=>{const fields=['uncachedInputTokens','cacheReadTokens','cacheWriteTokens','outputTokens'];

function addUsage(main,extra) {
  if (!extra) return main;
  const result={...main};
  for (const key of fields) result[key]=(main?.[key]??0)+extra[key];
  result.totalTokens=fields.reduce((sum,key)=>sum+result[key],0);
  return result;
}

// The client supplies only the parent session. Never accept child IDs or
// attribute an old catalog replay to a subsequent turn.
async function expertUsage(events,readProjection,streamUsage) {
  const children=new Map(),turns={},main=new Map();
  let turn;
  for (const {type,data} of events) {
    if (type==='turn/start') turn=data.turn;
    if (type==='turn/end') turn=undefined;
    // Native turn usage is absent when the router started with a tool-only
    // step. Mirror token-meter's same-step replacement and retry boundary.
    if (turn!==undefined && data?.turn===turn && ['assistant/message','assistant/attempt','llm/retry-started'].includes(type)) {
      if(!main.has(turn))main.set(turn,new Map());
      const samples=main.get(turn);
      if(type==='llm/retry-started') {
        if(samples.has(data.step)) {
          samples.set(Symbol(),samples.get(data.step));
          samples.delete(data.step);
        }
      } else {
        const u=data.usage ?? streamUsage?.(data.stream||[]);
        if(u) samples.set(data.step,{uncachedInputTokens:u.inputTokens,outputTokens:u.outputTokens,
          cacheReadTokens:u.cacheReadTokens??0,cacheWriteTokens:u.cacheWriteTokens??0});
      }
    }
    if (type==='subagent/catalog' && Number.isSafeInteger(turn)
        && /^session-research-child-[a-f0-9-]{36}$/i.test(data.childId) && !children.has(data.childId))
      children.set(data.childId,turn);
  }
  const queue=children.entries();
  async function collect() {
    for (const [id,n] of queue) {
      const row=turns[n]??={};
      let usage;
      try { usage=(await readProjection(id))?.values?.tokenUsage; }
      catch { /* A removed or unavailable child must not mask the main usage. */ }
      if (!fields.every(k=>Number.isSafeInteger(usage?.[k]) && usage[k]>=0)) row.partial=true;
      else row.usage=addUsage(row.usage,usage);
    }
  }
  await Promise.all([collect(),collect()]);
  const total={};
  for (const [n,row] of Object.entries(turns)) {
    for (const sample of main.get(Number(n))?.values()||[]) row.main=addUsage(row.main,sample);
    if (row.usage) total.usage=addUsage(total.usage,row.usage);
    if (row.partial) total.partial=true;
  }
  return {turns,total};
}
;return addUsage;})();
  const tasks = (()=>{/** Task entries reuse existing expert identities and never install schedules. */
const workbenchTasks = Object.freeze([
  {id:'experiment-records',title:'整理资料',description:'把实验记录与表格整理成清楚、可核对的数据。',expertId:'experiment-assistant',expertName:'数据整理助理',prompt:'请整理我提供的资料。实验记录提取配方、工艺、样品和测试结果，普通表格核对字段、编号和单位；保留原始值与来源，列出缺失、重复和冲突。按资料类型选择整理方式，不覆盖原件，不自动审核或发布。'},
  {id:'materials',title:'分析实验',description:'比较配方与测试结果，梳理差异和验证方向。',expertId:'materials-advisor',expertName:'材料研发助理',prompt:'请结合我提供的实验、配方或工艺分析当前问题。明确目标和比较基准，核对样品、版本及测试条件是否可比，区分事实、原因假设与建议，按需要提出有判断标准的验证方案。不编造实测，不自动创建或发布实验。'},
  {id:'literature',title:'研读文献',description:'提炼论文与专利的技术路线、关键条件和依据。',expertId:'materials-advisor',expertName:'材料研发助理',prompt:'请研读我提供的论文、专利或技术资料，整理材料体系、技术路线、关键条件及原文支持的结论；多份资料先核对可比性，保留出处并说明局限。不把摘要当作已读全文，不将文献结论当作当前样品的实测。'},
  {id:'project',title:'推进项目',description:'梳理项目进展、关键卡点和下一步行动。',expertId:'project-assistant',expertName:'项目助理',prompt:'请梳理我指定项目的进展，结合客户要求、任务与关联实验，列出已核实成果、关键卡点、验证缺口及优先行动。说明判断依据，责任人和期限只引用已有记录，不修改项目状态。'},
].map(task=>Object.freeze(task)));

function startWorkbenchTask(id,summon) {
  const task=workbenchTasks.find(item=>item.id===id);
  if(!task)throw new Error('未知任务，请刷新工作台。');
  return summon({id:task.expertId},task.prompt);
}

/** Expert suggestions come from the authorized expert catalog, not a shared list. */
function tasksForExpert(expert) {
  if (!expert) return workbenchTasks;
  const examples = (expert.examples || []).filter(text => typeof text === 'string' && text.trim());
  const configured=(expert.starter_tasks || []).filter(task=>task?.title?.trim() && task?.prompt?.trim());
  const fallback=examples.map(prompt=>({title:prompt,description:expert.summary || '',prompt}));
  for(const capability of expert.capabilities || []) fallback.push({title:capability,description:expert.summary || '',
    prompt:`请围绕“${capability}”处理当前任务，依据已有资料说明结果、缺项和下一步。`});
  for(const title of ['梳理当前问题','核对资料依据','分析重点差异','整理下一步行动'])
    fallback.push({title,description:expert.summary || '',prompt:`请结合${expert.name}的专业职责，${title}，保留事实依据和待确认事项。`});
  return [...configured,...fallback].slice(0,4).map((task,index)=>({
    ...task,id:`expert-${expert.id}-${index}`,expertId:expert.id,expertName:expert.name,
  }));
}
;return {workbenchTasks,startWorkbenchTask,tasksForExpert};})();
  const spectrumUI = (()=>{const {sha256Hex}=browserCrypto;

/** Recover selections from the live semantic draft, including after session navigation. */
function spectrumDraftSelection(draft, attachments = []) {
  const selected = new Map(), owned = new Set();
  for (const occurrence of draft.references || draft.occurrences || []) {
    let value;
    try {value = JSON.parse(occurrence.ref);} catch {continue;}
    const ref = value?.ref;
    if (ref?.kind !== 'SPECTRUM' || typeof ref.resource_id !== 'string' || !Array.isArray(ref.pages)) continue;
    let item = selected.get(ref.resource_id);
    if (!item) {item = {id:ref.resource_id, versionId:ref.version_id, pages:[], files:{}}; selected.set(item.id, item);}
    for (const page of ref.pages) if (!item.pages.includes(page)) item.pages.push(page);
    for (const attachment of attachments) {
      const declared = Array.isArray(value.spectrumFiles) && value.spectrumFiles.find(file => file?.id === attachment.id && ref.pages.includes(file.page));
      // References created before ownership metadata used this exact generated suffix.
      const page = declared?.page ?? ref.pages.find(page => attachment.file?.name?.endsWith('-' + ref.resource_id.slice(0,8) + '-第' + page + '页.png'));
      if (page !== undefined) {item.files[page] = attachment.id; owned.add(attachment.id);}
    }
  }
  return {selection:[...selected.values()], attachmentIds:[...owned]};
}

/** Keep model images attached, but present their source once through the reference. */
function spectrumAttachmentPresentation(draft, attachments) {
  const owned = new Set(spectrumDraftSelection(draft, attachments).attachmentIds);
  return {owned, visible:attachments.filter(item => !owned.has(item.id))};
}

/** Wrap the native attachment seat without changing uploads, drag/drop or submission. */
function registerSpectrumAttachments(scope, {React}) {
  if (!scope.slots.entries || !scope.slots.subscribe) return;
  const id = 'enterprise-spectrum-attachments';
  scope.slots.inject('conversation.input.attachments', () => {
    let current, dispose;
    function sync() {
      const entry = scope.slots.entries('conversation.input.attachments').find(item => item.options.id !== id);
      if (entry === current) return;
      current = entry;
      dispose?.(); dispose = undefined;
      if (!entry) return;
      function Attachments(props) {
        const binding = scope.sessions.binding(props.spectrumSessionId);
        const shell = binding && scope.conversation.input.shellFor(binding);
        const snapshot = React.useSyncExternalStore(
          listener => shell ? shell.state.subscribe(listener) : () => {},
          () => shell ? shell.state.getSnapshot() : null);
        const {owned, visible} = spectrumAttachmentPresentation(shell?.draftSnapshot || {}, props.attachments);
        const previous = React.useRef(new Set());
        React.useEffect(() => {
          if (snapshot?.phase !== 'plain') return;
          const live = new Set(props.attachments.map(item => item.id));
          for (const attachmentId of previous.current) {
            if (!owned.has(attachmentId) && live.has(attachmentId)) {
              shell.removeAttachment(attachmentId);
              scope.conversation.releaseDraftAttachment(attachmentId);
            }
          }
          previous.current = owned;
        }, [snapshot, props.attachments, shell]);
        return React.createElement(entry.component, {...props, attachments:visible});
      }
      dispose = scope.slots.register({name:'conversation.input.attachments', id, priority:-1000,
        store:entry.store, locale:entry.locale,
        inject:sessionId => ({...(entry.inject?.(sessionId) || {}), spectrumSessionId:sessionId})}, Attachments);
    }
    const unsubscribe = scope.slots.subscribe('conversation.input.attachments', sync);
    sync();
    return () => {unsubscribe(); dispose?.();};
  });
}

function replaceSpectrumReferences(draft, references) {
  return replaceBusinessReferences(draft, 'SPECTRUM', references);
}

/** Replace references of one kind and preserve the other semantic draft offsets. */
function replaceBusinessReferences(draft, kind, references) {
  const removed = draft.references.filter(item => {
    try {
      const ref = JSON.parse(item.ref)?.ref;
      return ref?.kind === kind && !ref.only;
    } catch {return false;}
  });
  const inserted = references.map(item => item.clipboardText).join(' ');
  const shift = offset => offset + removed.reduce((sum, item, index) => sum +
    (item.offset < offset ? (index === 0 ? inserted.length : 0) - item.length : 0), 0);
  let text = draft.text, insertion = removed[0]?.offset;
  if (removed.length) {
    for (let index=removed.length-1; index>=0; index--) {
      const item = removed[index];
      text = text.slice(0,item.offset) + (index === 0 ? inserted : '') + text.slice(item.offset + item.length);
    }
  } else if (inserted) {
    if (text && !/\s$/.test(text)) text += ' ';
    insertion = text.length; text += inserted + ' ';
  }
  const kept = draft.references.filter(item => !removed.includes(item)).map(item => ({...item, offset:shift(item.offset)}));
  const quotes = draft.quotes?.map(item => ({...item, offset:shift(item.offset)}));
  for (const item of references) {
    kept.push({...item, offset:insertion, length:item.clipboardText.length});
    insertion += item.clipboardText.length + 1;
  }
  return {...draft, text, references:kept.sort((a,b) => a.offset-b.offset), ...(quotes ? {quotes} : {})};
}

/** A source is a readable original page, with the fields needed to interpret it. */
function SpectrumResourceBody({React, value}) {
  const h = React.createElement, facts = value.spectrum || {};
  const fields = [['样品', facts.sampleName], ['批号', facts.batchNo], ['测试条件', facts.testConditions], ['原文件', facts.originalName]]
    .filter(([, value]) => typeof value === 'string' && value.trim());
  function Page({item}) {
    const [failed, setFailed] = React.useState(false), url = item.source.anchor.read_path;
    return h('figure', {className:'jsd-spectrum-source-page'},
      h('figcaption', null, '原图第 ' + item.source.anchor.page_no + ' 页', h('a', {href:url}, '放大查看')),
      failed ? h('p', {role:'alert'}, '页面暂时无法显示，请重新打开或检查访问权限。') :
        h('a', {href:url, 'aria-label':'放大查看第 ' + item.source.anchor.page_no + ' 页'},
          h('img', {src:url, alt:value.title + '，原始第 ' + item.source.anchor.page_no + ' 页', onError:() => setFailed(true)})));
  }
  return h('article', {className:'jsd-resource jsd-spectrum-source'}, h('h2', null, facts.title || value.title),
    h('p', {className:'jsd-spectrum-hint'}, '分析引用的原始图谱，可核对页面内容与测试条件。'),
    fields.length > 0 && h('dl', {className:'jsd-spectrum-facts'}, fields.flatMap(([label, text]) => [h('dt',{key:label},label),h('dd',{key:label+'-value'},text)])),
    facts.testMethodSnapshot && h('p', {className:'jsd-spectrum-hint'}, '当次条件快照' + (facts.testMethodSnapshot.presetName ? ' · ' + facts.testMethodSnapshot.presetName + ' · V' + facts.testMethodSnapshot.presetRevision : ' · 手工登记')),
    Array.isArray(facts.conditionWarnings) && facts.conditionWarnings.filter(text => typeof text === 'string').map((text, index) => h('p', {key:'condition-warning-' + index, className:'jsd-spectrum-hint'}, text)),
    (value.candidates || []).map(item => h(Page, {key:item.source.anchor.page_no, item})),
    h('a', {href:'/spectrum/view?chartId=' + value.ref.resource_id, target:'_blank', rel:'noopener'}, '在图谱中心查看'));
}

function ResourceSelectionDialog({
  React, icons = {}, search, filter, advancedFilters, filterCount, canReset, onReset,
  listLabel, loading, loadingLabel, emptyLabel,
  rows, totalLabel, pageSelection, page, setPage, hasNextPage, selectionCount, busy,
  confirmLabel, confirmDisabled, onConfirm, onClose, error, onRetry, selectionError, selectionNotice,
}) {
  const h = React.createElement;
  const [filtersOpen, setFiltersOpen] = React.useState(false);
  const filtersId = React.useId();
  const button = (label, onClick, {className = '', ...props} = {}) => h('button', {
    type:'button', onClick, className:'jsd-expert-button ' + className, ...props,
  }, label);
  const icon = (Component, fallback) => Component ? h(Component, {size:16, 'aria-hidden':true}) : fallback;
  const paging = page > 1 || hasNextPage;
  const selectedOnPage = rows.filter(row => row.checked).length;
  const allOnPage = selectedOnPage > 0 && selectedOnPage === (pageSelection?.total ?? rows.length);
  const clearPage = allOnPage || (selectedOnPage > 0 && !pageSelection?.canAdd);
  return h(React.Fragment, null,
    h('div', {className:'jsd-spectrum-workspace'},
      h('div', {className:'jsd-spectrum-filters'},
        h('div', {className:'jsd-spectrum-search'},
          icons.search && icon(icons.search),
          h('input', {type:'search', disabled:busy, 'data-modal-autofocus':'', ...search})),
        filter,
        h('div', {className:'jsd-spectrum-filter-actions'},
          advancedFilters.length > 0 && button(h(React.Fragment, null, icons.filters && icon(icons.filters), '筛选',
            filterCount > 0 && h('span', {className:'jsd-spectrum-filter-count'}, filterCount)),
          () => setFiltersOpen(open => !open),
          {className:'jsd-spectrum-filter-toggle', 'aria-expanded':filtersOpen, 'aria-controls':filtersId, disabled:busy}),
          button(icon(icons.reset, '重置'), onReset, {'aria-label':'重置筛选', title:'重置筛选', disabled:busy || !canReset}))),
      h('div', {id:filtersId, className:'jsd-spectrum-filter-fields', hidden:!filtersOpen},
        advancedFilters.map(({label, control, group}) => group
          ? h('fieldset', {key:label, className:'jsd-spectrum-filter-group'}, h('legend', null, label),
            h('div', null, control))
          : h('label', {key:label}, h('span', null, label), control))),
      error && h('div', {role:'alert', className:'jsd-spectrum-notice'}, h('span', null, error),
        onRetry && button('重试', onRetry, {disabled:busy})),
      h('section', {className:'jsd-spectrum-results', 'data-compact':rows.length <= 2 && !paging, 'aria-label':listLabel, 'aria-busy':loading},
        h('header', {className:'jsd-spectrum-pane-header'},
          pageSelection && h('input', {type:'checkbox', className:'jsd-spectrum-page-checkbox',
            'aria-label':'全选本页', checked:allOnPage,
            ref:input => {if (input) input.indeterminate = selectedOnPage > 0 && !allOnPage;},
            disabled:busy || loading || pageSelection.disabled || (!clearPage && !pageSelection.canAdd),
            onChange:clearPage ? pageSelection.clear : pageSelection.add}),
          h('h3', null, listLabel), h('span', {className:'jsd-spectrum-results-total'}, totalLabel)),
        h('div', {className:'jsd-spectrum-chart-list'},
          loading ? h('p', {className:'jsd-spectrum-empty', role:'status'}, loadingLabel) :
            !rows.length ? emptyLabel && h('p', {className:'jsd-spectrum-empty'}, emptyLabel) :
              rows.map(({id, title, description, checked, disabled, onToggle}) =>
                h('label', {key:id, className:'jsd-spectrum-chart', 'data-selected':checked},
                  h('input', {type:'checkbox', checked, disabled:busy || disabled, onChange:onToggle}),
                  h('span', null, h('strong', null, title), description && h('small', null, description))))),
        paging && h('nav', {className:'jsd-spectrum-pagination', 'aria-label':'搜索结果分页'},
          button(icon(icons.previous, '上一页'), () => setPage(page - 1),
            {disabled:busy || loading || page <= 1, 'aria-label':'上一页', title:'上一页'}),
          h('span', {'aria-current':'page'}, page),
          button(icon(icons.next, '下一页'), () => setPage(page + 1),
            {disabled:busy || loading || !hasNextPage, 'aria-label':'下一页', title:'下一页'})))),
    h('footer', {className:'jsd-spectrum-footer'},
      h('div', {className:'jsd-spectrum-footer-summary'}, h('span', {'aria-live':'polite'}, selectionCount),
        selectionError ? h('span', {role:'alert'}, selectionError) :
          selectionNotice && h('span', {role:'status'}, selectionNotice)),
      h('div', {className:'jsd-spectrum-actions'},
        button('取消', onClose, {disabled:busy}),
        button(confirmLabel, onConfirm, {className:'jsd-expert-primary', disabled:busy || confirmDisabled}))));
}

/** Spectrum selection enriches the native composer; submission and history stay native. */
function spectrumPickerSource(scope, {React, api, marker, icons, show}) {
  const h = React.createElement, {useEffect, useState} = React;
  registerSpectrumAttachments(scope, {React});
  const limit = 20, chartLimit = 12;
  const allPages = chart => Array.from({length:chart.pageCount}, (_,index) => index + 1);
  let entry = null;
  try {
    const value = new URL(location.href).searchParams.get('spectrum');
    if (value !== null) {
      const ids = value ? value.split(',') : [];
      if (ids.length > 12 || ids.some(id => !/^[a-f0-9-]{36}$/i.test(id))) throw new Error('INVALID_SPECTRUM_SELECTION');
      entry = [...new Set(ids)];
    }
  } catch { entry = []; }
  let launch;
  async function business(path, signal) {
    const response = await fetch('/api/v1/spc/' + path, {credentials:'same-origin', signal, cache:'no-store'});
    const result = await response.json().catch(() => ({}));
    if (!response.ok || result.success === false) throw new Error(result.message || '图谱暂不可读取，请检查访问权限后重试。');
    return result.data;
  }
  const selectionFromDraft = draft => spectrumDraftSelection(draft).selection.map(({id, versionId}) => ({id, versionId}));
  scope.effect(() => scope.inputTriggers.registerSource({
    trigger:'@', name:'图谱', order:1,
    async candidates(_session, {query, quoted, signal}) {
      if (quoted) return [];
      const params = new URLSearchParams({keyword:query.trim(), status:'READY', page:'1', size:'8'});
      const result = await business('charts?' + params, signal);
      return (result.items || []).map(chart => ({
        name:chart.title, icon:'file',
        description:[chart.sampleName, chart.batchNo, chart.pageCount + ' 页'].filter(Boolean).join(' · '),
        value:JSON.stringify({id:chart.id, versionId:chart.sha256}),
      }));
    },
    onPick({candidate, session:{sessionId}}) {
      const binding = scope.sessions.binding(sessionId);
      const shell = binding && scope.conversation.input.shellFor(binding);
      if (shell?.state.getSnapshot().phase !== 'plain') return;
      const selected = JSON.parse(candidate.value);
      const existing = selectionFromDraft(shell.draftSnapshot).filter(item => item.id !== selected.id);
      show(sessionId, 'spectrum', [...existing, selected], candidate.name);
      return {text:''};
    },
  }));
  const button = (label, onClick, props = {}) => h('button', {type:'button', onClick, ...props,
    className:'jsd-expert-button ' + (props.className || '')}, label);

  function Entry() {
    const [error, setError] = useState(''), [attempt, retry] = useState(0);
    useEffect(() => {
      if (entry === null) return;
      let alive = true;
      launch ||= api('experts', {action:'summon', expert_id:'spectrum-assistant'}).catch(error => {launch = null; throw error;});
      launch.then(async value => {
        if (!alive) return;
        const initialSelection = entry.map(id => ({id}));
        entry = null;
        const url = new URL(location.href); url.searchParams.delete('spectrum');
        history.replaceState(history.state, '', url.pathname + url.search + url.hash);
        show(value.session_id, 'spectrum', initialSelection);
        await scope.uiWorkspace.openSession(value.session_id);
      }).catch(error => {if (alive) setError(error.message);});
      return () => {alive = false;};
    }, [attempt]);
    return error && h('div', {className:'jsd-spectrum-entry-error', role:'alert'}, error,
      button('重试', () => {setError(''); retry(value => value + 1);}));
  }

  function Picker({sessionId, initialSelection, initialQuery = '', onBusyChange, onClose}) {
    const [rows, setRows] = useState([]), [selected, setSelected] = useState({});
    const [query, setQuery] = useState(initialQuery), [category, setCategory] = useState(''), [categories, setCategories] = useState([]);
    const [sampleName, setSampleName] = useState(''), [batchNo, setBatchNo] = useState('');
    const [page, setPage] = useState(1), [total, setTotal] = useState(0);
    const [loading, setLoading] = useState(true), [initializing, setInitializing] = useState(true);
    const [busy, setBusy] = useState(false), [error, setError] = useState(''), [attempt, retry] = useState(0);
    const [selectionNotice, setSelectionNotice] = useState('');
    const initialized = React.useRef(false);
    useEffect(() => {
      const controller = new AbortController();
      Promise.all([business('categories', controller.signal), Promise.all(initialSelection.map(item => business('charts/' + item.id, controller.signal)))])
        .then(([groups, charts]) => {
          if (controller.signal.aborted) return;
          setCategories(groups || []);
          if (!initialized.current) {
            const changed = charts.some(chart => initialSelection.find(item => item.id === chart.id)?.versionId && initialSelection.find(item => item.id === chart.id).versionId !== chart.sha256);
            setSelected(Object.fromEntries(charts.filter(chart => {
              const previous = initialSelection.find(item => item.id === chart.id);
              return !previous.versionId || previous.versionId === chart.sha256;
            }).map(chart => [chart.id, chart])));
            if (changed) setError('部分图谱原文件已更新，请重新勾选后确认。');
            initialized.current = true;
          }
          setInitializing(false);
        }).catch(error => {if (!controller.signal.aborted) {setError(error.message); setInitializing(false);}});
      return () => controller.abort();
    }, [initialSelection, attempt]);
    useEffect(() => {
      const controller = new AbortController(); setLoading(true);
      const timer = setTimeout(() => {
        const params = new URLSearchParams({keyword:query.trim(), status:'READY', page:String(page), size:'30'});
        if (category) params.set('categoryId', category);
        if (sampleName.trim()) params.set('sampleName', sampleName.trim());
        if (batchNo.trim()) params.set('batchNo', batchNo.trim());
        business('charts?' + params, controller.signal).then(value => {
          if (!controller.signal.aborted) {setRows(value.items || []); setTotal(value.total || 0); setLoading(false);}
        }).catch(error => {if (!controller.signal.aborted) {setError(error.message); setRows([]); setTotal(0); setLoading(false);}});
      }, 180);
      return () => {clearTimeout(timer); controller.abort();};
    }, [query, category, sampleName, batchNo, page, attempt]);
    const selectedCharts = Object.values(selected);
    const count = selectedCharts.reduce((sum, chart) => sum + chart.pageCount, 0);
    const chartCount = selectedCharts.length;
    const binding = scope.sessions.binding(sessionId);
    const shell = binding && scope.conversation.input.shellFor(binding);
    const attachmentIds = shell?.state.getSnapshot().attachmentIds ?? [];
    const spectrumIds = spectrumDraftSelection(shell?.draftSnapshot ?? {},
      scope.conversation.resolveDraftAttachments(attachmentIds)).attachmentIds;
    const remainingPages = limit - (attachmentIds.length - spectrumIds.length) - count;
    const selectionError = chartCount > chartLimit ? '一次最多选择 12 张图谱，请减少选择。'
      : remainingPages < 0 && '图谱图片和其他附件合计最多 20 个，请减少选择。';
    const confirmDisabled = initializing || (!count && !initialSelection.length) || Boolean(selectionError)
      || selectedCharts.some(chart => !chart.pageCount);
    const toggle = chart => {
      setError(''); setSelectionNotice('');
      if (selected[chart.id]) {
        const next = {...selected};
        delete next[chart.id];
        setSelected(next);
      } else if (chartCount >= chartLimit) {
        setSelectionNotice('一次最多选择 12 张图谱。');
      } else if (!chart.pageCount || chart.pageCount > remainingPages) {
        setSelectionNotice(chart.pageCount ? '此图谱超出剩余页数。' : '此图谱没有可用页面。');
      } else {
        setSelected({...selected, [chart.id]:chart});
      }
    };
    let freePages = remainingPages;
    let freeCharts = chartLimit - chartCount;
    const unselected = rows.filter(chart => !selected[chart.id]);
    const additions = unselected.filter(chart => {
      if (freeCharts <= 0 || !chart.pageCount || chart.pageCount > freePages) return false;
      freeCharts--;
      freePages -= chart.pageCount;
      return true;
    });
    const pageSelection = {
      disabled:initializing,
      canAdd:additions.length > 0,
      add:() => {
        setError('');
        setSelectionNotice(additions.length < unselected.length ? '部分图谱超出剩余张数或页数。' : '');
        setSelected({...selected, ...Object.fromEntries(additions.map(chart => [chart.id, chart]))});
      },
      clear:() => {
        setError(''); setSelectionNotice('');
        const next = {...selected};
        for (const chart of rows) delete next[chart.id];
        setSelected(next);
      },
    };
    async function attach() {
      if (busy || confirmDisabled) return;
      setBusy(true); onBusyChange(true); setError('');
      let drafts = [], reference;
      try {
        reference = scope.sessions.retain(sessionId, {source:'spectrum-selection'});
        const binding = await reference.ready;
        if (!binding) throw new Error('工作台会话已关闭，请重新打开后添加。');
        const shell = scope.conversation.input.shellFor(binding);
        if (shell.state.getSnapshot().phase !== 'plain') throw new Error('请等待当前消息发送完成后添加图谱。');
        const before = shell.state.getSnapshot();
        const previous = spectrumDraftSelection(shell.draftSnapshot, scope.conversation.resolveDraftAttachments(before.attachmentIds));
        if (before.attachmentIds.length - previous.attachmentIds.length + count > limit) throw new Error('图片和附件合计最多 20 个，请减少选择。');
        const files = [], resources = [], fileOwners = [], reused = new Set();
        for (const chart of selectedCharts) {
          const value = await api('resource', {ref:{kind:'SPECTRUM', resource_id:chart.id, version_id:chart.sha256, pages:allPages(chart)}});
          const resource = {value, spectrumFiles:[]}; resources.push(resource);
          for (const candidate of value.candidates) {
            const page = candidate.source.anchor.page_no;
            const retained = previous.selection.find(item => item.id === chart.id && item.versionId === chart.sha256)?.files[page];
            if (retained) {resource.spectrumFiles.push({page,id:retained}); reused.add(retained); continue;}
            const url = candidate.source.anchor.read_path;
            const response = await fetch(url, {credentials:'same-origin', cache:'no-store'});
            if (!response.ok || !response.headers.get('content-type')?.startsWith('image/png')) throw new Error('图谱页面读取失败，请重新选择后重试。');
            const bytes = await response.arrayBuffer();
            const hash = await sha256Hex(bytes);
            if (hash !== response.headers.get('X-Content-SHA256')) throw new Error('图谱图片校验失败，请重试。');
            const title = chart.title.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').slice(0, 80);
            files.push(new File([bytes], title + '-' + chart.id.slice(0,8) + '-第' + candidate.source.anchor.page_no + '页.png', {type:'image/png'}));
            fileOwners.push({resource,page});
          }
        }
        const current = shell.state.getSnapshot();
        if (scope.sessions.binding(sessionId) !== binding || current.phase !== 'plain' || current.draftRev !== before.draftRev
            || current.attachmentIds.join() !== before.attachmentIds.join()) throw new Error('问题或附件已变化，请重新打开图谱选择后确认。');
        drafts = scope.conversation.createDrafts(sessionId, files, true);
        drafts.forEach((draft,index) => fileOwners[index].resource.spectrumFiles.push({page:fileOwners[index].page,id:draft.id}));
        const refs = resources.map(({value,spectrumFiles}) => ({source:'企业资料',
          ref:JSON.stringify({ref:value.ref, label:value.title, spectrumFiles}), label:value.title,
          appearance:'file', clipboardText:marker(value.title,value.ref)}));
        const original = shell.draftSnapshot;
        shell.setDraft(replaceSpectrumReferences(original, refs));
        if (!shell.addAttachments(drafts.map(item => item.id))) {shell.setDraft(original); throw new Error('输入框暂时不可编辑，请稍后重试。');}
        for (const id of previous.attachmentIds) if (!reused.has(id)) {shell.removeAttachment(id); scope.conversation.releaseDraftAttachment(id);}
        drafts = []; shell.focus(); onClose();
      } catch (error) {setError(error.message);}
      finally {
        for (const draft of drafts) scope.conversation.releaseDraftAttachment(draft.id);
        reference?.release(); setBusy(false); onBusyChange(false);
      }
    }
    const change = setter => event => {setter(event.target.value); setPage(1);};
    const filterCount = [category, sampleName.trim(), batchNo.trim()].filter(Boolean).length;
    return h(ResourceSelectionDialog, {
      React, icons,
      search:{placeholder:'搜索图谱、样品或批号', 'aria-label':'搜索图谱', value:query, onChange:change(setQuery)},
      filter:h('select', {'aria-label':'图谱分类', value:category, disabled:busy, onChange:change(setCategory)},
      h('option', {value:''}, '全部分类'), categories.map(item => h('option', {key:item.id, value:item.id}, item.name))),
      advancedFilters:[
        {label:'样品名称', control:h('input', {type:'search', value:sampleName, disabled:busy, onChange:change(setSampleName)})},
        {label:'批号', control:h('input', {type:'search', value:batchNo, disabled:busy, onChange:change(setBatchNo)})},
      ],
      filterCount, canReset:Boolean(filterCount || query.trim()),
      onReset:() => {setQuery(''); setCategory(''); setSampleName(''); setBatchNo(''); setPage(1);},
      listLabel:'可选图谱', loading, loadingLabel:'正在读取图谱…', emptyLabel:'没有符合条件的图谱。',
      rows:rows.map(chart => ({
        id:chart.id, title:chart.title, checked:Boolean(selected[chart.id]), disabled:initializing, onToggle:() => toggle(chart),
        description:[chart.categoryName, chart.sampleName, chart.batchNo, chart.pageCount + ' 页'].filter(Boolean).join(' · '),
      })),
      totalLabel:total + ' 张图谱', pageSelection, page, setPage, hasNextPage:page*30 < total,
      selectionCount:chartCount + ' 张图谱 · ' + count + ' / 20 页', busy,
      selectionError, selectionNotice,
      error, onRetry:() => {setError(''); retry(value => value + 1);},
      confirmLabel:busy ? '正在准备图谱…' : '确认图谱',
      confirmDisabled,
      onConfirm:() => void attach(), onClose,
    });
  }
  scope.slots.inject('shell.overlay', () => scope.slots.register({name:'shell.overlay', id:'enterprise-spectrum-entry'}, Entry));
  return {id:'spectrum', label:'图谱', expertId:'spectrum-assistant', Picker, selectionFromDraft};
}
;return {spectrumPickerSource,SpectrumResourceBody,replaceBusinessReferences,ResourceSelectionDialog};})();
  const experimentUI = (()=>{const PAGE_SIZE = 20;
const SELECTION_LIMIT = 8;
const EXPERIMENT_STATUS = {
  DRAFT:'草稿', PENDING:'待开始', IN_PROGRESS:'进行中', PENDING_REVIEW:'待审核',
  APPROVED:'审核通过，待发布', RETURNED:'已退回', COMPLETED:'已发布', VOIDED:'已作废',
};
const EXPERIMENT_SOURCE = {
  PROJECT:'项目同步', TEMPLATE:'模板新增', MANUAL:'手工录入', EXCEL_IMPORT:'Excel 导入', OCR_IMPORT:'OCR 导入',
};

function experimentReferences(draft) {
  const selected = new Map();
  for (const item of draft.references || draft.occurrences || []) {
    try {
      const {ref, label, experiment} = JSON.parse(item.ref);
      if (ref?.kind === 'EXPERIMENT') selected.set(ref.resource_id, {id:ref.resource_id, title:label, ...experiment, ref});
    } catch { /* Other reference providers can use non-JSON references. */ }
  }
  return selected;
}

async function readExperimentData(path, signal) {
  const response = await fetch('/api/v1/' + path, {credentials:'same-origin', signal, cache:'no-store'});
  const result = await response.json().catch(() => ({}));
  if (!response.ok || result.success === false || !result.data) {
    throw new Error(result.message || '无法读取实验，请检查权限后重试。');
  }
  return result.data;
}

function experimentPickerSource(scope, {React, marker, icons, replaceBusinessReferences, ResourceSelectionDialog}) {
  const h = React.createElement, {useEffect, useState} = React;
  function Picker({sessionId, initialSelection, draftRev, onBusyChange, onClose}) {
    const [selected, setSelected] = useState(initialSelection);
    const [criteria, setCriteria] = useState({});
    const [categories, setCategories] = useState([]), [projects, setProjects] = useState([]);
    const [owners, setOwners] = useState([]);
    const [optionsError, setOptionsError] = useState('');
    const [page, setPage] = useState(1), [attempt, retry] = useState(0);
    const [result, setResult] = useState({items:[], total:0});
    const [loading, setLoading] = useState(true), [busy, setBusy] = useState(false);
    const [listError, setListError] = useState(''), [saveError, setSaveError] = useState('');
    const [selectionNotice, setSelectionNotice] = useState('');
    const ownerOptionsId = React.useId();
    const ownerName = criteria.ownerName || '';
    const {dateFrom = '', dateTo = ''} = criteria;
    const invalidDateRange = Boolean(dateFrom && dateTo && dateFrom > dateTo);
    useEffect(() => {
      const controller = new AbortController();
      const {signal} = controller;
      setOptionsError('');
      Promise.allSettled([
        readExperimentData('experiment-categories', signal),
        readExperimentData('projects?page=1&size=200', signal),
      ]).then(([categoryResult, projectResult]) => {
        if (signal.aborted) return;
        if (categoryResult.status === 'fulfilled') setCategories(categoryResult.value);
        if (projectResult.status === 'fulfilled') setProjects(projectResult.value.items || []);
        if ([categoryResult, projectResult].some(result => result.status === 'rejected'))
          setOptionsError('部分实验筛选选项加载失败。');
      });
      return () => controller.abort();
    }, [attempt]);
    useEffect(() => {
      const controller = new AbortController();
      const timer = setTimeout(async () => {
        try {
          const names = await readExperimentData('experiments/owner-names?' + new URLSearchParams({keyword:ownerName.trim()}),
            controller.signal);
          if (!controller.signal.aborted) setOwners(names);
        } catch {
          if (!controller.signal.aborted) setOwners([]);
        }
      }, 180);
      return () => {clearTimeout(timer); controller.abort();};
    }, [ownerName, attempt]);
    useEffect(() => {
      if (invalidDateRange) {
        setLoading(false);
        setListError('');
        return;
      }
      const controller = new AbortController();
      setLoading(true); setListError('');
      const timer = setTimeout(async () => {
        const params = new URLSearchParams({page:String(page), size:String(PAGE_SIZE)});
        const {categoryId, ...fields} = criteria;
        if (categoryId === 'UNCATEGORIZED') params.set('uncategorized', 'true');
        else if (categoryId) params.set('categoryId', categoryId);
        for (const [key, value] of Object.entries(fields))
          if (value.trim()) params.set(key, value.trim());
        try {
          const data = await readExperimentData('experiments?' + params, controller.signal);
          if (!controller.signal.aborted) setResult(data);
        } catch (error) {
          if (!controller.signal.aborted) setListError(error.message);
        } finally {
          if (!controller.signal.aborted) setLoading(false);
        }
      }, 180);
      return () => {clearTimeout(timer); controller.abort();};
    }, [criteria, invalidDateRange, page, attempt]);

    const toggle = row => {
      setSaveError(''); setSelectionNotice('');
      setSelected(current => {
        const next = new Map(current);
        if (next.has(row.id)) next.delete(row.id);
        else if (next.size < SELECTION_LIMIT) next.set(row.id, row);
        return next;
      });
    };
    async function confirm() {
      setBusy(true); onBusyChange(true); setSaveError('');
      let retained;
      try {
        retained = scope.sessions.retain(sessionId, {source:'experiment-selection'});
        const binding = await retained.ready;
        if (!binding) throw new Error('会话已关闭，请重新打开后添加实验。');
        const shell = scope.conversation.input.shellFor(binding);
        const refs = await Promise.all([...selected.values()].map(async row => {
          const ref = row.ref ?? await readExperimentData('experiments/' + row.id + '/analysis-reference?revision=' + row.revision);
          const label = row.experimentNo ? row.experimentNo + ' · ' + row.title : row.title;
          const experiment = {title:row.title, experimentNo:row.experimentNo, ownerName:row.ownerName,
            projectName:row.projectName, experimentDate:row.experimentDate, versionNo:row.versionNo};
          return {source:'企业资料', ref:JSON.stringify({ref, label, experiment}), label,
            appearance:'file', clipboardText:marker(label, ref)};
        }));
        const current = shell.state.getSnapshot();
        if (scope.sessions.binding(sessionId) !== binding || current.phase !== 'plain' || current.draftRev !== draftRev)
          throw new Error('问题已变化，请重新打开实验选择后确认。');
        shell.setDraft(replaceBusinessReferences(shell.draftSnapshot, 'EXPERIMENT', refs));
        onClose();
        shell.focus();
      } catch (error) {setSaveError(error.message);}
      finally {retained?.release(); setBusy(false); onBusyChange(false);}
    }
    const change = key => event => {
      const value = event.target.value;
      setCriteria(previous => ({...previous, [key]:value}));
      setPage(1);
    };
    const select = (key, label, placeholder, options) => h('select',
      {'aria-label':label, value:criteria[key] || '', disabled:busy, onChange:change(key)},
      h('option', {value:''}, placeholder),
      options.map(([value, text]) => h('option', {key:value, value}, text)));
    const filterCount = ['categoryId', 'projectId', 'ownerName', 'sourceType', 'format', 'status']
      .filter(key => criteria[key]?.trim()).length + Number(Boolean(dateFrom || dateTo));
    const dateInput = (key, label, value, limit) => h('label', {key}, h('span', null, label),
      h('input', {type:'date', value, ...limit, disabled:busy, 'aria-invalid':invalidDateRange, onChange:change(key)}));
    const hideRows = Boolean(listError || invalidDateRange);
    const pageRows = hideRows ? [] : result.items;
    const unselected = pageRows.filter(row => !selected.has(row.id));
    const additions = unselected.slice(0, Math.max(0, SELECTION_LIMIT - selected.size));
    const pageSelection = {
      canAdd:additions.length > 0,
      add:() => {
        setSaveError('');
        setSelectionNotice(additions.length < unselected.length ? '已达到 8 条实验上限。' : '');
        setSelected(new Map([...selected, ...additions.map(row => [row.id, row])]));
      },
      clear:() => {
        setSaveError(''); setSelectionNotice('');
        const next = new Map(selected);
        for (const row of pageRows) next.delete(row.id);
        setSelected(next);
      },
    };
    return h(ResourceSelectionDialog, {
      React, icons,
      search:{placeholder:'搜索实验名称或编号', 'aria-label':'搜索实验名称或编号',
        value:criteria.keyword || '', onChange:change('keyword')},
      filter:select('status', '实验状态', '全部状态', Object.entries(EXPERIMENT_STATUS)),
      advancedFilters:[
        {label:'实验分类', control:select('categoryId', '实验分类', '全部分类', [
          ...categories.map(item => [item.id, item.name]), ['UNCATEGORIZED', '未分类'],
        ])},
        {label:'所属项目', control:select('projectId', '所属项目', '全部项目',
          projects.map(item => [item.id, [item.projectCode, item.name].filter(Boolean).join(' · ')]))},
        {label:'实验人', control:h(React.Fragment, null,
          h('input', {type:'search', placeholder:'全部实验人', value:ownerName, list:ownerOptionsId,
            disabled:busy, onChange:change('ownerName')}),
          h('datalist', {id:ownerOptionsId}, owners.map(name => h('option', {key:name, value:name}))))},
        {label:'记录来源', control:select('sourceType', '记录来源', '全部来源', Object.entries(EXPERIMENT_SOURCE))},
        {label:'文件格式', control:select('format', '文件格式', '全部格式', [['EXCEL', 'Excel'], ['WORD', 'Word']])},
        {label:'实验日期', group:true, control:[
          dateInput('dateFrom', '开始日期', dateFrom, {max:dateTo || undefined}),
          dateInput('dateTo', '结束日期', dateTo, {min:dateFrom || undefined}),
        ]},
      ],
      filterCount, canReset:Boolean(filterCount || criteria.keyword?.trim()), onReset:() => {setCriteria({}); setPage(1);},
      listLabel:'可选实验', loading, loadingLabel:'正在读取实验…',
      emptyLabel:invalidDateRange ? null : listError ? '暂时无法显示实验。' : '没有符合条件的实验。',
      rows:pageRows.map(row => ({
        id:row.id, title:row.title, checked:selected.has(row.id),
        description:[row.projectName, row.ownerName, row.experimentDate, 'V' + row.versionNo, row.experimentNo].filter(Boolean).join(' · '),
        disabled:!selected.has(row.id) && selected.size >= SELECTION_LIMIT, onToggle:() => toggle(row),
      })),
      totalLabel:loading || hideRows ? '' : result.total + ' 条实验',
      pageSelection, page, setPage, hasNextPage:!hideRows && page * PAGE_SIZE < result.total,
      selectionCount:'已选 ' + selected.size + ' / ' + SELECTION_LIMIT + ' 条实验', selectionNotice, busy,
      error:invalidDateRange ? '开始日期不能晚于结束日期。' : listError || saveError || optionsError,
      onRetry:!invalidDateRange && (listError || (!saveError && optionsError)) ? () => retry(value => value + 1) : undefined,
      confirmLabel:busy ? '正在确认…' : '确认实验',
      confirmDisabled:!initialSelection.size && !selected.size, onConfirm:() => void confirm(), onClose,
    });
  }

  return {id:'experiment', label:'实验', Picker, selectionFromDraft:experimentReferences};
}
;return {experimentPickerSource};})();
  const businessPicker = (()=>{function registerBusinessPicker(scope, {React, Modal, icon, useExpert, createSources}) {
  const h = React.createElement;
  const listeners = new Set();
  let open = null;
  const subscribe = listener => {listeners.add(listener); return () => listeners.delete(listener);};
  const snapshot = () => open;
  function setOpen(value) {
    open = value;
    listeners.forEach(listener => listener());
  }
  const sources = createSources((sessionId, sourceId, initialSelection, initialQuery) => {
    setOpen({sessionId, sourceId, initialSelection, initialQuery});
  });
  function shellFor(sessionId) {
    const binding = scope.sessions.binding(sessionId);
    return binding && scope.conversation.input.shellFor(binding);
  }

  function Picker({request, defaultSource, shell, onClose}) {
    const [draft] = React.useState(() => ({snapshot:shell.draftSnapshot, revision:shell.state.getSnapshot().draftRev}));
    const [active, setActive] = React.useState(request.sourceId ?? defaultSource);
    const [visited, setVisited] = React.useState(() => new Set([active]));
    const [busy, setBusy] = React.useState(false);
    const tabId = React.useId();
    function select(id) {
      if (busy) return;
      setVisited(previous => previous.has(id) ? previous : new Set([...previous, id]));
      setActive(id);
    }
    function navigate(event, index) {
      const last = sources.length - 1;
      const positions = {ArrowLeft:index === 0 ? last : index - 1, ArrowRight:index === last ? 0 : index + 1, Home:0, End:last};
      const next = positions[event.key];
      if (busy || next === undefined) return;
      event.preventDefault();
      select(sources[next].id);
      event.currentTarget.children[next]?.focus();
    }
    const selections = React.useMemo(() => new Map(sources.map(source => [
      source.id,
      source.id === request.sourceId && request.initialSelection !== undefined
        ? request.initialSelection : source.selectionFromDraft(draft.snapshot),
    ])), [draft, request]);

    return h(Modal, {
      open:true, title:'添加业务资料', closeLabel:'关闭业务资料选择', className:'jsd-spectrum-dialog',
      contentClassName:'jsd-spectrum-picker', backdropBlur:false, onClose:() => {if (!busy) onClose();},
    },
    h('div', {className:'jsd-business-picker-tabs', role:'tablist', 'aria-label':'资料类型',
      onKeyDown:event => navigate(event, sources.findIndex(source => source.id === active))},
    sources.map(source => h('button', {type:'button', key:source.id, role:'tab', id:tabId + source.id,
      'aria-selected':active === source.id, 'aria-controls':tabId + source.id + '-panel',
      tabIndex:active === source.id ? 0 : -1, disabled:busy, onClick:() => select(source.id)}, source.label))),
    sources.map(source => h('div', {key:source.id, className:'jsd-business-picker-panel',
      id:tabId + source.id + '-panel', role:'tabpanel', 'aria-labelledby':tabId + source.id, hidden:source.id !== active},
    visited.has(source.id) && h(source.Picker, {
      sessionId:request.sessionId, initialSelection:selections.get(source.id), draftRev:draft.revision,
      initialQuery:source.id === request.sourceId ? request.initialQuery : undefined,
      onBusyChange:setBusy, onClose,
    }))));
  }

  function Selector({sessionId}) {
    const request = React.useSyncExternalStore(subscribe, snapshot, snapshot);
    const {expert} = useExpert(sessionId);
    React.useEffect(() => () => {if (open?.sessionId === sessionId) setOpen(null);}, [sessionId]);
    if (request?.sessionId !== sessionId) return null;
    const shell = shellFor(sessionId);
    if (!shell) return null;
    const defaultSource = sources.find(source => source.expertId === expert?.id && source.expertId)?.id ?? sources[0].id;
    return h(Picker, {request, defaultSource, shell, onClose:() => {if (open === request) setOpen(null);}});
  }

  scope.effect(() => scope.commandUi.register({
    name:'add-business-resource',
    label:() => '添加业务资料',
    icon,
    available:({sessionId}) => shellFor(sessionId)?.state.getSnapshot().phase === 'plain',
    ui:{kind:'action', run:({sessionId}) => setOpen({sessionId})},
  }));
  scope.slots.inject('conversation.input.left', () => scope.slots.register({
    name:'conversation.input.left', id:'enterprise-business-picker', inject:sessionId => ({sessionId}),
  }, Selector));
}

const PROJECT_STATUS = {
  NOT_STARTED:'未开始', IN_PROGRESS:'进行中', PAUSED:'已暂停', COMPLETED:'已完成', CANCELLED:'已取消',
};
const PROJECT_PRIORITY = {HIGH:'高', MEDIUM:'中', LOW:'低'};
const LIBRARY_SCOPE = {INTERNAL:'内部库', EXTERNAL:'外部库'};
const PAGE_SIZE = 20;

const catalogs = [
  {
    id:'project', label:'项目', itemLabel:'项目', unit:'个', kind:'PROJECT', path:'projects',
    placeholder:'搜索项目名称或编号', filter:['status', '项目状态', '全部状态', PROJECT_STATUS],
    projectFilters:true,
    row:item => ({
      id:item.id, title:item.name,
      description:[item.projectCode, PROJECT_STATUS[item.status], item.owner].filter(Boolean).join(' · '),
      ref:{kind:'PROJECT', resource_id:item.id, version_id:String(item.version)},
    }),
  },
  {
    id:'knowledge', label:'知识库', itemLabel:'文档', unit:'篇', kind:'KB_PUBLICATION', path:'knowledge/documents',
    placeholder:'搜索知识库文档', filter:['scope', '知识库范围', '全部范围', LIBRARY_SCOPE],
    fixedFilters:{lifecycleStatus:'ACTIVE', reviewStatus:'PUBLISHED'},
    row:item => {
      const available = Boolean(item.currentPublicationId) && item.aiStatus === 'APPROVED';
      return {
        id:item.id, title:item.title,
        description:[LIBRARY_SCOPE[item.libraryScope], item.categoryName, !available && '未获 AI 授权'].filter(Boolean).join(' · '),
        ref:available ? {kind:'KB_PUBLICATION', resource_id:item.id, publication_id:item.currentPublicationId} : null,
      };
    },
  },
];

function catalogPickerSources(scope, {React, marker, icons, replaceBusinessReferences, ResourceSelectionDialog}) {
  const h = React.createElement, {useEffect, useState} = React;
  return catalogs.map(({id, label, itemLabel, unit, kind, path, placeholder, filter, projectFilters, fixedFilters, row:toRow}) => {
    function selectionFromDraft(draft) {
      const selected = new Map();
      for (const item of draft.references || draft.occurrences || []) {
        try {
          const {ref, label} = JSON.parse(item.ref);
          if (ref?.kind === kind && !ref.only) selected.set(ref.resource_id, {ref, title:label || item.label});
        } catch { /* Other providers may use non-JSON references. */ }
      }
      return selected;
    }

    function Picker({sessionId, initialSelection, draftRev, onClose}) {
      const [selected, setSelected] = useState(initialSelection);
      const [criteria, setCriteria] = useState({});
      const [page, setPage] = useState(1), [attempt, retry] = useState(0);
      const [result, setResult] = useState({items:[], total:0});
      const [loading, setLoading] = useState(true), [listError, setListError] = useState(''), [saveError, setSaveError] = useState('');
      useEffect(() => {
        const controller = new AbortController();
        const {signal} = controller;
        setLoading(true); setListError('');
        const timer = setTimeout(async () => {
          const params = new URLSearchParams({page:String(page), size:String(PAGE_SIZE), ...fixedFilters});
          for (const [key, value] of Object.entries(criteria))
            if (value.trim()) params.set(key, value.trim());
          try {
            const response = await fetch('/api/v1/' + path + '?' + params, {credentials:'same-origin', signal, cache:'no-store'});
            const value = await response.json().catch(() => ({}));
            if (!response.ok || value.success === false || !value.data)
              throw new Error(value.message || '暂时无法读取' + itemLabel + '。');
            if (!signal.aborted) setResult(value.data);
          } catch (error) {
            if (!signal.aborted) setListError(error.message);
          } finally {
            if (!signal.aborted) setLoading(false);
          }
        }, 180);
        return () => {clearTimeout(timer); controller.abort();};
      }, [criteria, page, attempt]);

      const rows = listError ? [] : result.items.map(toRow);
      const additions = rows.filter(row => row.ref && !selected.has(row.id));
      const change = key => event => {
        const value = event.target.value;
        setCriteria(previous => ({...previous, [key]:value})); setPage(1);
      };
      const select = (key, name, empty, options) => h('select',
        {'aria-label':name, value:criteria[key] || '', onChange:change(key)},
        h('option', {value:''}, empty),
        Object.entries(options).map(([value, text]) => h('option', {key:value, value}, text)));
      const toggle = row => setSelected(current => {
        const next = new Map(current);
        if (next.has(row.id)) next.delete(row.id);
        else if (row.ref) next.set(row.id, row);
        return next;
      });
      function confirm() {
        const binding = scope.sessions.binding(sessionId);
        const shell = binding && scope.conversation.input.shellFor(binding);
        const current = shell?.state.getSnapshot();
        if (current?.phase !== 'plain' || current.draftRev !== draftRev) {
          setSaveError('消息草稿已变化，请重新打开后选择。');
          return;
        }
        const references = [...selected.values()].map(({ref, title}) => ({
          source:'企业资料', ref:JSON.stringify({ref, label:title}), label:title,
          appearance:'file', clipboardText:marker(title, ref),
        }));
        shell.setDraft(replaceBusinessReferences(shell.draftSnapshot, kind, references));
        onClose();
        shell.focus();
      }
      return h(ResourceSelectionDialog, {
        React, icons,
        search:{placeholder, 'aria-label':placeholder, value:criteria.keyword || '', onChange:change('keyword')},
        filter:select(...filter),
        advancedFilters:projectFilters ? [
          {label:'优先级', control:select('priority', '项目优先级', '全部优先级', PROJECT_PRIORITY)},
          {label:'负责人', control:h('input', {type:'search', value:criteria.owner || '', onChange:change('owner')})},
        ] : [],
        filterCount:Object.entries(criteria).filter(([key, value]) => key !== 'keyword' && value.trim()).length,
        canReset:Object.values(criteria).some(value => value.trim()),
        onReset:() => {setCriteria({}); setPage(1);},
        listLabel:'可选' + itemLabel, loading, loadingLabel:'正在读取' + itemLabel + '…',
        emptyLabel:listError ? null : '没有符合条件的' + itemLabel + '。',
        rows:rows.map(row => ({
          id:row.id, title:row.title, description:row.description, checked:selected.has(row.id),
          disabled:!row.ref && !selected.has(row.id), onToggle:() => toggle(row),
        })),
        totalLabel:loading || listError ? '' : result.total + ' ' + unit + itemLabel,
        page, setPage, hasNextPage:!listError && page * PAGE_SIZE < result.total,
        pageSelection:{
          total:rows.filter(row => row.ref || selected.has(row.id)).length,
          canAdd:additions.length > 0,
          add:() => setSelected(current => new Map([...current, ...additions.map(row => [row.id, row])])),
          clear:() => setSelected(current => {
            const next = new Map(current);
            for (const row of rows) next.delete(row.id);
            return next;
          }),
        },
        selectionCount:'已选 ' + selected.size + ' ' + unit + itemLabel,
        error:saveError || listError, onRetry:listError && (() => retry(value => value + 1)),
        confirmLabel:'确认' + itemLabel, confirmDisabled:!initialSelection.size && !selected.size, onConfirm:confirm, onClose,
      });
    }
    return {id, label, Picker, selectionFromDraft};
  });
}
;return {registerBusinessPicker,catalogPickerSources};})();
  const translationUI = (()=>{const endpoint = '/api/v1/translations';
const languages = ('en zh-CN ja ko zh-HK zh-TW pl ru es pt pt-BR fr ms id tk tl vi kk de nl ga it el sv da no is fi uk cs ro hu sk hr et lv lt be mk sq sr sl ca bg mt sw am om ti ht la lo ml gu th my ta te or hy mn ka km bs lb rm tr si uz ky tg ab aa af ak an av ee ay oj oc os pi ba eu br ch ce cv tn nr ng fo fj fy lg kg kl cu gn ia hz ki rn rw gl kr kw kv xh co cr qu ku kj li ln gv mg mh mi nv na ny nn sc se sm sg sn eo gd so st tt ty to tw wa cy ve vo ie ho ig io iu ik ii yo za ts zu').split(' ');
const displayNames = new Intl.DisplayNames(['zh-CN'], {type: 'language'});
const languageLabels = {'zh-CN': '简体中文', 'zh-TW': '繁体中文（台湾）', 'zh-HK': '繁体中文（香港）'};
const languageOptions = languages.map((value) => ({value, label: languageLabels[value] || displayNames.of(value)}));
const rangeOptions = [{value: 'all', label: '整篇'}, {value: 'range', label: '指定页码'}];
const supported = /\.(pdf|docx?|xlsx?|pptx?|csv|txt|md|markdown|png|jpe?g|gif|webp|bmp|tiff?|wav|mp3|m4a|aac|flac|ogg|opus)$/i;
const audio = /\.(wav|mp3|m4a|aac|flac|ogg|opus)$/i;
const pending = new Set(['SUBMITTING', 'READY', 'RUNNING', 'QUEUED', 'RETRY_WAIT']);

function asRequest(row, targetLanguage) {
  const {documentId, versionId, uploadId, pdf, name, sourceLanguage, firstPage, lastPage, batchId} = row;
  return {documentId, versionId, uploadId, pdf, name, sourceLanguage, targetLanguage, firstPage, lastPage, batchId};
}

function translationQuery(values) {
  return new URLSearchParams(Object.entries(values).filter(([, value]) => value != null && value !== '').map(
    ([key, value]) => [key, String(value)],
  )).toString();
}

function createTranslationSession() {
  let state;
  const listeners = new Set();
  return {
    initialize(initial) { state ??= initial; },
    read: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    update(changes) {
      state = {...state, ...(typeof changes === 'function' ? changes(state) : changes)};
      listeners.forEach((listener) => listener());
    },
  };
}

function api(base) {
  async function call(path, {method = 'GET', body, signal} = {}) {
    const init = {method, credentials: 'include', cache: 'no-store', signal, headers: {}};
    if (method === 'POST') {
      const csrf = await fetch(base + '/api/v1/auth/csrf', initForRead(signal));
      const token = csrf.ok ? (await csrf.json()).data?.token : null;
      if (!token) throw new Error('登录状态已失效，请刷新后重试');
      init.headers['X-XSRF-TOKEN'] = token;
      if (body instanceof FormData) init.body = body;
      else {
        init.headers['Content-Type'] = 'application/json';
        init.body = JSON.stringify(body);
      }
    }
    const response = await fetch(base + endpoint + path, init);
    const payload = await response.json().catch(() => null);
    if (!response.ok || !payload || payload.data == null) throw new Error(payload?.message || '暂时无法处理，请重试');
    return payload.data;
  }
  return {
    check: (row, signal) => call('/check?' + translationQuery({...row, sourceLanguage: 'en', targetLanguage: 'zh-CN'}), {signal}),
    upload(file, signal) {
      const body = new FormData();
      body.append('file', file);
      return call('/uploads', {method: 'POST', body, signal});
    },
    submit: (row) => call('/jobs', {method: 'POST', body: row}),
    status: (row, signal) => call('/jobs?' + translationQuery(row), {signal}),
  };
}

function initForRead(signal) {
  return {credentials: 'include', cache: 'no-store', signal};
}

function localProblem(file, pdf) {
  if (!supported.test(file.name)) return '暂不支持此文件格式';
  if (audio.test(file.name)) return '音频需要先在知识库生成转写';
  if (!file.size) return '文件没有内容';
  if (file.size > (pdf ? 128 : 512) * 1024 * 1024) return '文件超过翻译大小限制';
  return '';
}

function rowLabel(row) {
  if (row.error) return row.error;
  if (row.checking) return '正在检查…';
  if (row.status === 'SUCCEEDED') return '已完成';
  if (row.status === 'FAILED') return row.failedPages ? `有 ${row.failedPages} 页翻译失败` : '翻译失败';
  if (row.status === 'SUBMITTING') return '提交中…';
  if (row.status === 'READY' || row.status === 'QUEUED') return '排队中';
  if (row.status === 'RETRY_WAIT') return '等待重试';
  if (row.status === 'RUNNING') return `翻译中 ${row.progress || 0}%`;
  return row.pageCount ? `${row.pageCount} 页` : '';
}

function validRange({range, firstPage, lastPage, pageCount}) {
  return !range || Number.isInteger(firstPage) && Number.isInteger(lastPage)
    && firstPage > 0 && lastPage >= firstPage && (!pageCount || lastPage <= pageCount);
}

// Both hosts supply their own React instance.
function createMultiFileTranslation(React, Select) {
  const {createElement: h, useEffect, useMemo, useState, useSyncExternalStore} = React;
  function selectField(label, value, onChange, options, searchable = false) {
    return h('label', {className: 'translation-multi-field'}, label, Select
      ? h(Select, {'aria-label': label, className: 'translation-multi-select', size: 'small', value, options, onChange,
        showSearch: searchable, optionFilterProp: 'label', listHeight: 240, popupMatchSelectWidth: searchable ? 184 : true})
      : h('select', {'aria-label': label, value, onChange: (event) => onChange(event.target.value)},
        options.map(({value: key, label: name}) => h('option', {key, value: key}, name))));
  }
  function languageField(label, value, onChange) {
    return selectField(label, value, onChange, languageOptions, true);
  }

  return function MultiFileTranslation({sources, base = '', initialTargetLanguage = 'zh-CN', initialSourceLanguage = 'en',
    initialRange, retainedSession, renderConversationResults, onSubmitSettled, autoSubmit = false}) {
    const client = useMemo(() => api(base), [base]);
    const [localSession] = useState(createTranslationSession);
    const session = retainedSession || localSession;
    if (!session.read()) {
      const rows = sources.map((source, index) => {
        const problem = source.issue || (source.file ? localProblem(source.file, source.pdf) : '');
        const range = source.pdf && initialRange;
        return {...source, key: index, checked: !problem && source.selected !== false, blocked: problem,
          checking: !problem && !source.file, sourceLanguage: initialSourceLanguage, customSource: false,
          range: Boolean(range), firstPage: range?.firstPage, lastPage: range?.lastPage};
      });
      session.initialize({rows, target: initialTargetLanguage, defaultSource: initialSourceLanguage, started: false});
    }
    const {rows, target, defaultSource, started} = useSyncExternalStore(session.subscribe, session.read);
    const replace = (key, changes) => session.update(({rows}) => ({
      rows: rows.map((row) => row.key === key ? {...row, ...changes} : row),
    }));

    useEffect(() => {
      const controller = new AbortController();
      async function checkRows() {
        const queue = session.read().rows.filter((row) => row.checking);
        await Promise.all(Array.from({length: Math.min(4, queue.length)}, async () => {
          for (let row = queue.shift(); row && !controller.signal.aborted; row = queue.shift()) {
            try {
              const value = await client.check(asRequest(row, target), controller.signal);
              if (!controller.signal.aborted) replace(row.key, {checking: false, pageCount: value.pageCount});
            } catch (error) {
              if (!controller.signal.aborted) replace(row.key, {blocked: error.message, checking: false, checked: false});
            }
          }
        }));
      }
      void checkRows();
      return () => controller.abort();
    }, [client, session]);

    const submitting = rows.some((row) => row.status === 'SUBMITTING');
    const active = Boolean(renderConversationResults) && rows.some((row) => pending.has(row.status) && row.status !== 'SUBMITTING');
    useEffect(() => {
      if (!active) return;
      const controller = new AbortController();
      let timer;
      async function refresh() {
        const queue = session.read().rows.filter((row) => pending.has(row.status) && row.status !== 'SUBMITTING');
        await Promise.all(Array.from({length: Math.min(4, queue.length)}, async () => {
          for (let row = queue.shift(); row && !controller.signal.aborted; row = queue.shift()) {
            try {
              const value = await client.status(asRequest(row, target), controller.signal);
              if (controller.signal.aborted) return;
              if (pending.has(value.status) || value.status === 'SUCCEEDED' || value.status === 'FAILED') {
                replace(row.key, {...value, error: '', lookupFailures: 0});
              } else {
                replace(row.key, {status: 'FAILED', error: '翻译任务已失效，请重试'});
              }
            } catch (error) {
              if (controller.signal.aborted) return;
              const failures = (row.lookupFailures || 0) + 1;
              replace(row.key, failures >= 3 ? {status: 'FAILED', error: error.message, lookupFailures: 0} :
                {lookupFailures: failures, error: '暂时无法读取进度，正在重试…'});
            }
          }
        }));
        if (!controller.signal.aborted) timer = setTimeout(refresh, 2000);
      }
      timer = setTimeout(refresh, 1500);
      return () => { controller.abort(); clearTimeout(timer); };
    }, [active, client, target, session]);

    async function run(row) {
      let current = row;
      try {
        if (row.file && !row.uploadId) {
          const uploadId = await client.upload(row.file);
          current = {...row, uploadId, file: undefined};
          replace(row.key, {uploadId, file: undefined});
        }
        const value = await client.submit(asRequest(current, target));
        replace(row.key, {...value, error: ''});
      } catch (error) {
        replace(row.key, {status: 'FAILED', error: error.message});
      }
    }

    async function submit(files) {
      if (onSubmitSettled && session.read().rows.some((row) => row.status === 'SUBMITTING')) return;
      const keys = new Set(files.map((file) => file.key));
      session.update(({rows}) => ({started: true, rows: rows.map((row) => keys.has(row.key)
        ? {...row, status: 'SUBMITTING', error: '', lookupFailures: 0} : row)}));
      const queue = [...files];
      await Promise.all(Array.from({length: Math.min(3, queue.length)}, async () => {
        for (let row = queue.shift(); row; row = queue.shift()) await run(row);
      }));
      onSubmitSettled?.(!session.read().rows.some((row) => row.checked && row.status === 'FAILED'));
    }

    function changeDefault(value) {
      session.update(({rows}) => ({defaultSource: value,
        rows: rows.map((row) => row.customSource ? row : {...row, sourceLanguage: value})}));
    }

    const selected = rows.filter((row) => row.checked);
    const completed = selected.filter((row) => row.status === 'SUCCEEDED');
    const failed = selected.filter((row) => row.status === 'FAILED');
    const selectable = rows.filter((row) => !row.blocked);
    const allSelected = Boolean(selectable.length && selectable.length === selected.length);
    const invalid = selected.some((row) => row.checking || row.sourceLanguage === target || !validRange(row));
    useEffect(() => {
      if (autoSubmit && !session.read().started && selected.length && !invalid) void submit(selected);
    });

    const correcting = selected.some((row) => row.sourceLanguage === target || !validRange(row));
    if (renderConversationResults && (started || (autoSubmit && !correcting))) {
      const unfinished = rows.filter((row) => row.status !== 'SUCCEEDED' && (row.checked || (autoSubmit && row.blocked)));
      return h(React.Fragment, null,
        unfinished.length > 0 && h('section', {className:'jsd-chat-translation-results', 'aria-label':'翻译进度'},
          unfinished.map((row) => h('div', {key:row.key,className:'jsd-chat-translation','data-translation-status':row.status},
            h('span',null,row.name),
            h('span',{role:'status'},row.blocked || rowLabel(row) || '提交中…'),
            row.status === 'FAILED' && h('button',{type:'button',onClick:()=>void submit([row])},'重试')))),
        renderConversationResults(completed.map((row) => [translationQuery(asRequest(row, target)), row.name])));
    }

    const visible = started ? selected.filter((row) => row.status === 'SUBMITTING' || row.status === 'FAILED') : rows;
    if (started && !visible.length) return null;
    return h('section', {className: 'translation-multi', 'aria-label': '翻译文件'},
      h('div', {className: 'translation-multi-toolbar'},
        h('strong', {role: 'status'}, started ? submitting ? '提交中…' : `${failed.length} 个文件提交失败` : `已选 ${selected.length} 个文件`),
        !started && selectable.length > 1 && h('button', {type:'button', className:'translation-multi-link',
          onClick: () => session.update(({rows}) => ({rows: rows.map((row) => ({
            ...row, checked: !row.blocked && !allSelected,
          }))}))}, allSelected ? '取消全选' : '全选')),
      !started && h('div', {className: 'translation-multi-languages'},
        languageField('原文语言', defaultSource, changeDefault),
        languageField('目标语言', target, (value) => session.update({target: value}))),
      h('ul', {className: 'translation-multi-list'}, visible.map((row) => {
        const canEdit = !started && row.checked && !row.blocked && !row.checking;
        return h('li', {key: row.key, className: 'translation-multi-row'},
          h('div', {className: 'translation-multi-file'},
            !started && h('input', {type: 'checkbox', checked: row.checked, disabled: Boolean(row.blocked),
              'aria-label': '选择 ' + row.name, onChange: (event) => replace(row.key, {checked: event.target.checked})}),
            h('span', {className: 'translation-multi-name'}, row.name),
            h('span', {className: 'translation-multi-status', 'data-error': Boolean(row.blocked || row.status === 'FAILED')},
              row.blocked || rowLabel(row))),
          canEdit && h('details', {className: 'translation-multi-options'},
            h('summary', null, '文件选项'),
            h('div', {className: 'translation-multi-fields'},
              languageField('此文件的原文语言', row.sourceLanguage, (value) => replace(row.key, {sourceLanguage: value, customSource: true})),
              row.pdf && selectField('范围', row.range ? 'range' : 'all', (value) => replace(row.key, {
                range: value === 'range', firstPage: value === 'range' ? 1 : undefined,
                lastPage: value === 'range' ? row.pageCount || 1 : undefined,
              }), rangeOptions),
              row.range && ['firstPage', 'lastPage'].map((field) => h('label', {key: field, className: 'translation-multi-field'},
                field === 'firstPage' ? '起始页' : '结束页', h('input', {type: 'number', min: 1, max: row.pageCount,
                  value: row[field] ?? '', onChange: (e) => replace(row.key, {[field]: e.target.value === '' ? undefined : Number(e.target.value)})}))))),
          !started && row.checked && (row.sourceLanguage === target || !validRange(row)) && h('span', {className: 'translation-multi-error'},
            row.sourceLanguage === target ? '请选择不同的原文和目标语言' : '请核对起始页和结束页'),
          row.status === 'FAILED' && h('button', {type: 'button', className: 'translation-multi-link',
            disabled: submitting, onClick: () => void submit([row])}, '重试'));
      })),
      (!started || failed.length > 1) && h('div', {className: 'translation-multi-footer'},
        !started && h('button', {type: 'button', className: 'translation-multi-primary',
          disabled: !selected.length || invalid, onClick: () => void submit(selected)}, '提交翻译'),
        failed.length > 1 && h('button', {type: 'button', className: 'translation-multi-link',
          disabled: submitting, onClick: () => void submit(failed)}, '重试失败文件')));
  };
}
;return {MultiFileTranslation:createMultiFileTranslation(React),createTranslationSession};})();
  const originalPreview = (()=>{/** Authorized, version-validated PDF bytes owned by one workbench registration. */
function createOriginalPreviewCache(read, {maxBytes = 32 * 1024 * 1024, maxFiles = 2, idleMillis = 90000} = {}) {
  const files = new Map();
  const lifetime = new AbortController();
  let bytes = 0;
  function discard(key) {
    const entry = files.get(key);
    if (!entry) return;
    clearTimeout(entry.timer);
    for (const [signal, release] of entry.readers) signal.removeEventListener('abort', release);
    bytes -= entry.content.data.byteLength;
    files.delete(key);
  }
  function retain(key, version, content, signal) {
    let entry = files.get(key);
    if (entry?.version !== version || entry?.content !== content) {
      discard(key);
      if (!version || content.data.byteLength > maxBytes) return;
      entry = {version, content, readers:new Map()};
      bytes += content.data.byteLength;
    }
    clearTimeout(entry.timer);
    const current = entry;
    const release = () => {
      current.readers.delete(signal);
      if (!current.readers.size && files.get(key) === current) {
        current.timer = setTimeout(()=>discard(key), idleMillis);
      }
    };
    current.readers.set(signal, release);
    signal.addEventListener('abort', release, {once:true});
    files.delete(key);
    files.set(key, entry);
    while (files.size > maxFiles || bytes > maxBytes) discard(files.keys().next().value);
  }
  return {
    async load(address, signal) {
      signal = AbortSignal.any([signal, lifetime.signal]);
      signal.throwIfAborted();
      const key = address.split('#')[0];
      const cached = files.get(key);
      try {
        let {response} = await read(key, signal, cached?.version);
        signal.throwIfAborted();
        if (response.status === 304) {
          if (cached && response.headers.get('etag') === cached.version) {
            retain(key, cached.version, cached.content, signal);
            return {response, content:cached.content};
          }
          discard(key);
          ({response} = await read(key, signal));
        }
        if (!response.ok) { discard(key); return {response}; }
        if (response.headers.get('content-type')?.split(';')[0].trim() !== 'application/pdf') {
          discard(key);
          return {response};
        }
        const content = {kind:'bytes', data:new Uint8Array(await response.arrayBuffer())};
        signal.throwIfAborted();
        retain(key, response.headers.get('etag'), content, signal);
        return {response, content};
      } catch (error) {
        if (!signal.aborted) discard(key);
        throw error;
      }
    },
    dispose() { lifetime.abort(); for (const key of files.keys()) discard(key); },
  };
}
;return {createOriginalPreviewCache};})();
  const base = '/agent/';
  async function api(action, body, signal) {
    const response = await fetch(base + 'business/' + action, { method: 'POST',
      headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal });
    if (!response.ok) {
      const value=await response.json().catch(()=>({}));
      throw Object.assign(new Error(response.status===409 ? '内容或设置已变化，请刷新后重试。' : '暂时无法读取，请检查登录和资料权限。'),{code:value.error});
    }
    return response.json();
  }
  const button = (label, onClick, more = {}) => h('button', { type: 'button', onClick, ...more }, label);
  function registerBriefingNavigation(scope) {
    const request=briefingEntry.readBriefingEntry(location.href);
    let entry=null;
    const listeners=new Set();
    const subscribe=callback=>{listeners.add(callback);return ()=>listeners.delete(callback);};
    const snapshot=()=>entry;
    function Launch() {
      const [error,setError]=useState(false);
      useEffect(()=>{
        if(!request)return;
        const controller=new AbortController();
        api('briefing-open',request,controller.signal).then(value=>{
          if(controller.signal.aborted)return;
          entry=value;listeners.forEach(callback=>callback());
          scope.uiWorkspace.openSession(value.session_id);
        }).catch(()=>{if(!controller.signal.aborted)setError(true);});
        return ()=>controller.abort();
      },[]);
      return h('div',null,h('h1',{className:'jsd-page-title'},'AI工作台'),
        error && h('span',{role:'alert',className:'jsd-briefing-entry-error'},'该期简报暂不可用，请返回工作台刷新。'));
    }
    function Period({useSession}) {
      const selected=useSession(value=>value.sessionId);
      const value=React.useSyncExternalStore(subscribe,snapshot,snapshot);
      if(!value || selected!==value.session_id)return null;
      const date=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',month:'numeric',day:'numeric'}).format(new Date(value.window.end));
      // Native Chat owns the turn rail; no second reader or DOM-driven scrolling.
      return h('span',{className:'jsd-briefing-period',role:'status'},
        '所选'+value.title+' · '+date+' · 请通过会话轮次导航查看第 '+value.turn+' 轮');
    }
    scope.slots.inject('conversation.header.leading',()=>scope.slots.register({name:'conversation.header.leading',id:'enterprise-page-title',order:-10},Launch));
    scope.slots.inject('conversation.input.right',()=>scope.slots.register({name:'conversation.input.right',id:'enterprise-briefing-period'},Period));
  }
  function returnDestination() {
    try {
      const value = sessionStorage.getItem('jsd.ai-workbench.return') || document.referrer;
      if (value) {
        const url = new URL(value, location.origin);
        // Navigation only: resource access is still checked by the business page.
        if (url.origin === location.origin && /^\/(?:dashboard|partners|templates|projects|experiments|research-test|quality|spectrum|production-orders|knowledge|data|inventory|system)(?:\/|$)/.test(url.pathname)) {
          const record = /^\/(projects|experiments)\/[0-9a-f]{8}-[0-9a-f-]{27}(?:\/|$)/i.exec(url.pathname);
          return {href:url.pathname+url.search+url.hash,label:record ? record[1] === 'projects' ? '返回项目' : '返回实验' : '返回系统'};
        }
      }
    } catch { /* A missing or invalid source must not prevent returning to the system. */ }
    return {href:'/dashboard',label:'返回系统'};
  }
  function Navigation({ wide }) {
    const {IconChevronLeftOutlineRegular} = require('@deepseek-ai/dsh-client-ui-primitives');
    const {href,label} = returnDestination();
    return h('nav', { className: 'jsd-nav', 'data-wide':String(wide !== false), 'aria-label': '返回业务系统' },
      h('a',{href,title:label,'aria-label':label},
        h(IconChevronLeftOutlineRegular,{size:16}),wide !== false && h('span',null,label)));
  }
  function BrandMark({size,className = ''}) {
    return h('span',{className:'jsd-brand-mark '+className,'aria-hidden':true},
      h('img',{src:'/brand-icon.png',width:size,height:size,alt:'',draggable:false,
        onError:event=>{if (!event.currentTarget.src.endsWith('/favicon.svg')) event.currentTarget.src=base+'favicon.svg';}}));
  }
  function HeroMark({size,className = ''}) {
    return h(BrandMark,{size,className:'jsd-hero-mark '+className});
  }
  const HeroContext = React.createContext(false);
  function HeroFrame({hero,children}) {
    return h(HeroContext.Provider,{value:hero},children);
  }
  function StarterArt({kind}) {
    const pearl = 'var(--dsw-alias-bg-layer-3)', peach = 'var(--dsw-specific-sidebar-nav-item-active)';
    const stroke = 'var(--dsw-alias-state-business-primary)';
    return h('svg',{viewBox:'0 0 40 40',fill:'none','aria-hidden':true},
      kind==='read' ? h(React.Fragment,null,
        h('path',{d:'M11 5h13l7 7v21a3 3 0 0 1-3 3H11a3 3 0 0 1-3-3V8a3 3 0 0 1 3-3Z',fill:pearl,stroke}),
        h('path',{d:'M24 5v8h7',fill:peach,stroke}),
        h('path',{d:'M13 18h12m-12 5h12m-12 5h7',stroke,strokeWidth:1.5,strokeLinecap:'round'})) :
      kind==='compare' ? h(React.Fragment,null,
        h('rect',{x:4,y:8,width:14,height:24,rx:4,fill:pearl,stroke}),
        h('rect',{x:22,y:8,width:14,height:24,rx:4,fill:peach,stroke}),
        h('path',{d:'M9 15h4m-4 5h4m14-5h4m-4 5h4',stroke,strokeWidth:1.5,strokeLinecap:'round'}),
        h('path',{d:'m17 24 3 3 3-3',stroke,strokeWidth:1.4,strokeLinecap:'round',strokeLinejoin:'round'})) :
      h(React.Fragment,null,
        h('rect',{x:5,y:20,width:8,height:14,rx:3,fill:peach,stroke}),
        h('rect',{x:16,y:6,width:8,height:28,rx:3,fill:pearl,stroke}),
        h('rect',{x:27,y:13,width:8,height:21,rx:3,fill:peach,stroke}),
        h('path',{d:'M19 10v19M30 17v12M8 24v5',stroke,strokeOpacity:.6,strokeLinecap:'round'})));
  }
  function registerWelcomeCards(scope,{useExpert,startTask,fillTask}) {
    function WelcomeCards({sessionId,useInput}) {
      const hero=React.useContext(HeroContext),phase=useInput(value=>value.phase);
      const {expert,loading}=useExpert(sessionId);
      const [busy,setBusy]=useState(''),[error,setError]=useState('');
      const pending=useRef(false);
      if(!hero || loading)return null;
      async function start(task) {
        if(pending.current)return;
        pending.current=true;setBusy(task.id);setError('');
        try {if(expert) {if(!fillTask(sessionId,task.prompt))throw new Error('输入框正忙，请稍后再试。');} else await startTask(task.id);}
        catch(failure){setError(failure.message || '暂时无法开始任务，请稍后重试。');}
        finally{pending.current=false;setBusy('');}
      }
      return h('section',{className:'jsd-starters','data-task-starts':true,'aria-label':'研发任务'},
        h('p',{className:'jsd-welcome-description'},expert?'当前专家：'+expert.name+' · 选择任务填入草稿，确认后发送。':'先选任务，再添加资料，确认草稿后发送。'),
        tasks.tasksForExpert(expert).map((task,index)=>h('button',{key:task.id,type:'button','data-task':task.id,'data-card-tone':index,'aria-label':task.title,
          title:expert?'填入可编辑草稿，确认后发送':'打开对应专家并填入可编辑草稿，确认后发送',disabled:phase!=='plain' || Boolean(busy) || expert?.enabled===false,
          onClick:()=>start(task),'aria-busy':busy===task.id},
          h('strong',null,task.title),h('span',{className:'jsd-starter-description'},task.description),
          h('span',{className:'jsd-starter-owner'},busy===task.id?'正在准备…':'由'+task.expertName+'处理'))),
        error && h('p',{role:'alert',className:'jsd-starter-note'},error),
        h('p',{className:'jsd-starter-note'},'自动复盘在“自动化任务”中查看；也可从侧栏“专家中心”选择专家。'));
    }
    scope.slots.inject('conversation.hero.frame',()=>scope.slots.register({
      name:'conversation.hero.frame',id:'enterprise-welcome',
    },HeroFrame));
    scope.slots.inject('conversation.input.dock',()=>scope.slots.register({
      name:'conversation.input.dock',id:'enterprise-welcome-cards',order:-20,
      inject:sessionId=>({sessionId}),
    },WelcomeCards));
  }
  const encode = value => btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(value))))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const decode = token => JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(token.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0))));
  const marker = (label, value) => '[' + label.replace(/[\[\]\n]/g, ' ').slice(0, 240) + '](jsd-resource:' + encode(value) + ')';
  const addressFor = value => 'dsh-resource://enterprise/' + encode(value);
  const refOnly = value => {const {only, ...ref} = value; return ref;};
  async function readOriginal(address, signal, version) {
    // The deployed native preview consumes complete bytes, not a range transport.
    const options = {signal, cache:'no-cache', credentials:'same-origin'};
    if (version) options.headers = {'If-None-Match':version};
    const response = await fetch(address, options);
    if (response.status === 206) {
      await response.body?.cancel();
      throw new Error('原文响应不完整，请重新打开或联系管理员。');
    }
    return {response};
  }

  const originalPdfSlot = '@jsd-aird/original.pdf';
  const nativePdfKey = '@deepseek-ai/dsh-client-ui-sidebar-documentpreview/pdf';
  const pdfLanguages = {
    en: {code:'EN', name:'英文'}, 'zh-CN': {code:'CN', name:'简体中文'},
    ja: {code:'JA', name:'日文'}, ko: {code:'KO', name:'韩文'},
  };
  const commonPdfLanguages = Object.keys(pdfLanguages);
  // PDFMathTranslate-next 2.10.2 GUI language catalog.
  const additionalPdfLanguages = [
    "zh-HK", "zh-TW", "pl", "ru", "es", "pt", "pt-BR", "fr",
    "ms", "id", "tk", "tl", "vi", "kk", "de", "nl", "ga", "it", "el", "sv",
    "da", "no", "is", "fi", "uk", "cs", "ro", "hu", "sk", "hr", "et", "lv",
    "lt", "be", "mk", "sq", "sr", "sl", "ca", "bg", "mt", "sw", "am", "om",
    "ti", "ht", "la", "lo", "ml", "gu", "th", "my", "ta", "te", "or", "hy",
    "mn", "ka", "km", "bs", "lb", "rm", "tr", "si", "uz", "ky", "tg", "ab",
    "aa", "af", "ak", "an", "av", "ee", "ay", "oj", "oc", "os", "pi", "ba",
    "eu", "br", "ch", "ce", "cv", "tn", "nr", "ng", "fo", "fj", "fy", "lg",
    "kg", "kl", "cu", "gn", "ia", "hz", "ki", "rn", "rw", "gl", "kr", "kw",
    "kv", "xh", "co", "cr", "qu", "ku", "kj", "li", "ln", "gv", "mg", "mh",
    "mi", "nv", "na", "ny", "nn", "sc", "se", "sm", "sg", "sn", "eo", "gd",
    "so", "st", "tt", "ty", "to", "tw", "wa", "cy", "ve", "vo", "ie", "ho",
    "ig", "io", "iu", "ik", "ii", "yo", "za", "ts", "zu",
  ];
  const languageNames = new Intl.DisplayNames(['zh-CN'], {type:'language'});
  for (const code of additionalPdfLanguages) {
    pdfLanguages[code] = {code:code.toUpperCase(), name:languageNames.of(code)};
  }
  pdfLanguages['zh-HK'].name = '繁体中文（香港）';
  pdfLanguages['zh-TW'].name = '繁体中文（台湾）';
  additionalPdfLanguages.sort((a,b)=>pdfLanguages[a].name.localeCompare(pdfLanguages[b].name,'zh-CN'));
  const defaultPdfLanguages = {sourceLanguage:'en', targetLanguage:'zh-CN'};
  function translationEndpoint(path, {sourceLanguage, targetLanguage}, content = false) {
    if (!path) return null;
    const endpoint = content ? path+'/content' : path;
    if (sourceLanguage === 'en' && targetLanguage === 'zh-CN') return endpoint;
    return endpoint+'?'+new URLSearchParams({sourceLanguage, targetLanguage});
  }
  // Only immutable, same-origin source endpoints enter this adapter. Content
  // authorization remains in Java; the PDF renderer and sidebar belong to dsh.
  function originalUrl(value) {
    return sourceLinks.originalAddress(value, location.origin);
  }
  async function requestPdfTranslation(endpoint) {
    const csrfResponse = await fetch('/api/v1/auth/csrf', {credentials:'same-origin', cache:'no-store'});
    if (!csrfResponse.ok) throw new Error('无法获取提交凭据');
    const {data:csrf} = await csrfResponse.json();
    const headers = csrf?.token ? {'X-XSRF-TOKEN':csrf.token} : {};
    const response = await fetch(endpoint, {method:'POST', headers, credentials:'same-origin', cache:'no-store'});
    const result = await response.json().catch(()=>null);
    if (!response.ok || !result?.data) throw new Error(result?.message || '翻译提交失败');
    return result.data;
  }

  function usePageTranslation(endpoint, visible, batchProcessing) {
    const [states, setStates] = useState({});
    const submissions = useRef(new Set());
    const [refresh, setRefresh] = useState(0);
    const state = states[endpoint] ?? null;
    function update(endpoint, status) {
      setStates(previous=>({...previous, [endpoint]:status}));
    }
    useEffect(() => {
      if (!endpoint || !visible) return;
      const controller = new AbortController();
      let timer;
      async function poll() {
        try {
          const response = await fetch(endpoint, {
            credentials:'same-origin', cache:'no-store', signal:controller.signal
          });
          if (!response.ok) throw new Error('译文状态暂时无法读取');
          const {data} = await response.json();
          if (controller.signal.aborted || submissions.current.has(endpoint)) return;
          update(endpoint, data.status);
          if (data.status === 'QUEUED' || data.status === 'TRANSLATING' ||
              (batchProcessing && data.status !== 'TRANSLATED')) timer = setTimeout(poll, 1800);
        } catch {
          if (!controller.signal.aborted && !submissions.current.has(endpoint)) update(endpoint, 'LOOKUP_FAILED');
          if (!controller.signal.aborted && batchProcessing) timer = setTimeout(poll, 3000);
        }
      }
      void poll();
      return () => {controller.abort(); clearTimeout(timer);};
    }, [endpoint, visible, refresh, batchProcessing]);
    async function submit(requestEndpoint) {
      const status = states[requestEndpoint];
      if (status === 'LOOKUP_FAILED') {
        setRefresh(value => value + 1);
        return;
      }
      if (status === 'TRANSLATED' || status === 'QUEUED' || status === 'TRANSLATING') return;
      if (submissions.current.has(requestEndpoint)) return;
      submissions.current.add(requestEndpoint);
      update(requestEndpoint, 'SUBMITTING');
      try {
        const data = await requestPdfTranslation(requestEndpoint);
        update(requestEndpoint, data.status);
        setRefresh(value => value + 1);
      } catch {
        update(requestEndpoint, 'SUBMIT_FAILED');
      } finally {
        submissions.current.delete(requestEndpoint);
      }
    }
    return {state, submit};
  }

  function usePdfTranslationBatch(endpoint, visible) {
    const [batches, setBatches] = useState({});
    const [refresh, setRefresh] = useState(0);
    const submissions = useRef(new Set());
    const current = batches[endpoint];
    useEffect(()=>{
      if (!endpoint || !visible) return;
      const controller = new AbortController();
      let timer;
      async function poll() {
        if (submissions.current.has(endpoint)) return;
        try {
          const response = await fetch(endpoint, {credentials:'same-origin', cache:'no-store', signal:controller.signal});
          if (!response.ok) throw new Error('无法读取翻译进度');
          const {data} = await response.json();
          if (controller.signal.aborted || submissions.current.has(endpoint)) return;
          setBatches(previous=>({...previous,[endpoint]:{...previous[endpoint],data}}));
          if (data?.processing) timer = setTimeout(poll, 3500);
        } catch {
          if (!controller.signal.aborted && current?.data?.processing) timer = setTimeout(poll, 5000);
        }
      }
      void poll();
      return ()=>{controller.abort(); clearTimeout(timer);};
    }, [endpoint, visible, refresh, current?.data?.processing]);
    async function submit(batchEndpoint, range, confirmed = false) {
      if (submissions.current.has(batchEndpoint)) return;
      submissions.current.add(batchEndpoint);
      setBatches(previous=>({...previous,[batchEndpoint]:{...previous[batchEndpoint],submitting:true,error:null,confirmation:null}}));
      try {
        const url = new URL(batchEndpoint, location.origin);
        if (range) {
          url.searchParams.set('firstPage', range.firstPage);
          url.searchParams.set('lastPage', range.lastPage);
        }
        if (confirmed) url.searchParams.set('confirmed', 'true');
        const result = await requestPdfTranslation(url);
        setBatches(previous=>({...previous,[batchEndpoint]:{
          data:result.confirmation ? previous[batchEndpoint]?.data : result.batch,
          confirmation:result.confirmation,
        }}));
      } catch (error) {
        setBatches(previous=>({...previous,[batchEndpoint]:{...previous[batchEndpoint],submitting:false,error:error.message}}));
      } finally {
        submissions.current.delete(batchEndpoint);
        setRefresh(value=>value+1);
      }
    }
    function dismissConfirmation() {
      setBatches(previous=>({...previous,[endpoint]:{...previous[endpoint],confirmation:null}}));
    }
    return {batch:current?.data, batchError:current?.error, batchSubmitting:current?.submitting,
      confirmation:current?.confirmation, submitBatch:submit, dismissConfirmation};
  }

  function TranslationPageProgress({batch}) {
    const total = batch.lastPage-batch.firstPage+1;
    return h('span',{className:'jsd-translation-meter'},
      h('span',{'aria-hidden':true},batch.translatedPages+' / '+total),
      h('progress',{'aria-label':'翻译进度',value:batch.translatedPages,max:total}));
  }
  function PdfLanguagePicker({languages, currentPage, batchSubmitting, apply, openRange, onRangeOpened}) {
    const details = useRef(null);
    const [draft, setDraft] = useState(languages);
    const [moreLanguages, setMoreLanguages] = useState({});
    const [openLanguage, setOpenLanguage] = useState(null);
    const [scope, setScope] = useState('all');
    const [first, setFirst] = useState(currentPage);
    const [last, setLast] = useState(currentPage);
    const firstInput = useRef(null);
    useEffect(()=>{
      if (!openRange) return;
      setDraft(languages); setScope('range'); setFirst(currentPage); setLast(currentPage);
      details.current.open = true;
      onRangeOpened();
    }, [openRange]);
    useEffect(()=>{
      if (scope === 'range' && details.current.open) firstInput.current?.focus();
    }, [scope]);
    useEffect(() => {
      function closeOutside(event) {
        if (details.current?.open && !details.current.contains(event.target)) details.current.open = false;
      }
      document.addEventListener('pointerdown', closeOutside);
      return () => document.removeEventListener('pointerdown', closeOutside);
    }, []);
    function field(label, key) {
      const expanded = openLanguage === key;
      const values = moreLanguages[key] ? [...commonPdfLanguages,...additionalPdfLanguages] :
        [...new Set([...commonPdfLanguages,draft[key]])];
      return h('div',{className:'jsd-pdf-language-field'},label,
        h('div',null,h('button',{type:'button',className:'jsd-pdf-language-trigger',
          'aria-label':label+'：'+pdfLanguages[draft[key]].name,'aria-expanded':expanded,
          onClick:()=>setOpenLanguage(expanded ? null : key)},pdfLanguages[draft[key]].name),
        expanded && h('div',{className:'jsd-pdf-language-menu'},
          h('div',{className:'jsd-pdf-language-items'},values.map(value=>h('button',{key:value,type:'button',
            'aria-pressed':draft[key]===value,onClick:()=>{setDraft({...draft,[key]:value});setOpenLanguage(null);}},
            pdfLanguages[value].name))),
          !moreLanguages[key] && h('button',{type:'button',className:'jsd-pdf-more-languages',
            onClick:()=>setMoreLanguages(previous=>({...previous,[key]:true}))},'加载更多语言'))));
    }
    return h('details',{ref:details,className:'jsd-pdf-languages',onKeyDown:event=>{
      if (event.key === 'Escape' && details.current.open) {
        event.stopPropagation();
        if (openLanguage) {
          details.current.querySelector('.jsd-pdf-language-trigger[aria-expanded="true"]')?.focus();
          setOpenLanguage(null);
          return;
        }
        details.current.open = false;
        details.current.querySelector('summary')?.focus();
      }
    }},
      h('summary',{title:'翻译选项','aria-label':'翻译选项',onClick:()=>{
        if (!details.current.open) {
          setOpenLanguage(null);
          setDraft(languages); setScope('all'); setFirst(currentPage); setLast(currentPage);
        }
      }},h('span',{'aria-hidden':true})),
      h('form',{className:'jsd-pdf-language-form',onSubmit:event=>{
        event.preventDefault();
        details.current.open = false;
        details.current.querySelector('summary')?.focus();
        apply(draft, scope, scope === 'range' ? {firstPage:Number(first),lastPage:Number(last)} : null);
      }},
        field('源语言','sourceLanguage'),field('目标语言','targetLanguage'),
        h('label',null,'范围',h('select',{value:scope,onChange:event=>setScope(event.target.value)},
          h('option',{value:'page'},'当前页'),h('option',{value:'range'},'页码范围'),h('option',{value:'all'},'整篇文献'))),
        scope === 'range' && h('div',{className:'jsd-pdf-page-range'},
          h('input',{ref:firstInput,type:'number',min:1,step:1,required:true,'aria-label':'起始页',value:first,
            onChange:event=>setFirst(event.target.value)}),
          h('span',{'aria-hidden':true},'–'),
          h('input',{type:'number',min:Math.max(1,Number(first)),step:1,required:true,'aria-label':'结束页',value:last,
            onChange:event=>setLast(event.target.value)})),
        h('button',{type:'submit',disabled:draft.sourceLanguage === draft.targetLanguage ||
            (scope !== 'page' && batchSubmitting)},scope === 'page' ? '翻译本页' : scope === 'all' ? '翻译整篇' : '提交翻译')));
  }

  function PdfTranslationConfirmation({confirmation, dismiss, confirm, chooseRange}) {
    const dialog = useRef(null);
    const title = React.useId();
    const description = React.useId();
    useEffect(()=>{ dialog.current.showModal(); }, []);
    return h('dialog',{ref:dialog,className:'jsd-pdf-translation-confirmation',
      'aria-labelledby':title,'aria-describedby':description,onCancel:event=>{event.preventDefault(); dismiss();}},
      h('h2',{id:title},'翻译整篇文献'),
      h('p',{id:description},'共 '+confirmation.totalPages+' 页，已缓存 '+confirmation.cachedPages+
        ' 页，本次需翻译 '+(confirmation.totalPages-confirmation.cachedPages)+' 页。'),
      h('div',null,
        chooseRange && h('button',{type:'button',autoFocus:true,onClick:chooseRange},'选页码范围'),
        h('button',{type:'button',onClick:confirm},'翻译整篇')));
  }

  function OriginalBody({useTabInfo, renderSlot, previewCache}) {
    const {IconDownloadOutlineRegular, Tooltip} = require('@deepseek-ai/dsh-client-ui-primitives');
    const {tab} = useTabInfo(), root = useRef(null);
    const url = originalUrl(decode(tab.navigation.address.split('/').at(-1)));
    const address = url?.href;
    const target = new URLSearchParams(url?.hash.slice(1));
    const requestedPage = Number(target.get('page'));
    const page = Number.isSafeInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1;
    const [content, setContent] = useState(null), [error, setError] = useState('');
    const [pdfInfo, setPdfInfo] = useState(null);
    const [fileTranslation, setFileTranslation] = useState(null);
    const initialLanguages = {sourceLanguage:target.get('sourceLanguage'),targetLanguage:target.get('targetLanguage')};
    const opensTranslation = knowledgePdfPath(url?.pathname) && target.get('translation') === '1' &&
      Object.hasOwn(pdfLanguages,initialLanguages.sourceLanguage) && Object.hasOwn(pdfLanguages,initialLanguages.targetLanguage) &&
      initialLanguages.sourceLanguage !== initialLanguages.targetLanguage;
    const [location, setLocation] = useState(null);
    const initialEndpoint = opensTranslation
      ? translationEndpoint(url.pathname.replace(/\/content$/, '/pdf-translation/')+page, initialLanguages) : null;
    const [translationView, setTranslationView] = useState(()=>initialEndpoint ? {endpoint:initialEndpoint, mode:'translated'} : null);
    const [selectedLanguages, setSelectedLanguages] = useState(()=>opensTranslation ? {address,languages:initialLanguages} : null);
    const [openRange, setOpenRange] = useState(false);
    const originalPane = useRef(null), translatedPane = useRef(null);
    const readingPosition = useRef(null), syncedScroll = useRef(new WeakMap());
    const [translated, setTranslated] = useState({});
    const [translationLoad, setTranslationLoad] = useState(0);
    const pageCount = pdfInfo?.content === content ? pdfInfo?.pageCount : null;
    const currentPage = location?.address === address ? location.page : Math.min(page, pageCount ?? page);
    const knowledgePdf = knowledgePdfPath(url?.pathname);
    const linkedFileTranslation = fileTranslation?.address === address ? fileTranslation.href : null;
    const readingAddress = knowledgePdf ? (() => {
      const reading = new URL(address);
      reading.searchParams.set('readingCopy', 'true');
      return reading.href;
    })() : address;
    const translationBase = content?.kind === 'bytes' && knowledgePdf
      ? url.pathname.replace(/\/content$/, '/pdf-translation/') : null;
    const translationPath = translationBase ? translationBase+currentPage : null;
    const languages = selectedLanguages?.address === address ? selectedLanguages.languages : defaultPdfLanguages;
    const sourceLanguage = pdfLanguages[languages.sourceLanguage], targetLanguage = pdfLanguages[languages.targetLanguage];
    const endpoint = translationEndpoint(translationPath, languages);
    const batchPath = translationBase ? translationBase+'batch' : null;
    const batchEndpoint = translationEndpoint(batchPath, languages);
    const {batch, batchError, batchSubmitting, confirmation, submitBatch, dismissConfirmation} =
      usePdfTranslationBatch(batchEndpoint, tab.visible);
    const batchProcessing = Boolean(batch?.processing && currentPage >= batch.firstPage && currentPage <= batch.lastPage);
    const {state:translationState, submit} = usePageTranslation(endpoint, tab.visible, batchProcessing);
    const wantsTranslation = endpoint && translationView?.endpoint === endpoint;
    const batchReady = batch && !batch.processing && !batch.failedPages &&
      batch.translatedPages === batch.lastPage-batch.firstPage+1;
    const continuousTranslation = wantsTranslation &&
      batchReady && currentPage >= batch.firstPage && currentPage <= batch.lastPage;
    const translatedAddress = continuousTranslation ? translationEndpoint(batchPath, languages, true) :
      wantsTranslation && translationState === 'TRANSLATED'
      ? translationEndpoint(translationPath, languages, true) : null;
    const translatedPage = continuousTranslation ? currentPage-batch.firstPage+1 : 1;
    const translationKey = continuousTranslation ? translatedAddress+'#'+batch.id : translatedAddress;
    const translationContent = translated[translationKey];
    const showingTranslation = Boolean(translationContent?.content);
    const compareSelected = wantsTranslation && translationView.mode === 'compare';
    const comparing = showingTranslation && compareSelected;
    const comparisonAddress = comparing ? translationEndpoint(
      (continuousTranslation ? batchPath : translationPath)+'/comparison', languages) : null;
    const downloadAddress = compareSelected
      ? comparisonAddress && (continuousTranslation
        ? comparisonAddress+(comparisonAddress.includes('?') ? '&' : '?')+'batchId='+encodeURIComponent(batch.id)
        : comparisonAddress)
      : showingTranslation ? translatedAddress : readingAddress;

    useEffect(() => {
      if (!translatedAddress || translationContent?.content) return;
      const controller = new AbortController();
      fetch(translatedAddress, {credentials:'same-origin', cache:'no-store', signal:controller.signal})
        .then(async response => {
          if (!response.ok || response.headers.get('content-type')?.split(';')[0] !== 'application/pdf') {
            throw new Error('无法加载译文');
          }
          const data = new Uint8Array(await response.arrayBuffer());
          if (!controller.signal.aborted) setTranslated(previous=>Object.fromEntries(
            [...Object.entries(previous).filter(([key])=>key!==translationKey),
              [translationKey,{content:{kind:'bytes', data}}]].slice(-4)));
        })
        .catch(() => {
          if (!controller.signal.aborted) setTranslated(previous=>({...previous,[translationKey]:{error:'无法加载译文'}}));
        });
      return () => controller.abort();
    }, [translationKey, translationLoad]);
    useEffect(() => {
      const controller = new AbortController(); let imageUrl; setContent(null); setError('');
      if (!readingAddress) {setError('原文地址无效。'); return;}
      previewCache.load(readingAddress, controller.signal)
        .then(async ({response,content:pdfContent}) => {
          if (pdfContent) {
            if (!controller.signal.aborted) setContent(pdfContent);
            return;
          }
          if (!response.ok) throw new Error('无法读取原文，请检查当前权限和版本。');
          const mime = response.headers.get('content-type')?.split(';')[0];
          if (mime !== 'application/pdf' && knowledgePdf) {
            void fetch(url.pathname.replace(/\/content$/, '/file-translation/status'), {
              signal:controller.signal, cache:'no-store', credentials:'same-origin',
            }).then(response=>response.ok ? response.json() : null).then(state => {
            const version = url.pathname.match(/^\/api\/v1\/knowledge\/documents\/([a-f0-9-]{36})\/versions\/([a-f0-9-]{36})\/content$/);
            if (!controller.signal.aborted && state?.data?.status && state.data.status !== 'UNAVAILABLE' && version) {
              setFileTranslation({address,href:'/knowledge/documents/'+version[1]+'?view=translation&versionId='+version[2]});
            }
            }).catch(()=>null);
          }
          if (mime?.startsWith('image/')) {
            const blob = await response.blob();
            if (!controller.signal.aborted) {imageUrl = URL.createObjectURL(blob); setContent({kind:'image',url:imageUrl});}
            return;
          }
          if (mime !== 'application/pdf') throw new Error('此原文格式请使用原文件入口打开。');
          throw new Error('原文内容无法读取，请重新打开。');
        }).catch(e => {if (!controller.signal.aborted) setError(e.message);});
      return () => {controller.abort(); if (imageUrl) URL.revokeObjectURL(imageUrl);};
    }, [readingAddress, previewCache]);
    useEffect(() => {
      setLocation(null);
      setTranslationView(initialEndpoint ? {endpoint:initialEndpoint, mode:'translated'} : null);
      readingPosition.current = null;
    }, [address, initialEndpoint, tab.navigation.revision]);
    useEffect(() => {
      if (content?.kind !== 'bytes' || !root.current || !tab.visible) return;
      const node = root.current;
      const locate = () => {
        const pages = originalPane.current?.querySelectorAll('[data-pdf-page]');
        if (!pages?.length) return;
        const pageCount = pages.length;
        setPdfInfo(previous => previous?.content === content && previous.pageCount === pageCount
          ? previous : {content, pageCount});
        const target = pages[Math.min(page, pageCount) - 1];
        if (!target || originalPane.current.hidden) return;
        target.scrollIntoView({block:'start'});
        if (target.querySelector('canvas')?.closest('[hidden]') === null) observer.disconnect();
      };
      const observer = new MutationObserver(locate);
      observer.observe(node,{childList:true,subtree:true,attributes:true,attributeFilter:['hidden']});
      locate(); return () => observer.disconnect();
    }, [content, page, tab.visible, tab.navigation.revision]);
    const scrollport = pane => pane.current?.querySelector('[data-document-zoom-scrollport]');
    function pageOffset(port, pageNumber) {
      const target = port.querySelector('[data-pdf-page="'+pageNumber+'"]');
      return target ? target.getBoundingClientRect().top - port.getBoundingClientRect().top + port.scrollTop : 0;
    }
    function getPosition(port, pageNumber) {
      const target = port?.querySelector('[data-pdf-page="'+pageNumber+'"]');
      return target?.offsetHeight ? {
        x:port.scrollLeft / Math.max(1, port.scrollWidth - port.clientWidth),
        y:(port.scrollTop - pageOffset(port, pageNumber)) / target.offsetHeight,
      } : null;
    }
    function restorePosition(port, pageNumber, position, waitForCanvas = true) {
      const target = port?.querySelector('[data-pdf-page="'+pageNumber+'"]');
      if (!target?.offsetHeight ||
          (waitForCanvas && !target.querySelector('canvas')?.closest('[data-document-zoom-surface]:not([hidden])'))) return false;
      port.scrollLeft = position.x * (port.scrollWidth - port.clientWidth);
      port.scrollTop = pageOffset(port, pageNumber) + position.y * target.offsetHeight;
      syncedScroll.current.set(port, [port.scrollLeft, port.scrollTop]);
      return true;
    }
    React.useLayoutEffect(() => {
      const position = readingPosition.current;
      if (position?.path !== translationPath || !tab.visible) return;
      const pending = [];
      if (!showingTranslation || comparing) pending.push([originalPane, currentPage]);
      if (showingTranslation) pending.push([translatedPane, translatedPage]);
      const observer = new MutationObserver(locate);
      function locate() {
        for (let index = pending.length - 1; index >= 0; index--) {
          const [pane, number] = pending[index];
          if (restorePosition(scrollport(pane), number, position)) pending.splice(index, 1);
        }
        if (!pending.length) {
          if (showingTranslation || !wantsTranslation) readingPosition.current = null;
          observer.disconnect();
        }
      }
      observer.observe(root.current, {subtree:true, childList:true, attributes:true, attributeFilter:['hidden']});
      locate();
      return () => observer.disconnect();
    }, [translatedAddress, translationPath, showingTranslation, comparing, tab.visible]);
    function selectMode(mode, requestedEndpoint = endpoint) {
      const original = scrollport(originalPane);
      const chinese = scrollport(translatedPane);
      const position = getPosition(comparing || !showingTranslation ? original : chinese,
        comparing || !showingTranslation ? currentPage : translatedPage);
      if (position) readingPosition.current = {...position, path:translationPath};
      if (translationContent?.error && mode !== 'original') {
        setTranslated(({[translationKey]: ignored,...previous})=>previous);
        setTranslationLoad(value=>value+1);
      }
      setTranslationView(mode === 'original' ? null : {endpoint:requestedEndpoint, mode});
    }
    function translatePage(pair) {
      const requestedEndpoint = translationEndpoint(translationPath, pair);
      setSelectedLanguages({address, languages:pair});
      const mode = comparing ? 'compare' : 'translated';
      selectMode(mode, requestedEndpoint);
      void submit(requestedEndpoint);
    }
    function applyTranslation(pair, scope, range) {
      if (scope === 'page') {
        translatePage(pair);
        return;
      }
      setSelectedLanguages({address,languages:pair});
      void submitBatch(translationEndpoint(batchPath, pair), range);
    }
    function handlePdfScroll(event, isOriginal) {
      const port = scrollport(isOriginal ? originalPane : translatedPane);
      if (event.target !== port) return;
      const synced = syncedScroll.current.get(port);
      syncedScroll.current.delete(port);
      if (synced?.[0] === port.scrollLeft && synced[1] === port.scrollTop) return;
      if (comparing) {
        const visiblePage = continuousTranslation ? visiblePdfPage(event) : isOriginal ? currentPage : 1;
        if (!visiblePage) return;
        const documentPage = isOriginal ? visiblePage : continuousTranslation ? batch.firstPage+visiblePage-1 : currentPage;
        const matchingPage = isOriginal ? continuousTranslation ? visiblePage-batch.firstPage+1 : 1 : documentPage;
        const position = getPosition(port, visiblePage);
        if (position) restorePosition(scrollport(isOriginal ? translatedPane : originalPane),
          matchingPage, position, false);
        if (continuousTranslation) updateVisiblePage(documentPage);
        return;
      }
      if ((isOriginal && !wantsTranslation) || (!isOriginal && continuousTranslation)) {
        const visiblePage = visiblePdfPage(event);
        if (visiblePage) updateVisiblePage(isOriginal ? visiblePage : batch.firstPage+visiblePage-1);
      }
    }
    function visiblePdfPage(event) {
      const bounds = event.target.getBoundingClientRect();
      let largest = 0, visiblePage = 0;
      for (const element of event.currentTarget.querySelectorAll('[data-pdf-page]')) {
        const rect = element.getBoundingClientRect();
        const overlap = Math.min(bounds.bottom, rect.bottom) - Math.max(bounds.top, rect.top);
        if (overlap > largest) {
          largest = overlap;
          visiblePage = Number(element.getAttribute('data-pdf-page'));
        }
      }
      return visiblePage;
    }
    function updateVisiblePage(nextPage) {
      if (nextPage === currentPage) return;
      setLocation({address, page:nextPage});
      if (wantsTranslation) setTranslationView({endpoint:translationEndpoint(translationBase+nextPage, languages),
        mode:translationView.mode});
    }
    function renderPdf(pdfAddress, pdfContent) {
      return renderSlot(originalPdfSlot, {resourceAddress:pdfAddress,content:pdfContent,wrap:false,
        scrollportRef:()=>{},addResource:()=>{},setResources:()=>{}},
        {entryKey:nativePdfKey,hookContext:useTabInfo});
    }
    const labels = {SUBMITTING:'单页提交中…', QUEUED:'本页排队中…', TRANSLATING:'本页翻译中…',
      FAILED:'本页翻译失败', LOOKUP_FAILED:'无法读取本页状态', SUBMIT_FAILED:'本页提交失败'};
    const pending = ['SUBMITTING','QUEUED','TRANSLATING'].includes(translationState);
    const downloadLabel = compareSelected ? '下载对照' :
      showingTranslation ? (continuousTranslation ? '下载译文 PDF' : '下载本页译文') :
      content?.kind === 'image' ? '下载此页图片' : '下载原文件';
    return h('section',{ref:root,className:'jsd-original'},
      h('div',{className:'jsd-original-toolbar'},h('span',null,
        linkedFileTranslation ? '原文' : content?.kind === 'image' ? '原文 · 第 '+currentPage+' 页' :
          'PDF 第 '+currentPage+' 页'+(pageCount ? ' / 共 '+pageCount+' 页' : '')),
        endpoint && translationState === 'TRANSLATED' && h('div',{className:'jsd-translation-modes',role:'group','aria-label':'阅读模式'},
            h('button',{key:'original',type:'button',className:'jsd-pdf-mode-button',
              title:'原文 · '+sourceLanguage.name,'aria-label':'原文 · '+sourceLanguage.name,
              'aria-pressed':!wantsTranslation,onClick:()=>selectMode('original')},sourceLanguage.code),
            h('button',{key:'translated',type:'button',className:'jsd-pdf-mode-button',
              title:'译文 · '+targetLanguage.name,'aria-label':'译文 · '+targetLanguage.name,
              'aria-pressed':Boolean(wantsTranslation && translationView.mode === 'translated'),
              onClick:()=>selectMode('translated')},targetLanguage.code),
            h('button',{key:'compare',type:'button',className:'jsd-pdf-mode-button jsd-compare-button',title:'左右对照','aria-label':'左右对照',
              'aria-pressed':Boolean(wantsTranslation && translationView.mode === 'compare'),
              onClick:()=>selectMode('compare')},h('span',{'aria-hidden':true}))),
        h('div',{className:'jsd-translation-actions'},
          linkedFileTranslation && h('a',{className:'jsd-translation-action',href:linkedFileTranslation},'翻译'),
          endpoint && translationState !== 'UNAVAILABLE' && h(React.Fragment,null,
          batch?.processing ? h(TranslationPageProgress,{batch}) :
          pending ? h('span',{className:'jsd-translation-meter',role:'status'},labels[translationState]) :
            h('button',{className:'jsd-translation-action',type:'button',disabled:batchSubmitting || !translationState,
              title:'翻译整篇 · 英文 → 简体中文','aria-label':batchSubmitting ? '提交中' : '翻译整篇',
              onClick:()=>applyTranslation(defaultPdfLanguages,'all',null)},
              batchSubmitting ? '提交中…' : '翻译整篇'),
          h(PdfLanguagePicker,{key:translationPath,languages,currentPage,batchSubmitting,apply:applyTranslation,
            openRange,onRangeOpened:()=>setOpenRange(false)})),
        downloadAddress && h(Tooltip,{label:downloadLabel,side:'bottom',align:'end',delayMs:500,portal:true},
          h('a',{className:'jsd-original-download','aria-label':downloadLabel,
            href:downloadAddress,
            download:!comparing && showingTranslation && !continuousTranslation ? '第 '+currentPage+' 页-'+targetLanguage.name+'.pdf' : true},
            h(IconDownloadOutlineRegular,{size:16}))))),
      labels[translationState] && !pending && !batchProcessing && h('span',{className:'jsd-translation-feedback',role:'alert'},
        labels[translationState]),
      confirmation && h(PdfTranslationConfirmation,{confirmation,dismiss:dismissConfirmation,
        confirm:()=>void submitBatch(batchEndpoint,null,true),
        chooseRange:()=>{dismissConfirmation(); setOpenRange(true);}}),
      batch && !batch.processing && batch.failedPages > 0 && h('div',{className:'jsd-pdf-batch-progress'},
        h('span',{role:'status'},batch.failedPages+' 页失败'),
        h('button',{type:'button',disabled:batchSubmitting, 'aria-label':'重试失败页',
          onClick:()=>void submitBatch(batchEndpoint,{firstPage:batch.firstPage,lastPage:batch.lastPage})},'重试')),
      batchError && h('span',{className:'jsd-translation-feedback',role:'alert'},batchError),
      translatedAddress && !translationContent && h('span',{className:'jsd-translation-feedback',role:'status'},'读取译文…'),
      translationContent?.error && h('span',{className:'jsd-translation-feedback',role:'alert'},translationContent.error),
      error ? h('p',{role:linkedFileTranslation ? undefined : 'alert'},error) : !content ? h('p',{role:'status'},'读取原文…') :
        content.kind === 'image' ? h('img',{className:'jsd-spectrum-original',src:content.url,alt:'图谱原始页面 · 第 '+page+' 页'}) :
        h('div',{className:'jsd-pdf-panes','data-comparing':comparing || undefined},
          comparing && h('style',null,
            continuousTranslation
              ? `[data-jsd-compare-range="${batch.firstPage}-${batch.lastPage}"] [data-pdf-page]:nth-child(-n+${batch.firstPage-1}), [data-jsd-compare-range="${batch.firstPage}-${batch.lastPage}"] [data-pdf-page]:nth-child(n+${batch.lastPage+1}) { display:none }`
              : `[data-jsd-compare-page="${currentPage}"] [data-pdf-page]:not([data-pdf-page="${currentPage}"]) { display:none }`),
          h('div',{ref:originalPane,className:'jsd-original-pdf',hidden:showingTranslation && !comparing,
            'data-jsd-compare-range':comparing && continuousTranslation ? batch.firstPage+'-'+batch.lastPage : undefined,
            'data-jsd-compare-page':comparing && !continuousTranslation ? currentPage : undefined,onScrollCapture:event=>handlePdfScroll(event,true)},
            comparing && h('span',{className:'jsd-pdf-pane-label'},sourceLanguage.name),
            renderPdf(address, content)),
          showingTranslation && h('div',{ref:translatedPane,className:'jsd-original-pdf',key:translatedAddress,
            onScrollCapture:event=>handlePdfScroll(event,false)},
            comparing && h('span',{className:'jsd-pdf-pane-label'},targetLanguage.name),
            renderPdf(translatedAddress, translationContent.content))));
  }
  function registerCollaborationHistory(scope) {
    const slot = 'conversation.chat.node';
    scope.slots.inject(slot, () => {
      let native, dispose;
      const sync = () => {
        const entry = scope.slots.entries(slot).find(item =>
          item.options.key === 'context' && (item.options.priority || 0) === 0);
        if (entry === native) return;
        native = entry;
        dispose?.();
        dispose = entry && scope.slots.register({name:slot,key:'context',priority:-100,
          inject:entry.inject,locale:entry.locale,store:entry.store}, props => {
          const {node} = props;
          const content = node.data.content.filter(block =>
            block.type !== 'tool-removal' || block.toolName !== 'collaborate_experts');
          if (content.length === node.data.content.length) return h(entry.component,props);
          if (!content.length) return null;
          return h(entry.component,{...props,node:{...node,data:{...node.data,content}}});
        });
      };
      const unsubscribe = scope.slots.subscribe(slot,sync);
      sync();
      return () => {unsubscribe();dispose?.();};
    });
  }
  function registerExpertUsage(scope) {
    const requests=new Map();
    function useExpertUsage(props) {
      const id=props.useSession(s=>s.sessionId);
      const running=props.useSession(s=>s.running);
      const count=props.useProjection('subagentCatalog')?.length || 0;
      const [snapshot,setSnapshot]=useState();
      useEffect(()=>{
        if (!count || !id || running) return;
        const key=id+'#'+count;
        let request=requests.get(key);
        if (!request) {
          request=api('expert-usage',{session_id:id}).catch(()=>undefined);
          requests.set(key,request);
          if (requests.size>12) requests.delete(requests.keys().next().value);
        }
        let alive=true;
        request.then(value=>{
          if (!value || value.total.partial) requests.delete(key);
          if (alive) setSnapshot({id,value});
        });
        return ()=>{alive=false;};
      },[id,count,running]);
      return snapshot?.id===id && count ? snapshot?.value : undefined;
    }
    const label=(t,row)=>(key,...args)=>{
      const title=t(key,...args);
      return row && (key==='message.turnUsage.title' || key==='stats.dialog.usageTitle')
        ? title+(row.partial?'（专家用量不全）':'（含专家）') : title;
    };
    const seats={'conversation.chat.turnTail':'enterprise.usage.tail',
      'conversation.chat.assistant-actions':'enterprise.usage.actions'};
    for (const [native,seat] of Object.entries(seats)) {
      scope.slots.inject(seat,()=>{
        let entries=[],clean=[];
        function sync(){
          const next=scope.slots.entriesOfSlot(native);
          if (entries.length===next.length && entries.every((e,i)=>next[i]===e)) return;
          entries=next;
          clean.forEach(fn=>fn());
          clean=entries.map(e=>scope.slots.register({name:seat,id:e.options.id,order:e.options.order,
            inject:e.inject,locale:e.locale,store:e.store},e.component));
        }
        const off=scope.slots.subscribe(native,sync);
        sync();return ()=>{off();clean.forEach(fn=>fn());};
      });
    }
    for(const dock of [true,false]){
      const name=dock?'conversation.composer.dock':'conversation.chat.node';
      scope.slots.inject(name,()=>{
        let current,dispose;
        function sync(){
          const entry=scope.slots.entries(name).find(e=>!e.options.priority &&
            (dock?e.options.id==='usage':e.options.key==='turn-tail'));
          if (!entry || entry===current) return;
          current=entry;dispose?.();
          function Usage(props) {
            const stats=useExpertUsage(props);
            if (dock) {
              const row=stats?.total;
              return h(entry.component,{...props,t:label(props.t,row),
                useProjection:key=>addUsage(props.useProjection(key),key==='tokenUsage'?row?.usage:undefined)});
            }
            const data=props.node.data,row=stats?.turns[data.turn];
            const renderSlot=(slot,...args)=>props.renderSlot(seats[slot]||slot,...args);
            return h(entry.component,{...props,renderSlot,t:label(props.t,row),
              node:{...props.node,data:{...data,tokenUsage:addUsage(data.tokenUsage??row?.main,row?.usage)}}});
          }
          dispose=scope.slots.register({name,priority:-100,inject:entry.inject,locale:entry.locale,store:entry.store,
            ...(dock?{id:'usage',order:entry.options.order}:{key:'turn-tail',
              children:Object.fromEntries(Object.values(seats).map(key=>[key,{kind:'list',scope:'session'}]))})},Usage);
        }
        const off=scope.slots.subscribe(name,sync);
        sync();return ()=>{off();dispose?.();};
      });
    }
  }
  function registerSourceMarkdown(scope) {
    const {MarkdownDelegateProvider,useMarkdownDelegate}=require('@deepseek-ai/dsh-client-ui-primitives');
    const CitedAnswer=sourceLinks.createCitedAnswer(React);
    // Separate seats retain the native child components without redeclaring
    // slots owned by ui-chat. The wrapper only projects assistant text.
    const seats = {
      'conversation.chat.reasoning.body':'enterprise.source.reasoning',
      'conversation.chat.message.images':'enterprise.source.images',
    };
    scope.slots.inject('conversation.chat.node', () => {
      let current, dispose;
      const sync = () => {
        const entry = scope.slots.entries('conversation.chat.node').find(item =>
          item.options.key === 'assistant-step' && (item.options.priority || 0) === 0);
        if (!entry || entry === current) return;
        current = entry; dispose?.();
        function ReadableSources(props) {
          const markdownDelegate=useMarkdownDelegate();
          const data=props.node.data;
          const renderSlot=React.useCallback((name,owner,options)=>
            props.renderSlot(seats[name] || name,owner,options),[props.renderSlot]);
          return h(CitedAnswer,{
            blocks:data.blocks,origin:location.origin,receipt:h('div',{'data-jsd-translation-receipt':''}),
            render:blocks=>{
              const native=h(entry.component,{...props,renderSlot,node:{...props.node,data:{...data,blocks}}});
              return blocks.some(block=>block.kind==='text')
                ? h(MarkdownDelegateProvider,{...markdownDelegate,resolveFileUrl:sourceLinks.workspaceFileDestination},native)
                : native;
            }});
        }
        dispose=scope.slots.register({name:'conversation.chat.node',key:'assistant-step',priority:-100,
          children:Object.fromEntries(Object.values(seats).map(name=>[name,{kind:'single',scope:'session'}])),
          inject:entry.inject,locale:entry.locale,store:entry.store},ReadableSources);
      };
      const unsubscribe=scope.slots.subscribe('conversation.chat.node',sync);
      sync();return ()=>{unsubscribe();dispose?.();};
    });
    for (const [native,seat] of Object.entries(seats)) {
      scope.slots.inject(seat, () => {
        let current, dispose;
        const sync=()=>{
          const entry=scope.slots.entriesOfSlot(native)[0];
          if(entry===current)return;
          dispose?.();current=entry;
          dispose=entry && scope.slots.register({name:seat,inject:entry.inject,
            locale:entry.locale,store:entry.store},entry.component);
        };
        const unsubscribe=scope.slots.subscribe(native,sync);
        sync();return ()=>{unsubscribe();dispose?.();};
      });
    }
  }
  function registerOriginals(scope) {
    const previewCache = originalPreview.createOriginalPreviewCache(readOriginal);
    scope.effect(() => () => previewCache.dispose());
    function CachedOriginalBody(props) { return h(OriginalBody, {...props, previewCache}); }
    scope.effect(() => scope.sidebarRightTabs.register({id:'@jsd-aird/original',kind:'enterprise-original',
      patterns:['dsh-resource://enterprise-original/**'],title:()=> '原文'}));
    scope.slots.inject('sidebar.right.pane.tab', () => scope.slots.register({
      name:'sidebar.right.pane.tab',key:'@jsd-aird/original',children:{
        [originalPdfSlot]:{kind:'keyed',scope:'session',inject:{hooks:{tabInfo:(_standard,info)=>info}}},
      },
    },CachedOriginalBody));
    registerNativePdfSlot(scope, originalPdfSlot);
    scope.effect(() => {
      const open = event => {
        if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        const link = event.target.closest?.('a[href]');
        if (!link || link.hasAttribute('download')) return;
        const url = originalUrl(link.href);
        const evidenceId = !url && link.closest('.jsd-cited-answer')
          && sourceLinks.legacyCitationId(link.href, location.origin);
        if (!url && !evidenceId) return;
        event.preventDefault(); event.stopPropagation();
        const show = address => scope.sidebarRight.openResource('dsh-resource://enterprise-original/'+encode(address.href));
        if (url) { show(url); return; }
        void api('citation-original',{evidence_id:evidenceId}).then(value=>{
          const address=originalUrl(value.url);
          if (!address) throw new Error('Invalid citation original');
          if(link.isConnected) show(address);
        }).catch(()=>{
          if (link.isConnected) {
            const status=document.createElement('span');
            status.setAttribute('role','status');
            status.textContent=' 无法打开此引用的原文';
            if(link.nextElementSibling?.getAttribute('role')!=='status') link.after(status);
          }
        });
      };
      document.addEventListener('click',open,true);
      return () => document.removeEventListener('click',open,true);
    });
  }
  function registerNativePdfSlot(scope, slot) {
    // Each child slot has one owner. Reuse the native registration in our own
    // seat, including its viewing store, locale and tab lifetime injection.
    // Subscribe because the native lazy renderer may register after this entry.
    scope.slots.inject(slot, () => {
      let current, dispose;
      const sync = () => {
        const entry = scope.slots.entriesOfSlot('sidebar.right.tab.document')
          .find(item => item.options.key === nativePdfKey);
        if (entry === current) return;
        dispose?.(); current = entry;
        dispose = entry && scope.slots.register({name:slot,key:nativePdfKey,
          store:entry.store,inject:entry.inject,locale:entry.locale},entry.component);
      };
      const unsubscribe = scope.slots.subscribe('sidebar.right.tab.document',sync);
      sync();
      return () => {unsubscribe();dispose?.();};
    });
  }
  function ResourceBody({ useTabInfo }) {
    const {tab} = useTabInfo();
    const token = tab.navigation.address.split('/').at(-1);
    const [value, setValue] = useState(null), [error, setError] = useState(''), [offset, setOffset] = useState(0);
    useEffect(() => {setOffset(0);}, [token]);
    useEffect(() => {
      const controller = new AbortController(); setValue(null); setError('');
      api('resource', {ref:refOnly(decode(token)),offset}, controller.signal).then(setValue)
        .catch(e => {if (!controller.signal.aborted) setError(e.message);});
      return () => controller.abort();
    }, [token, offset]);
    if (error) return h('p', {role:'alert',className:'jsd-resource'}, error);
    if (!value) return h('p',{className:'jsd-resource',role:'status'},'读取资料…');
    const ref = value.ref;
    if (ref.kind === 'SPECTRUM') return h(spectrumUI.SpectrumResourceBody, {React,value});
    const edit = ref.kind === 'PROJECT' ? '/projects/' + ref.resource_id : ref.kind === 'EXPERIMENT' ? '/experiments/' + ref.resource_id : null;
    return h('article',{className:'jsd-resource'},h('h2',null,value.title),h('p',null,'固定版本'),
      edit && h('a',{href:edit,target:'_blank',rel:'noopener'},'打开业务页面'),
      (value.candidates || []).map((item,index) => h('section',{key:index},
        h('small',null,item.source?.anchor?.page_no ? '第 ' + item.source.anchor.page_no + ' 页' : ''),
        h('pre',null,item.text))),
      offset > 0 && button('上一段',()=>setOffset(Math.max(0,offset-8))),
      value.next_offset != null && button('下一段',()=>setOffset(value.next_offset)));
  }
  function knowledgePdfPath(path) {
    return /^\/api\/v1\/knowledge\/documents\/[a-f0-9-]{36}\/versions\/[a-f0-9-]{36}\/content$/.test(path);
  }
  function translationReaderQuery(href) {
    const address = new URL(href, location.origin);
    if (address.origin !== location.origin || address.pathname !== '/render/translation' || address.hash) return '';
    const query = address.searchParams;
    const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
    if (query.get('watch') !== '1' || !uuid.test(query.get('uploadId') || '')) return '';
    if (!['true','false'].includes(query.get('pdf')) ||
        (query.get('pdf') === 'true' && !uuid.test(query.get('batchId') || ''))) return '';
    const parameters = new Set(['uploadId','name','pdf','sourceLanguage','targetLanguage','watch','batchId','firstPage','lastPage']);
    for (const key of query.keys()) if (!parameters.has(key) || query.getAll(key).length !== 1) return '';
    return query.toString();
  }
  function openTranslationResult(scope, query) {
    return scope.sidebarRight.openResource('dsh-resource://enterprise-translation/'+encode(query));
  }
  function registerTranslationCommands(scope) {
    const tabKey = '@jsd-aird/translation-result';
    const officePdfSlot = '@jsd-aird/translation.pdf';
    const {IconCompareSplitOutlineRegular, IconDownloadOutlineRegular} = require('@deepseek-ai/dsh-client-ui-primitives');
    function translationQueryOf(address) {
      const token = address.split('/').at(-1);
      try {
        const query = decode(token);
        return typeof query === 'string' ? query : '';
      } catch {
        return '';
      }
    }
    function PresentationPane({query, side, label, hidden, useTabInfo, renderSlot}) {
      const {tab} = useTabInfo();
      const signal = React.useMemo(()=>AbortSignal.any([tab.signal]),[tab.signal]);
      const paneTabInfo = React.useCallback(() => {
        const info = useTabInfo();
        return {...info, tab:{...info.tab, id:info.tab.id+'-translation-'+side, signal}};
      }, [useTabInfo, side, signal]);
      const [bytes, setBytes] = useState();
      const [status, setStatus] = useState('正在生成预览…');
      const [attempt, setAttempt] = useState(0);
      const [failed, setFailed] = useState(false);
      useEffect(()=>{
        const controller = new AbortController();
        const requestSignal = AbortSignal.any([controller.signal, signal]);
        let timer;
        async function load() {
          try {
            if (side === 'content') {
              const job = await fetch('/api/v1/translations/jobs?'+query,{signal:requestSignal});
              if (!job.ok) throw new Error('无法读取翻译进度');
              const value = (await job.json()).data;
              if (['READY','QUEUED','RUNNING','RETRY_WAIT'].includes(value.status)) {
                setStatus(value.status === 'RUNNING' ? '翻译中 '+value.progress+'%' : '等待翻译…');
                timer = setTimeout(load, 2000);
                return;
              }
              if (value.status !== 'SUCCEEDED') throw new Error('翻译未完成');
            }
            setStatus('正在生成预览…');
            const response = await fetch(base+'business/translation-preview/'+side+'?'+query,{signal:requestSignal});
            if (!response.ok) throw new Error('暂时无法预览此演示文稿');
            const data = new Uint8Array(await response.arrayBuffer());
            if (!requestSignal.aborted) setBytes(data);
          } catch (error) {
            if (requestSignal.aborted) return;
            setStatus(error.message);
            setFailed(true);
          }
        }
        void load();
        return ()=>{controller.abort();clearTimeout(timer);};
      }, [attempt, query, side, signal]);
      return h('section',{hidden,'aria-label':label,className:'jsd-presentation-pane'},
        bytes ? renderSlot(officePdfSlot,{
          resourceAddress:tab.navigation.address+'/'+side,content:{kind:'bytes',data:bytes},wrap:false,
          scrollportRef:()=>{},addResource:()=>{},setResources:()=>{},
        },{entryKey:nativePdfKey,hookContext:paneTabInfo}) : h('div',{className:'jsd-presentation-status'},
          h('p',{role:failed ? 'alert' : 'status'},status),
          failed && button('重试',()=>{setFailed(false);setAttempt(value=>value+1);})));
    }
    function PresentationTranslation({query,useTabInfo,renderSlot}) {
      const [view,setView] = useState('content');
      const [showOriginal,setShowOriginal] = useState(false);
      const params = new URLSearchParams(query);
      const label = (key,fallback) => {
        const language = params.get(key) || fallback;
        return Object.hasOwn(pdfLanguages,language) ? pdfLanguages[language].code : language.toUpperCase();
      };
      const sourceLabel = label('sourceLanguage','en'), targetLabel = label('targetLanguage','zh-CN');
      const downloadLabel = {original:'下载原文件',content:'下载译文',comparison:'下载对照'}[view];
      const switchView = next => {
        setView(next);
        if (next !== 'content') setShowOriginal(true);
      };
      return h('div',{className:'jsd-presentation-preview'},
        h('div',{className:'jsd-presentation-toolbar'},
          h('div',{className:'jsd-translation-modes',role:'group','aria-label':'阅读模式'},
            ...[['original',sourceLabel],['content',targetLabel],['comparison','双栏对照']].map(([mode,title])=>
              button(mode === 'comparison' ? h(IconCompareSplitOutlineRegular,{size:15}) : title,()=>switchView(mode),
                {key:mode,title,'aria-label':title,'aria-pressed':view === mode,className:'jsd-pdf-mode-button'}))),
          h('a',{href:'/api/v1/translations/'+view+'?'+query,download:'',className:'jsd-presentation-download',
            title:downloadLabel,'aria-label':downloadLabel},h(IconDownloadOutlineRegular,{size:15}))),
        h('div',{className:'jsd-presentation-panes','data-view':view},
          showOriginal && h(PresentationPane,{query,side:'original',label:sourceLabel,hidden:view === 'content',useTabInfo,renderSlot}),
          h(PresentationPane,{query,side:'content',label:targetLabel,hidden:view === 'original',useTabInfo,renderSlot})));
    }
    function TranslationResultTab({useTabInfo,renderSlot}) {
      const {tab} = useTabInfo();
      const query = translationQueryOf(tab.navigation.address);
      if (!query) return h('p',{role:'alert',className:'jsd-resource'},'译文地址无效');
      const name = new URLSearchParams(query).get('name');
      if (/\.pptx?$/i.test(name || '')) return h(PresentationTranslation,{key:query,query,useTabInfo,renderSlot});
      return h('iframe',{
        className:'jsd-translation-reader-frame',title:name ? '译文 · '+name : '译文',
        src:'/render/translation?'+query,
      });
    }
    scope.effect(()=>scope.sidebarRightTabs.register({id:tabKey,kind:'enterprise-translation',
      patterns:['dsh-resource://enterprise-translation/**'],
      title:address=>{
        const query = translationQueryOf(address);
        return new URLSearchParams(query).get('name') || '译文';
      }}));
    scope.slots.inject('sidebar.right.pane.tab',()=>scope.slots.register({
      name:'sidebar.right.pane.tab',key:tabKey,children:{
        [officePdfSlot]:{kind:'keyed',scope:'session',inject:{hooks:{tabInfo:(_standard,info)=>info}}},
      },
    },TranslationResultTab));
    registerNativePdfSlot(scope, officePdfSlot);
    function renderTranslationLinks(links) {
      if (!links.length) return null;
      return h('ul',{'aria-label':'译文',className:'jsd-translation-links'},links.map(([query,name])=>
        h('li',{key:query},h('a',{href:'/render/translation?'+query,className:'jsd-source-link',onClick:event=>{
          if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          void openTranslationResult(scope,query);
        }},name))));
    }
    function useTranslationLinks(sessionId, number, receiptSeq) {
      const [result,setResult] = useState(null);
      React.useEffect(()=>{
        if (number == null) return;
        const controller = new AbortController();
        api('run-translations',{session_id:sessionId,turn:number},controller.signal).then(value=>{
          if (controller.signal.aborted) return;
          const links = value.files.flatMap(file=>{
            const query = translationReaderQuery(file.url);
            return query ? [[query,file.name]] : [];
          });
          setResult({sessionId,number,links});
        }).catch(()=>{});
        return ()=>controller.abort();
      },[sessionId,number,receiptSeq]);
      return result?.sessionId === sessionId && result.number === number ? result.links : [];
    }
    function TranslationLinks({turn,sessionId}) {
      return renderTranslationLinks(useTranslationLinks(sessionId,turn.turn));
    }
    scope.slots.inject('conversation.chat.turnTail',()=>scope.slots.register({
      name:'conversation.chat.turnTail',id:'enterprise-translation-links',
      inject:sessionId=>({sessionId}),
    },TranslationLinks));
    const eventName = 'jsd-translation-task';
    const tasksBySession = new Map();
    const emptyTasks = [];
    function tasksFor(sessionId) {
      return tasksBySession.get(sessionId) ?? emptyTasks;
    }
    function publish(sessionId, tasks) {
      if (tasks.length) tasksBySession.set(sessionId, tasks);
      else tasksBySession.delete(sessionId);
      window.dispatchEvent(new Event(eventName));
    }
    async function choicesFor(sessionId) {
      const conversation = document.querySelector('[data-conversation-session="'+CSS.escape(sessionId)+'"]');
      const links = Array.from(conversation?.querySelectorAll('.jsd-cited-answer a[data-jsd-citation="paper"]') || []).reverse();
      const choices = await Promise.all(links.map(async link => {
        let address = originalUrl(link.href), label = link.title || link.textContent.trim();
        const id = sourceLinks.legacyCitationId(link.href, location.origin);
        if (!address && id) {
          const value = await api('citation-original', {evidence_id:id}).catch(()=>null);
          address = originalUrl(value?.url);
          label = value?.label || label;
        }
        return address && knowledgePdfPath(address.pathname) ? {path:address.pathname,label} : null;
      }));
      return [...new Map(choices.filter(Boolean).reverse().map(choice=>[choice.path,choice])).values()].reverse();
    }
    function parseCitationTranslation(line) {
      const command = /^\/翻译(?:\s|$)/.test(line);
      const citation = /^(?:请\s*)?(?:帮我\s*)?(?:(?:把|将).{0,100}?(?:论文|文献|PDF).{0,30}?翻(?:译)?(?:成|为)|翻译(?:一下)?(?:刚才|上面|这)?(?:那篇|这篇)?(?:论文|文献|PDF))/i.test(line);
      if (!command && !citation) return;
      const names = Object.entries(pdfLanguages).sort(([,a],[,b])=>b.name.length-a.name.length);
      const [sourceText, ...target] = line.split(/翻(?:译)?(?:成|为)|译(?:成|为)/);
      const targetText = target.at(-1) ?? line;
      const language = names.find(([,item])=>targetText.includes(item.name))?.[0] ??
        (/繁体/.test(targetText) ? 'zh-TW' : /日语/.test(targetText) ? 'ja' : /韩语/.test(targetText) ? 'ko' :
          /英语/.test(targetText) ? 'en' : 'zh-CN');
      const namedSource = target.length && /(?:从|由)([^，。]+)$/.exec(sourceText)?.[1];
      const sourceLanguage = namedSource && names.find(([,item])=>namedSource.includes(item.name))?.[0]
        || (language==='en' ? 'zh-CN' : 'en');
      const page = line.match(/第\s*(\d+)\s*(?:[-–—至到]\s*(?:第\s*)?(\d+)\s*)?页/);
      return {initialSourceLanguage:sourceLanguage,initialTargetLanguage:language,
        initialRange:page ? {firstPage:Number(page[1]),lastPage:Number(page[2] || page[1])} : undefined};
    }
    async function startCitationTranslation(sessionId, line) {
      const choices = await choicesFor(sessionId);
      const sources = choices.map(choice => {
        const [,documentId,versionId] = choice.path.match(/\/documents\/([^/]+)\/versions\/([^/]+)/);
        return {name:choice.label,pdf:true,documentId,versionId,selected:choices.length === 1};
      });
      if (!sources.length) return {kind:'error',text:'当前对话没有可翻译的论文引用或附件。'};
      const task = {id:browserCrypto.generateBrowserUUID(),sources,settings:parseCitationTranslation(line),
        autoSubmit:choices.length===1,state:translationUI.createTranslationSession()};
      publish(sessionId,[...tasksFor(sessionId),task]);
      return {kind:'success'};
    }
    const claim = (sessionId, line) => ({
      name:'翻译',token:'/翻译 ',hint:'翻译论文引用',
      submit:args=>startCitationTranslation(sessionId,line ?? '/翻译 '+args),
    });
    scope.effect(()=>scope.inputTriggers.registerSource({
      trigger:'/',name:'论文翻译',
      matchPlainEnter:(line,envelope)=>!envelope.attachments && Boolean(parseCitationTranslation(line)),
      async candidates(_session,{query}) {
        return '翻译'.startsWith(query) ? [{name:'翻译',label:'翻译',value:'翻译',description:'翻译引用或附件'}] : [];
      },
      // Keep the command as draft text so attachments added before sending use the native turn.
      onPick() {return {text:'/翻译 '};},
      async matchEnter({sessionId},line,_signal,envelope) {
        if (!envelope?.attachments && parseCitationTranslation(line)) return {claim:claim(sessionId,line)};
      },
    }));
    function TranslationTasks({sessionId,useEvents}) {
      const tasks = React.useSyncExternalStore(callback=>{
        window.addEventListener(eventName,callback);
        return ()=>window.removeEventListener(eventName,callback);
      },()=>tasksFor(sessionId));
      const receipt = useEvents(activeTranslationReceipt);
      const liveLinks = useTranslationLinks(sessionId,receipt?.data.turn,receipt?.seq);
      const dock = useRef(null);
      const [transcript,setTranscript] = useState(null);
      const hasTasks = tasks.length > 0 || liveLinks.length > 0;
      React.useLayoutEffect(()=>{
        if (!hasTasks) return;
        const composer = dock.current?.closest('[data-conversation-region="composer"]');
        const scroll = composer?.parentElement;
        if (!scroll?.matches('[data-conversation-scroll]')) return;
        const host = document.createElement('div');
        host.className = 'jsd-translation-transcript';
        scroll.insertBefore(host,composer);
        setTranscript(host);
        return ()=>{
          host.remove();
          setTranscript(null);
        };
      },[sessionId,hasTasks]);
      if (!hasTasks) return null;
      const receipts = tasks.map(task=>h(translationUI.MultiFileTranslation,
        {key:task.id,sources:task.sources,retainedSession:task.state,...task.settings,
          autoSubmit:task.autoSubmit,renderConversationResults:renderTranslationLinks}));
      return h('span',{ref:dock,className:'jsd-translation-dock-marker'},
        transcript?.isConnected ? require('react-dom').createPortal(
          h(React.Fragment,null,...receipts,renderTranslationLinks(liveLinks)),transcript) : null);
    }
    scope.slots.inject('conversation.input.dock',()=>scope.slots.register({
      name:'conversation.input.dock',id:'enterprise-pdf-translation',
      inject:sessionId=>({sessionId,hooks:{events:scope.sessions.binding(sessionId).eventSource}}),
    },TranslationTasks));
  }
  function registerInputs(scope) {
    registerTranslationCommands(scope);
    const open = value => scope.sidebarRight.openResource(addressFor(value));
    scope.sidebarRightTabs.register({id:'@jsd-aird/enterprise-resource',kind:'enterprise-resource',
      patterns:['dsh-resource://enterprise/**'],title:()=> '资料原文'});
    scope.slots.inject('sidebar.right.pane.tab', () => scope.slots.register({
      name:'sidebar.right.pane.tab',key:'@jsd-aird/enterprise-resource',
    },ResourceBody));
    const {ReferenceChip} = require('@deepseek-ai/dsh-client-ui-primitives');
    scope.uiConversation.userText.register({id:'enterprise-resource',order:0,match(text,from) {
      const expression = /\[([^\]\n]{1,240})\]\(jsd-resource:([A-Za-z0-9_-]{1,2048})\)/g; expression.lastIndex=from;
      const match = expression.exec(text);
      return match ? {id:'enterprise-resource',start:match.index,end:match.index+match[0].length,data:{label:match[1],token:match[2]}} : undefined;
    }});
    scope.slots.inject('conversation.user.text.node',()=>scope.slots.register({
      name:'conversation.user.text.node',key:'enterprise-resource',priority:100,
    },({node,interactive})=>h(ReferenceChip,{appearance:'file',label:node.data.label,title:node.data.label,
      onActivate:interactive === false ? undefined : ()=>open(decode(node.data.token))})));
    scope.effect(()=>scope.inputTriggers.registerSource({
      trigger:'@',name:'企业资料',order:-10,
      async candidates({sessionId},{query,signal}) {
        const result = await api('context',{session_id:sessionId,query},signal);
        return (result.choices || []).flatMap(item => {
          const row = {name:item.title,label:item.title,section:item.section,description:'引用固定版本',icon:'file',
            value:JSON.stringify({ref:item.ref,label:item.title})};
          return item.ref.kind === 'KB_PUBLICATION' ? [row,{...row,name:'只检索：'+item.title,
            label:'只检索：'+item.title,description:'仅限制本次请求',section:'仅本次检索',
            value:JSON.stringify({ref:{...item.ref,only:true},label:'只检索：'+item.title})}] : [row];
        });
      },
      onPick({candidate}) {
        const value = JSON.parse(candidate.value);
        return {insert:{source:'企业资料',ref:candidate.value,label:value.label,appearance:'file',
          clipboardText:marker(value.label,value.ref)}};
      },
      codec:{
        clipboardText(value) {const item=JSON.parse(value);return marker(item.label,item.ref);},
        async serialize(value,signal) {
          const item=JSON.parse(value);
          const verified=await api('resource',{ref:refOnly(item.ref), ...(item.ref.kind === 'EXPERIMENT' ? {outline:true} : {})},signal);
          return marker(item.ref.only ? '只检索：'+verified.title : verified.title,{...verified.ref,...(item.ref.only ? {only:true} : {})});
        },
      },
      openReference(_session,{ref}) {open(JSON.parse(ref).ref);return true;},
    }));
  }
  function registerBusinessToolViews(scope) {
    const {DisclosureRow,IconSearchOutlineRegular} = require('@deepseek-ai/dsh-client-ui-primitives');
    const titles = {business_search:'查找业务记录',business_links:'查找关联记录',business_query:'查询业务数据',business_read:'读取业务记录',business_read_many:'读取业务记录',lookup_evidence:'核对资料',
      memory_search:'查找个人记忆',memory_manage:'管理个人记忆',tool_search:'查找企业能力',retrieve_context:'检索研发资料',knowledge_search:'检索文献',
      document_outline:'查看文献目录',document_read:'阅读文献',table_read:'读取表格',evidence_read:'核对原文',
      private_document_outline:'查看附件目录',private_document_read:'阅读附件',private_document_search:'检索附件',
      bibliography_lookup:'查询书目信息',literature_search:'检索论文',literature_expand:'查找相关论文',
      literature_acquire:'获取原文',literature_acquire_status:'检查原文状态',
      search_projects:'查找项目',get_project_snapshot:'读取项目',list_project_stages:'读取项目阶段',
      list_project_tasks:'读取项目任务',get_task_detail:'读取任务详情',search_experiments:'查找实验',
      get_experiment_record:'读取实验版本',create_experiment_draft:'创建实验草稿',
      get_compute_context:'读取计算上下文',run_model_training:'建立模型',activate_trained_model:'启用模型',
      get_compute_result:'读取计算结果',get_compute_receipt:'查询操作回执',
      run_prediction:'预测配方表现',run_formula_design:'推荐配方',run_experiment_optimization:'推荐实验方案',
      list_optimization_tasks:'查找实验优化任务',get_optimization_task:'读取实验优化结果',
      bind_optimization_task_research_basis:'绑定优化任务文献依据',
      save_experiment_measurements:'保存实测草稿',get_experiment_loop:'读取实验进展',
      continue_experiment_optimization:'继续优化',get_research_briefing_context:'读取项目进展',
      report_check:'核查正式报告',report_save:'保存正式报告',artifact_save:'登记成果',
      evidence_score:'筛选证据',evidence_save:'保存证据',matrix_record:'整理研究依据',note_save:'保存研究笔记'};
    function BusinessTool({block,toolName,phase,useDisclosure}) {
      const {expanded,toggle} = useDisclosure();
      const [sourceError,setSourceError]=useState('');
      const meta = block.meta?.enterprise ? block.meta : {};
      let value;
      try {value = JSON.parse(block.content?.filter(part=>part.type==='text').map(part=>part.text).join('') || '{}');}
      catch {value = {};}
      const rows = value.candidates || value.hits || value.entries || [];
      const taskList = toolName === 'list_optimization_tasks';
      const taskResult = toolName === 'get_optimization_task' || toolName === 'bind_optimization_task_research_basis';
      const taskMethods = {ORTHOGONAL:'正交实验',TAGUCHI:'田口稳健设计',BAYESIAN:'贝叶斯优化',HISTORICAL_SURROGATE:'历史数据代理推荐'};
      const optimizationLink = (path, label) =>
        typeof path === 'string' && /^\/assistant\/experiment-optimization(?:\?(?:task=[a-f0-9-]{36}(?:&view=(?:analysis|evidence))?|runId=[a-f0-9-]{36}))?$/.test(path)
          ? h('a',{href:path,target:'_blank',rel:'noopener',className:'jsd-source-link'},label) : null;
      const businessText = text => String(text || '').replace(/测试实验|验收|测试|模拟|验证/g,
        word => ({验收:'完成检查',测试:'测定',模拟:'研发参考',验证:'评估'})[word] || word);
      const query = businessText(block.args?.text('query'));
      const failed = block.isError || meta.failed || Boolean(value.error);
      const summary = failed ? '操作未完成' : phase !== 'result' ? query || '处理中' :
        toolName==='memory_manage' ? value.summary || '结果待核对' : toolName==='memory_search' ? rows.length+' 条记忆' :
        taskList && Array.isArray(value.items) ? value.items.length+' 项任务' :
        meta.count !== undefined ? meta.count+' 条结果' : businessText(meta.summary) || '已完成';
      const content = rows.filter(row=>!sourceLinks.internalRecord(row.url) && !row.ref?.type).slice(0,8).map((row,index)=>h('section',{key:index},
        h('strong',null,row.title || row.name || row.source?.title || '结果 '+(index+1)),
        h('p',{style:{whiteSpace:'pre-wrap'}},String(row.text || row.snippet || row.quote?.text || '').slice(0,1800)),
        toolName==='memory_search' && row.source?.session_id && button('查看原始会话'+(row.source.turn?' · 第 '+row.source.turn+' 轮':''),async()=>{
          try {
            const {source}=await api('memory',{action:'source',entry_id:row.id,content_revision:row.content_revision});
            await scope.uiWorkspace.openSession(source.session_id);
          } catch(error){setSourceError(error.message);}
        })));
      const errorText = businessText(meta.summary || value.error || '业务请求未完成，请稍后继续。')
        .replace(/^[A-Z][A-Z_0-9]+:\s*/, '');
      return h(DisclosureRow,{className:'jsd-business-tool',contentClassName:'jsd-tool-header',
        contentLayoutClassName:'jsd-tool-header-content',
        title:titles[toolName] || '企业查询',icon:h(IconSearchOutlineRegular,{size:14}),
        open:expanded,expandable:phase==='result',onToggle:toggle,expandOnRowClick:true,
        running:phase!=='result',collapsedContent:h('span',{className:'jsd-tool-summary',title:summary},' · '+summary)},
        h('div',{className:'jsd-tool-content'},
          failed ? h('p',{role:'status'},errorText) : taskList ? h(React.Fragment,null,
            Array.isArray(value.items) && value.items.map(item => h('p',{key:item.id},
              optimizationLink(item.path,item.title),taskMethods[item.method] && ' · '+taskMethods[item.method])),
            h('p',null,optimizationLink(value.path,'打开任务列表'))) : taskResult ? h('p',null,
            optimizationLink(value.path,value.title || '打开原任务')) : content.length ? content : h('p',null,
            toolName.startsWith('memory_') ? value.summary || meta.summary || '业务结果已返回' : businessText(value.summary || meta.summary) || '业务结果已返回'),
          sourceError && h('p',{role:'alert'},sourceError),
          (meta.sources || []).filter(source=>!sourceLinks.internalRecord(source.url)).map((source,index)=>h('p',{key:'source-'+index},h('a',{href:source.url,className:'jsd-source-link',title:source.label},
            sourceLinks.sourceLinkLabel(source.label,new URL(source.url,location.origin)))))));
    }
    scope.slots.inject('tool.call.toolview',function* () {
      for (const key of Object.keys(titles)) yield scope.slots.register({name:'tool.call.toolview',key},BusinessTool);
    });
  }
  function latestTurnBoundary(window) {
    return window.entries.findLast(row=>row.type==='event' &&
      (row.event.type==='turn/start' || row.event.type==='turn/end'))?.event;
  }
  function activeTranslationReceipt(window) {
    const boundary = latestTurnBoundary(window);
    if (boundary?.type !== 'turn/start') return;
    const calls = new Set();
    let receipt;
    for (const row of window.entries) {
      const event = row.type === 'event' ? row.event : null;
      if (event?.data.turn !== boundary.data.turn) continue;
      if (event.type === 'tool/call' && event.data.name === 'file_translation_submit') calls.add(event.data.callId);
      if (event.type === 'tool/result' && !event.data.error && calls.has(event.data.message?.toolCallId)) receipt = event;
    }
    return receipt;
  }
  function stoppedForBudget(boundary) {
    const reason=boundary?.type==='turn/end' ? boundary.data.reason : null;
    return reason?.kind==='error' && ['BUDGET_EXCEEDED','TOKEN_BUDGET_EXCEEDED'].includes(reason.error?.code);
  }
  function continuationLabel(boundary) {
    if (boundary?.type!=='turn/end') return null;
    const reason=boundary.data.reason;
    if (reason.kind==='interrupted') return '任务已中断';
    if (reason.kind==='max-tokens') return '回答已截断';
    if (stoppedForBudget(boundary)) return '执行预算已用尽';
    if (reason.kind==='aborted' && ['user','disposed','legacy'].includes(reason.reason.kind)) return '任务已暂停';
    return null;
  }
  function idleSession(session) {
    return session.openState==='open' && !session.running && !session.removed && !session.blank && session.subagent===null;
  }
  function registerDeletedSessionNavigation(scope) {
    function DeletedSessionNavigation({useSession,next}) {
      const removed=useSession(value=>value.removed), handled=useRef(false);
      useEffect(()=>{
        if (!removed) handled.current=false;
        else if (!handled.current) {handled.current=true;next();}
      },[removed,next]);
      return null;
    }
    scope.slots.inject('conversation.input.right',()=>scope.slots.register({
      name:'conversation.input.right',id:'enterprise-deleted-session-navigation',
      inject:()=>({next:()=>scope.uiWorkspace.startSession()}),
    },DeletedSessionNavigation));
  }
  function registerPluginMenuPolicy(scope) {
    scope.effect(()=>{
      let observer;
      // The pinned addon's legacy menu has public data markers; its newer
      // native menu omits them. Limit this presentation policy to an open
      // workspace menu. The corresponding server operations stay denied.
      const hideDesktopAction=()=>{
        for (const item of document.querySelectorAll('[role="menuitem"]')) {
          if (['打开目录','Open folder','Открыть папку'].includes(item.textContent.trim()))
            (item.parentElement?.childElementCount===1 ? item.parentElement : item).style.display='none';
        }
      };
      const update=()=>{
        observer?.disconnect();observer=undefined;
        if (scope.contextMenus.active.getSnapshot()?.kind!=='workspace') return;
        hideDesktopAction();observer=new MutationObserver(hideDesktopAction);
        observer.observe(document.body,{childList:true,subtree:true});
      };
      const unsubscribe=scope.contextMenus.active.subscribe(update);update();
      return ()=>{unsubscribe();observer?.disconnect();};
    });
  }
  function registerContinuation(scope) {
    const pending=new Map();
    const {IconTriangleRightFillRegular}=require('@deepseek-ai/dsh-client-ui-primitives');
    function Continuation({useSession,useInput,useEvents,useComposerBlock,useAccess,resume}) {
      const session=useSession(value=>value), input=useInput(value=>value);
      const boundary=useEvents(latestTurnBoundary), block=useComposerBlock(value=>value);
      const allowed=useAccess('session/prompt');
      const [busy,setBusy]=useState(false), [accepted,setAccepted]=useState(null);
      const label=continuationLabel(boundary);
      if (!label || !idleSession(session) || allowed===false || input.draft.trim()!=='' || input.attachmentIds.length>0) return null;
      const sending=busy || accepted===boundary.seq;
      const disabled=sending || input.phase!=='plain' || block!==undefined || session.pendingSubmissions.length>0;
      async function act() {
        if (disabled) return;
        setBusy(true);
        try {if (await resume(boundary.seq)) setAccepted(boundary.seq);}
        finally {setBusy(false);}
      }
      return button(sending ? h('svg',{className:'jsd-continue-spinner',viewBox:'0 0 16 16',width:16,height:16,'aria-hidden':true},
        h('circle',{cx:8,cy:8,r:6,fill:'none',stroke:'currentColor',strokeOpacity:.35,strokeWidth:2}),
        h('path',{d:'M8 2a6 6 0 0 1 6 6',fill:'none',stroke:'currentColor',strokeWidth:2,strokeLinecap:'round'})) :
        h(IconTriangleRightFillRegular,{size:16,'aria-hidden':true}),act,
        {className:'jsd-continue-action',disabled,'aria-label':'继续任务','aria-busy':sending,
          title:sending ? '继续中…' : '继续任务',onMouseDown:event=>event.preventDefault()});
    }
    scope.slots.inject('conversation.input.right',()=>scope.slots.register({
      name:'conversation.input.right',id:'enterprise-continuation',
      inject:sessionId=>{
        const binding=scope.sessions.binding(sessionId), input=scope.conversation.input.for(scope.sessions.scope(sessionId));
        const block=scope.conversation.blocks.storeFor(sessionId);
        return {hooks:{events:binding.eventSource,composerBlock:block},resume:async seq=>{
          const current=scope.sessions.binding(sessionId);
          if (current!==binding) return false;
          const boundary=latestTurnBoundary(binding.eventSource.getSnapshot());
          const session=binding.session.getSnapshot();
          const draft=input.state.getSnapshot();
          if (boundary?.seq!==seq || !continuationLabel(boundary) || !idleSession(session)
            || session.pendingSubmissions.length>0 || draft.phase!=='plain' || draft.draft.trim()!=='' || draft.attachmentIds.length>0
            || block.getSnapshot()!==undefined) return false;
          const requestId='enterprise-continue-'+sessionId+'-'+seq;
          if (pending.has(requestId)) return pending.get(requestId);
          // One native request per stopped boundary, also across remounts and lost responses.
          // Sending directly leaves the editor's draft, references and attachments intact.
          const operation=(async()=>{
            try {
              if (stoppedForBudget(boundary)) {
                const result=await api('run-retry',{session_id:sessionId,turn:boundary.data.turn});
                return ['QUEUED','RUNNING'].includes(result.status);
              }
              const result=await binding.session.prompt([{type:'text',text:'继续'}],'queue',undefined,requestId);
              return result.ok;
            } catch (error) {
              input.notify('error',error.code==='SIDE_EFFECT_RECONCILIATION_REQUIRED'
                ? '先核对尚未确认的操作回执，再继续任务。' : '继续请求尚未确认，请检查连接后重试。');
              return false;
            }
          })();
          pending.set(requestId,operation);
          try {return await operation;}
          finally {pending.delete(requestId);}
        }};
      },
    },Continuation));
  }
  function registerAdmissionLabel(scope) {
    scope.effect(() => scope.resources.register({
      protocol:'enterprise-run-state',
      async *open(address,{signal}) {
        const sessionId=decodeURIComponent(new URL(address).pathname.slice(1));
        while(!signal.aborted) {
          try {
            const value=await api('run-state',{session_id:sessionId},signal);
            if(signal.aborted)return;
            yield {ok:true,value};
          } catch {
            if(signal.aborted)return;
            yield {ok:false,error:{code:'RUN_STATE_UNAVAILABLE',message:'正在重新连接，原请求已保留'}};
          }
          await new Promise(resolve=>{
            const done=()=>{clearTimeout(timer);signal.removeEventListener('abort',done);resolve();};
            const timer=setTimeout(done,1500);
            signal.addEventListener('abort',done,{once:true});
            if(signal.aborted)done();
          });
        }
      },
    }));
    function AdmissionLabel({sessionId,label,useResource}) {
      const state=useResource('dsh-resource://enterprise-run-state/'+encodeURIComponent(sessionId));
      const run=state.value?.run;
      const text=run?.status==='QUEUED'
        ? run.admission==='GRANTED' ? '正在准备任务…' : '当前任务较多，正在排队'
        : label;
      return h('span',{...(run?.status==='QUEUED' ? {role:'status','aria-live':'polite'}:{})},text);
    }
    scope.slots.inject('conversation.chat.running-label',()=>scope.slots.register({
      name:'conversation.chat.running-label',priority:-100,
    },AdmissionLabel));
  }
  return { inject: ['slots','theme'], apply(ctx) {
    onboardingUI.registerEnterpriseOnboarding(ctx,{React});
    ctx.effect(() => ctx.theme.overrideTokens('@jsd-aird/enterprise-plugin',enterpriseTheme.tokens));
    ctx.effect(() => {
      // The workbench is a separate document; it must load the same self-hosted
      // font as the business application rather than relying on a previous visit.
      const fonts = document.createElement('link');
      fonts.rel = 'stylesheet'; fonts.href = base + 'font-assets/index.css';
      fonts.dataset.jsdFonts = '';
      const style = document.createElement('style');
      style.dataset.jsdTheme = ''; style.textContent = enterpriseTheme.css;
      const previous = document.body.getAttribute('data-jsd-workbench');
      document.body.setAttribute('data-jsd-workbench',''); document.head.append(fonts, style);
      return () => {
        fonts.remove(); style.remove();
        if (previous === null) document.body.removeAttribute('data-jsd-workbench');
        else document.body.setAttribute('data-jsd-workbench',previous);
      };
    });
    ctx.slots.inject('sidebar.brand.mark',()=>ctx.slots.register({name:'sidebar.brand.mark'},BrandMark));
    ctx.slots.inject('sidebar.brand.name',()=>ctx.slots.register({name:'sidebar.brand.name'},()=>h('span',{className:'jsd-brand-name'},'AI工作台')));
    ctx.slots.inject('conversation.hero.brand.mark',()=>ctx.slots.register({name:'conversation.hero.brand.mark'},HeroMark));
    ctx.inject(['uiWorkspace'],registerBriefingNavigation);
    ctx.inject(['uiWorkspace'],scope=>{
      const id=new URL(location.href).searchParams.get('conversion');
      if(id && /^[a-f0-9-]{36}$/.test(id)) scope.uiWorkspace.openSession('session-conversion-'+id);
    });
    ctx.slots.inject('sidebar.footer.action',()=>ctx.slots.register({name:'sidebar.footer.action',id:'enterprise-navigation'},Navigation));
    ctx.inject(['inputTriggers','uiConversation','sidebarRight','sidebarRightTabs','sessions'],registerInputs);
    ctx.inject(['sidebarRight','sidebarRightTabs'],registerOriginals);
    ctx.inject(['resources'],registerAdmissionLabel);
    ctx.inject(['conversation','sessions'],registerContinuation);
    ctx.inject(['uiWorkspace'],registerDeletedSessionNavigation);
    ctx.inject(['uiWorkspace','contextMenus'],scope=>{
      const {Switch,Modal,Toast}=require('@deepseek-ai/dsh-client-ui-primitives');
      memoryUI.registerMemoryUI(scope,{React,api,Switch,Modal,Toast});
    });
    ctx.inject(['contextMenus'],registerPluginMenuPolicy);
    ctx.inject(['uiWorkspace','conversation','sessions','layout','workspaces'],scope=>{
      const {Modal,Menu,MenuItemButton,IconSearchOutlineRegular,IconChevronLeftOutlineRegular,
        IconChevronRightOutlineRegular,IconSlidersTwoOutlineRegular,
        IconRefreshOutlineRegular}=require('@deepseek-ai/dsh-client-ui-primitives');
      const icons={search:IconSearchOutlineRegular,previous:IconChevronLeftOutlineRegular,
        next:IconChevronRightOutlineRegular,
        filters:IconSlidersTwoOutlineRegular,reset:IconRefreshOutlineRegular};
      const {DisclosureRow,IconCheckCircleFillRegular,IconWarningOutlineRegular,IconClockOutlineRegular,
        IconLayersOutlineRegular,IconChevronDownOutlineRegular,IconLinkOutlineRegular,IconUsersOutlineRegular}
        =require('@deepseek-ai/dsh-client-ui-primitives');
      const expertActions=expertsUI.registerExpertsUI(scope,{React,api,Modal,Menu,MenuItemButton,DisclosureRow,tasks,
        icons:{done:IconCheckCircleFillRegular,warning:IconWarningOutlineRegular,clock:IconClockOutlineRegular,
          sources:IconLayersOutlineRegular,expand:IconChevronDownOutlineRegular,link:IconLinkOutlineRegular,team:IconUsersOutlineRegular}});
      const {useExpert}=expertActions;
      const entry = new URL(window.location.href);
      if (entry.searchParams.get('assistantDraft') === '1') {
        const key = 'jsd.ai-workbench.assistant-draft';
        let draft;
        try {
          draft = JSON.parse(sessionStorage.getItem(key) || 'null');
        } catch { /* An unavailable draft leaves the workbench ready for input. */ }
        if (typeof draft?.question === 'string' && draft.question.trim()
            && draft.question.length <= 3000 && draft.expiresAt >= Date.now()) {
          const context = typeof draft.context === 'string' && draft.context.length <= 2400 ? draft.context : '';
          const previous = typeof draft.previous === 'string' && draft.previous.length <= 1200 ? draft.previous : '';
          const prompt = [draft.question, previous && '前序问题：\n' + previous,
            context && '本轮已核验的资料与筛选：\n' + context].filter(Boolean).join('\n\n');
          void api('experts', {action: 'assistant-workspace'}).then(async ({workspace_id}) => {
            const list = scope.workspaces.list;
            await new Promise((resolve, reject) => {
              const sessions = scope.sessions.list;
              const cleanup = () => {
                clearTimeout(timeout);
                stopWorkspaces();
                stopSessions();
              };
              const check = () => {
                const workspace = list.getSnapshot();
                if (workspace.phase !== 'ready' || sessions.getSnapshot().phase !== 'ready'
                    || !workspace.items.some(item => item.workspaceId === workspace_id)) return;
                cleanup();
                resolve();
              };
              const stopWorkspaces = list.subscribe(check);
              const stopSessions = sessions.subscribe(check);
              const timeout = setTimeout(() => {
                cleanup();
                reject(new Error('Assistant draft workspace did not load'));
              }, 30000);
              check();
            });
            await scope.uiWorkspace.openWorkspace(workspace_id, sessionId => {
              const binding = scope.sessions.binding(sessionId);
              if (!binding || scope.conversation.input.requestDraftInitialization(binding,
                {prompt, whenDraftExists: 'append'}) !== 'applied') throw new Error('Unable to fill the workbench draft');
              sessionStorage.removeItem(key);
              entry.searchParams.delete('assistantDraft');
              history.replaceState(history.state, '', entry);
            });
          }).catch(error => { console.warn('Assistant draft initialization failed:', error); });
        }
      }
      scope.inject(['commandUi','inputTriggers'],commandScope=>{
        const {IconDataOutlineRegular}=require('@deepseek-ai/dsh-client-ui-primitives');
        const pickerOptions={React,marker,icons,
          replaceBusinessReferences:spectrumUI.replaceBusinessReferences,ResourceSelectionDialog:spectrumUI.ResourceSelectionDialog};
        const [projectPicker, knowledgePicker]=businessPicker.catalogPickerSources(commandScope,pickerOptions);
        businessPicker.registerBusinessPicker(commandScope,{React,Modal,useExpert,icon:IconDataOutlineRegular,createSources:show=>[
          projectPicker,
          experimentUI.experimentPickerSource(commandScope,pickerOptions),
          spectrumUI.spectrumPickerSource(commandScope,{React,api,marker,icons,show}),
          knowledgePicker,
        ]});
      });
      registerWelcomeCards(scope,expertActions);
    });
    registerCollaborationHistory(ctx);
    registerSourceMarkdown(ctx);
    registerExpertUsage(ctx);
    ctx.inject(['uiWorkspace'],registerBusinessToolViews);
  }};
}});
