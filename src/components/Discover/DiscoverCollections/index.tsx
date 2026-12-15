import Header from '@app/components/Common/Header';
import ListView from '@app/components/Common/ListView';
import PageTitle from '@app/components/Common/PageTitle';
import type { BaseSearchResult } from '@app/hooks/useDiscover';
import ErrorPage from '@app/pages/_error';
import {
  BarsArrowDownIcon,
  MagnifyingGlassIcon,
  XCircleIcon,
} from '@heroicons/react/24/solid';
import type { CollectionResult } from '@server/models/Search';
import { useRouter } from 'next/router';
import { useEffect, useState } from 'react';
import useSWRInfinite from 'swr/infinite';

const GENRE_CHIPS: { id: string; label: string }[] = [
  { id: '', label: 'All Genres' },
  { id: '16', label: 'Animation' },
  { id: '28', label: 'Action' },
  { id: '12', label: 'Adventure' },
  { id: '35', label: 'Comedy' },
  { id: '10751', label: 'Family' },
  { id: '14', label: 'Fantasy' },
  { id: '27', label: 'Horror' },
  { id: '878', label: 'Sci-Fi' },
  { id: '53', label: 'Thriller' },
  { id: '80', label: 'Crime' },
  { id: '18', label: 'Drama' },
  { id: '9648', label: 'Mystery' },
  { id: '10749', label: 'Romance' },
];

const STUDIO_CHIPS: { id: string; label: string }[] = [
  { id: '', label: 'All Studios' },
  { id: '2', label: 'Disney' },
  { id: '3', label: 'Pixar' },
  { id: '521', label: 'DreamWorks' },
  { id: '420', label: 'Marvel' },
  { id: '9993', label: 'DC' },
  { id: '174', label: 'Warner Bros' },
  { id: '34', label: 'Sony' },
  { id: '33', label: 'Universal' },
  { id: '4', label: 'Paramount' },
  { id: '127928', label: '20th Century' },
  { id: '41077', label: 'A24' },
  { id: '10342', label: 'Studio Ghibli' },
];

const SORT_OPTIONS: { value: string; label: string }[] = [
  { value: 'popularity.desc', label: 'Most Popular' },
  { value: 'revenue.desc', label: 'Top Grossing' },
  { value: 'vote_average.desc', label: 'Highest Rated' },
  { value: 'primary_release_date.desc', label: 'Newest Releases' },
];

