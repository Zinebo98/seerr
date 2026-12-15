import type TheMovieDb from '@server/api/themoviedb';
import type {
  TmdbCollectionResult,
  TmdbMovieResult,
  TmdbPersonResult,
  TmdbTvResult,
} from '@server/api/themoviedb/interfaces';
import { isMovie } from '@server/utils/typeHelpers';
import type { Request, Response } from 'express';

export interface ReleaseFilterState {
  showUnreleased: boolean;
  digitalOnly: boolean;
}

const RELEASE_CACHE_TTL_MS = 12 * 60 * 60 * 1000;
const RELEASE_CACHE_MAX = 5000;
const digitalDateCache = new Map<
  number,
  { digitalDate: string | null; ts: number }
>();

export function getTodayYMD(): string {
  const tz = process.env.TZ || 'UTC';
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(
      new Date()
    );
  } catch {
    return new Date().toISOString().split('T')[0];
  }
}

export function getDaysAgoYMD(days: number): string {
  const tz = process.env.TZ || 'UTC';
  const d = new Date(Date.now() - days * 86400 * 1000);
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(d);
  } catch {
    return d.toISOString().split('T')[0];
  }
}

export function getReleaseFilterFromRequest(req: Request): ReleaseFilterState {
  // Explicit query param `rf=showUnreleased-digitalOnly` (e.g. "0-0", "0-1", "1-0")
  // keeps SWR cache keys distinct per filter state.
  const rf = typeof req.query.rf === 'string' ? req.query.rf : undefined;
  if (rf) {
    const [showRaw, digitalRaw] = rf.split('-');
    const showUnreleased = showRaw === '1';
    const digitalOnly = !showUnreleased && digitalRaw === '1';
    return { showUnreleased, digitalOnly };
  }

  const cookieHeader = req.headers.cookie || '';
  const readCookie = (name: string): string | undefined => {
    const match = cookieHeader.match(new RegExp(`(?:^|;\\s*)${name}=([^;]*)`));
    return match ? decodeURIComponent(match[1]) : undefined;
  };

  const showUnreleased = readCookie('seerr_show_unreleased') === '1';
  const digitalOnly = !showUnreleased && readCookie('seerr_digital_only') === '1';
  return { showUnreleased, digitalOnly };
}

export function setNoCacheDiscoverHeaders(res: Response): void {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.setHeader('Vary', 'Cookie');
}

export function buildMovieReleaseParams(
  filter: ReleaseFilterState,
  existing: {
    primaryReleaseDateGte?: string;
    primaryReleaseDateLte?: string;
  } = {}
): {
  primaryReleaseDateGte?: string;
  primaryReleaseDateLte?: string;
  releaseDateGte?: string;
  releaseDateLte?: string;
  withReleaseType?: string;
} {
  if (filter.showUnreleased) {
    return {};
  }

  // Respect explicit user date filters in the Filter drawer
  if (existing.primaryReleaseDateGte || existing.primaryReleaseDateLte) {
    return filter.digitalOnly ? { withReleaseType: '4|5' } : {};
  }

  const today = getTodayYMD();

  if (filter.digitalOnly) {
    return {
      releaseDateGte: '1900-01-01',
      releaseDateLte: today,
      withReleaseType: '4|5',
    };
  }

  return {
    primaryReleaseDateGte: '1900-01-01',
    primaryReleaseDateLte: today,
  };
}

async function getEarliestDigitalOrPhysicalDate(
  tmdb: TheMovieDb,
  movieId: number
): Promise<string | null> {
  const now = Date.now();
  const cached = digitalDateCache.get(movieId);
  if (cached && now - cached.ts < RELEASE_CACHE_TTL_MS) {
    return cached.digitalDate;
  }

  try {
    const releases = await tmdb.getMovieReleaseDates(movieId);
    let earliest: string | null = null;
    for (const country of releases.results || []) {
      for (const rd of country.release_dates || []) {
        // TMDB release types: 4 = Digital, 5 = Physical (Blu-ray/DVD)
        if (
          (rd.type === 4 || rd.type === 5) &&
          typeof rd.release_date === 'string' &&
          rd.release_date.length >= 10
        ) {
          const ymd = rd.release_date.slice(0, 10);
          if (!earliest || ymd < earliest) {
            earliest = ymd;
          }
        }
      }
    }

    if (digitalDateCache.size >= RELEASE_CACHE_MAX) {
      const oldestKey = digitalDateCache.keys().next().value;
      if (oldestKey !== undefined) {
        digitalDateCache.delete(oldestKey);
      }
    }
    digitalDateCache.set(movieId, { digitalDate: earliest, ts: now });
    return earliest;
  } catch {
    // Fail open on transient TMDB error
    return '1900-01-01';
  }
}

export async function filterTrendingItems<
  T extends
    | TmdbMovieResult
    | TmdbTvResult
    | TmdbPersonResult
    | TmdbCollectionResult,
