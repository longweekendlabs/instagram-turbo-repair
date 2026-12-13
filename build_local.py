"""Build a private unpacked repair from the installed Turbo extension. No profile mutations."""
from pathlib import Path
import hashlib
import json
import re
import shutil
import subprocess
import os

ROOT = Path(__file__).resolve().parent
SOURCE = Path(os.environ.get('LWL_UPSTREAM_DIR', ROOT / '.local/upstream'))
OUTPUT = ROOT / 'extension'
APP = json.loads((ROOT / 'branding/app.json').read_text())


def replace_once(text, old, new):
    if text.count(old) != 1:
        raise RuntimeError(f'Expected one patch target: {old[:70]}')
    return text.replace(old, new, 1)


def main():
    manifest = json.loads((SOURCE / 'manifest.json').read_text())
    if manifest['version'] != '4.12.16':
        raise RuntimeError('Only the inspected upstream version is supported')
    source = (SOURCE / 'js/extension.js').read_text()
    # Upstream uses OR and reverses the limit: after 20 attempts it never stops.
    retry = '(0===t.length||e<=n)'
    if source.count(retry) != 4:
        raise RuntimeError('Expected four post-control retry limits')
    source = source.replace(retry, '(0===t.length&&n<e)')
    source = replace_once(source,
        'changeCallback(){this.timeout&&clearTimeout(this.timeout),this.timeout=setTimeout((()=>{this.emit(null)}),100)}',
        (ROOT / 'patches/button-observer.js').read_text().strip())
    start = source.index('static downloadContent(){', source.index('let et=Ze=class extends p{'))
    end = source.index('createDownloadButton(){', start)
    methods = (ROOT / 'patches/bulk-methods.js').read_text()
    source = source[:start] + methods + source[end:]
    # Route legacy individual-post and carousel buttons through the same verified
    # destination handler. Their native anchor path bypassed automatic folder routing.
    start = source.index('function Ie(e){')
    end = source.index('const Le=', start)
    post_download = (ROOT / 'patches/post-download.js').read_text()
    source = source[:start] + post_download + '''async function Ie(item,progress){if(!item.id && !item.pk)item={...item,id:"profile"};await savePostItems([item],{username:item.username},progress);}''' + source[end:]
    start = source.index('function Oe(', source.index('async function Ie(item,progress)'))
    end = source.index('function Me(e)', start)
    source = source[:start] + '''async function Oe(items,account,progress){await savePostItems(items,{username:account?.username || items[0]?.username},progress);}''' + source[end:]
    start = source.index('static getBestMediaUrl(')
    end = source.index('static getBestMediaDataItem(', start)
    source = source[:start] + (ROOT / 'patches/post-media-methods.js').read_text() + source[end:]
    source = replace_once(source,
                          'for(let r of e.carousel_media)n.push({id:r.id,pk:r.pk,taken_at:r.taken_at,username:t,url:this.getBestMediaUrl(r)})',
                          '''for (const [index, item] of e.carousel_media.entries()) {
  try {
    n.push({id:item.id,pk:item.pk,taken_at:item.taken_at || e.taken_at,username:t,url:this.getBestMediaUrl(item)});
  } catch (error) {
    throw Object.assign(new Error(`Slide ${index+1} of ${e.carousel_media.length}: ${error.message}`),{carouselSourceError:true});
  }
}''')
    source = source.replace('catch(e){return void s.createAndAdd("Could not find post.","warn")}',
                            'catch(e){return void s.createAndAdd(e?.carouselSourceError?e.message:"Could not find post.","warn")}')
    source = replace_once(source,
                          'catch(e){return Qe().then((()=>{Te(new Error("Could not find post"))})),void s.createAndAdd("Could not find post.","warn")}',
                          'catch(e){return void s.createAndAdd(e?.carouselSourceError?e.message:"Could not find post.","warn")}')
    # Give each legacy post lookup its own banner and pass it to the save phase.
    lookup = re.compile(
        r'(?P<progress>[tri])=new Ne;yield (?P=progress)\.updateProgress\(\{isFirst:!0,isLast:!1,completed:0,total:0,type:"fetch"\}\);'
        r'(?P<body>.*?)yield (?P=progress)\.updateProgress\(\{isFirst:!1,isLast:!0,completed:0,total:0,type:"fetch"\}\);'
        r'(?P<handoff>.*?)(?=,yield o\.runtime\.sendMessage)'
    )

    def share_post_banner(match):
        progress = match['progress']
        context = {'a': ('n||e', True), 'c': ('r', False), 'l': ('t||e', False),
                   'u': ('e', True), 'i': ('e.parentElement', False)}
        body = re.sub(
            r'return [^;]*?void s\.createAndAdd\((.*?),"warn"\)',
            lambda warning: f'return {progress}.finish("stopped",{warning[1]})',
            match['body']
        )
        call = re.search(r'try\{const e=yield Xe\.getDownloadInfo\((\w+)(?:,(\w+))?\)', body)
        if not call:
            raise RuntimeError('Expected one post lookup in the banner')
        root, carousel = context[call[1]]
        body = (body[:call.start()] + f'const postRoot={root};try{{const e=yield lookupPost({progress},'
                f'signal=>Xe.getDownloadInfo({call[1]},{call[2] or "-1"},signal,postRoot,{str(carousel).lower()}))'
                + body[call.end():])
        body = body.replace(f'catch(e){{return {progress}.finish("stopped",e?.carouselSourceError?e.message:"Could not find post.")}}',
                            f'catch(e){{return finishPostLookup({progress},e)}}')
        handoff = re.sub(
            r'yield Ie\((\w+\[0\])\)',
            lambda call: f'yield Ie({call[1]},{progress})',
            match['handoff']
        )
        handoff = re.sub(
            r'yield Oe\((\w+),void 0,\w+\)',
            lambda call: f'yield Oe({call[1]},void 0,{progress})',
            handoff
        )
        return f'{progress}=createPostLookup();{body}{handoff}'

    source, lookup_count = lookup.subn(share_post_banner, source)
    if lookup_count != 5:
        raise RuntimeError('Expected five post lookup indicators')
    source = replace_once(source, 'const t=e.parentElement.querySelector("video[__igdl_id]"),r=createPostLookup();const i=null==t?void 0:t.getAttribute("__igdl_id");',
                          'const r=createPostLookup(),i=reelMediaId(e.parentElement);')
    source = replace_once(source, 'if(c||(c=Je.getIgId(null!=a?a:r,!1)),!c)return t.finish("stopped","Could not find post.");',
                          'c ||= Je.getIgId(a || r,!1);')
    source = replace_once(source, 'if(a||(a=Je.getIgId(e)),!a)return t.finish("stopped","Could not find post.");',
                          'a ||= Je.getIgId(e);')
    source = replace_once(source, 'if(l||(l=Je.getIgId(null!=t?t:e,!1)),!l)return r.finish("stopped","Could not find post.");',
                          'l ||= Je.getIgId(t || e,!1);')
    start = source.index('static getDownloadInfo(')
    end = source.index('static getIdFromReactElement(', start)
    source = source[:start] + '''static async getDownloadInfo(taggedId,index=-1,signal,root,carouselExpected=false){
  const {id,source}=identifyPost(root,taggedId),lookup={idSource:source};
  try{
    if (!/^\\d+$/.test(id || '')) throw Object.assign(new Error('Could not identify this post.'),{postLookupError:true,code:'media-id-missing'});
    const shortcode=Xe.getShortcodeFromId(id),{appId,wwwClaim}=__turboLocalRepair.headers();
    const item=await Je.fetchMediaItem(id,shortcode,appId,wwwClaim,signal,lookup);
    let items,parseError,rendered;
    const scope=root?.closest('article') || root;
    if(item)try{items=Ve.getAllDownloadableMediaItems(item);}catch(error){parseError=error;lookup.mediaInfo='incomplete';}
    if(!items?.length){
      rendered=await requestRenderedPost(scope,id,shortcode,carouselExpected,signal);
      lookup.renderedMedia=rendered?.buffered?'buffered-only':rendered?'matched':'unavailable';
      if(rendered && !rendered.buffered)items=Je.getAllDownloadableMediaItems(rendered);
    }
    if(!items?.length){
      try{
        const post=await Ve.loadPostFromId(id,signal,lookup);
        if(post && postMatches(post,id,shortcode))items=Ve.getAllDownloadableMediaItems(post);
      }catch(error){
        signal?.throwIfAborted();
        if(error.postLookupError)throw error;
        parseError ||= error;
      }
    }
    if(!items?.length && rendered?.buffered){
      const captured=await requestRenderedPost(scope,id,shortcode,carouselExpected,signal,true);
      lookup.bufferedMedia=captured?.blob?.size?'captured':'unavailable';
      if(captured?.blob?.size){
        const {username,taken_at,blob}=captured;
        items=[{id,pk:id,username,taken_at,url:location.origin+'/lwl-loaded-video.mp4',blob}];
      }
    }
    if(!items?.length)throw parseError || new Error('Could not find post.');
    const username=items[0]?.username;
    if(items.length>=2 && index>=0)items=items[index]?[items[index]]:[];
    if(!items.length)throw new Error('Could not find post media.');
    return {items,username};
  }catch(error){throw Object.assign(error,{lookup});}
}''' + source[end:]
    start = source.index('static fetchMediaItem(')
    end = source.index('static getBestMediaUrl(', start)
    source = source[:start] + '''static async fetchMediaItem(id,shortcode,appId,wwwClaim,signal,lookup){
  const response=await fetch('https://www.instagram.com/api/v1/media/'+id+'/info/',{
    signal,headers:{'x-ig-app-id':appId,'x-ig-www-claim':wwwClaim || '0'}
  }).catch(()=>{signal?.throwIfAborted();});
  lookup.mediaInfoHTTP=response?.status || 0;
  const data=response && await postResponse(response);
  const items=Array.isArray(data?.items)?data.items:[];
  const item=items.find(item=>postMatches(item,id,shortcode));
  lookup.mediaInfo=item?'matched':items.length?'different-id':'empty';
  return item;
}''' + source[end:]
    start = source.index('static loadPostFromId(')
    end = source.index('static loadPostFromShortcodeFallback(', start)
    source = source[:start] + '''static loadPostFromId(id,signal,lookup){return this.loadPostFromShortcode(Xe.getShortcodeFromId(id),signal,lookup)}
static async loadPostFromShortcode(shortcode,signal,lookup){
  if(sessionStorage.getItem("__ig_has_require")){
    const windowSignal=AbortSignal.timeout(5000);
    const bridgeSignal=signal?AbortSignal.any([signal,windowSignal]):windowSignal;
    const post=await requestPostFromPage(shortcode,bridgeSignal).catch(()=>{signal?.throwIfAborted();});
    signal?.throwIfAborted();
    if(post?.restricted)throw Object.assign(new Error('Instagram restricted this post lookup. Check your session and access on Instagram.'),{postLookupError:true,code:'access-restricted'});
    if((post?.owner?.username || post?.user?.username) && (post.video_url || post.video_versions?.length || post.video_resources?.length ||
        post.videoDeliveryLegacyFields || post.videoDeliveryResponseFragment ||
        (!post.is_video && (post.display_url || post.display_resources?.length || post.image_versions2?.candidates?.length ||
          post.edge_sidecar_to_children || post.carousel_media?.length)))){
      lookup.pageQuery='matched';
      return post;
    }
    lookup.pageQuery='unavailable';
  }
  return Ge.loadPostFromShortcodeFallback(shortcode,signal,lookup);
}''' + source[end:]
    source = replace_once(source, 'static loadPostFromShortcodeFallback(e)', 'static loadPostFromShortcodeFallback(e,signal,lookup)')
    source = replace_once(source, '&variables={"shortcode":"${e}"}`)', '&variables={"shortcode":"${e}"}`,{signal})')
    source = replace_once(source, 'return(yield t.json()).data.shortcode_media',
                          'lookup.graphHTTP=t.status;const data=(yield postResponse(t))?.data;return data?.shortcode_media || data?.xdt_shortcode_media')
    start = source.index('static getAllDownloadableMediaItems(', source.index('static loadPostFromShortcodeFallback('))
    end = source.index('static getOwnerUsername(', start)
    source = source[:start] + '''static getAllDownloadableMediaItems(post){
  const carousel=post.edge_sidecar_to_children?.edges;
  return Je.getAllDownloadableMediaItems({...post,user:post.owner?.username ? post.owner : post.user,taken_at:post.taken_at_timestamp || post.taken_at,
    carousel_media:carousel?.map(({node})=>node) || post.carousel_media});
}''' + source[end:]
    # Replace only the legacy story controller. The independent controller below follows SPA
    # navigation itself, without the tray map, private require() modules, or header selectors.
    story_start = source.index('let gt=class extends p{')
    story_end = source.index('gt=e([w],gt);', story_start)
    source = source[:story_start] + 'let gt=class{init(){}remove(){}};' + source[story_end:]
    # Independent upstream bug: missing session claim must not dereference null.length.
    source = replace_once(source, 'setExtra("hasNonZeroWwwClaim",e.length>1)',
                          'setExtra("hasNonZeroWwwClaim",!!e&&e.length>1)')
    source = source.replace('({dsn:"https://', '({enabled:!1,dsn:"https://')
    source = source.replace('Turbo Downloader has been updated.', 'LWL Instagram Downloader has been updated.')
    source = replace_once(source, 'r.onclick=()=>t(this,void 0,void 0,(function*(){r.classList.add("loading");try{yield Ze.downloadContent()}',
                          'r.onclick=()=>t(this,void 0,void 0,(function*(){if(Ze.localBusy)return;r.classList.add("loading");try{yield Ze.downloadContent()}')

    # Copy package assets only, never local extension storage or cookies.
    # Clean only this generated output. Never traverse or update the loaded Prod copy.
    if OUTPUT.is_symlink():
        raise RuntimeError('Build output must not be a symlink')
    if OUTPUT.exists():
        shutil.rmtree(OUTPUT)
    OUTPUT.mkdir()
    # Explicit package assets only; never copy arbitrary browser/package side files.
    assets = ['css/extension.css', 'css/options.css', 'js/inject.js',
              'js/options_listener_inject.js', 'js/options.js',
              'js/options.js.LICENSE.txt', 'js/extension.js.LICENSE.txt',
              'js/background.js.LICENSE.txt', 'icons/igdl2-128.png',
              'icons/close_black_24dp.svg', 'icons/download_all_white.svg',
              'icons/download_black.svg', 'icons/download_white.svg',
              'icons/download_all_black.svg']
    for name in assets:
        target = OUTPUT / name
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(SOURCE / name, target)
    (OUTPUT / 'js/extension.js').write_text(source)
    inject_path = OUTPUT / 'js/inject.js'
    inject = inject_path.read_text()
    inject = replace_once(inject, 'const r=t.shortcode,n=await async function(e)',
                          'let i;try{const r=t.shortcode,n=await async function(e)')
    start = inject.index('(r);let i;try{i=n.xdt_shortcode_media')
    end = inject.index('return void e.ports[0].postMessage(i)', start) + len('return void e.ports[0].postMessage(i)')
    inject = inject[:start] + ('(r);const media=n?.xdt_shortcode_media,fragments=media?.__fragments;'
                          'i=fragments?.PolarisPostActionLoadPostQueryInlineFragment || '
                          'fragments?.PolarisPostActionLoadPostQueryInlineFragmentWithoutRelatedProfiles || media}'
                          'catch(error){if([401,403,429].includes(error?.status))i={restricted:true}}'
                          'try{e.ports[0].postMessage(i)}finally{e.ports[0].close()}return') + inject[end:]
    start = inject.index('const o={attributes:!0,childList:!0,subtree:!0},a=new MutationObserver')
    end = inject.index(';!function e(){try{const e=document.querySelector("body")', start)
    observer = (ROOT / 'patches/post-observer.js').read_text()
    inject = inject[:start] + observer + inject[end:]
    start = inject.index('function s(e){let n=e.querySelectorAll(')
    end = inject.index('!function e(){try{sessionStorage.setItem', start)
    scanner = (ROOT / 'patches/post-scanner.js').read_text()
    inject_path.write_text(inject[:start] + scanner + inject[end:])
    shutil.copy2(ROOT / 'patches/bulk-api.js', OUTPUT / 'js/local-bulk-api.js')
    shutil.copy2(ROOT / 'patches/browser-downloads.js', OUTPUT / 'js/browser-downloads.js')
    shutil.copy2(ROOT / 'patches/bulk-progress.js', OUTPUT / 'js/bulk-progress.js')
    shutil.copy2(ROOT / 'patches/bulk-progress.css', OUTPUT / 'css/bulk-progress.css')
    shutil.copy2(ROOT / 'patches/background.js', OUTPUT / 'js/background.js')
    shutil.copy2(ROOT / 'patches/offscreen.js', OUTPUT / 'js/offscreen.js')
    shutil.copy2(ROOT / 'patches/media-cache.js', OUTPUT / 'js/media-cache.js')
    shutil.copy2(ROOT / 'patches/offscreen.html', OUTPUT / 'offscreen.html')
    shutil.copy2(ROOT / 'patches/lwl-notifications.css', OUTPUT / 'css/lwl-notifications.css')
    shutil.copy2(ROOT / 'patches/stories.js', OUTPUT / 'js/stories.js')
    shutil.copy2(ROOT / 'patches/story-page.js', OUTPUT / 'js/story-page.js')
    shutil.copy2(ROOT / 'patches/post-page.js', OUTPUT / 'js/post-page.js')
    shutil.copy2(ROOT / 'patches/loaded-video.js', OUTPUT / 'js/loaded-video.js')
    shutil.copy2(ROOT / 'patches/profile-page.js', OUTPUT / 'js/profile-page.js')
    shutil.copy2(ROOT / 'patches/stories.css', OUTPUT / 'css/stories.css')
    shutil.copy2(SOURCE / 'options.html', OUTPUT / 'legacy-options.html')
    for name in ['settings.html', 'settings.css', 'settings.js']:
        target = 'options.html' if name == 'settings.html' else name
        shutil.copy2(ROOT / 'branding' / name, OUTPUT / target)
    shutil.copy2(ROOT / 'branding/mark.svg', OUTPUT / 'icons/lwl-mark.svg')
    for size in [16, 32, 48, 128, 512]:
        subprocess.run(['convert', '-background', 'none', str(ROOT / 'branding/mark.svg'),
                        '-resize', f'{size}x{size}', str(OUTPUT / f'icons/lwl-{size}.png')], check=True, capture_output=True)
    shutil.copy2(OUTPUT / 'icons/lwl-512.png', OUTPUT / 'icons/igdl2.png')
    for path in (OUTPUT / 'js').glob('*.js'):
        text = path.read_text().replace('({dsn:"https://', '({enabled:!1,dsn:"https://')
        text = re.sub(r'dsn:"https://[^"\s]+"', 'dsn:""', text)
        path.write_text(re.sub(r'\n?//# sourceMappingURL=.*', '', text))
    manifest.pop('key', None)
    manifest.pop('update_url', None)
    manifest['name'] = APP['name']
    manifest['description'] = APP['tagline']
    manifest['version'] = APP['version']
    manifest['permissions'] = ['storage', 'downloads', 'downloads.ui', 'offscreen']
    manifest['minimum_chrome_version'] = '116'
    for resource in manifest['web_accessible_resources']:
        resource['matches'] = ['*://*.instagram.com/*']
    manifest['icons'] = {str(size): f'icons/lwl-{size}.png' for size in [16, 32, 48, 128]}
    manifest['action'] = {'default_title': APP['name'] + ' settings'}
    manifest['content_scripts'][0]['js'].insert(0, 'js/local-bulk-api.js')
    manifest['content_scripts'][0]['js'].insert(1, 'js/browser-downloads.js')
    manifest['content_scripts'][0]['js'].insert(2, 'js/stories.js')
    manifest['content_scripts'][0]['js'].insert(3, 'js/bulk-progress.js')
    manifest['content_scripts'][0]['css'].append('css/stories.css')
    manifest['content_scripts'][0]['css'].append('css/bulk-progress.css')
    manifest['content_scripts'][0]['css'].append('css/lwl-notifications.css')
    main_world = next(entry for entry in manifest['content_scripts'] if entry.get('world') == 'MAIN')
    main_world['js'].insert(0,'js/story-page.js')
    main_world['js'].insert(1,'js/post-page.js')
    main_world['js'].insert(0,'js/loaded-video.js')
    main_world['js'].insert(0,'js/profile-page.js')
    (OUTPUT / 'manifest.json').write_text(json.dumps(manifest, indent=2) + '\n')
    for path in (OUTPUT / 'js').glob('*.js'):
        subprocess.run(['node', '--check', str(path)], check=True, capture_output=True)
    subprocess.run(['node', '--check', str(OUTPUT / 'settings.js')], check=True, capture_output=True)
    for entry in manifest['content_scripts']:
        for path in entry.get('js', []) + entry.get('css', []):
            assert (OUTPUT / path).is_file(), path
    assert (OUTPUT / manifest['background']['service_worker']).is_file()
    assert 'web_profile_info' not in (OUTPUT / 'js/extension.js').read_text()
    subprocess.run(['python3', str(ROOT / 'tools/privacy_audit.py')], check=True)
    print(f'Built {manifest["name"]} {manifest["version"]}')
    print(f'Load unpacked: {OUTPUT}')
    print('Source extension.js SHA256:', hashlib.sha256((SOURCE / 'js/extension.js').read_bytes()).hexdigest())
    print('Manifest references and all JavaScript syntax checks passed.')


if __name__ == '__main__':
    main()
