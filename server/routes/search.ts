import TheMovieDb from '@server/api/themoviedb';
import type {
  TmdbMovieResult,
  TmdbPersonResult,
  TmdbSearchMultiResponse,
  TmdbTvResult,
} from '@server/api/themoviedb/interfaces';
import Media from '@server/entity/Media';
import {
  filterTrendingItems,
  getReleaseFilterFromRequest,
  getTodayYMD,
  mapMovieGenresToTv,
  mapTvGenresToMovie,
  setNoCacheDiscoverHeaders,
} from '@server/lib/releaseFilter';
import { findSearchProvider } from '@server/lib/search';
import logger from '@server/logger';
import { mapSearchResults } from '@server/models/Search';
import { Router } from 'express';

const searchRoutes = Router();

type SearchItem = TmdbMovieResult | TmdbTvResult | TmdbPersonResult;

const PAGE_SIZE = 20;
const MAX_FETCH_PAGES = 5;

function parseGenres(raw?: unknown): Set<number> {
  if (typeof raw !== 'string' || !raw.trim()) return new Set();
  const ids = new Set<number>();
  const addCsv = (csv?: string) => {
    if (!csv) return;
    for (const part of csv.split(',')) {
      const n = Number(part.trim());
      if (Number.isFinite(n) && n > 0) ids.add(n);
    }
  };
  addCsv(raw);
  addCsv(mapMovieGenresToTv(raw));
  addCsv(mapTvGenresToMovie(raw));
  return ids;
}

function getItemDate(item: SearchItem): string {
  if (item.media_type === 'movie') return item.release_date || '';
  if (item.media_type === 'tv') return item.first_air_date || '';
  return '';
}

function getItemTitle(item: SearchItem): string {
  if (item.media_type === 'movie') return item.title || item.original_title || '';
  if (item.media_type === 'tv') return item.name || item.original_name || '';
  return item.name || '';
}

function getItemRating(item: SearchItem): number {
  if (item.media_type === 'movie' || item.media_type === 'tv') {
    return item.vote_average ?? 0;
  }
  return 0;
}

function getItemVoteCount(item: SearchItem): number {
  if (item.media_type === 'movie' || item.media_type === 'tv') {
    return item.vote_count ?? 0;
  }
  return 0;
}

