static getBestMediaUrl(item, index = 0) {
  if (Array.isArray(item.carousel_media)) {
    return this.getBestMediaUrl(item.carousel_media[index]);
  }
  const videos = Array.isArray(item?.video_versions) ? item.video_versions : [];
  const isVideo = item?.media_type === 2 || item?.is_video === true || videos.length > 0;
  const candidates = isVideo
    ? [...videos, {url: item?.video_url}]
    : item?.image_versions2?.candidates;
  let best;
  let area = -1;
  for (const candidate of Array.isArray(candidates) ? candidates : []) {
    if (typeof candidate?.url !== 'string' || !candidate.url.startsWith('https://')) continue;
    const size = (Number(candidate.width) || 0) * (Number(candidate.height) || 0);
    if (size > area) {
      best = candidate.url;
      area = size;
    }
  }
  if (!best) throw new Error(isVideo ? 'Instagram did not provide a video source.' : 'Instagram did not provide an image source.');
  return best;
}
