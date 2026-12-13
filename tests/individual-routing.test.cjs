const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');

test('Stop and timeout abandon a stalled post lookup and close its message channel',async()=>{
  const source=fs.readFileSync(path.join(__dirname,'../extension/js/extension.js'),'utf8');
  const start=source.indexOf('function createPostLookup()'),end=source.indexOf('async function savePostItems(',start);
  let timer, closed=0, transfers=0;
  const context=vm.createContext({
    AbortController,DOMException,
    setTimeout(callback,delay){assert.equal(delay,30000);timer=callback;return 1;},
    clearTimeout(){timer=undefined;},
    MessageChannel:class {port1={close(){closed++;}};port2={};},
    window:{postMessage(){}},
    __lwlBulkProgress:class {
      constructor(name,stop,phase){this.stop=stop;assert.equal(phase,'lookup');}
      finish(state,detail){this.result=[state,detail];}
    }
  });
  vm.runInContext(source.slice(start,end),context);
  for (const expected of ['AbortError','TimeoutError']) {
    const progress=context.createPostLookup();
    let completeLate;
    const pending=context.lookupPost(progress,signal=>{
      const bridge=context.requestPostFromPage('example',signal);
      const late=new Promise(resolve=>{completeLate=resolve;});
      return Promise.race([bridge,late]);
    }).then(()=>{transfers++;});
    if(expected==='AbortError')progress.stop();
    else timer();
    await assert.rejects(pending,error=>{
      assert.equal(error.name,expected);
      context.finishPostLookup(progress,error);
      return true;
    });
    completeLate({items:[]});
    assert.equal(timer,undefined);
    assert.equal(progress.result[0],'stopped');
    if(expected==='TimeoutError')assert.match(progress.result[1],/did not respond/);
  }
  assert.equal(closed,2);
  assert.equal(transfers,0);
});

test('deployed parser retains all slides when a photo has an empty video list',()=>{
  const source=fs.readFileSync(path.join(__dirname,'../extension/js/extension.js'),'utf8');
  const start=source.indexOf('static getBestMediaUrl('),end=source.indexOf('static getIgId(',start);
  const Parser=vm.runInNewContext('(class{'+source.slice(start,end)+'})');
  const image='https://cdn.example/photo.jpg',video='https://cdn.example/clip.mp4';
  const post={user:{username:'example'},taken_at:123,carousel_media:[
    {id:'photo',media_type:1,video_versions:[],image_versions2:{candidates:[null,{url:image}]}},
    {id:'clip',media_type:2,video_versions:[],video_url:video,image_versions2:{candidates:[{url:image}]}}
  ]};
  const slides=Parser.getAllDownloadableMediaItems(post);
  assert.equal(slides.length,2);
  assert.equal(slides[0].url,image);
  assert.equal(slides[1].url,video);
  assert.equal(slides[0].taken_at,123);
  delete post.carousel_media[1].video_url;
  assert.throws(()=>Parser.getAllDownloadableMediaItems(post),/Slide 2 of 2: Instagram did not provide a video source/);
});
test('deployed legacy post, carousel and avatar helpers all use managed date-folder downloads',async()=>{
  const source=fs.readFileSync(path.join(__dirname,'../extension/js/extension.js'),'utf8'),writes=[];
  const start=source.indexOf('async function savePostItems('),end=source.indexOf('const Le=',start);
  const many=source.indexOf('async function Oe(items,account,progress)',end),last=source.indexOf('function Me(e)',many);
  assert.ok(start>=0 && many>start);
  const updates=[],finishes=[];
  const banner={update:state=>updates.push(state),finish:(...args)=>finishes.push(args)};
  let fail=false;
  const context=vm.createContext({
    AbortController,
    recordPostFailure(){},
    __lwlBulkProgress:class {update(state){banner.update(state);}finish(...args){banner.finish(...args);}},
    __lwlBrowserDownloads:{async download(...args){
      writes.push(args);
      assert.equal(updates.at(-1).completed,0);
      for(let index=1;index<=args[0].length;index++){
        if(fail && index===2)throw new Error('Transfer interrupted');
        await args[2](index,args[0].length,{saved:index,skipped:0});
      }
    }}
  });
  vm.runInContext(source.slice(start,end)+source.slice(many,last),context);
  await context.Ie({id:'123',username:'example'});
  await context.Oe([{id:'124',username:'example'},{id:'125',username:'example'}],undefined,banner);
  await context.Ie({id:'',pk:'',username:'example'});
  assert.equal(writes.length,3);assert.equal(writes[1][0].length,2);assert.equal(writes[2][0][0].id,'profile');
  assert.ok(writes.every(args=>!args[3]?.requireProfileFolder));
  assert.deepEqual(updates.filter(state=>state.total===2).map(state=>[state.phase,state.completed]),[
    ['download',0],['download',1],['download',2]
  ]);
  assert.deepEqual(finishes,[['complete'],['complete'],['complete']]);
  fail=true;
  await context.Oe([{id:'124',username:'example'},{id:'125',username:'example'}],undefined,banner);
  assert.equal(updates.at(-1).saved,1);
  assert.deepEqual(finishes.at(-1),['stopped','Transfer interrupted']);
});

