const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const vm=require('node:vm');

function fixture(){
  const source=readFileSync(join(__dirname,'../extension/js/inject.js'),'utf8');
  const scanStart=source.indexOf('const postClassSelector =');
  const scanEnd=source.indexOf('!function e(){try{sessionStorage.setItem',scanStart);
  const observerStart=source.indexOf('const pendingRoots = new Map()');
  const observerEnd=source.indexOf(';!function e(){try{const e=document.querySelector("body")',observerStart);
  assert.ok(scanStart>=0 && scanEnd>scanStart && observerStart>=0 && observerEnd>observerStart);
  let reads=0,queries=0,writes=0,observe,options;
  const scheduled=[];
  function element(tag='DIV',parentElement,children=[]){
    let id;
    return {nodeType:1,tagName:tag,parentElement,isConnected:true,
      matches(selector){return ['IMG','VIDEO','ARTICLE'].includes(tag) && selector.startsWith('img,');},
      getAttribute:()=>id,setAttribute(name,value){id=String(value);writes++;},
      querySelectorAll(){queries++;return children;}};
  }
  const context=vm.createContext({
    r:node=>{reads++;return node?.mediaId || '123';},t:id=>/^\d+$/.test(id),
    setTimeout(fn){scheduled.push(fn);return scheduled.length;},
    MutationObserver:class{constructor(fn){observe=fn;}observe(node,value){options=value;}}
  });
  vm.runInContext(source.slice(scanStart,scanEnd)+source.slice(observerStart,observerEnd)+';a.observe({},o);',context);
  return {element,scheduled,observe,options,flush(){scheduled.shift()?.();},counts:()=>({reads,queries,writes})};
}
test('layout classes, text updates and removed subtrees do not rescan the existing feed',()=>{
  const f=fixture(),grid=f.element();
  f.observe(Array.from({length:500},()=>({type:'attributes',attributeName:'class',target:grid})));
  f.observe([{type:'childList',target:grid,addedNodes:[{nodeType:3}],removedNodes:[f.element('ARTICLE')]}]);
  assert.equal(f.scheduled.length,0);
  assert.deepEqual(f.counts(),{reads:0,queries:0,writes:0});
  assert.ok(!f.options.attributeFilter.includes('__igdl_id'));
});
test('inserted subtrees are deduplicated and an inserted media root is included',()=>{
  const f=fixture(),post=f.element('ARTICLE'),root=f.element('DIV',undefined,[post]);
  post.parentElement=root;
  f.observe(Array.from({length:500},()=>({type:'childList',target:root,addedNodes:[root,post]})));
  assert.equal(f.scheduled.length,1);f.flush();
  assert.deepEqual(f.counts(),{reads:1,queries:1,writes:1});
  const video=f.element('VIDEO');
  f.observe([{type:'childList',target:root,addedNodes:[video]}]);f.flush();
  assert.deepEqual(f.counts(),{reads:2,queries:2,writes:2});
});
test('source changes update recycled media without scanning siblings or rewriting identical IDs',()=>{
  const f=fixture(),parent=f.element(),wrapper=f.element('DIV',parent),img=f.element('IMG',wrapper);
  parent.mediaId='123';
  const records=[{type:'attributes',attributeName:'src',target:img}];
  f.observe(records);f.flush();f.observe(records);f.flush();
  assert.deepEqual(f.counts(),{reads:2,queries:0,writes:1});
  parent.mediaId='456';f.observe(records);f.flush();
  assert.equal(img.getAttribute('__igdl_id'),'456');
  assert.deepEqual(f.counts(),{reads:3,queries:0,writes:2});
});
test('detached media is discarded before traversal',()=>{
  const f=fixture(),post=f.element('ARTICLE');post.isConnected=false;
  f.observe([{type:'childList',addedNodes:[post]}]);f.flush();
  assert.deepEqual(f.counts(),{reads:0,queries:0,writes:0});
});

test('button observer ignores text and its own controls, but sees page insertions and removals',()=>{
  const source=readFileSync(join(__dirname,'../extension/js/extension.js'),'utf8');
  const start=source.indexOf('changeCallback(records){'),end=source.indexOf('};var f;',start);
  assert.ok(start>0 && end>start);
  let emits=0,callback;
  const context={setTimeout(fn){callback=fn;return 1;},clearTimeout(){callback=undefined;}};
  const controller=vm.runInNewContext('({'+source.slice(start,end)+'})',context);
  controller.emit=()=>emits++;
  const target={closest:()=>null},own={nodeType:1,matches:()=>true},page={nodeType:1,matches:()=>false};
  controller.changeCallback([{target,addedNodes:[own,{nodeType:3}],removedNodes:[own]}]);
  assert.equal(callback,undefined);
  controller.changeCallback([{target,addedNodes:[page],removedNodes:[]}]);callback();
  assert.equal(emits,1);
  controller.changeCallback([{target,addedNodes:[],removedNodes:[page]}]);callback();
  assert.equal(emits,2);
});

test('all four deployed button retry loops stop at their limit and stop when controls appear',async()=>{
  const source=readFileSync(join(__dirname,'../extension/js/extension.js'),'utf8');
  const methods=[...source.matchAll(/retryCreateButton\(e=20,n=0\)\{.*?(?=addDownloadButton\()/g)];
  assert.equal(methods.length,4);
  for(const [method] of methods){
    for(const foundAt of [Infinity,3,21]){
      let attempts=0;
      const context={y:{},document:{querySelectorAll:()=>++attempts>=foundAt?['media']:[]},
        setTimeout(fn){fn();return 1;},
        async t(self,args,unused,generate){const iterator=generate.call(self);let result=iterator.next();while(!result.done){result=iterator.next(await result.value);}return result.value;}};
      const controller=vm.runInNewContext('({'+method+'})',context);
      controller.creationTimeoutList=[];controller.removed=false;
      const result=await controller.retryCreateButton();
      assert.equal(attempts,Math.min(foundAt,21));
      assert.equal(result.length,Number(foundAt<=21));
    }
  }
});
