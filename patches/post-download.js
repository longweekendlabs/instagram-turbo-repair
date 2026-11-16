async function savePostItems(items, account, progress) {
  const controller = new AbortController();
  const stop = () => controller.abort();
  progress ??= new __lwlBulkProgress(account.username, stop, 'lookup');
  progress.stop = stop;
  if (!items.length) {
    progress.finish('stopped', 'Instagram returned no downloadable files for this post.');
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
  }
}
