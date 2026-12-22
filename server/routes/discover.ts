import PlexTvAPI from '@server/api/plextv';
import TheMovieDb, {
  MovieSortOptionsIterable,
  TvSortOptionsIterable,
} from '@server/api/themoviedb';
import type { TmdbKeyword } from '@server/api/themoviedb/interfaces';
import { MediaType } from '@server/constants/media';
import { getRepository } from '@server/datasource';
import Media from '@server/entity/Media';
import { User } from '@server/entity/User';
import { Watchlist } from '@server/entity/Watchlist';
import type {
  GenreSliderItem,
  WatchlistResponse,
} from '@server/interfaces/api/discoverInterfaces';
import { discoverCollectionsPage } from '@server/lib/collectionDiscovery';
import {
  buildMovieReleaseParams,
  filterTrendingItems,
  getReleaseFilterFromRequest,
  getTodayYMD,
  mapMovieGenresToTv,
  mapMovieSortToTv,
  mapTvGenresToMovie,
  mapTvSortToMovie,
  NETWORK_MOVIE_SOURCES,
  setNoCacheDiscoverHeaders,
  STUDIO_TV_COMPANIES,
} from '@server/lib/releaseFilter';
import { getSettings } from '@server/lib/settings';
import logger from '@server/logger';
import { mapProductionCompany } from '@server/models/Movie';
import {
  mapCollectionResult,
  mapMovieResult,
  mapPersonResult,
  mapTvResult,
} from '@server/models/Search';
import { mapNetwork } from '@server/models/Tv';
import { isCollection, isMovie, isPerson } from '@server/utils/typeHelpers';
import { Router } from 'express';
import { sortBy } from 'lodash';
import { z } from 'zod';

export const createTmdbWithRegionLanguage = (user?: User): TheMovieDb => {
  const settings = getSettings();

  const discoverRegion =
    user?.settings?.streamingRegion === 'all'
      ? ''
      : user?.settings?.streamingRegion
        ? user?.settings?.streamingRegion
        : settings.main.discoverRegion;

  const originalLanguage =
    user?.settings?.originalLanguage === 'all'
      ? ''
      : user?.settings?.originalLanguage
        ? user?.settings?.originalLanguage
        : settings.main.originalLanguage;

  return new TheMovieDb({
    discoverRegion,
    originalLanguage,
  });
};

export const createTmdbWithBlocklistSettings = (): TheMovieDb => {
  const settings = getSettings();

  return new TheMovieDb({
    discoverRegion: settings.main.blocklistRegion,
    originalLanguage: settings.main.blocklistLanguage,
  });
};

const discoverRoutes = Router();

discoverRoutes.use((_req, res, next) => {
  setNoCacheDiscoverHeaders(res);
  next();
});

const QueryFilterOptions = z.object({
  page: z.coerce.string().optional(),
  primaryReleaseDateGte: z.coerce.string().optional(),
  primaryReleaseDateLte: z.coerce.string().optional(),
  firstAirDateGte: z.coerce.string().optional(),
  firstAirDateLte: z.coerce.string().optional(),
  studio: z.coerce.string().optional(),
  genre: z.coerce.string().optional(),
  keywords: z.coerce.string().optional(),
  excludeKeywords: z.coerce.string().optional(),
  language: z.coerce.string().optional(),
  withRuntimeGte: z.coerce.string().optional(),
  withRuntimeLte: z.coerce.string().optional(),
  voteAverageGte: z.coerce.string().optional(),
  voteAverageLte: z.coerce.string().optional(),
  voteCountGte: z.coerce.string().optional(),
  voteCountLte: z.coerce.string().optional(),
  network: z.coerce.string().optional(),
  watchProviders: z.coerce.string().optional(),
  watchRegion: z.coerce.string().optional(),
  status: z.coerce.string().optional(),
  certification: z.coerce.string().optional(),
  certificationGte: z.coerce.string().optional(),
  certificationLte: z.coerce.string().optional(),
  certificationCountry: z.coerce.string().optional(),
  certificationMode: z.enum(['exact', 'range']).optional(),
});

export type FilterOptions = z.infer<typeof QueryFilterOptions>;
const MovieApiQuerySchema = QueryFilterOptions.omit({
  certificationMode: true,
}).extend({
  sortBy: z.enum(MovieSortOptionsIterable).optional().catch(undefined),
});
const TvApiQuerySchema = QueryFilterOptions.omit({
  certificationMode: true,
}).extend({
  sortBy: z.enum(TvSortOptionsIterable).optional().catch(undefined),
});

