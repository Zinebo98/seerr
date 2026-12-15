import type TheMovieDb from '@server/api/themoviedb';
import type { MovieSortOptions } from '@server/api/themoviedb';
import type { CollectionResult } from '@server/models/Search';
import { mapCollectionResult } from '@server/models/Search';
import fs from 'fs';
import path from 'path';

interface BasicCollectionInfo {
  id: number;
  name: string;
  poster_path?: string;
  backdrop_path?: string;
  overview: string;
  original_language: string;
}

interface DiscoveryCursor {
  nextTmdbPage: number;
  tmdbTotalPages: number;
  items: CollectionResult[];
  seenIds: Set<number>;
  exhausted: boolean;
  ts: number;
  pending?: Promise<void>;
}

const MOVIE_COLLECTION_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const MOVIE_COLLECTION_CACHE_MAX = 25000;
const CURSOR_TTL_MS = 60 * 60 * 1000; // 60 min
const CURSOR_MAX = 200;
const PAGE_SIZE = 20;
const MAX_TMDB_PAGES_PER_QUERY = 80;

const DISK_CACHE_PATH = path.join(
  process.env.CONFIG_DIRECTORY || path.join(process.cwd(), 'config'),
  'collection-discovery-cache.json'
);

const movieToCollectionCache = new Map<
  number,
  { col: BasicCollectionInfo | null; ts: number }
>();
const cursorCache = new Map<string, DiscoveryCursor>();

let diskCacheLoaded = false;
let diskSaveTimer: NodeJS.Timeout | null = null;

function loadDiskCacheOnce(): void {
  if (diskCacheLoaded) return;
  diskCacheLoaded = true;
  try {
    if (!fs.existsSync(DISK_CACHE_PATH)) return;
    const raw = fs.readFileSync(DISK_CACHE_PATH, 'utf8');
    const parsed = JSON.parse(raw) as Record<
      string,
      { col: BasicCollectionInfo | null; ts: number }
    >;
    const now = Date.now();
    for (const [idStr, entry] of Object.entries(parsed)) {
      if (now - entry.ts < MOVIE_COLLECTION_CACHE_TTL_MS) {
        movieToCollectionCache.set(Number(idStr), entry);
      }
    }
  } catch {
    // Ignore corrupt or missing cache file
  }
}

function scheduleDiskSave(): void {
  if (diskSaveTimer) return;
  diskSaveTimer = setTimeout(() => {
    diskSaveTimer = null;
    try {
      const obj: Record<
        string,
        { col: BasicCollectionInfo | null; ts: number }
      > = {};
      for (const [id, entry] of movieToCollectionCache.entries()) {
        obj[String(id)] = entry;
      }
      fs.writeFileSync(DISK_CACHE_PATH, JSON.stringify(obj), 'utf8');
    } catch {
      // Ignore write errors
    }
  }, 5000);
  if (typeof diskSaveTimer.unref === 'function') {
    diskSaveTimer.unref();
  }
}

// Expand major film studio quick-filter IDs to include sibling animation/classic divisions
const COLLECTION_STUDIO_EXPANSION: Record<string, string> = {
  '2': '2|6125|3', // Walt Disney Pictures + Walt Disney Animation + Pixar
  '174': '174|2785', // Warner Bros. + WB Animation
  '127928': '127928|25', // 20th Century Studios + 20th Century Fox
  '34': '34|5|2251', // Sony Pictures + Columbia + Sony Pictures Animation
  '420': '420|7505', // Marvel Studios + Marvel Entertainment
  '9993': '9993|429|128064', // DC Entertainment + DC Comics + DC Studios
};

const ALLOWED_SORTS = new Set<MovieSortOptions>([
  'popularity.desc',
  'revenue.desc',
  'vote_average.desc',
  'primary_release_date.desc',
  'release_date.desc',
]);

