const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');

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
  const source=fs.readFileSync(path.join(__dirname,'../extension/js/extension.js'),'utf8'),writes=[],warnings=[];
  const start=source.indexOf('async function savePostItems('),end=source.indexOf('const Le=',start);
  const many=source.indexOf('async function Oe(items,account)',end),last=source.indexOf('function Me(e)',many);
  assert.ok(start>=0 && many>start);
  const updates=[],notices=[];
  let fail=false;
  const context=vm.createContext({
    Ne:class {async updateProgress(state){updates.push(state);}},
    __lwlBrowserDownloads:{async download(...args){
      writes.push(args);
      assert.equal(updates.at(-1).completed,0);
      for(let index=1;index<=args[0].length;index++){
        if(fail && index===2)throw new Error('Transfer interrupted');
        await args[2](index,args[0].length,{saved:index,skipped:0});
      }
    }},
    s:{createAndAdd:async (message,type)=>{(type==='warn'?warnings:notices).push(message);}}
  });
  vm.runInContext(source.slice(start,end)+source.slice(many,last),context);
  await context.Ie({id:'123',username:'example'});
  await context.Oe([{id:'124',username:'example'},{id:'125',username:'example'}]);
  await context.Ie({id:'',pk:'',username:'example'});
  assert.equal(writes.length,3);assert.equal(writes[1][0].length,2);assert.equal(writes[2][0][0].id,'profile');
  assert.ok(writes.every(args=>!args[3]?.requireProfileFolder));assert.deepEqual(warnings,[]);
  assert.deepEqual(updates.filter(state=>state.total===2).map(state=>[state.type,state.completed,state.isLast]),[
    ['download',0,false],['download',1,false],['download',2,false],['download',2,true]
  ]);
  assert.deepEqual(notices,['1 of 1 file saved.','2 of 2 files saved.','1 of 1 file saved.']);
  fail=true;
  await context.Oe([{id:'124',username:'example'},{id:'125',username:'example'}]);
  assert.equal(updates.at(-1).isLast,true);
  assert.equal(warnings[0],'1 of 2 files saved. Transfer interrupted');
});