discoverRoutes.get('/movies', async (req, res, next) => {
  const tmdb = createTmdbWithRegionLanguage(req.user);

  try {
    const query = MovieApiQuerySchema.parse(req.query);
    const keywords = query.keywords;
    const excludeKeywords = query.excludeKeywords;

    const releaseFilter = getReleaseFilterFromRequest(req);
    const explicitLte = query.primaryReleaseDateLte
      ? new Date(query.primaryReleaseDateLte).toISOString().split('T')[0]
      : undefined;
    const explicitGte = query.primaryReleaseDateGte
      ? new Date(query.primaryReleaseDateGte).toISOString().split('T')[0]
      : undefined;
    const releaseParams = buildMovieReleaseParams(releaseFilter, {
      primaryReleaseDateGte: explicitGte,
      primaryReleaseDateLte: explicitLte,
    });

    const data = await tmdb.getDiscoverMovies({
      page: Number(query.page),
      sortBy: query.sortBy,
      language: req.locale ?? query.language,
      originalLanguage: query.language,
      genre: query.genre,
      studio: query.studio,
      primaryReleaseDateLte:
        explicitLte ?? releaseParams.primaryReleaseDateLte,
      primaryReleaseDateGte:
        explicitGte ?? releaseParams.primaryReleaseDateGte,
      releaseDateGte: releaseParams.releaseDateGte,
      releaseDateLte: releaseParams.releaseDateLte,
      withReleaseType: releaseParams.withReleaseType,
      keywords,
      excludeKeywords,
      withRuntimeGte: query.withRuntimeGte,
      withRuntimeLte: query.withRuntimeLte,
      voteAverageGte: query.voteAverageGte,
      voteAverageLte: query.voteAverageLte,
      voteCountGte: query.voteCountGte,
      voteCountLte: query.voteCountLte,
      watchProviders: query.watchProviders,
      watchRegion: query.watchRegion,
      certification: query.certification,
      certificationGte: query.certificationGte,
      certificationLte: query.certificationLte,
      certificationCountry: query.certificationCountry,
    });

    const media = await Media.getRelatedMedia(
      req.user,
      data.results.map((result) => ({
        tmdbId: result.id,
        mediaType: MediaType.MOVIE,
      })),
      { includeActiveRequest: true }
    );

    let keywordData: TmdbKeyword[] = [];
    if (keywords) {
      const splitKeywords = keywords.split(',');

      const keywordResults = await Promise.all(
        splitKeywords.map(async (keywordId) => {
          return await tmdb.getKeywordDetails({ keywordId: Number(keywordId) });
        })
      );

      keywordData = keywordResults.filter(
        (keyword): keyword is TmdbKeyword => keyword !== null
      );
    }

    return res.status(200).json({
      page: data.page,
      totalPages: data.total_pages,
      totalResults: data.total_results,
      keywords: keywordData,
      results: data.results.map((result) =>
        mapMovieResult(
          result,
          media.find(
            (req) =>
              req.tmdbId === result.id && req.mediaType === MediaType.MOVIE
          )
        )
      ),
    });
  } catch (e) {
    logger.debug('Something went wrong retrieving popular movies', {
      label: 'API',
      errorMessage: e.message,
    });
    return next({
      status: 500,
      message: 'Unable to retrieve popular movies.',
    });
  }
});

discoverRoutes.get<{ language: string }>(
  '/movies/language/:language',
  async (req, res, next) => {
    const tmdb = createTmdbWithRegionLanguage(req.user);

    try {
      const languages = await tmdb.getLanguages();

      const language = languages.find(
        (lang) => lang.iso_639_1 === req.params.language
      );

      if (!language) {
        return next({ status: 404, message: 'Language not found.' });
      }

      const releaseFilter = getReleaseFilterFromRequest(req);
      const releaseParams = buildMovieReleaseParams(releaseFilter);

      const data = await tmdb.getDiscoverMovies({
        page: Number(req.query.page),
        language: (req.query.language as string) ?? req.locale,
        originalLanguage: req.params.language,
        ...releaseParams,
      });

      const media = await Media.getRelatedMedia(
        req.user,
        data.results.map((result) => ({
          tmdbId: result.id,
          mediaType: MediaType.MOVIE,
        })),
        { includeActiveRequest: true }
      );

      return res.status(200).json({
        page: data.page,
        totalPages: data.total_pages,
        totalResults: data.total_results,
        language,
        results: data.results.map((result) =>
          mapMovieResult(
            result,
            media.find(
              (req) =>
                req.tmdbId === result.id && req.mediaType === MediaType.MOVIE
            )
          )
        ),
      });
    } catch (e) {
      logger.debug('Something went wrong retrieving movies by language', {
        label: 'API',
        errorMessage: e.message,
        language: req.params.language,
      });
      return next({
        status: 500,
        message: 'Unable to retrieve movies by language.',
      });
    }
  }
);

discoverRoutes.get<{ genreId: string }>(
  '/movies/genre/:genreId',
  async (req, res, next) => {
    const tmdb = createTmdbWithRegionLanguage(req.user);

    try {
      const genres = await tmdb.getMovieGenres({
        language: (req.query.language as string) ?? req.locale,
      });

      const genre = genres.find(
        (genre) => genre.id === Number(req.params.genreId)
      );

      if (!genre) {
        return next({ status: 404, message: 'Genre not found.' });
      }

      const releaseFilter = getReleaseFilterFromRequest(req);
      const releaseParams = buildMovieReleaseParams(releaseFilter);

      const data = await tmdb.getDiscoverMovies({
        page: Number(req.query.page),
        language: (req.query.language as string) ?? req.locale,
        genre: req.params.genreId as string,
        ...releaseParams,
      });

      const media = await Media.getRelatedMedia(
        req.user,
        data.results.map((result) => ({
          tmdbId: result.id,
          mediaType: MediaType.MOVIE,
        })),
        { includeActiveRequest: true }
      );

      return res.status(200).json({
        page: data.page,
        totalPages: data.total_pages,
        totalResults: data.total_results,
        genre,
        results: data.results.map((result) =>
          mapMovieResult(
            result,
            media.find(
              (req) =>
                req.tmdbId === result.id && req.mediaType === MediaType.MOVIE
            )
          )
        ),
      });
    } catch (e) {
      logger.debug('Something went wrong retrieving movies by genre', {
        label: 'API',
        errorMessage: e.message,
        genreId: req.params.genreId,
      });
      return next({
        status: 500,
        message: 'Unable to retrieve movies by genre.',
      });
    }
  }
);