async function fetchMovieCollection(
  tmdb: TheMovieDb,
  movieId: number,
  language?: string
): Promise<BasicCollectionInfo | null> {
  const now = Date.now();
  const cached = movieToCollectionCache.get(movieId);
  if (cached && now - cached.ts < MOVIE_COLLECTION_CACHE_TTL_MS) {
    return cached.col;
  }

  try {
    const basic = await tmdb.getMovieBasic(movieId, language);
    const col = basic.belongs_to_collection;
    const result: BasicCollectionInfo | null =
      col && col.id
        ? {
            id: col.id,
            name: col.name,
            poster_path: col.poster_path,
            backdrop_path: col.backdrop_path,
            overview: '',
            original_language: basic.original_language ?? language ?? 'en',
          }
        : null;

    if (movieToCollectionCache.size >= MOVIE_COLLECTION_CACHE_MAX) {
      const oldestKey = movieToCollectionCache.keys().next().value;
      if (oldestKey !== undefined) {
        movieToCollectionCache.delete(oldestKey);
      }
    }
    movieToCollectionCache.set(movieId, { col: result, ts: now });
    scheduleDiskSave();
    return result;
  } catch {
    return null;
  }
}

async function advanceCursorToCount(
  tmdb: TheMovieDb,
  cursor: DiscoveryCursor,
  targetCount: number,
  opts: {
    sortBy: MovieSortOptions;
    genre?: string;
    studio?: string;
    language?: string;
  }
): Promise<void> {
  // Wait for any in-flight scan (including background prefetch!) on this cursor
  while (cursor.pending) {
    await cursor.pending;
    if (cursor.items.length >= targetCount || cursor.exhausted) {
      return;
    }
  }

  if (cursor.items.length >= targetCount || cursor.exhausted) {
    return;
  }

  const work = (async () => {
    const maxPagesThisCall = 8;
    let pagesScannedThisCall = 0;

    while (
      cursor.items.length < targetCount &&
      !cursor.exhausted &&
      pagesScannedThisCall < maxPagesThisCall
    ) {
      if (
        cursor.nextTmdbPage > cursor.tmdbTotalPages ||
        cursor.nextTmdbPage > MAX_TMDB_PAGES_PER_QUERY
      ) {
        cursor.exhausted = true;
        break;
      }

      // Fetch 2 TMDB discover pages in parallel if we still need >= 12 collections
      const batchPages =
        targetCount - cursor.items.length >= 12 &&
        cursor.nextTmdbPage + 1 <= cursor.tmdbTotalPages &&
        cursor.nextTmdbPage + 1 <= MAX_TMDB_PAGES_PER_QUERY &&
        pagesScannedThisCall + 2 <= maxPagesThisCall
          ? [cursor.nextTmdbPage, cursor.nextTmdbPage + 1]
          : [cursor.nextTmdbPage];

      cursor.nextTmdbPage += batchPages.length;
      pagesScannedThisCall += batchPages.length;

      const expandedStudio = opts.studio
        ? COLLECTION_STUDIO_EXPANSION[opts.studio] ?? opts.studio
        : undefined;

      const discoverResponses = await Promise.all(
        batchPages.map((tmdbPage) =>
          tmdb.getDiscoverMovies({
            page: tmdbPage,
            sortBy: opts.sortBy,
            genre: opts.genre,
            studio: expandedStudio,
            language: opts.language,
            voteCountGte: opts.sortBy === 'vote_average.desc' ? '400' : '30',
          })
        )
      );

      let anyResults = false;
      const orderedMovieIds: number[] = [];
      for (const data of discoverResponses) {
        cursor.tmdbTotalPages = Math.min(
          data.total_pages || 1,
          MAX_TMDB_PAGES_PER_QUERY
        );
        if (data.results && data.results.length > 0) {
          anyResults = true;
          for (const m of data.results) {
            orderedMovieIds.push(m.id);
          }
        }
      }

      if (!anyResults) {
        cursor.exhausted = true;
        break;
      }

      // Fetch up to 20 movie->collection details in parallel (cached in RAM + disk)
      const found: (BasicCollectionInfo | null)[] = [];
      for (let i = 0; i < orderedMovieIds.length; i += 20) {
        const chunk = orderedMovieIds.slice(i, i + 20);
        const res = await Promise.all(
          chunk.map((id) => fetchMovieCollection(tmdb, id, opts.language))
        );
        found.push(...res);
      }

      for (const col of found) {
        if (!col || cursor.seenIds.has(col.id)) continue;
        if (!col.poster_path) continue;
        cursor.seenIds.add(col.id);
        cursor.items.push(
          mapCollectionResult({
            id: col.id,
            media_type: 'collection',
            title: col.name,
            original_title: col.name,
            adult: false,
            poster_path: col.poster_path,
            backdrop_path: col.backdrop_path,
            overview: col.overview,
            original_language: col.original_language,
          })
        );
      }

      if (cursor.nextTmdbPage > cursor.tmdbTotalPages) {
        cursor.exhausted = true;
        break;
      }
    }

    cursor.ts = Date.now();
  })();

  cursor.pending = work;
  try {
    await work;
  } finally {
    if (cursor.pending === work) {
      cursor.pending = undefined;
    }
  }
}

