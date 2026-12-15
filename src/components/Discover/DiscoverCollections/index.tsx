import Header from '@app/components/Common/Header';
import ListView from '@app/components/Common/ListView';
import PageTitle from '@app/components/Common/PageTitle';
import useDiscover from '@app/hooks/useDiscover';
import ErrorPage from '@app/pages/_error';
import { MagnifyingGlassIcon, XCircleIcon } from '@heroicons/react/24/solid';
import type { CollectionResult } from '@server/models/Search';
import { useRouter } from 'next/router';
import { useEffect, useState } from 'react';

const DiscoverCollections = () => {
  const router = useRouter();
  const initialQuery =
    typeof router.query.query === 'string' ? router.query.query : '';
  const [searchInput, setSearchInput] = useState(initialQuery);
  const [debouncedQuery, setDebouncedQuery] = useState(initialQuery);

  useEffect(() => {
    const q = typeof router.query.query === 'string' ? router.query.query : '';
    setSearchInput(q);
    setDebouncedQuery(q);
  }, [router.query.query]);

  useEffect(() => {
    const timer = setTimeout(() => {
      const trimmed = searchInput.trim();
      setDebouncedQuery(trimmed);
      const current =
        typeof router.query.query === 'string' ? router.query.query : '';
      if (trimmed !== current) {
        router.replace(
          {
            pathname: router.pathname,
            query: trimmed ? { query: trimmed } : {},
          },
          undefined,
          { shallow: true }
        );
      }
    }, 350);

    return () => clearTimeout(timer);
  }, [searchInput, router]);

  const {
    isLoadingInitialData,
    isEmpty,
    isLoadingMore,
    isReachingEnd,
    titles,
    fetchMore,
    error,
  } = useDiscover<CollectionResult, unknown, { query?: string }>(
    '/api/v1/discover/collections',
    debouncedQuery ? { query: debouncedQuery } : {}
  );

  if (error) {
    return <ErrorPage statusCode={500} />;
  }

  return (
    <>
      <PageTitle title="Collections" />
      <div className="mb-5 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <Header>
          {debouncedQuery
            ? `Collections: "${debouncedQuery}"`
            : 'Collections'}
        </Header>
        <div className="relative w-full sm:w-96">
          <div className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3 text-gray-400">
            <MagnifyingGlassIcon className="h-5 w-5" />
          </div>
          <input
            type="text"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search collections (e.g. Scooby-Doo, Toy Story)..."
            className="block w-full rounded-full border border-gray-600 bg-gray-800/90 py-2 pl-10 pr-10 text-sm text-white placeholder-gray-400 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
          />
          {searchInput && (
            <button
              type="button"
              onClick={() => setSearchInput('')}
              aria-label="Clear search"
              className="absolute inset-y-0 right-0 flex items-center pr-3 text-gray-400 hover:text-white focus:outline-none"
            >
              <XCircleIcon className="h-5 w-5" />
            </button>
          )}
        </div>
      </div>
      <ListView
        items={titles}
        isEmpty={isEmpty}
        isLoading={
          isLoadingInitialData || (isLoadingMore && (titles?.length ?? 0) > 0)
        }
        isReachingEnd={isReachingEnd}
        onScrollBottom={fetchMore}
      />
    </>
  );
};

export default DiscoverCollections;
