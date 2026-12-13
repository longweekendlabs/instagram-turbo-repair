/* Keep the same media suffix rules in the page, download worker and offscreen document. */
const lwlMediaFile = (() => {
  const types = new Map([
    ['image/jpeg','jpg'],['image/png','png'],['image/webp','webp'],['image/avif','avif'],
    ['image/gif','gif'],['video/mp4','mp4'],['video/quicktime','mov']
  ]);
  const extensions = new Set([...types.values(),'jpeg']);
  function fromURL(value) {
    const raw = new URL(value).pathname;
    let path;
    try {path = decodeURIComponent(raw);} catch {path = raw;}
    const suffix = path.match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase();
    return extensions.has(suffix) ? suffix : undefined;
  }
  async function fromBlob(blob) {
    const type = (blob.type || '').split(';',1)[0].trim().toLowerCase();
    const suffix = types.get(type);
    if (suffix) return suffix;
    if (blob.size && (!type || type === 'application/octet-stream' || type === 'binary/octet-stream')) {
      const bytes = new Uint8Array(await blob.slice(0,12).arrayBuffer());
      const text = (start,end) => String.fromCharCode(...bytes.slice(start,end));
      if (bytes[0]===0xff && bytes[1]===0xd8 && bytes[2]===0xff) return 'jpg';
      if ([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a].every((value,index)=>bytes[index]===value)) return 'png';
      if (text(0,4)==='RIFF' && text(8,12)==='WEBP') return 'webp';
      if (['GIF87a','GIF89a'].includes(text(0,6))) return 'gif';
      if (text(4,8)==='ftyp') {
        const brand=text(8,12);
        if (['avif','avis'].includes(brand)) return 'avif';
        if (brand==='qt  ') return 'mov';
        if (/^(isom|iso[2-9]|mp4[12]|avc1|dash|M4V |MSNV)$/.test(brand)) return 'mp4';
      }
    }
    throw new Error('Instagram returned an unsupported media type.');
  }
  return {fromURL,fromBlob,isExtension:suffix=>extensions.has(suffix)};
})();