discoverRoutes.get<{ studioId: string }>(
  '/movies/studio/:studioId',
  async (req, res, next) => {
    const tmdb = createTmdbWithRegionLanguage(req.user);

    try {
      const studioIdNum = Number(req.params.studioId);
      const studio = await tmdb.getStudio(studioIdNum);
      const query = MovieApiQuerySchema.parse(req.query);
      const mediaTypeParam = (
        typeof req.query.mediaType === 'string' ? req.query.mediaType : 'all'
      ) as 'all' | 'movie' | 'tv';
      const mediaType: 'all' | 'movie' | 'tv' =
        mediaTypeParam === 'movie' || mediaTypeParam === 'tv'
          ? mediaTypeParam
          : 'all';

      const pageNum = Number(query.page) || 1;
      const releaseFilter = getReleaseFilterFromRequest(req);
      const explicitLte = query.primaryReleaseDateLte
        ? new Date(query.primaryReleaseDateLte).toISOString().split('T')[0]
        : undefined;
      const explicitGte = query.primaryReleaseDateGte
        ? new Date(query.primaryReleaseDateGte).toISOString().split('T')[0]
        : undefined;
      const releaseParams = buildMovieReleaseParams(releaseFilter, {
        primaryReleaseDateGte: explicitGte,
        primaryReleaseDateLte: explicitLte,
      });

      const fetchMovies = () =>
        tmdb.getDiscoverMovies({
          page: pageNum,
          sortBy: query.sortBy,
          language: req.locale ?? query.language,
          originalLanguage: query.language,
          genre: query.genre,
          studio: req.params.studioId as string,
          primaryReleaseDateLte:
            explicitLte ?? releaseParams.primaryReleaseDateLte,
          primaryReleaseDateGte:
            explicitGte ?? releaseParams.primaryReleaseDateGte,
          releaseDateGte: releaseParams.releaseDateGte,
          releaseDateLte: releaseParams.releaseDateLte,
          withReleaseType: releaseParams.withReleaseType,
          keywords: query.keywords,
          excludeKeywords: query.excludeKeywords,
          withRuntimeGte: query.withRuntimeGte,
          withRuntimeLte: query.withRuntimeLte,
          voteAverageGte: query.voteAverageGte,
          voteAverageLte: query.voteAverageLte,
          voteCountGte: query.voteCountGte,
          voteCountLte: query.voteCountLte,
          watchProviders: query.watchProviders,
          watchRegion: query.watchRegion,
          certification: query.certification,
          certificationGte: query.certificationGte,
          certificationLte: query.certificationLte,
          certificationCountry: query.certificationCountry,
        });

      const fetchTv = () => {
        const tvStudioCompanies =
          STUDIO_TV_COMPANIES[studioIdNum] ?? (req.params.studioId as string);
        const tvLte =
          explicitLte ??
          (!releaseFilter.showUnreleased ? getTodayYMD() : undefined);
        return tmdb.getDiscoverTv({
          page: pageNum,
          sortBy: mapMovieSortToTv(query.sortBy) as
            | (typeof TvSortOptionsIterable)[number]
            | undefined,
          language: req.locale ?? query.language,
          originalLanguage: query.language,
          genre: mapMovieGenresToTv(query.genre),
          studio: tvStudioCompanies,
          firstAirDateGte: explicitGte,
          firstAirDateLte: tvLte,
          keywords: query.keywords,
          excludeKeywords: query.excludeKeywords,
          withRuntimeGte: query.withRuntimeGte,
          withRuntimeLte: query.withRuntimeLte,
          voteAverageGte: query.voteAverageGte,
          voteAverageLte: query.voteAverageLte,
          voteCountGte: query.voteCountGte,
          voteCountLte: query.voteCountLte,
          watchProviders: query.watchProviders,
          watchRegion: query.watchRegion,
        });
      };

      if (mediaType === 'movie') {
        const data = await fetchMovies();
        const media = await Media.getRelatedMedia(
          req.user,
          data.results.map((result) => ({
            tmdbId: result.id,
            mediaType: MediaType.MOVIE,
          })),
          { includeActiveRequest: true }
        );

        return res.status(200).json({
          page: data.page,
          totalPages: data.total_pages,
          totalResults: data.total_results,
          studio: mapProductionCompany(studio),
          results: data.results.map((result) =>
            mapMovieResult(
              result,
              media.find(
                (med) =>
                  med.tmdbId === result.id && med.mediaType === MediaType.MOVIE
              )
            )
          ),
        });
      }

      if (mediaType === 'tv') {
        const data = await fetchTv();
        const media = await Media.getRelatedMedia(
          req.user,
          data.results.map((result) => ({
            tmdbId: result.id,
            mediaType: MediaType.TV,
          })),
          { includeActiveRequest: true }
        );

        return res.status(200).json({
          page: data.page,
          totalPages: data.total_pages,
          totalResults: data.total_results,
          studio: mapProductionCompany(studio),
          results: data.results.map((result) =>
            mapTvResult(
              result,
              media.find(
                (med) =>
                  med.tmdbId === result.id && med.mediaType === MediaType.TV
              )
            )
          ),
        });
      }

      // mediaType === 'all': fetch both Movies and Series in parallel & merge
      const [movieData, tvData] = await Promise.all([fetchMovies(), fetchTv()]);
      const [movieMedia, tvMedia] = await Promise.all([
        Media.getRelatedMedia(
          req.user,
          movieData.results.map((r) => ({
            tmdbId: r.id,
            mediaType: MediaType.MOVIE,
          })),
          { includeActiveRequest: true }
        ),
        Media.getRelatedMedia(
          req.user,
          tvData.results.map((r) => ({
            tmdbId: r.id,
            mediaType: MediaType.TV,
          })),
          { includeActiveRequest: true }
        ),
      ]);

      const mappedMovies = movieData.results.map((result) =>
        mapMovieResult(
          result,
          movieMedia.find(
            (med) =>
              med.tmdbId === result.id && med.mediaType === MediaType.MOVIE
          )
        )
      );
      const mappedTv = tvData.results.map((result) =>
        mapTvResult(
          result,
          tvMedia.find(
            (med) => med.tmdbId === result.id && med.mediaType === MediaType.TV
          )
        )
      );

      const combined = [...mappedMovies, ...mappedTv];
      const sortOpt = query.sortBy ?? 'popularity.desc';
      combined.sort((a, b) => {
        if (sortOpt === 'popularity.asc') return a.popularity - b.popularity;
        if (sortOpt === 'vote_average.desc')
          return b.voteAverage - a.voteAverage;
        if (sortOpt === 'vote_average.asc')
          return a.voteAverage - b.voteAverage;
        if (
          sortOpt === 'release_date.desc' ||
          sortOpt === 'primary_release_date.desc'
        ) {
          const da = a.mediaType === 'movie' ? a.releaseDate : a.firstAirDate;
          const db = b.mediaType === 'movie' ? b.releaseDate : b.firstAirDate;
          return (db || '').localeCompare(da || '');
        }
        if (
          sortOpt === 'release_date.asc' ||
          sortOpt === 'primary_release_date.asc'
        ) {
          const da = a.mediaType === 'movie' ? a.releaseDate : a.firstAirDate;
          const db = b.mediaType === 'movie' ? b.releaseDate : b.firstAirDate;
          return (da || '9999').localeCompare(db || '9999');
        }
        if (sortOpt === 'original_title.asc') {
          const ta = a.mediaType === 'movie' ? a.title : a.name;
          const tb = b.mediaType === 'movie' ? b.title : b.name;
          return (ta || '').localeCompare(tb || '');
        }
        if (sortOpt === 'original_title.desc') {
          const ta = a.mediaType === 'movie' ? a.title : a.name;
          const tb = b.mediaType === 'movie' ? b.title : b.name;
          return (tb || '').localeCompare(ta || '');
        }
        return b.popularity - a.popularity;
      });

      return res.status(200).json({
        page: pageNum,
        totalPages: Math.max(movieData.total_pages, tvData.total_pages),
        totalResults: movieData.total_results + tvData.total_results,
        studio: mapProductionCompany(studio),
        results: combined,
      });
    } catch (e) {
      logger.debug('Something went wrong retrieving media by studio', {
        label: 'API',
        errorMessage: e.message,
        studioId: req.params.studioId,
      });
      return next({
        status: 500,
        message: 'Unable to retrieve media by studio.',
      });
    }
  }
);

