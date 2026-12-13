static getBestMediaUrl(item, index = 0) {
  if (Array.isArray(item?.carousel_media)) {
    return this.getBestMediaUrl(item.carousel_media[index]);
  }
  const videos = Array.isArray(item?.video_versions) ? item.video_versions : [];
  const resources = Array.isArray(item?.video_resources) ? item.video_resources : [];
  const delivery = item?.videoDeliveryLegacyFields || item?.videoDeliveryResponseFragment?.videoDeliveryLegacyFields;
  const isVideo = item?.media_type === 2 || item?.is_video === true || videos.length > 0 ||
    resources.length > 0 || item?.video_url || delivery;
  const candidates = isVideo
    ? [...videos, ...resources, {url:item.video_url}, {url:delivery?.browser_native_hd_url}, {url:delivery?.browser_native_sd_url}]
    : [...(item?.image_versions2?.candidates || []), ...(item?.display_resources || []), {url:item?.display_url}];
  let best;
  let area = -1;
  for (const candidate of Array.isArray(candidates) ? candidates : []) {
    const url = candidate?.url || candidate?.src;
    if (typeof url !== 'string' || !url.startsWith('https://')) continue;
    const size = (Number(candidate.width || candidate.config_width) || 0) *
      (Number(candidate.height || candidate.config_height) || 0);
    if (size > area) {
      best = url;
      area = size;
    }
  }
  if (!best) throw new Error(isVideo ? 'Instagram did not provide a video source.' : 'Instagram did not provide an image source.');
  return best;
}
