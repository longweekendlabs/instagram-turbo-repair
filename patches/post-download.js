async function savePostItems(items, account) {
  if (!items.length) return;
  const progress = new Ne;
  const total = items.length;
  let completed = 0;
  let saved = 0;
  let skipped = 0;
  const update = (isFirst, isLast) => progress.updateProgress({
    type: 'download', isFirst, isLast, completed, total, account
  });
  let failure;
  try {
    await update(true, false);
    await __lwlBrowserDownloads.download(items, account, async (done, _, stats) => {
      completed = done;
      saved = stats.saved;
      skipped = stats.skipped;
      await update(false, false);
    });
  } catch (error) {
    failure = error;
  } finally {
    await update(false, true);
  }
  const summary = `${saved} of ${total} ${total === 1 ? 'file' : 'files'} saved${skipped ? ' · ' + skipped + ' already on disk' : ''}`;
  await s.createAndAdd(failure ? `${summary}. ${failure.message}` : `${summary}.`, failure ? 'warn' : 'default');
}