discoverRoutes.get('/movies/upcoming', async (req, res, next) => {
  const tmdb = createTmdbWithRegionLanguage(req.user);

  const now = new Date();
  const offset = now.getTimezoneOffset();
  const date = new Date(now.getTime() - offset * 60 * 1000)
    .toISOString()
    .split('T')[0];

  try {
    const data = await tmdb.getDiscoverMovies({
      page: Number(req.query.page),
      language: (req.query.language as string) ?? req.locale,
      primaryReleaseDateGte: date,
    });

    const media = await Media.getRelatedMedia(
      req.user,
      data.results.map((result) => ({
        tmdbId: result.id,
        mediaType: MediaType.MOVIE,
      })),
      { includeActiveRequest: true }
    );

    return res.status(200).json({
      page: data.page,
      totalPages: data.total_pages,
      totalResults: data.total_results,
      results: data.results.map((result) =>
        mapMovieResult(
          result,
          media.find(
            (med) =>
              med.tmdbId === result.id && med.mediaType === MediaType.MOVIE
          )
        )
      ),
    });
  } catch (e) {
    logger.debug('Something went wrong retrieving upcoming movies', {
      label: 'API',
      errorMessage: e.message,
    });
    return next({
      status: 500,
      message: 'Unable to retrieve upcoming movies.',
    });
  }
});

discoverRoutes.get('/tv', async (req, res, next) => {
  const tmdb = createTmdbWithRegionLanguage(req.user);

  try {
    const query = TvApiQuerySchema.parse(req.query);
    const keywords = query.keywords;
    const excludeKeywords = query.excludeKeywords;
    const data = await tmdb.getDiscoverTv({
      page: Number(query.page),
      sortBy: query.sortBy,
      language: req.locale ?? query.language,
      genre: query.genre,
      network: query.network ? Number(query.network) : undefined,
      firstAirDateLte: query.firstAirDateLte
        ? new Date(query.firstAirDateLte).toISOString().split('T')[0]
        : undefined,
      firstAirDateGte: query.firstAirDateGte
        ? new Date(query.firstAirDateGte).toISOString().split('T')[0]
        : undefined,
      originalLanguage: query.language,
      keywords,
      excludeKeywords,
      withRuntimeGte: query.withRuntimeGte,
      withRuntimeLte: query.withRuntimeLte,
      voteAverageGte: query.voteAverageGte,
      voteAverageLte: query.voteAverageLte,
      voteCountGte: query.voteCountGte,
      voteCountLte: query.voteCountLte,
      watchProviders: query.watchProviders,
      watchRegion: query.watchRegion,
      withStatus: query.status,
      certification: query.certification,
      certificationGte: query.certificationGte,
      certificationLte: query.certificationLte,
      certificationCountry: query.certificationCountry,
    });

    const media = await Media.getRelatedMedia(
      req.user,
      data.results.map((result) => ({
        tmdbId: result.id,
        mediaType: MediaType.TV,
      })),
      { includeActiveRequest: true }
    );

    let keywordData: TmdbKeyword[] = [];
    if (keywords) {
      const splitKeywords = keywords.split(',');

      const keywordResults = await Promise.all(
        splitKeywords.map(async (keywordId) => {
          return await tmdb.getKeywordDetails({ keywordId: Number(keywordId) });
        })
      );

      keywordData = keywordResults.filter(
        (keyword): keyword is TmdbKeyword => keyword !== null
      );
    }

    return res.status(200).json({
      page: data.page,
      totalPages: data.total_pages,
      totalResults: data.total_results,
      keywords: keywordData,
      results: data.results.map((result) =>
        mapTvResult(
          result,
          media.find(
            (med) => med.tmdbId === result.id && med.mediaType === MediaType.TV
          )
        )
      ),
    });
  } catch (e) {
    logger.debug('Something went wrong retrieving popular series', {
      label: 'API',
      errorMessage: e.message,
    });
    return next({
      status: 500,
      message: 'Unable to retrieve popular series.',
    });
  }
});

