import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
const upstream = fileURLToPath(new URL('../../vendor/deepseek-harness/', import.meta.url));
const run = (args, patch) => execFileSync('git', [...args, '-'], {cwd: upstream, input: patch, stdio: 'pipe'});
for (const name of ['chemistry-markdown.patch', 'native-markdown-link-chips.patch', 'native-input-plain-commands.patch', 'native-translation-draft-files.patch', 'native-schedule-create-paused.patch']) {
  const patch = readFileSync(new URL(`./patches/${name}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
  try { run(['apply', '--reverse', '--check', '--ignore-space-change', '-C1'], patch); }
  catch {
    if (name === 'native-translation-draft-files.patch') {
      const has = (path, token) => readFileSync(new URL(`../../vendor/deepseek-harness/${path}`, import.meta.url), 'utf8').includes(token);
      const alreadyUpstream = has('packages/client/ui-conversation/src/client/contract/input.ts', 'submitFiles?(args: string, files: readonly File[])')
        && has('packages/client/ui-conversation/src/client/contract/input.ts', 'shouldAdjudicatePlain?')
        && has('packages/client/ui-conversation/src/client/input/facade.ts', 'claim.submitFiles !== undefined')
        && has('packages/client/ui-conversation/src/client/input/hub.ts', 'resolveDraftAttachments(attachmentIds: readonly DraftAttachmentId[])')
        && has('packages/client/ui-conversation/src/client/input/machine.ts', 'ev.adjudicatePlain === true');
      if (alreadyUpstream) continue;
    }
    // Fail explicitly when a patch no longer matches the pinned Harness.
    run(['apply', '--check'], patch);
    run(['apply'], patch);
  }
}
// The patch carries a generated copy so Harness builds stay local to its package graph.
const parser = readFileSync(new URL('../../jsd-aird-web/src/components/markdown/chemistry-input.ts', import.meta.url), 'utf8');
const nativeParser = readFileSync(new URL('../../vendor/deepseek-harness/packages/client/ui-primitives/src/markdown/chemistry-input.ts', import.meta.url), 'utf8');
if (parser.replaceAll('\r\n', '\n') !== nativeParser.replaceAll('\r\n', '\n'))
  throw new Error('Chemistry parser drift: regenerate the Harness chemistry-markdown.patch from the shared chemistry-input.ts');
