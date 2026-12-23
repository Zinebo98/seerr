export interface EpisodeRange {
  start: number;
  end: number;
}

export type EpisodeRangeMap = Record<number, EpisodeRange>;

interface StoredRanges {
  ranges: EpisodeRangeMap;
  expiresAt: number;
}

const TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const store = new Map<string, StoredRanges>();

const makeKey = (mediaId: number, is4k: boolean): string =>
  `${mediaId}:${is4k ? '4k' : 'std'}`;

export const normalizeEpisodeRanges = (
  raw?: Record<string, EpisodeRange>
): EpisodeRangeMap | undefined => {
  if (!raw || typeof raw !== 'object') {
    return undefined;
  }
  const normalized: EpisodeRangeMap = {};
  for (const [seasonKey, range] of Object.entries(raw)) {
    const seasonNum = Number(seasonKey);
    if (
      !Number.isInteger(seasonNum) ||
      seasonNum < 0 ||
      !range ||
      typeof range.start !== 'number' ||
      typeof range.end !== 'number'
    ) {
      continue;
    }
    const start = Math.max(1, Math.floor(range.start));
    const end = Math.max(start, Math.floor(range.end));
    normalized[seasonNum] = { start, end };
  }
  return Object.keys(normalized).length > 0 ? normalized : undefined;
};

export const setPendingEpisodeRanges = (
  mediaId: number,
  is4k: boolean,
  ranges: EpisodeRangeMap
): void => {
  store.set(makeKey(mediaId, is4k), {
    ranges,
    expiresAt: Date.now() + TTL_MS,
  });
};

export const consumePendingEpisodeRanges = (
  mediaId: number,
  is4k: boolean
): EpisodeRangeMap | undefined => {
  const key = makeKey(mediaId, is4k);
  const entry = store.get(key);
  if (!entry) {
    return undefined;
  }
  store.delete(key);
  if (entry.expiresAt < Date.now()) {
    return undefined;
  }
  return entry.ranges;
};