>(tmdb: TheMovieDb, items: T[], filter: ReleaseFilterState): Promise<T[]> {
  if (filter.showUnreleased || !items.length) {
    return items;
  }

  const today = getTodayYMD();
  const cutoff180 = getDaysAgoYMD(180);

  const stage1 = items.filter((item) => {
    if (!isMovie(item)) {
      return true;
    }
    const rd =
      typeof item.release_date === 'string'
        ? item.release_date.slice(0, 10)
        : '';
    if (!rd || rd.length < 10) {
      return false;
    }
    return rd <= today;
  });

  if (!filter.digitalOnly) {
    return stage1;
  }

  const checks = await Promise.all(
    stage1.map(async (item) => {
      if (!isMovie(item)) {
        return true;
      }
      const rd = item.release_date.slice(0, 10);
      if (rd <= cutoff180) {
        return true;
      }
      const digitalDate = await getEarliestDigitalOrPhysicalDate(tmdb, item.id);
      return Boolean(digitalDate && digitalDate <= today);
    })
  );

  return stage1.filter((_, idx) => checks[idx]);
}

// Map major film studios to include their TV / animation divisions on TMDB /discover/tv
export const STUDIO_TV_COMPANIES: Record<number, string> = {
  2: '2|3475|6125|670', // Walt Disney Pictures + Disney TV Animation + Walt Disney Animation
  3: '3|2', // Pixar
  4: '4|9223', // Paramount Pictures + Paramount Television
  33: '33|26722', // Universal Pictures + Universal Television
  34: '34|11073', // Sony Pictures + Sony Pictures Television
  174: '174|1957|2785', // Warner Bros. + WB Television + WB Animation
  420: '420|7505|13252', // Marvel Studios + Marvel Entertainment + Marvel Animation
  521: '521|42141', // DreamWorks Animation + DreamWorks Animation Television
  127928: '127928|25|1556', // 20th Century Studios + 20th Century Fox + 20th Television
  9993: '9993|429', // DC Entertainment + DC Comics
  1: '1|108270', // Lucasfilm + Lucasfilm Animation
};

// Map TMDB Movie genre IDs to equivalent TV genre IDs when browsing Studio Series / All
const MOVIE_TO_TV_GENRE: Record<string, string> = {
  '28': '10759', // Action -> Action & Adventure
  '12': '10759', // Adventure -> Action & Adventure
  '14': '10765', // Fantasy -> Sci-Fi & Fantasy
  '878': '10765', // Sci-Fi -> Sci-Fi & Fantasy
  '10752': '10768', // War -> War & Politics
};

export function mapMovieGenresToTv(genreCsv?: string): string | undefined {
  if (!genreCsv) return undefined;
  const mapped = Array.from(
    new Set(
      genreCsv
        .split(',')
        .map((g) => g.trim())
        .filter(Boolean)
        .map((g) => MOVIE_TO_TV_GENRE[g] ?? g)
    )
  );
  return mapped.length ? mapped.join(',') : undefined;
}

export function mapMovieSortToTv(sortBy?: string): string | undefined {
  if (!sortBy) return undefined;
  switch (sortBy) {
    case 'release_date.desc':
    case 'primary_release_date.desc':
      return 'first_air_date.desc';
    case 'release_date.asc':
    case 'primary_release_date.asc':
      return 'first_air_date.asc';
    case 'original_title.desc':
      return 'original_name.desc';
    case 'original_title.asc':
      return 'original_name.asc';
    case 'revenue.desc':
      return 'popularity.desc';
    case 'revenue.asc':
      return 'popularity.asc';
    default:
      return sortBy;
  }
}

// Popular & animated collections shown when browsing /discover/collections with an empty search box
export const CURATED_COLLECTION_IDS: number[] = [
  10, // Star Wars Collection
  1241, // Harry Potter Collection
  119, // The Lord of the Rings Collection
  86311, // The Avengers Collection
  10194, // Toy Story Collection
  2150, // Shrek Collection
  86066, // Despicable Me Collection
  8354, // Ice Age Collection
  89137, // How to Train Your Dragon Collection
  77816, // Kung Fu Panda Collection
  87118, // Cars Collection
  386382, // Frozen Collection
  468222, // The Incredibles Collection
  137697, // Finding Nemo Collection
  14740, // Madagascar Collection
  720879, // Sonic the Hedgehog Collection
  86860, // Scooby-Doo Collection
  633815, // Scooby-Doo! (TV Movie) Collection
  531241, // Spider-Man (MCU) Collection
  573436, // Spider-Man: Spider-Verse Collection
  263, // The Dark Knight Collection
  328, // Jurassic Park Collection
  9485, // The Fast and the Furious Collection
  87359, // Mission: Impossible Collection
  645, // James Bond Collection
  404609, // John Wick Collection
  2344, // The Matrix Collection
  84, // Indiana Jones Collection
  295, // Pirates of the Caribbean Collection
  87096, // Avatar Collection
  726871, // Dune Collection
  448150, // Deadpool Collection
  748, // X-Men Collection
  173710, // Planet of the Apes (Reboot) Collection
  8091, // Alien Collection
  528, // The Terminator Collection
  264, // Back to the Future Collection
  1575, // Rocky Collection
  230, // The Godfather Collection
  121938, // The Hobbit Collection
  313086, // The Conjuring Collection
  2602, // Scream Collection
  656, // Saw Collection
  399, // Predator Collection
  131635, // The Hunger Games Collection
  529892, // Paddington Collection
  91361, // Halloween Collection
  8650, // Transformers Collection
];