discoverRoutes.get<{ language: string }>(
  '/tv/language/:language',
  async (req, res, next) => {
    const tmdb = createTmdbWithRegionLanguage(req.user);

    try {
      const languages = await tmdb.getLanguages();

      const language = languages.find(
        (lang) => lang.iso_639_1 === req.params.language
      );

      if (!language) {
        return next({ status: 404, message: 'Language not found.' });
      }

      const data = await tmdb.getDiscoverTv({
        page: Number(req.query.page),
        language: (req.query.language as string) ?? req.locale,
        originalLanguage: req.params.language,
      });

      const media = await Media.getRelatedMedia(
        req.user,
        data.results.map((result) => ({
          tmdbId: result.id,
          mediaType: MediaType.TV,
        })),
        { includeActiveRequest: true }
      );

      return res.status(200).json({
        page: data.page,
        totalPages: data.total_pages,
        totalResults: data.total_results,
        language,
        results: data.results.map((result) =>
          mapTvResult(
            result,
            media.find(
              (med) =>
                med.tmdbId === result.id && med.mediaType === MediaType.TV
            )
          )
        ),
      });
    } catch (e) {
      logger.debug('Something went wrong retrieving series by language', {
        label: 'API',
        errorMessage: e.message,
        language: req.params.language,
      });
      return next({
        status: 500,
        message: 'Unable to retrieve series by language.',
      });
    }
  }
);

discoverRoutes.get<{ genreId: string }>(
  '/tv/genre/:genreId',
  async (req, res, next) => {
    const tmdb = createTmdbWithRegionLanguage(req.user);

    try {
      const genres = await tmdb.getTvGenres({
        language: (req.query.language as string) ?? req.locale,
      });

      const genre = genres.find(
        (genre) => genre.id === Number(req.params.genreId)
      );

      if (!genre) {
        return next({ status: 404, message: 'Genre not found.' });
      }

      const data = await tmdb.getDiscoverTv({
        page: Number(req.query.page),
        language: (req.query.language as string) ?? req.locale,
        genre: req.params.genreId,
      });

      const media = await Media.getRelatedMedia(
        req.user,
        data.results.map((result) => ({
          tmdbId: result.id,
          mediaType: MediaType.TV,
        })),
        { includeActiveRequest: true }
      );

      return res.status(200).json({
        page: data.page,
        totalPages: data.total_pages,
        totalResults: data.total_results,
        genre,
        results: data.results.map((result) =>
          mapTvResult(
            result,
            media.find(
              (med) =>
                med.tmdbId === result.id && med.mediaType === MediaType.TV
            )
          )
        ),
      });
    } catch (e) {
      logger.debug('Something went wrong retrieving series by genre', {
        label: 'API',
        errorMessage: e.message,
        genreId: req.params.genreId,
      });
      return next({
        status: 500,
        message: 'Unable to retrieve series by genre.',
      });
    }
  }
);

