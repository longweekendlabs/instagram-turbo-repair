changeCallback(records){
  const own = '.account-download-button,.bulk-download-link,.post-download-all-button,.hover-download-button,.post-download-button,.reels-feed-download-button,#lwl-download-banners,#lwl-story-downloads';
  // Text counters and our own controls must not remove/rebuild every post button.
  const relevant = records.some(record => !record.target.closest?.(own) &&
    [...record.addedNodes, ...record.removedNodes].some(node =>
      node.nodeType === 1 && !node.matches(own)));
  if (!relevant) return;
  if (this.timeout) clearTimeout(this.timeout);
  this.timeout = setTimeout(() => {this.timeout = null; this.emit(null);}, 100);
}