const DiscoverCollections = () => {
  const router = useRouter();
  const qQuery =
    typeof router.query.query === 'string' ? router.query.query : '';
  const genre =
    typeof router.query.genre === 'string' ? router.query.genre : '';
  const studio =
    typeof router.query.studio === 'string' ? router.query.studio : '';
  const sortBy =
    typeof router.query.sortBy === 'string'
      ? router.query.sortBy
      : 'popularity.desc';

  const [searchInput, setSearchInput] = useState(qQuery);
  const [debouncedQuery, setDebouncedQuery] = useState(qQuery);

  useEffect(() => {
    setSearchInput(qQuery);
    setDebouncedQuery(qQuery);
  }, [qQuery]);

  const updateParams = (updates: Record<string, string | undefined>) => {
    const next: Record<string, string> = {};
    const merged: Record<string, string | undefined> = {
      query: debouncedQuery || undefined,
      genre: genre || undefined,
      studio: studio || undefined,
      sortBy: sortBy !== 'popularity.desc' ? sortBy : undefined,
      ...updates,
    };
    Object.entries(merged).forEach(([k, v]) => {
      if (v) next[k] = v;
    });
    router.replace({ pathname: router.pathname, query: next }, undefined, {
      shallow: true,
    });
  };

  useEffect(() => {
    const timer = setTimeout(() => {
      const trimmed = searchInput.trim();
      setDebouncedQuery(trimmed);
      if (trimmed !== qQuery) {
        updateParams({ query: trimmed || undefined });
      }
    }, 350);

    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchInput]);

  const { data, error, size, setSize, isValidating } = useSWRInfinite<
    BaseSearchResult<CollectionResult>
  >(
    (pageIndex, previousPageData) => {
      if (
        previousPageData &&
        (pageIndex + 1 > previousPageData.totalPages ||
          previousPageData.results.length === 0)
      ) {
        return null;
      }

      const params = new URLSearchParams();
      params.set('page', String(pageIndex + 1));
      if (debouncedQuery) {
        params.set('query', debouncedQuery);
      } else {
        if (genre) params.set('genre', genre);
        if (studio) params.set('studio', studio);
        if (sortBy) params.set('sortBy', sortBy);
      }
      return `/api/v1/discover/collections?${params.toString()}`;
    },
    {
      initialSize: 3,
      revalidateFirstPage: false,
      revalidateOnFocus: false,
      dedupingInterval: 30000,
    }
  );

  const seenIds = new Set<number>();
  const titles: CollectionResult[] = [];
  for (const page of data ?? []) {
    for (const item of page.results ?? []) {
      if (!seenIds.has(item.id)) {
        seenIds.add(item.id);
        titles.push(item);
      }
    }
  }

  const isLoadingInitialData = !data && !error;
  const isLoadingMore =
    isLoadingInitialData ||
    (size > 0 &&
      !!data &&
      typeof data[size - 1] === 'undefined' &&
      isValidating);
  const isEmpty = !isLoadingInitialData && titles.length === 0;
  const lastPage = data?.[data.length - 1];
  const isReachingEnd =
    isEmpty ||
    (!!lastPage &&
      (lastPage.page >= lastPage.totalPages || lastPage.results.length === 0));

  const fetchMore = () => {
    if (!isLoadingMore && !isReachingEnd) {
      setSize((s) => s + 1);
    }
  };

  // Auto-fill tall/ultrawide screens if content hasn't overflowed the viewport yet
  useEffect(() => {
    if (
      typeof window === 'undefined' ||
      isLoadingInitialData ||
      isLoadingMore ||
      isReachingEnd ||
      size >= 8
    ) {
      return;
    }
    const timer = setTimeout(() => {
      if (document.documentElement.scrollHeight <= window.innerHeight + 150) {
        setSize((s) => s + 1);
      }
    }, 200);
    return () => clearTimeout(timer);
  }, [
    titles.length,
    isLoadingInitialData,
    isLoadingMore,
    isReachingEnd,
    size,
    setSize,
  ]);

  if (error && titles.length === 0) {
    return <ErrorPage statusCode={500} />;
  }

  return (
    <>
      <PageTitle title="Collections" />
      <div className="mb-4 flex flex-col justify-between gap-3 lg:flex-row lg:items-end">
        <Header>
          {debouncedQuery
            ? `Collections: "${debouncedQuery}"`
            : 'Collections'}
        </Header>

        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="relative w-full sm:w-80">
            <div className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3 text-gray-400">
              <MagnifyingGlassIcon className="h-5 w-5" />
            </div>
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search collections (e.g. Scooby-Doo)..."
              className="block w-full rounded-md border border-gray-600 bg-gray-800/90 py-2 pl-10 pr-9 text-sm text-white placeholder-gray-400 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
            />
            {searchInput && (
              <button
                type="button"
                onClick={() => setSearchInput('')}
                aria-label="Clear search"
                className="absolute inset-y-0 right-0 flex items-center pr-2.5 text-gray-400 hover:text-white focus:outline-none"
              >
                <XCircleIcon className="h-5 w-5" />
              </button>
            )}
          </div>

          {!debouncedQuery && (
            <div className="flex flex-grow sm:flex-grow-0">
              <span className="inline-flex cursor-default items-center rounded-l-md border border-r-0 border-gray-500 bg-gray-800 px-3 text-gray-100 sm:text-sm">
                <BarsArrowDownIcon className="h-5 w-5" />
              </span>
              <select
                id="collectionsSortBy"
                name="collectionsSortBy"
                className="rounded-r-only"
                value={sortBy}
                onChange={(e) => updateParams({ sortBy: e.target.value })}
              >
                {SORT_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
      </div>

      {!debouncedQuery && (
        <div className="mb-5 space-y-2">
          <div className="flex flex-wrap gap-1.5">
            {GENRE_CHIPS.map((g) => {
              const active = genre === g.id;
              return (
                <button
                  key={g.id || 'all-genres'}
                  type="button"
                  onClick={() =>
                    updateParams({ genre: g.id || undefined })
                  }
                  className={`rounded-full px-3 py-1 text-xs font-medium transition focus:outline-none ${
                    active
                      ? 'bg-indigo-600 text-white shadow'
                      : 'border border-gray-700 bg-gray-800/80 text-gray-300 hover:border-gray-500 hover:text-white'
                  }`}
                >
                  {g.label}
                </button>
              );
            })}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {STUDIO_CHIPS.map((s) => {
              const active = studio === s.id;
              return (
                <button
                  key={s.id || 'all-studios'}
                  type="button"
                  onClick={() =>
                    updateParams({ studio: s.id || undefined })
                  }
                  className={`rounded-full px-3 py-1 text-xs font-medium transition focus:outline-none ${
                    active
                      ? 'bg-purple-600 text-white shadow'
                      : 'border border-gray-700 bg-gray-800/60 text-gray-300 hover:border-gray-500 hover:text-white'
                  }`}
                >
                  {s.label}
                </button>
              );
            })}
          </div>
        </div>
      )}

      <ListView
        items={titles}
        isEmpty={isEmpty}
        isLoading={isLoadingInitialData || isLoadingMore}
        isReachingEnd={isReachingEnd}
        onScrollBottom={fetchMore}
      />
    </>
  );
};

export default DiscoverCollections;
