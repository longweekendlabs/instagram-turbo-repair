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
    void recordPostFailure('lookup',code);
  }
}

async function recordPostFailure(stage,code) {
  if (typeof chrome === 'undefined' || !chrome.storage?.local) return;
  const isReel = /^\/reels?\//.test(location.pathname);
  try {
    await chrome.storage.local.set({lastPostDiagnostic:{
      version:chrome.runtime.getManifest().version,time:new Date().toISOString(),
      kind:isReel?'reel-download':'post-download',stage,code
    }});
  } catch {}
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

function requestPostFromPage(shortcode, signal) {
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
      window.postMessage({procedure: 'loadPostFromShortcode', shortcode}, 'https://www.instagram.com', [channel.port2]);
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
      void recordPostFailure('transfer',http ? 'http-'+http[1] : error.diagnostic?.kind === 'download-routing' ? 'download-routing' : 'transfer-failed');
    }
  }
}
