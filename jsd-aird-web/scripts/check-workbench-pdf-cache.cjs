// Deterministic browser regression: real PDF.js workers, HTTP version checks and retained page pixels.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const {chromium} = require('playwright');
const ts = require('typescript');
const root = path.resolve(__dirname, '../..');
const pdfRoot = path.join(root, 'vendor/deepseek-harness/packages/client/ui-sidebar-documentpreview');
const pdfModule = require.resolve('pdfjs-dist/build/pdf.mjs', {paths:[pdfRoot]});
const workerModule = require.resolve('pdfjs-dist/build/pdf.worker.min.mjs', {paths:[pdfRoot]});
const read = file => fs.readFileSync(file, 'utf8');

function fixture(version) {
  let text = '%PDF-1.7\n';
  const offsets = [];
  function object(value) {
    offsets.push(text.length);
    text += offsets.length+' 0 obj\n'+value+'\nendobj\n';
  }
  object('<< /Type /Catalog /Pages 2 0 R >>');
  object('<< /Type /Pages /Count 2 /Kids [3 0 R 5 0 R] >>');
  for (let page=0;page<2;page++) {
    object('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] /Resources << >> /Contents '+(4+page*2)+' 0 R >>');
    const color = page === 0 ? (version === 1 ? '1 0 0' : '0 1 0') : '0 0 1';
    const content = color+' rg 0 0 100 100 re f\n'+' '.repeat(180000);
    object('<< /Length '+content.length+' >>\nstream\n'+content+'\nendstream');
  }
  const xref = text.length;
  text += 'xref\n0 7\n0000000000 65535 f \n'+offsets.map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('')+
    'trailer\n<< /Size 7 /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n';
  return Buffer.from(text);
}

const modules = {};
for (const name of ['bitmaps','retained','document','runtime']) {
  let source = read(path.join(pdfRoot,'src/client/pdf/'+name+'.ts'));
  if (name === 'runtime') source = source
    .replace("'pdfjs-dist'", "'/pdf.mjs'")
    .replace(/^import .*assets.ts.*$/m, "const workerSource=await (await fetch('/worker')).text(),createPdfBinaryDataFactory=()=>undefined")
    .replace(/^import .*errors.ts.*$/m, 'const PdfWorkerFailure=Error');
  modules['/'+name+'.ts'] = ts.transpileModule(source, {
    compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022},
  }).outputText;
}
const client = read(path.join(root,'jsd-aird-agent/enterprise-plugin/src/client.js'));
const builtPlugin = read(path.join(root,'jsd-aird-agent/enterprise-plugin/lib/client.js'));
const builtNative = read(path.join(pdfRoot,'lib/client.js'));
const builtPdf = read(path.join(pdfRoot,'lib/client.pdf.js'));
assert.ok(builtPlugin.includes(read(path.join(root,'jsd-aird-agent/enterprise-plugin/src/original-preview.mjs'))
  .replace('export function ', 'function ')), 'Rebuild the enterprise plugin after changing its preview cache');
assert.ok(builtNative.includes('cacheScope') && builtNative.includes('pdfCache'),
  'Build and release the matching native preview component with the enterprise plugin');
assert.ok(builtPdf.includes('cacheScope') && builtPdf.includes('bitmaps'),
  'Rebuild the matching lazy PDF renderer');