discoverRoutes.get<{ networkId: string }>(
  '/tv/network/:networkId',
  async (req, res, next) => {
    const tmdb = createTmdbWithRegionLanguage(req.user);

    try {
      const networkIdNum = Number(req.params.networkId);
      const network = await tmdb.getNetwork(networkIdNum);
      const query = TvApiQuerySchema.parse(req.query);
      const mediaTypeParam = (
        typeof req.query.mediaType === 'string' ? req.query.mediaType : 'all'
      ) as 'all' | 'movie' | 'tv';
      const mediaType: 'all' | 'movie' | 'tv' =
        mediaTypeParam === 'movie' || mediaTypeParam === 'tv'
          ? mediaTypeParam
          : 'all';

      const pageNum = Number(query.page) || 1;
      const releaseFilter = getReleaseFilterFromRequest(req);
      const rawDateGte = query.firstAirDateGte || query.primaryReleaseDateGte;
      const rawDateLte = query.firstAirDateLte || query.primaryReleaseDateLte;
      const explicitGte = rawDateGte
        ? new Date(rawDateGte).toISOString().split('T')[0]
        : undefined;
      const explicitLte = rawDateLte
        ? new Date(rawDateLte).toISOString().split('T')[0]
        : undefined;

      const tvLte =
        explicitLte ??
        (!releaseFilter.showUnreleased ? getTodayYMD() : undefined);

      const releaseParams = buildMovieReleaseParams(releaseFilter, {
        primaryReleaseDateGte: explicitGte,
        primaryReleaseDateLte: explicitLte,
      });

      const movieSource = NETWORK_MOVIE_SOURCES[networkIdNum];

      const fetchTv = () =>
        tmdb.getDiscoverTv({
          page: pageNum,
          sortBy: query.sortBy,
          language: req.locale ?? query.language,
          originalLanguage: query.language,
          genre: query.genre,
          network: networkIdNum,
          firstAirDateGte: explicitGte,
          firstAirDateLte: tvLte,
          keywords: query.keywords,
          excludeKeywords: query.excludeKeywords,
          withRuntimeGte: query.withRuntimeGte,
          withRuntimeLte: query.withRuntimeLte,
          voteAverageGte: query.voteAverageGte,
          voteAverageLte: query.voteAverageLte,
          voteCountGte: query.voteCountGte,
          voteCountLte: query.voteCountLte,
          watchProviders: query.watchProviders,
          watchRegion: query.watchRegion,
          withStatus: query.status,
        });

      const fetchMovies = (): ReturnType<TheMovieDb['getDiscoverMovies']> => {
        if (!movieSource) {
          return Promise.resolve({
            page: pageNum,
            total_pages: 0,
            total_results: 0,
            results: [],
          });
        }
        return tmdb.getDiscoverMovies({
          page: pageNum,
          sortBy: mapTvSortToMovie(query.sortBy) as
            | (typeof MovieSortOptionsIterable)[number]
            | undefined,
          language: req.locale ?? query.language,
          originalLanguage: query.language,
          genre: mapTvGenresToMovie(query.genre),
          studio: movieSource.studio ?? query.studio,
          watchProviders: movieSource.watchProviders ?? query.watchProviders,
          watchRegion: movieSource.watchProviders
            ? query.watchRegion || 'US'
            : query.watchRegion,
          primaryReleaseDateLte:
            explicitLte ?? releaseParams.primaryReleaseDateLte,
          primaryReleaseDateGte:
            explicitGte ?? releaseParams.primaryReleaseDateGte,
          releaseDateGte: releaseParams.releaseDateGte,
          releaseDateLte: releaseParams.releaseDateLte,
          withReleaseType: releaseParams.withReleaseType,
          keywords: query.keywords,
          excludeKeywords: query.excludeKeywords,
          withRuntimeGte: query.withRuntimeGte,
          withRuntimeLte: query.withRuntimeLte,
          voteAverageGte: query.voteAverageGte,
          voteAverageLte: query.voteAverageLte,
          voteCountGte: query.voteCountGte,
          voteCountLte: query.voteCountLte,
        });
      };

      if (mediaType === 'tv') {
        const data = await fetchTv();
        const media = await Media.getRelatedMedia(
          req.user,
          data.results.map((result) => ({
            tmdbId: result.id,
            mediaType: MediaType.TV,
          })),
          { includeActiveRequest: true }
        );

        return res.status(200).json({
          page: data.page,
          totalPages: data.total_pages,
          totalResults: data.total_results,
          network: mapNetwork(network),
          results: data.results.map((result) =>
            mapTvResult(
              result,
              media.find(
                (med) =>
                  med.tmdbId === result.id && med.mediaType === MediaType.TV
              )
            )
          ),
        });
      }

      if (mediaType === 'movie') {
        const data = await fetchMovies();
        const media = await Media.getRelatedMedia(
          req.user,
          data.results.map((result) => ({
            tmdbId: result.id,
            mediaType: MediaType.MOVIE,
          })),
          { includeActiveRequest: true }
        );

        return res.status(200).json({
          page: data.page,
          totalPages: data.total_pages,
          totalResults: data.total_results,
          network: mapNetwork(network),
          results: data.results.map((result) =>
            mapMovieResult(
              result,
              media.find(
                (med) =>
                  med.tmdbId === result.id && med.mediaType === MediaType.MOVIE
              )
            )
          ),
        });
      }

      // mediaType === 'all': fetch both Series and Movies in parallel & merge
      const [tvData, movieData] = await Promise.all([fetchTv(), fetchMovies()]);
      const [tvMedia, movieMedia] = await Promise.all([
        Media.getRelatedMedia(
          req.user,
          tvData.results.map((r) => ({
            tmdbId: r.id,
            mediaType: MediaType.TV,
          })),
          { includeActiveRequest: true }
        ),
        Media.getRelatedMedia(
          req.user,
          movieData.results.map((r) => ({
            tmdbId: r.id,
            mediaType: MediaType.MOVIE,
          })),
          { includeActiveRequest: true }
        ),
      ]);

      const mappedTv = tvData.results.map((result) =>
        mapTvResult(
          result,
          tvMedia.find(
            (med) => med.tmdbId === result.id && med.mediaType === MediaType.TV
          )
        )
      );
      const mappedMovies = movieData.results.map((result) =>
        mapMovieResult(
          result,
          movieMedia.find(
            (med) =>
              med.tmdbId === result.id && med.mediaType === MediaType.MOVIE
          )
        )
      );

      const combined = [...mappedTv, ...mappedMovies];
      const sortOpt = query.sortBy ?? 'popularity.desc';
      combined.sort((a, b) => {
        if (sortOpt === 'popularity.asc') return a.popularity - b.popularity;
        if (sortOpt === 'vote_average.desc')
          return b.voteAverage - a.voteAverage;
        if (sortOpt === 'vote_average.asc')
          return a.voteAverage - b.voteAverage;
        if (sortOpt === 'first_air_date.desc') {
          const da = a.mediaType === 'movie' ? a.releaseDate : a.firstAirDate;
          const db = b.mediaType === 'movie' ? b.releaseDate : b.firstAirDate;
          return (db || '').localeCompare(da || '');
        }
        if (sortOpt === 'first_air_date.asc') {
          const da = a.mediaType === 'movie' ? a.releaseDate : a.firstAirDate;
          const db = b.mediaType === 'movie' ? b.releaseDate : b.firstAirDate;
          return (da || '9999').localeCompare(db || '9999');
        }
        if (sortOpt === 'original_name.asc') {
          const ta = a.mediaType === 'movie' ? a.title : a.name;
          const tb = b.mediaType === 'movie' ? b.title : b.name;
          return (ta || '').localeCompare(tb || '');
        }
        if (sortOpt === 'original_name.desc') {
          const ta = a.mediaType === 'movie' ? a.title : a.name;
          const tb = b.mediaType === 'movie' ? b.title : b.name;
          return (tb || '').localeCompare(ta || '');
        }
        return b.popularity - a.popularity;
      });

      return res.status(200).json({
        page: pageNum,
        totalPages: Math.max(tvData.total_pages, movieData.total_pages),
        totalResults: tvData.total_results + movieData.total_results,
        network: mapNetwork(network),
        results: combined,
      });
    } catch (e) {
      logger.debug('Something went wrong retrieving media by network', {
        label: 'API',
        errorMessage: e.message,
        networkId: req.params.networkId,
      });
      return next({
        status: 500,
        message: 'Unable to retrieve media by network.',
      });
    }
  }
);