test('deployed reel target can resolve an untagged reel from its permalink',()=>{
  const source=fs.readFileSync(path.join(__dirname,'../extension/js/extension.js'),'utf8');
  const start=source.indexOf('function createPostLookup()'),end=source.indexOf('async function savePostItems(',start);
  const context=vm.createContext({
    location:{pathname:'/reel/Ab_c-1/'},
    Xe:{getIdFromShortcode(code){assert.equal(code,'Ab_c-1');return '123';}}
  });
  vm.runInContext(source.slice(start,end),context);
  const reel=(videos,links=[])=>({querySelectorAll:selector=>selector==='video'?videos:links});
  const video={getAttribute:()=>null};
  assert.equal(context.reelMediaId(reel([video])), '123');
  assert.equal(context.reelMediaId(reel([video,video])), undefined);
  context.location.pathname='/reels/Ab_c-1/';
  assert.equal(context.reelMediaId(reel([video])), '123');
  context.location.pathname='/reels/';
  assert.equal(context.reelMediaId(reel([video],[{getAttribute:()=>'/reel/Ab_c-1/'}])), '123');
  assert.equal(context.reelMediaId(reel([video])), undefined);
});

test('deployed post lookup can use claim 0 and recover an incomplete video response',async()=>{
  const source=fs.readFileSync(path.join(__dirname,'../extension/js/extension.js'),'utf8');
  const method=(start,end)=>{
    const index=source.indexOf(start);
    const limit=source.indexOf(end,index);
    assert.ok(index>=0 && limit>index,start);
    return source.slice(index,limit);
  };
  const post={id:'123',media_type:2,user:{username:'example'},video_versions:[]};
  const calls=[];
  let status=200;
  const context=vm.createContext({
    URL,AbortSignal,URLSearchParams,MessageChannel:require('node:worker_threads').MessageChannel,
    sessionStorage:{getItem:()=>true},
    window:{postMessage(message,origin,[port]){port.postMessage(undefined);port.close();}},
    __turboLocalRepair:{headers:()=>({appId:'fixture',wwwClaim:'0'})},
    fetch:async(url,options)=>{
      calls.push({url,options});
      const meta=url.includes('/media/123/info/');
      return {url,status,ok:status===200,json:async()=>meta?{items:[post]}:{
        data:{shortcode_media:{...post,owner:post.user,
          video_resources:[{src:'https://scontent.cdninstagram.com/reel.mp4'}]}}
      }};
    }
  });
  const lookup=method('static async getDownloadInfo(','static getIdFromReactElement(');
  const page=method('static loadPostFromId(','static getOwnerUsername(');
  vm.runInContext(method('function postShortcode(','function reelMediaId(')+
    method('async function postResponse(','async function savePostItems(')+
    'class Je{'+method('static async fetchMediaItem(','static getIgId(')+'}'+
    'class Ge{'+page+'} const Ve=Ge;'+
    'class Xe{static getShortcodeFromId(){return "test";}'+lookup+'} globalThis.Xe=Xe;',context);
  context.t=async(_self,_args,_promise,gen)=>{
    const iterator=gen();
    let result=iterator.next();
    while(!result.done)result=iterator.next(await result.value);
    return result.value;
  };
  const result=await context.Xe.getDownloadInfo('123');
  assert.equal(result.items[0].url,'https://scontent.cdninstagram.com/reel.mp4');
  assert.equal(calls[0].options.headers['x-ig-www-claim'],'0');
  assert.equal(calls.length,2);
  calls.length=0;
  status=429;
  await assert.rejects(()=>context.Xe.getDownloadInfo('123'),/rate-limited/);
  assert.equal(calls.length,1);
});

