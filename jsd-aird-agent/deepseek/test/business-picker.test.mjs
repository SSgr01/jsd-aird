import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {catalogPickerSources} from '../../enterprise-plugin/src/business-picker.mjs';
import {replaceBusinessReferences, ResourceSelectionDialog} from '../../enterprise-plugin/src/spectrum-client.mjs';

test('catalog picks preserve pinned versions and the existing knowledge search scope', async t => {
  const require = createRequire(new URL('../../../jsd-aird-web/package.json', import.meta.url));
  const {JSDOM} = require('jsdom');
  const dom = new JSDOM('<html><body></body></html>');
  const globals = {window:dom.window, document:dom.window.document, navigator:dom.window.navigator, IS_REACT_ACT_ENVIRONMENT:true};
  const originalFetch = globalThis.fetch;
  const savedGlobals = new Map();
  let cleanup;
  t.after(() => {
    cleanup?.();
    dom.window.close();
    globalThis.fetch = originalFetch;
    for (const [key, saved] of savedGlobals) {
      if (saved) Object.defineProperty(globalThis, key, saved);
      else delete globalThis[key];
    }
  });
  for (const [key, value] of Object.entries(globals)) {
    savedGlobals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, {value, configurable:true, writable:true});
  }

  const React = require('react');
  const {render, fireEvent, waitFor, cleanup:release} = require('@testing-library/react');
  cleanup = release;

  const scopedRef = {kind:'KB_PUBLICATION', resource_id:'scoped', publication_id:'scope-v1', only:true};
  const scopedText = '[只检索：已有文档]';
  const question = '请比较这些资料 ';
  let draft = {text:question + scopedText, references:[{
    source:'企业资料', label:'只检索：已有文档', clipboardText:scopedText,
    ref:JSON.stringify({ref:scopedRef, label:'只检索：已有文档'}), offset:question.length, length:scopedText.length,
  }]};
  let revision = 0;
  const binding = {};
  const shell = {
    get draftSnapshot() {return draft;},
    state:{getSnapshot:() => ({phase:'plain', draftRev:revision})},
    setDraft(value) {draft = value; revision++;},
    focus() {},
  };
  const [projects, knowledge] = catalogPickerSources({
    sessions:{binding:() => binding},
    conversation:{input:{shellFor:() => shell}},
  }, {React, marker:title => '[' + title + ']', replaceBusinessReferences, ResourceSelectionDialog});

  const requests = [];
  globalThis.fetch = async path => {
    const url = new URL(path, 'http://localhost');
    requests.push(url);
    const items = url.pathname.endsWith('/projects')
      ? [{id:'project', name:'测试项目', version:3}]
      : [
        {id:'document', title:'已授权文档', currentPublicationId:'pub-v2', aiStatus:'APPROVED'},
        {id:'unapproved', title:'待授权文档', currentPublicationId:'pub-v3', aiStatus:'PENDING'},
      ];
    return Response.json({success:true, data:{items, total:items.length}});
  };

  function open(source) {
    return render(React.createElement(source.Picker, {
      sessionId:'session', initialSelection:source.selectionFromDraft(draft), draftRev:revision, onClose() {},
    }));
  }
  const projectView = open(projects);
  fireEvent.click(await projectView.findByRole('checkbox', {name:'测试项目'}));
  fireEvent.click(projectView.getByRole('button', {name:'确认项目'}));
  projectView.unmount();

  assert.equal(knowledge.selectionFromDraft(draft).size, 0);
  const documentView = open(knowledge);
  const unapproved = await documentView.findByRole('checkbox', {name:/待授权文档/});
  assert.equal(unapproved.disabled, true);
  const all = documentView.getByRole('checkbox', {name:'全选本页'});
  fireEvent.click(all);
  assert.equal(all.checked, true);
  assert.equal(unapproved.checked, false);
  fireEvent.click(documentView.getByRole('button', {name:'确认文档'}));
  documentView.unmount();

  assert.ok(requests.some(url => url.searchParams.get('reviewStatus') === 'PUBLISHED'
    && url.searchParams.get('lifecycleStatus') === 'ACTIVE'));
  assert.deepEqual(draft.references.map(item => JSON.parse(item.ref).ref), [
    scopedRef,
    {kind:'PROJECT', resource_id:'project', version_id:'3'},
    {kind:'KB_PUBLICATION', resource_id:'document', publication_id:'pub-v2'},
  ]);

  const reopened = open(knowledge);
  const selected = await reopened.findByRole('checkbox', {name:'已授权文档'});
  await waitFor(() => assert.equal(selected.checked, true));
  fireEvent.click(selected);
  fireEvent.click(reopened.getByRole('button', {name:'确认文档'}));
  assert.equal(draft.references.length, 2);
  assert.deepEqual(JSON.parse(draft.references[0].ref).ref, scopedRef);
  assert.equal(projects.selectionFromDraft(draft).get('project').ref.version_id, '3');
  for (const {offset, length, clipboardText} of draft.references)
    assert.equal(draft.text.slice(offset, offset + length), clipboardText);
});