discoverRoutes.get('/tv/upcoming', async (req, res, next) => {
  const tmdb = createTmdbWithRegionLanguage(req.user);

  const now = new Date();
  const offset = now.getTimezoneOffset();
  const date = new Date(now.getTime() - offset * 60 * 1000)
    .toISOString()
    .split('T')[0];

  try {
    const data = await tmdb.getDiscoverTv({
      page: Number(req.query.page),
      language: (req.query.language as string) ?? req.locale,
      firstAirDateGte: date,
    });

    const media = await Media.getRelatedMedia(
      req.user,
      data.results.map((result) => ({
        tmdbId: result.id,
        mediaType: MediaType.TV,
      })),
      { includeActiveRequest: true }
    );

    return res.status(200).json({
      page: data.page,
      totalPages: data.total_pages,
      totalResults: data.total_results,
      results: data.results.map((result) =>
        mapTvResult(
          result,
          media.find(
            (med) => med.tmdbId === result.id && med.mediaType === MediaType.TV
          )
        )
      ),
    });
  } catch (e) {
    logger.debug('Something went wrong retrieving upcoming series', {
      label: 'API',
      errorMessage: e.message,
    });
    return next({
      status: 500,
      message: 'Unable to retrieve upcoming series.',
    });
  }
});

discoverRoutes.get('/trending', async (req, res, next) => {
  const tmdb = createTmdbWithRegionLanguage(req.user);

  try {
    const mediaType = (req.query.mediaType as 'all' | 'movie' | 'tv') ?? 'all';
    const timeWindow =
      (req.query.timeWindow as 'day' | 'week') === 'week' ? 'week' : 'day';
    const language = (req.query.language as string) ?? req.locale;
    const page = Number(req.query.page);

    const trendingFetchers = {
      movie: async () => ({
        data: await tmdb.getMovieTrending({ page, language, timeWindow }),
        mapper: mapMovieResult,
        type: MediaType.MOVIE,
      }),
      tv: async () => ({
        data: await tmdb.getTvTrending({ page, language, timeWindow }),
        mapper: mapTvResult,
        type: MediaType.TV,
      }),
      all: async () => ({
        data: await tmdb.getAllTrending({ page, language, timeWindow }),
        mapper: (result: any, media?: Media) => {
          if (isMovie(result)) {
            return mapMovieResult(result, media);
          } else if (isPerson(result)) {
            return mapPersonResult(result);
          } else if (isCollection(result)) {
            return mapCollectionResult(result);
          } else {
            return mapTvResult(result, media);
          }
        },
        type: null,
      }),
    } as const;

    const { data, mapper, type } = await trendingFetchers[mediaType]();
    const releaseFilter = getReleaseFilterFromRequest(req);
    let filteredResults = await filterTrendingItems(
      tmdb,
      data.results,
      releaseFilter
    );

    // Backfill page 1 so homepage Trending slider stays full after filtering
    if (
      (!page || page === 1) &&
      !releaseFilter.showUnreleased &&
      filteredResults.length < 18 &&
      data.total_pages > 1
    ) {
      const seen = new Set(
        filteredResults.map((r) => `${isMovie(r) ? 'm' : 'o'}:${r.id}`)
      );
      const nextFetcher = {
        movie: () =>
          tmdb.getMovieTrending({ page: 2, language, timeWindow }),
        tv: () => tmdb.getTvTrending({ page: 2, language, timeWindow }),
        all: () => tmdb.getAllTrending({ page: 2, language, timeWindow }),
      }[mediaType];
      try {
        const page2 = await nextFetcher();
        const extra = await filterTrendingItems(
          tmdb,
          page2.results,
          releaseFilter
        );
        for (const item of extra) {
          const key = `${isMovie(item) ? 'm' : 'o'}:${item.id}`;
          if (!seen.has(key)) {
            seen.add(key);
            filteredResults.push(item as (typeof filteredResults)[number]);
          }
          if (filteredResults.length >= 20) break;
        }
      } catch {
        // Ignore backfill failure
      }
    }

    const media = await Media.getRelatedMedia(
      req.user,
      filteredResults.map((result) => ({
        tmdbId: result.id,
        mediaType: isMovie(result) ? MediaType.MOVIE : MediaType.TV,
      })),
      { includeActiveRequest: true }
    );

    return res.status(200).json({
      page: data.page,
      totalPages: data.total_pages,
      totalResults: data.total_results,
      results: filteredResults.map((result) => {
        // - If "type" is set (case: "movie" or "tv"), the mediaType must also match.
        // - If "type" is not set (case: "all"), only filter by tmdbId.
        const selectedMedia = media.find(
          (med) =>
            med.tmdbId === result.id && (type ? med.mediaType === type : true)
        );

        return mapper(result, selectedMedia);
      }),
    });
  } catch (e) {
    logger.debug('Something went wrong retrieving trending items', {
      label: 'API',
      errorMessage: e.message,
    });
    return next({
      status: 500,
      message: 'Unable to retrieve trending items.',
    });
  }
});

discoverRoutes.get<{ keywordId: string }>(
  '/keyword/:keywordId/movies',
  async (req, res, next) => {
    const tmdb = createTmdbWithRegionLanguage(req.user);

    try {
      const releaseFilter = getReleaseFilterFromRequest(req);
      const releaseParams = buildMovieReleaseParams(releaseFilter);
      const data = await tmdb.getDiscoverMovies({
        keywords: req.params.keywordId,
        page: Number(req.query.page) || 1,
        language: (req.query.language as string) ?? req.locale,
        ...releaseParams,
      });

      const media = await Media.getRelatedMedia(
        req.user,
        data.results.map((result) => ({
          tmdbId: result.id,
          mediaType: MediaType.MOVIE,
        })),
        { includeActiveRequest: true }
      );

      return res.status(200).json({
        page: data.page,
        totalPages: data.total_pages,
        totalResults: data.total_results,
        results: data.results.map((result) =>
          mapMovieResult(
            result,
            media.find(
              (med) =>
                med.tmdbId === result.id && med.mediaType === MediaType.MOVIE
            )
          )
        ),
      });
    } catch (e) {
      logger.debug('Something went wrong retrieving movies by keyword', {
        label: 'API',
        errorMessage: e.message,
        keywordId: req.params.keywordId,
      });
      return next({
        status: 500,
        message: 'Unable to retrieve movies by keyword.',
      });
    }
  }
);