test('a reel failure replaces the old diagnostic in an already-open Options page',async()=>{
  const source=fs.readFileSync(path.join(__dirname,'../extension/js/extension.js'),'utf8');
  const start=source.indexOf('async function recordPostFailure('),end=source.indexOf('function reelMediaId(',start);
  const version=require('../extension/manifest.json').version;
  const items={lastStoryDiagnostic:{version:'4.17.3.5',time:'2026-12-04T12:38:29.386Z',kind:'story-resolution'}};
  const ids=new Map(['matcher','destination','preview','version','failure-details','failure-section','failure-time'].map(id=>[id,{}]));
  let onChanged;
  const chrome={runtime:{getManifest:()=>({version})},storage:{
    onChanged:{addListener(listener){onChanged=listener;}},
    local:{async get(){return {...items};},async set(changes){Object.assign(items,changes);onChanged(changes,'local');}}
  }};
  const page=vm.createContext({chrome,location:{pathname:'/reel/fixture/'},
    document:{getElementById:id=>ids.get(id),querySelectorAll:()=>[]}});
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../extension/settings.js'),'utf8'),page);
  vm.runInContext(source.slice(start,end),page);
  await new Promise(resolve=>setImmediate(resolve));
  assert.match(ids.get('failure-time').textContent,/Earlier add-on version 4\.17\.3\.5/);
  await page.recordPostFailure('lookup','media-id-missing');
  const diagnostic=JSON.parse(ids.get('failure-details').value);
  assert.equal(diagnostic.kind,'reel-download');
  assert.equal(diagnostic.code,'media-id-missing');
  assert.equal(diagnostic.version,version);
  assert.doesNotMatch(JSON.stringify(diagnostic),/fixture/);
  assert.doesNotMatch(ids.get('failure-time').textContent,/Earlier add-on version/);
});

test('rendered media recovery uses the matching post and rejects a nearby video or a partial carousel',()=>{
  const source=name=>fs.readFileSync(path.join(__dirname,'../extension/js',name),'utf8');
  const url='https://scontent.cdninstagram.com/video.mp4';
  const img='https://scontent.cdninstagram.com/poster.jpg';
  const context=vm.createContext({URL,window:{addEventListener(){}}});
  vm.runInContext(source('story-page.js').replace('__lwlStoryPage.start();',''),context);
  vm.runInContext(source('post-page.js'),context);
  const post={pk:'123',id:'opaque',code:'B7',user:{username:'example'},media_type:2,
    image_versions2:{candidates:[{url:img}]}};
  const video={currentSrc:url};
  const root={__reactProps$fixture:{post,nearby:{pk:'456',user:{username:'another'},video_url:url}},
    querySelectorAll:selector=>selector==='video'?[video]:[]};
  const request={id:'123',shortcode:'B7'};
  const result=context.__lwlPostPage.read(root,request);
  assert.equal(result.video_versions[0].url,url);
  assert.equal(result.user.username,'example');
  assert.equal(context.__lwlPostPage.read(root,{id:'999',shortcode:'P7'}),undefined);
  assert.equal(context.__lwlPostPage.read(root,{...request,carouselExpected:true}),undefined);
  video.currentSrc='blob:https://www.instagram.com/fixture';
  assert.equal(context.__lwlPostPage.read(root,request).buffered,true);
});
