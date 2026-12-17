import test from 'node:test';
import assert from 'node:assert/strict';
import {researchText,researchWordingStream} from '../../enterprise-plugin/src/research-wording.mjs';
import {projectSourceBlocks} from '../../enterprise-plugin/src/source-links.mjs';

test('paper metadata uses the same valid Markdown in saved and historical answers', async () => {
  const code=['~~~md','> **作者：**Literal','~~~'].join('\n');
  const original=[
    '#### 1\\. Yu et al., 2025',
    '',
    '> **题名：***Preparation and performance study*  ',
    '> \\*\\*作者：\\*\\*Jie Yu\\',
    '> **DOI：**[10.1016/example](https://doi.org/10.1016/example)',
    '',
    '**限制：**&#x8FD9;篇只读到了摘要。',
    '结论是**"未知"**。原样示例 '+String.fromCharCode(96)+'结论是**"未知"**'+String.fromCharCode(96),
    '',
    code,
  ].join('\n');
  const expected=[
    '#### 1. Yu et al., 2025',
    '',
    '> **题名：** *Preparation and performance study*  ',
    '> **作者：** Jie Yu  ',
    '> **DOI：** [10.1016/example](https://doi.org/10.1016/example)',
    '',
    '**限制：** 这篇只读到了摘要。',
    '结论是"**未知**"。原样示例 '+String.fromCharCode(96)+'结论是**"未知"**'+String.fromCharCode(96),
    '',
    code,
  ].join('\n');
  assert.equal(researchText(original),expected);
  assert.equal(researchText(expected),expected);
  const originalBlock={kind:'text',text:original};
  assert.equal(projectSourceBlocks([originalBlock]).blocks[0].text,expected);
  assert.equal(originalBlock.text,original);
  async function* input() {
    for(let i=0;i<original.length;i+=9) yield {type:'text-delta',index:0,text:original.slice(i,i+9)};
    yield {type:'block-end',index:0,block:{type:'text',text:original}};
  }
  const output=[];
  for await(const chunk of researchWordingStream(input())) output.push(chunk);
  assert.equal(output.filter(item=>item.type==='text-delta').map(item=>item.text).join(''),expected);
  assert.equal(output.at(-1).block.text,expected);
});

test('business narrative keeps template names and original source text',()=>{
  const text='交叉验证与模拟测试，验收结果\n测试实验\n> 原文：模拟测试\n```js\nconst 验证 = 1;\n```\n[原文测试](https://example.org/验证) 与 `原始验证`';
  assert.equal(researchText(text),'交叉评估与研发参考测定，交付检查结果\n测试实验\n> 原文：模拟测试\n```js\nconst 验证 = 1;\n```\n[原文测试](https://example.org/验证) 与 `原始验证`');
});

test('streamed and completed text agree across split terms without changing other blocks',async()=>{
  const reasoning={type:'reasoning-delta',index:1,text:'验证原文'};
  const tool={type:'block-end',index:2,block:{type:'tool-call',arguments:{value:'测试'}}};
  async function* input(){yield reasoning;yield {type:'text-delta',index:0,text:'交叉验'};yield {type:'text-delta',index:0,text:'证\n实测结'};yield {type:'text-delta',index:0,text:'果'};yield {type:'block-end',index:0,block:{type:'text',text:'交叉验证\n实测结果'}};yield tool;}
  const output=[];for await(const chunk of researchWordingStream(input()))output.push(chunk);
  assert.equal(output.filter(item=>item.type==='text-delta').map(item=>item.text).join(''),'交叉评估\n实测结果');
  assert.equal(output.find(item=>item.type==='block-end'&&item.index===0).block.text,'交叉评估\n实测结果');
  assert.deepEqual(output[0],reasoning);assert.deepEqual(output.at(-1),tool);
});
