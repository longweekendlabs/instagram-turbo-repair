// Scan inserted media subtrees, never the mutation's existing parent/feed.
const pendingRoots = new Map();
let scanTimer;
function flushPostRoots() {
  scanTimer = undefined;
  const roots = new Map([...pendingRoots].filter(([root]) => root.isConnected));
  pendingRoots.clear();
  for (const [root, subtree] of roots) {
    let parent = root.parentElement;
    while (parent && !roots.get(parent)) parent = parent.parentElement;
    if (!parent) s(root, subtree);
  }
}
const o = {childList: true, subtree: true, attributes: true,
  attributeFilter: ["class", "href", "src", "srcset"]};
const a = new MutationObserver(records => {
  for (const record of records) {
    if (record.type === 'childList') {
      for (const node of record.addedNodes) {
        if (node.nodeType === 1) pendingRoots.set(node, true);
      }
    } else {
      const node = record.target;
      // Layout/animation classes on arbitrary containers do not change media IDs.
      if (record.attributeName === 'class' && !node.matches(postClassSelector)) continue;
      if (!node.matches(postMediaSelector)) continue;
      if (!pendingRoots.has(node)) pendingRoots.set(node, false);
    }
  }
  if (pendingRoots.size && scanTimer === undefined) scanTimer = setTimeout(flushPostRoots, 50);
});