modules['/reader.mjs'] = 'export '+client.slice(client.indexOf('async function readOriginal('),client.indexOf('const originalPdfSlot'));
modules['/original-preview.mjs'] = read(path.join(root,'jsd-aird-agent/enterprise-plugin/src/original-preview.mjs'));
const browserCode = `
import {createOriginalPreviewCache} from '/original-preview.mjs';
import {readOriginal} from '/reader.mjs';
import {PdfPreviewCache} from '/retained.ts';
import {openPdf} from '/runtime.ts';
import {renderPdfPage} from '/document.ts';
const stats=window.stats={workers:0,active:0,renders:0};
const NativeWorker=Worker;
window.Worker=class extends NativeWorker {
  constructor(...args){super(...args);stats.workers++;stats.active++;this.ended=false;}
  terminate(){if(!this.ended){this.ended=true;stats.active--;}super.terminate();}
};
const files=createOriginalPreviewCache(readOriginal),pool=new PdfPreviewCache();
let current;
window.closePreview=async()=>{
  if(!current)return;
  current.controller.abort();await current.lease.dispose();current.canvas.remove();current=undefined;
};
window.openPreview=async(page=1)=>{
  await window.closePreview();
  const controller=new AbortController();
  const {response,content}=await files.load('/file#page='+page,controller.signal);
  if(!content)throw new Error('HTTP '+response.status);
  const lease=pool.acquire('session',content.data,content.data.byteLength,controller.signal,(signal,failed)=>{
    const session=openPdf(content.data,signal,failed);
    return {dispose:session.dispose,document:session.document.then(pdf=>({numPages:pdf.numPages,getPage:async n=>{
      const target=await pdf.getPage(n);
      return new Proxy(target,{get(object,key){
        if(key==='render')return (...args)=>{stats.renders++;return object.render(...args);};
        const value=object[key];return typeof value==='function'?value.bind(object):value;
      }});
    }}))};
  },error=>{window.workerFailure=String(error);});
  const pdf=await lease.document,canvas=document.createElement('canvas');
  document.body.append(canvas);
  await renderPdfPage(pdf,page,canvas,controller.signal,1,undefined,lease.bitmaps);
  current={controller,lease,canvas};
  return {pages:pdf.numPages,pixel:[...canvas.getContext('2d').getImageData(20,20,1,1).data],...stats};
};
window.disposePreviews=async()=>{await window.closePreview();files.dispose();pool.dispose();};
window.ready=true;
`;

(async()=>{
  let version=1,allowed=true,checks=0,downloads=0;
  const server=http.createServer((req,res)=>{
    if(req.url==='/file') {
      checks++;
      if(!allowed){res.writeHead(403);res.end();return;}
      const etag='"v'+version+'"';
      if(req.headers['if-none-match']===etag){res.writeHead(304,{etag});res.end();return;}
      if(req.headers.range){res.writeHead(400);res.end('unexpected Range');return;}
      const bytes=fixture(version);downloads++;
      res.writeHead(200,{'content-type':'application/pdf',etag,'content-length':bytes.length});res.end(bytes);return;
    }
    if(req.url==='/pdf.mjs'||req.url==='/worker') {
      res.writeHead(200,{'content-type':'text/javascript'});
      fs.createReadStream(req.url==='/worker'?workerModule:pdfModule).pipe(res);return;
    }
    if(modules[req.url]) {res.writeHead(200,{'content-type':'text/javascript'});res.end(modules[req.url]);return;}
    if(req.url==='/app.mjs'){res.writeHead(200,{'content-type':'text/javascript'});res.end(browserCode);return;}
    res.writeHead(200,{'content-type':'text/html'});res.end('<script type="module" src="/app.mjs"></script>');
  });
  let browser;
  try {
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    browser=await chromium.launch({headless:true});
    const page=await browser.newPage();
    page.on('pageerror',error=>console.error(error));
    await page.goto('http://127.0.0.1:'+server.address().port);
    await page.waitForFunction(()=>window.ready);
    const first=await page.evaluate(()=>window.openPreview(1));
    const reopened=await page.evaluate(()=>window.openPreview(1));
    assert.equal(first.pages,2);assert.deepEqual(reopened.pixel,first.pixel);
    assert.equal(reopened.workers,1);assert.equal(reopened.renders,1);
    assert.equal(downloads,1);assert.equal(checks,2);
    const secondPage=await page.evaluate(()=>window.openPreview(2));
    assert.equal(secondPage.renders,2);assert.equal(secondPage.workers,1);
    assert.ok(secondPage.pixel[2]>240);
    const revisited=await page.evaluate(()=>window.openPreview(1));
    assert.equal(revisited.renders,2);
    version=2;
    const changed=await page.evaluate(()=>window.openPreview(1));
    assert.equal(changed.workers,2);assert.equal(changed.renders,3);
    assert.ok(changed.pixel[1]>240);assert.equal(downloads,2);
    allowed=false;
    await assert.rejects(page.evaluate(()=>window.openPreview(1)),/HTTP 403/);
    assert.equal(await page.locator('canvas').count(),0);
    await page.evaluate(()=>window.disposePreviews());
    await page.waitForFunction(()=>window.stats.active===0);
    console.log(JSON.stringify({result:'PASS',first,reopened,secondPage,revisited,changed,
      authorizedChecks:checks,fullDownloads:downloads,workersAfterDisposal:0},null,2));
  } finally {
    await browser?.close();
    server.closeAllConnections();
    await new Promise(resolve=>server.close(resolve));
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
