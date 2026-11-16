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
  const start=source.indexOf('async function Ie(item)'),end=source.indexOf('const Le=',start);
  const many=source.indexOf('async function Oe(items,account)',end),last=source.indexOf('function Me(e)',many);
  assert.ok(start>=0 && many>start);
  const context=vm.createContext({__lwlBrowserDownloads:{async download(...args){writes.push(args);}},s:{createAndAdd:async message=>warnings.push(message)}});
  vm.runInContext(source.slice(start,end)+source.slice(many,last),context);
  await context.Ie({id:'123',username:'example'});
  await context.Oe([{id:'124',username:'example'},{id:'125',username:'example'}]);
  await context.Ie({id:'',pk:'',username:'example'});
  assert.equal(writes.length,3);assert.equal(writes[1][0].length,2);assert.equal(writes[2][0][0].id,'profile');
  assert.ok(writes.every(args=>!args[3]?.requireProfileFolder));assert.deepEqual(warnings,[]);
});