export async function discoverCollectionsPage(
  tmdb: TheMovieDb,
  params: {
    page: number;
    genre?: string;
    studio?: string;
    sortBy?: string;
    language?: string;
  }
): Promise<{
  page: number;
  totalPages: number;
  totalResults: number;
  results: CollectionResult[];
}> {
  loadDiskCacheOnce();

  const page = Math.max(1, params.page || 1);
  const sortBy: MovieSortOptions =
    params.sortBy && ALLOWED_SORTS.has(params.sortBy as MovieSortOptions)
      ? (params.sortBy as MovieSortOptions)
      : 'popularity.desc';
  const genre = params.genre?.trim() || undefined;
  const studio = params.studio?.trim() || undefined;
  const language = params.language || 'en';

  const key = `${language}|${sortBy}|g=${genre ?? ''}|s=${studio ?? ''}`;
  const now = Date.now();
  let cursor = cursorCache.get(key);
  if (!cursor || now - cursor.ts > CURSOR_TTL_MS) {
    if (cursorCache.size >= CURSOR_MAX) {
      const oldestKey = cursorCache.keys().next().value;
      if (oldestKey !== undefined) cursorCache.delete(oldestKey);
    }
    cursor = {
      nextTmdbPage: 1,
      tmdbTotalPages: MAX_TMDB_PAGES_PER_QUERY,
      items: [],
      seenIds: new Set<number>(),
      exhausted: false,
      ts: now,
    };
    cursorCache.set(key, cursor);
  }

  const needed = page * PAGE_SIZE;
  if (cursor.items.length < needed && !cursor.exhausted) {
    await advanceCursorToCount(tmdb, cursor, needed, {
      sortBy,
      genre,
      studio,
      language,
    });
  }

  const start = (page - 1) * PAGE_SIZE;
  const pageItems = cursor.items.slice(start, start + PAGE_SIZE);
  const loadedPages = Math.max(1, Math.ceil(cursor.items.length / PAGE_SIZE));
  const hasMore = !cursor.exhausted || cursor.items.length > start + PAGE_SIZE;
  const totalPages = hasMore ? Math.max(loadedPages, page + 1) : loadedPages;
  const totalResults = hasMore
    ? Math.max(cursor.items.length + PAGE_SIZE, totalPages * PAGE_SIZE)
    : cursor.items.length;

  // Non-blocking background prefetch of the next 2 pages so scrolling feels instant!
  const prefetchTarget = (page + 2) * PAGE_SIZE;
  if (!cursor.exhausted && cursor.items.length < prefetchTarget && !cursor.pending) {
    void advanceCursorToCount(tmdb, cursor, prefetchTarget, {
      sortBy,
      genre,
      studio,
      language,
    }).catch(() => undefined);
  }

  return {
    page,
    totalPages,
    totalResults,
    results: pageItems,
  };
}
