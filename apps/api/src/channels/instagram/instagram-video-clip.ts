export const INSTAGRAM_VIDEO_MAX_BYTES = 8 * 1024 * 1024;
export const INSTAGRAM_VIDEO_MAX_SECONDS = 60;

interface Box {
  readonly type: string;
  readonly start: number;
  readonly end: number;
}

/** Walk only the known container levels. Bounds are relative to the parent box. */
function boxes(data: DataView, start: number, end: number): Box[] {
  const result: Box[] = [];
  for (let offset = start; offset < end;) {
    if (end - offset < 8 || result.length >= 2_048) return [];
    const length = data.getUint32(offset);
    const header = length === 1 ? 16 : 8;
    if (end - offset < header) return [];
    let size = length;
    if (length === 0) size = end - offset;
    if (length === 1) size = Number(data.getBigUint64(offset + 8));
    if (size < header || size > end - offset) return [];
    const type = String.fromCharCode(
      data.getUint8(offset + 4),
      data.getUint8(offset + 5),
      data.getUint8(offset + 6),
      data.getUint8(offset + 7),
    );
    result.push({ type, start: offset + header, end: offset + size });
    offset += size;
  }
  return result;
}

/** Read ISO BMFF movie timing. Require a video track to reject audio-only MP4. */
export function instagramVideoDuration(clip: Uint8Array): number | undefined {
  if (clip.byteLength > INSTAGRAM_VIDEO_MAX_BYTES) return undefined;
  const data = new DataView(clip.buffer, clip.byteOffset, clip.byteLength);
  const top = boxes(data, 0, data.byteLength);
  if (!top.some((box) => box.type === 'ftyp' && box.end - box.start >= 8))
    return undefined;
  if (!top.some((box) => box.type === 'mdat' && box.end > box.start))
    return undefined;
  const movie = top.find((box) => box.type === 'moov');
  if (!movie) return undefined;
  const children = boxes(data, movie.start, movie.end);
  const hasVideo = children.some((track) => {
    if (track.type !== 'trak') return false;
    const media = boxes(data, track.start, track.end).find(
      (box) => box.type === 'mdia',
    );
    return (
      media !== undefined &&
      boxes(data, media.start, media.end).some(
        (box) =>
          box.type === 'hdlr' &&
          box.end - box.start >= 12 &&
          data.getUint32(box.start + 8) === 0x76696465, // vide
      )
    );
  });
  const header = children.find((box) => box.type === 'mvhd');
  if (!hasVideo || !header || header.end === header.start) return undefined;
  const { start, end } = header;
  const version = data.getUint8(start);
  const minimumSize = version === 0 ? 20 : 32;
  if (version > 1 || end - start < minimumSize) return undefined;
  const timeScale = data.getUint32(start + (version === 0 ? 12 : 20));
  const duration =
    version === 0
      ? data.getUint32(start + 16)
      : Number(data.getBigUint64(start + 24));
  const seconds = duration / timeScale;
  return Number.isSafeInteger(duration) &&
    seconds >= 0.001 &&
    seconds <= INSTAGRAM_VIDEO_MAX_SECONDS
    ? seconds
    : undefined;
}
