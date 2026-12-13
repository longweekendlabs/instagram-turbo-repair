function createPostLookup() {
  const controller = new AbortController();
  const progress = new __lwlBulkProgress(undefined, () => controller.abort(), 'lookup');
  progress.lookupController = controller;
  return progress;
}

async function lookupPost(progress, load) {
  const controller = progress.lookupController;
  const {signal} = controller;
  signal.throwIfAborted();
  let cancel;
  const aborted = new Promise((_, reject) => {
    cancel = () => reject(signal.reason);
    signal.addEventListener('abort', cancel, {once: true});
  });
  const timeout = setTimeout(() => {
    controller.abort(new DOMException('Instagram did not respond. Try downloading the post again.', 'TimeoutError'));
  }, 30000);
  try {
    const result = await Promise.race([aborted, load(signal)]);
    signal.throwIfAborted();
    return result;
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener('abort', cancel);
  }
}

function finishPostLookup(progress, error) {
  const reason = progress.lookupController.signal.reason || error;
  const detail = reason?.name === 'AbortError' ? undefined
    : reason?.name === 'TimeoutError' || reason?.carouselSourceError || reason?.postLookupError ? reason.message
    : 'Could not find post.';
  progress.finish('stopped', detail);
  if (reason?.name !== 'AbortError') {
    const code = reason?.name === 'TimeoutError' ? 'timeout'
      : reason?.postLookupError ? reason.code : reason?.carouselSourceError ? 'carousel-media-unavailable' : 'media-not-found';
    void recordPostFailure('lookup',code,reason?.lookup);
  }
}

async function recordPostFailure(stage,code,lookup) {
  if (typeof chrome === 'undefined' || !chrome.storage?.local) return;
  const isReel = /^\/reels?\//.test(location.pathname);
  try {
    await chrome.storage.local.set({lastPostDiagnostic:{
      version:chrome.runtime.getManifest().version,time:new Date().toISOString(),
      kind:isReel?'reel-download':'post-download',stage,code,...(lookup && {lookup})
    }});
  } catch {}
}

function postShortcode(path) {
  return path?.match(/^\/(?:p|reels?|tv)\/([A-Za-z0-9_-]{1,28})\/?(?:[?#].*)?$/)?.[1];
}

function identifyPost(root, taggedId) {
  const shortcode = postShortcode(root?.closest('a[href]')?.getAttribute('href'));
  if (shortcode) return {id:Xe.getIdFromShortcode(shortcode),source:'link'};
  const article=root?.closest('article');
  if (root?.closest('[role="dialog"]') || (article && document.querySelectorAll('article').length === 1)) {
    const code=postShortcode(location.pathname);
    if (code) return {id:Xe.getIdFromShortcode(code),source:'permalink'};
  }
  const links=new Set([...(root?.querySelectorAll('a[href]') || [])]
    .map(anchor=>postShortcode(anchor.getAttribute('href'))).filter(Boolean));
  if (links.size === 1) return {id:Xe.getIdFromShortcode([...links][0]),source:'link'};
  return {id:String(taggedId || '').split('_')[0],source:'player-tag'};
}

function postMatches(item,id,shortcode) {
  return [item?.pk,item?.id,item?.media_id].some(value=>String(value || '').split('_')[0]===id) ||
    (shortcode && [item?.code,item?.shortcode].includes(shortcode));
}

async function requestRenderedPost(root,id,shortcode,carouselExpected,signal,allowBuffered=false) {
  if (!root?.isConnected) return;
  const marker=crypto.randomUUID();
  const attr='data-lwl-post-lookup';
  root.setAttribute(attr,marker);
  try {
    const timeout=AbortSignal.timeout(allowBuffered?22000:1200);
    return await requestPostFromPage({type:'lwlReadRenderedPost',marker,id,shortcode,carouselExpected,allowBuffered,pathname:location.pathname},
      signal ? AbortSignal.any([signal,timeout]) : timeout);
  } catch {
    signal?.throwIfAborted();
  } finally {
    if (root.getAttribute(attr)===marker) root.removeAttribute(attr);
  }
}

function reelMediaId(reel) {
  if (!reel) return;
  const videos = [...reel.querySelectorAll('video')];
  const shortcode = path => path?.match(/^\/reels?\/([A-Za-z0-9_-]{1,28})\/?(?:[?#].*)?$/)?.[1];
  const links = new Set([...reel.querySelectorAll('a[href^="/reel/"], a[href^="/reels/"]')]
    .map(anchor => shortcode(anchor.getAttribute('href'))).filter(Boolean));
  if (links.size === 1) return Xe.getIdFromShortcode([...links][0]);
  const ids = new Set(videos.map(video=>video.getAttribute('__igdl_id')).filter(id=>/^\d+$/.test(id || '')));
  if (ids.size === 1) return [...ids][0];
  const code = shortcode(location.pathname);
  if (videos.length === 1 && !links.size && code) return Xe.getIdFromShortcode(code);
}

async function postResponse(response) {
  const stop = (code,message) => Object.assign(new Error(message), {postLookupError:true,code});
  if (response.status === 429) throw stop('rate-limited','Instagram rate-limited this download. Try again later.');
  if ([401,403].includes(response.status) || /\/(accounts\/login|challenge|checkpoint)(\/|$)/.test(new URL(response.url || location.href).pathname)) {
    throw stop('access-restricted','Instagram restricted this post lookup. Check your session and access on Instagram.');
  }
  if (!response.ok) return;
  const data = await response.json().catch(() => undefined);
  if (data?.challenge || data?.checkpoint_url || /login_required|challenge_required|checkpoint_required|feedback_required/.test(data?.message || '')) {
    throw stop('access-restricted','Instagram restricted this post lookup. Check your session and access on Instagram.');
  }
  return data;
}

function requestPostFromPage(request, signal) {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const channel = new MessageChannel();
    function cleanup() {
      channel.port1.close();
      signal?.removeEventListener('abort', cancel);
    }
    function cancel() {
      cleanup();
      reject(signal.reason);
    }
    signal?.addEventListener('abort', cancel, {once: true});
    channel.port1.onmessage = event => {
      cleanup();
      resolve(event.data);
    };
    try {
      const payload=typeof request==='string'?{procedure:'loadPostFromShortcode',shortcode:request}:request;
      window.postMessage(payload, 'https://www.instagram.com', [channel.port2]);
    } catch (error) {
      cleanup();
      channel.port2.close();
      reject(error);
    }
  });
}

async function savePostItems(items, account, progress) {
  const controller = new AbortController();
  const stop = () => controller.abort();
  progress ??= new __lwlBulkProgress(account.username, stop, 'lookup');
  progress.stop = stop;
  if (!items.length) {
    progress.finish('stopped', 'Instagram returned no downloadable files for this post.');
    void recordPostFailure('lookup','media-not-found');
    return;
  }
  progress.update({phase: 'download', completed: 0, total: items.length});
  try {
    await __lwlBrowserDownloads.download(items, account, (completed, total, stats) => {
      progress.update({phase: 'download', completed, total, ...stats});
    }, {signal: controller.signal});
    progress.finish('complete');
  } catch (error) {
    progress.finish('stopped', error.name === 'AbortError' ? undefined : error.message);
    if (error.name !== 'AbortError') {
      const http = error.message.match(/^Instagram refused a media file \(HTTP (\d{3})\)/);
      const code=error.message==='Instagram returned an unsupported media type.'?'unsupported-media-type'
        : error.diagnostic?.kind==='download-routing'?'download-routing':'transfer-failed';
      void recordPostFailure('transfer',http ? 'http-'+http[1] : code);
    }
  }
}