searchRoutes.get('/', async (req, res, next) => {
  setNoCacheDiscoverHeaders(res);

  const queryString = req.query.query as string;
  const searchProvider = findSearchProvider(queryString.toLowerCase());
  const pageNum = Math.max(1, Number(req.query.page) || 1);

  const rawMediaType =
    typeof req.query.mediaType === 'string' ? req.query.mediaType : 'all';
  const mediaType: 'all' | 'movie' | 'tv' =
    rawMediaType === 'movie' || rawMediaType === 'tv' ? rawMediaType : 'all';

  const sortBy = typeof req.query.sortBy === 'string' ? req.query.sortBy : '';
  const genreFilter = parseGenres(req.query.genre);
  const originalLanguage =
    typeof req.query.language === 'string' && req.query.language.trim()
      ? req.query.language.trim().toLowerCase()
      : '';
  const dateGteRaw =
    (typeof req.query.primaryReleaseDateGte === 'string' &&
      req.query.primaryReleaseDateGte) ||
    (typeof req.query.firstAirDateGte === 'string' &&
      req.query.firstAirDateGte) ||
    '';
  const dateLteRaw =
    (typeof req.query.primaryReleaseDateLte === 'string' &&
      req.query.primaryReleaseDateLte) ||
    (typeof req.query.firstAirDateLte === 'string' &&
      req.query.firstAirDateLte) ||
    '';
  const dateGte = dateGteRaw
    ? new Date(dateGteRaw).toISOString().split('T')[0]
    : '';
  const dateLte = dateLteRaw
    ? new Date(dateLteRaw).toISOString().split('T')[0]
    : '';
  const voteAverageGte =
    req.query.voteAverageGte !== undefined && req.query.voteAverageGte !== ''
      ? Number(req.query.voteAverageGte)
      : undefined;
  const voteAverageLte =
    req.query.voteAverageLte !== undefined && req.query.voteAverageLte !== ''
      ? Number(req.query.voteAverageLte)
      : undefined;
  const voteCountGte =
    req.query.voteCountGte !== undefined && req.query.voteCountGte !== ''
      ? Number(req.query.voteCountGte)
      : undefined;
  const voteCountLte =
    req.query.voteCountLte !== undefined && req.query.voteCountLte !== ''
      ? Number(req.query.voteCountLte)
      : undefined;

  const hasContentFilters =
    genreFilter.size > 0 ||
    Boolean(originalLanguage) ||
    Boolean(dateGte) ||
    Boolean(dateLte) ||
    voteAverageGte !== undefined ||
    voteAverageLte !== undefined ||
    voteCountGte !== undefined ||
    voteCountLte !== undefined;

  const releaseFilter = getReleaseFilterFromRequest(req);

  try {
    if (searchProvider) {
      const [id] = queryString
        .toLowerCase()
        .match(searchProvider.pattern) as RegExpMatchArray;
      const results: TmdbSearchMultiResponse = await searchProvider.search({
        id,
        language: req.locale,
        query: queryString,
      });

      const media = await Media.getRelatedMedia(
        req.user,
        results.results.map((result) => ({
          tmdbId: result.id,
          mediaType: result.media_type,
        }))
      );

      return res.status(200).json({
        page: results.page,
        totalPages: results.total_pages,
        totalResults: results.total_results,
        results: mapSearchResults(results.results, media),
      });
    }

    const tmdb = new TheMovieDb();
    const needsMultiPagePool =
      Boolean(sortBy) || hasContentFilters || !releaseFilter.showUnreleased;

    // Fast path: plain relevance search without filters or release filter
    if (!needsMultiPagePool) {
      let rawItems: SearchItem[] = [];
      let totalPages = 1;
      let totalResults = 0;

      if (mediaType === 'movie') {
        const data = await tmdb.searchMovies({
          query: queryString,
          page: pageNum,
          language: req.locale,
        });
        rawItems = data.results.map((r) => ({
          ...r,
          media_type: 'movie' as const,
        }));
        totalPages = data.total_pages;
        totalResults = data.total_results;
      } else if (mediaType === 'tv') {
        const data = await tmdb.searchTvShows({
          query: queryString,
          page: pageNum,
          language: req.locale,
        });
        rawItems = data.results.map((r) => ({
          ...r,
          media_type: 'tv' as const,
        }));
        totalPages = data.total_pages;
        totalResults = data.total_results;
      } else {
        const data = await tmdb.searchMulti({
          query: queryString,
          page: pageNum,
          language: req.locale,
        });
        rawItems = data.results as SearchItem[];
        totalPages = data.total_pages;
        totalResults = data.total_results;
      }

      const media = await Media.getRelatedMedia(
        req.user,
        rawItems.map((result) => ({
          tmdbId: result.id,
          mediaType: result.media_type,
        }))
      );

      return res.status(200).json({
        page: pageNum,
        totalPages,
        totalResults,
        results: mapSearchResults(rawItems, media),
      });
    }

    // Filtered / sorted search: fetch up to MAX_FETCH_PAGES in parallel for accurate filtering & sorting
    const fetchPage = async (
      p: number
    ): Promise<{ items: SearchItem[]; totalPages: number }> => {
      if (mediaType === 'movie') {
        const data = await tmdb.searchMovies({
          query: queryString,
          page: p,
          language: req.locale,
        });
        return {
          items: data.results.map((r) => ({
            ...r,
            media_type: 'movie' as const,
          })),
          totalPages: data.total_pages,
        };
      }
      if (mediaType === 'tv') {
        const data = await tmdb.searchTvShows({
          query: queryString,
          page: p,
          language: req.locale,
        });
        return {
          items: data.results.map((r) => ({
            ...r,
            media_type: 'tv' as const,
          })),
          totalPages: data.total_pages,
        };
      }
      const data = await tmdb.searchMulti({
        query: queryString,
        page: p,
        language: req.locale,
      });
      return {
        items: data.results as SearchItem[],
        totalPages: data.total_pages,
      };
    };

    const first = await fetchPage(1);
    const pagesToFetch = Math.min(first.totalPages, MAX_FETCH_PAGES);
    const extraPages =
      pagesToFetch > 1
        ? await Promise.all(
            Array.from({ length: pagesToFetch - 1 }, (_, i) => fetchPage(i + 2))
          )
        : [];

    // Deduplicate by media_type + id while preserving TMDB relevance order
    const seen = new Set<string>();
    let pool: SearchItem[] = [];
    for (const batch of [first, ...extraPages]) {
      for (const item of batch.items) {
        const key = `${item.media_type}:${item.id}`;
        if (!seen.has(key)) {
          seen.add(key);
          pool.push(item);
        }
      }
    }

    // Apply content filters (exclude people when any movie/tv filter or sort is active)
    if (hasContentFilters || sortBy) {
      pool = pool.filter((item) => {
        if (item.media_type === 'person') {
          return !hasContentFilters && !sortBy;
        }
        if (genreFilter.size > 0) {
          const itemGenres = item.genre_ids || [];
          if (!itemGenres.some((g) => genreFilter.has(g))) {
            return false;
          }
        }
        if (originalLanguage) {
          if ((item.original_language || '').toLowerCase() !== originalLanguage) {
            return false;
          }
        }
        const d = getItemDate(item);
        if (dateGte && (!d || d < dateGte)) return false;
        if (dateLte && (!d || d > dateLte)) return false;
        const rating = getItemRating(item);
        if (voteAverageGte !== undefined && rating < voteAverageGte) return false;
        if (voteAverageLte !== undefined && rating > voteAverageLte) return false;
        const votes = getItemVoteCount(item);
        if (voteCountGte !== undefined && votes < voteCountGte) return false;
        if (voteCountLte !== undefined && votes > voteCountLte) return false;
        return true;
      });
    }

    // Apply global Release Filter (Hide Unreleased + Digital/Blu-ray Only)
    if (!releaseFilter.showUnreleased) {
      const today = getTodayYMD();
      pool = pool.filter((item) => {
        if (item.media_type === 'tv') {
          const d = item.first_air_date || '';
          return Boolean(d && d <= today);
        }
        return true;
      });
      pool = await filterTrendingItems(tmdb, pool, releaseFilter);
    }

    // Apply sorting
    if (sortBy) {
      pool.sort((a, b) => {
        if (sortBy === 'popularity.desc')
          return (b.popularity ?? 0) - (a.popularity ?? 0);
        if (sortBy === 'popularity.asc')
          return (a.popularity ?? 0) - (b.popularity ?? 0);
        if (sortBy === 'vote_average.desc')
          return getItemRating(b) - getItemRating(a);
        if (sortBy === 'vote_average.asc')
          return getItemRating(a) - getItemRating(b);
        if (sortBy === 'release_date.desc' || sortBy === 'first_air_date.desc')
          return getItemDate(b).localeCompare(getItemDate(a));
        if (sortBy === 'release_date.asc' || sortBy === 'first_air_date.asc')
          return (getItemDate(a) || '9999').localeCompare(
            getItemDate(b) || '9999'
          );
        if (sortBy === 'original_title.asc' || sortBy === 'original_name.asc')
          return getItemTitle(a).localeCompare(getItemTitle(b));
        if (sortBy === 'original_title.desc' || sortBy === 'original_name.desc')
          return getItemTitle(b).localeCompare(getItemTitle(a));
        return 0;
      });
    }

    const totalResults = pool.length;
    const totalPages = Math.max(1, Math.ceil(totalResults / PAGE_SIZE));
    const start = (pageNum - 1) * PAGE_SIZE;
    const pageSlice = pool.slice(start, start + PAGE_SIZE);

    const media = await Media.getRelatedMedia(
      req.user,
      pageSlice.map((result) => ({
        tmdbId: result.id,
        mediaType: result.media_type,
      }))
    );

    return res.status(200).json({
      page: pageNum,
      totalPages,
      totalResults,
      results: mapSearchResults(pageSlice, media),
    });
  } catch (e) {
    logger.debug('Something went wrong retrieving search results', {
      label: 'API',
      errorMessage: e.message,
      query: req.query.query,
    });
    return next({
      status: 500,
      message: 'Unable to retrieve search results.',
    });
  }
});

searchRoutes.get('/keyword', async (req, res, next) => {
  const tmdb = new TheMovieDb();

  try {
    const results = await tmdb.searchKeyword({
      query: req.query.query as string,
      page: Number(req.query.page),
    });

    return res.status(200).json(results);
  } catch (e) {
    logger.debug('Something went wrong retrieving keyword search results', {
      label: 'API',
      errorMessage: e.message,
      query: req.query.query,
    });
    return next({
      status: 500,
      message: 'Unable to retrieve keyword search results.',
    });
  }
});

searchRoutes.get('/company', async (req, res, next) => {
  const tmdb = new TheMovieDb();

  try {
    const results = await tmdb.searchCompany({
      query: req.query.query as string,
      page: Number(req.query.page),
    });

    return res.status(200).json(results);
  } catch (e) {
    logger.debug('Something went wrong retrieving company search results', {
      label: 'API',
      errorMessage: e.message,
      query: req.query.query,
    });
    return next({
      status: 500,
      message: 'Unable to retrieve company search results.',
    });
  }
});

export default searchRoutes;
