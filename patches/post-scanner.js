const postClassSelector = '._aatk._aiao > div,a._a6hd,.x9f619.xjbqb8w.x1lliihq.x168nmei.x13lgxp2.x5pf9jr.xo71vjh.x1n2onr6.x1plvlek.xryxfnj.x1c4vz4f.x2lah0s.xdt5ytf.xqjyukv.x1qjc9v5.x1oa3qoh.x1nhvcw1';
const postMediaSelector = 'img,video,article,' + postClassSelector;
function writePostId(element, id) {
  if (element.getAttribute('__igdl_id') !== String(id)) element.setAttribute('__igdl_id', id);
}
function s(root, subtree = true) {
  // Include a directly inserted image/video/article, which querySelectorAll excludes.
  const candidates = root.matches(postMediaSelector) ? [root] : [];
  if (subtree) candidates.push(...root.querySelectorAll(postMediaSelector));
  for (const element of candidates) {
    let id;
    try {
      if (element.tagName === 'IMG') {
        const parent = element.parentElement?.parentElement;
        id = r(parent);
        if (!id || !t(id)) id = r(parent?.parentElement);
      } else id = r(element);
    } catch {continue;} // React can detach a fiber during navigation.
    if (!id || !t(id)) continue;
    writePostId(element, id);
    if (element.matches(postClassSelector) && element.tagName !== 'A') {
      for (const anchor of element.querySelectorAll('a._a6hd')) writePostId(anchor, id);
    }
  }
}