discoverRoutes.get('/collections', async (req, res, next) => {
  const tmdb = createTmdbWithRegionLanguage(req.user);

  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const language = (req.query.language as string) ?? req.locale;
    const query =
      typeof req.query.query === 'string' ? req.query.query.trim() : '';

    if (query) {
      const data = await tmdb.searchCollections({
        query,
        page,
        language,
      });

      return res.status(200).json({
        page: data.page,
        totalPages: data.total_pages,
        totalResults: data.total_results,
        results: data.results.map((col) => mapCollectionResult(col)),
      });
    }

    const genre =
      typeof req.query.genre === 'string' ? req.query.genre : undefined;
    const studio =
      typeof req.query.studio === 'string' ? req.query.studio : undefined;
    const sortBy =
      typeof req.query.sortBy === 'string' ? req.query.sortBy : undefined;

    const data = await discoverCollectionsPage(tmdb, {
      page,
      genre,
      studio,
      sortBy,
      language,
    });

    return res.status(200).json(data);
  } catch (e) {
    logger.debug('Something went wrong retrieving collections', {
      label: 'API',
      errorMessage: e.message,
    });
    return next({
      status: 500,
      message: 'Unable to retrieve collections.',
    });
  }
});

discoverRoutes.get<{ language: string }, GenreSliderItem[]>(
  '/genreslider/movie',
  async (req, res, next) => {
    const tmdb = new TheMovieDb();

    try {
      const mappedGenres: GenreSliderItem[] = [];

      const genres = await tmdb.getMovieGenres({
        language: (req.query.language as string) ?? req.locale,
      });

      await Promise.all(
        genres.map(async (genre) => {
          const genreData = await tmdb.getDiscoverMovies({
            genre: genre.id.toString(),
          });

          mappedGenres.push({
            id: genre.id,
            name: genre.name,
            backdrops: genreData.results
              .filter((title) => !!title.backdrop_path)
              .map((title) => title.backdrop_path) as string[],
          });
        })
      );

      const sortedData = sortBy(mappedGenres, 'name');

      return res.status(200).json(sortedData);
    } catch (e) {
      logger.debug('Something went wrong retrieving the movie genre slider', {
        label: 'API',
        errorMessage: e.message,
      });
      return next({
        status: 500,
        message: 'Unable to retrieve movie genre slider.',
      });
    }
  }
);

discoverRoutes.get<{ language: string }, GenreSliderItem[]>(
  '/genreslider/tv',
  async (req, res, next) => {
    const tmdb = new TheMovieDb();

    try {
      const mappedGenres: GenreSliderItem[] = [];

      const genres = await tmdb.getTvGenres({
        language: (req.query.language as string) ?? req.locale,
      });

      await Promise.all(
        genres.map(async (genre) => {
          const genreData = await tmdb.getDiscoverTv({
            genre: genre.id.toString(),
          });

          mappedGenres.push({
            id: genre.id,
            name: genre.name,
            backdrops: genreData.results
              .filter((title) => !!title.backdrop_path)
              .map((title) => title.backdrop_path) as string[],
          });
        })
      );

      const sortedData = sortBy(mappedGenres, 'name');

      return res.status(200).json(sortedData);
    } catch (e) {
      logger.debug('Something went wrong retrieving the series genre slider', {
        label: 'API',
        errorMessage: e.message,
      });
      return next({
        status: 500,
        message: 'Unable to retrieve series genre slider.',
      });
    }
  }
);

discoverRoutes.get<Record<string, unknown>, WatchlistResponse>(
  '/watchlist',
  async (req, res) => {
    const userRepository = getRepository(User);
    const itemsPerPage = 20;
    const page = req.query.page ? Number(req.query.page) : 1;
    const offset = (page - 1) * itemsPerPage;

    const activeUser = await userRepository.findOne({
      where: { id: req.user?.id },
      select: ['id', 'plexToken'],
    });

    if (activeUser && !activeUser?.plexToken) {
      // Non-Plex users can only see their own watchlist
      const [result, total] = await getRepository(Watchlist).findAndCount({
        where: { requestedBy: { id: activeUser?.id } },
        relations: {
          /*requestedBy: true,media:true*/
        },
        // loadRelationIds: true,
        take: itemsPerPage,
        skip: offset,
      });
      if (total) {
        return res.json({
          page: page,
          totalPages: Math.ceil(total / itemsPerPage),
          totalResults: total,
          results: result,
        });
      }
    }
    if (!activeUser?.plexToken) {
      // We will just return an empty array if the user has no Plex token
      return res.json({
        page: 1,
        totalPages: 1,
        totalResults: 0,
        results: [],
      });
    }

    // List watchlist from Plex
    const plexTV = new PlexTvAPI(activeUser.plexToken);

    const watchlist = await plexTV.getWatchlist({ offset });

    return res.json({
      page,
      totalPages: Math.ceil(watchlist.totalSize / itemsPerPage),
      totalResults: watchlist.totalSize,
      results: watchlist.items.map((item) => ({
        id: item.tmdbId,
        ratingKey: item.ratingKey,
        title: item.title,
        mediaType: item.type === 'show' ? 'tv' : 'movie',
        tmdbId: item.tmdbId,
      })),
    });
  }
);

export default discoverRoutes;
