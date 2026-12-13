/* Read media already rendered inside the clicked post. Do no work until a download is requested. */
globalThis.__lwlPostPage = (() => {
  const ownerPattern=/^[A-Za-z0-9._]{1,30}$/;
  const allowedHost=/(^|\.)(instagram\.com|cdninstagram\.com|cdninstagram\.net|fbcdn\.net)$/;

  function videoUrl(value) {
    try {
      const url=new URL(value);
      if(url.protocol==='https:' && allowedHost.test(url.hostname) && /\.(mp4|mov)$/i.test(url.pathname))return url.href;
    } catch {}
  }

  function sameAsset(left,right) {
    try {
      const a=new URL(left),b=new URL(right);
      return a.origin===b.origin && a.pathname===b.pathname;
    } catch {return false;}
  }

  function postObjects(root) {
    const nodes=[root,...Array.from(root.querySelectorAll('video,img,a[href]')).slice(0,20)];
    const pending=[], fibers=new Set(), seen=new Set(), result=[];
    for (const node of nodes) {
      for (const key of Object.keys(node)) {
        if (key.startsWith('__reactProps$')) pending.push([node[key],0]);
        if (!key.startsWith('__reactFiber$')) continue;
        for(let fiber=node[key],up=0;fiber && up<14 && !fibers.has(fiber);fiber=fiber.return,up++){
          fibers.add(fiber);
          pending.push([fiber.memoizedProps,0]);
        }
      }
    }
    for (let cursor=0;cursor<pending.length && cursor<2500;cursor++) {
      const [value,depth]=pending[cursor];
      if(!value || typeof value!=='object' || seen.has(value))continue;
      seen.add(value);
      if(!Array.isArray(value))result.push(value);
      if(depth<7)for(const [key,child] of Object.entries(value)){
        if(child && typeof child==='object' && !['_owner','ref','return','child','sibling','stateNode'].includes(key)){
          if(pending.length>=2500)break;
          pending.push([child,depth+1]);
        }
      }
    }
    return result;
  }

  function read(root,{id,shortcode,carouselExpected}) {
    const matches=value=>[value.pk,value.id,value.media_id].some(value=>String(value || '').split('_')[0]===id) ||
      [value.code,value.shortcode].includes(shortcode);
    const records=postObjects(root);
    const objects=records.filter(matches);
    const ownerOf=value=>value.user?.username || value.owner?.username;
    const owners=new Set(objects.map(ownerOf).filter(owner=>ownerPattern.test(owner || '')).map(owner=>owner.toLowerCase()));
    if(owners.size!==1)return;
    const username=[...owners][0];
    const videos=root.querySelectorAll('video');
    const videoElement=videos.length===1?videos[0]:undefined;
    const displayed=videoUrl(videoElement?.currentSrc || videoElement?.src);
    const isCarousel=value=>value.media_type===8 || Number(value.carousel_media_count)>1 ||
      Array.isArray(value.carousel_media) || !!value.edge_sidecar_to_children;

    function cleanMedia(media,pk,allowDisplayed=false) {
      const {clean,playback}=__lwlStoryPage;
      const video=playback(media,username);
      const record=clean({...media,id:pk},username);
      if(!record && !video && !(allowDisplayed && displayed))return;
      const source=record || {id:pk,pk,user:{username},taken_at:media.taken_at || media.taken_at_timestamp || 0};
      const originalVideos=record?.video_versions || [];
      const playerSources=allowDisplayed && videoElement?.poster ? records
        .filter(value=>sameAsset(videoElement.poster,value.poster || value.thumbnailUrl || value.thumbnail_src || value.preferred_thumbnail?.image?.uri))
        .flatMap(value=>playback(value,username)?.video_versions || []) : [];
      const videoVersions=[...originalVideos,...(video?.video_versions || []),...playerSources].filter(version=>videoUrl(version.url));
      const knownVideo=videoVersions.length || source.media_type===2 || (allowDisplayed && videos.length===1);
      if(knownVideo){
        if(!videoVersions.length && allowDisplayed && displayed)videoVersions.push({url:displayed});
        if(!videoVersions.length)return;
        return {...source,media_type:2,video_versions:videoVersions};
      }
      if(source.image_versions2?.candidates?.length)return source;
    }

    const carousel=carouselExpected || objects.some(isCarousel);
    if(carousel){
      for(const post of objects){
        const children=post.carousel_media || post.edge_sidecar_to_children?.edges?.map(edge=>edge.node);
        if(!Array.isArray(children) || children.length<2 || Number(post.carousel_media_count)>children.length)continue;
        const items=children.map(child=>{
          const pk=String(child?.pk || child?.id || '').split('_')[0];
          return /^\d+$/.test(pk) && cleanMedia(child,pk);
        });
        if(items.every(Boolean))return {id,user:{username},taken_at:post.taken_at || post.taken_at_timestamp,carousel_media:items};
      }
      return;
    }
    for(const media of objects){
      const item=cleanMedia(media,id,true);
      if(item)return item;
    }
    if((videoElement?.currentSrc || videoElement?.src)?.startsWith('blob:')){
      return {buffered:true,id,username,taken_at:objects[0].taken_at || objects[0].taken_at_timestamp || 0};
    }
  }

  window.addEventListener('message',async event=>{
    const request=event.data,port=event.ports?.[0];
    if(event.source!==window || event.origin!==location.origin || !port || request?.type!=='lwlReadRenderedPost')return;
    try{
      const {marker,id,shortcode,pathname}=request;
      if(pathname!==location.pathname || !/^[a-f0-9-]{36}$/.test(marker || '') ||
          !/^\d{1,35}$/.test(id || '') || !/^[A-Za-z0-9_-]{1,28}$/.test(shortcode || ''))return;
      const root=document.querySelector('[data-lwl-post-lookup="'+marker+'"]');
      if(!root)return;
      const post=read(root,request);
      if(post?.buffered && request.allowBuffered){
        const element=root.querySelector('video');
        const url=element.currentSrc || element.src;
        const blob=await __lwlLoadedVideo.capture(url,element);
        if(pathname!==location.pathname || root.getAttribute('data-lwl-post-lookup')!==marker ||
            (element.currentSrc || element.src)!==url)return;
        port.postMessage({...post,blob});
      }else port.postMessage(post || null);
    }catch{port.postMessage(null);}
    finally{port.close();}
  });
  return {read};
})();
