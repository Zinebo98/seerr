import Button from '@app/components/Common/Button';
import Header from '@app/components/Common/Header';
import ListView from '@app/components/Common/ListView';
import PageTitle from '@app/components/Common/PageTitle';
import type { FilterOptions } from '@app/components/Discover/constants';
import {
  countActiveFilters,
  prepareFilterValues,
} from '@app/components/Discover/constants';
import FilterSlideover from '@app/components/Discover/FilterSlideover';
import useDiscover from '@app/hooks/useDiscover';
import { useUpdateQueryParams } from '@app/hooks/useUpdateQueryParams';
import ErrorPage from '@app/pages/_error';
import defineMessages from '@app/utils/defineMessages';
import { BarsArrowDownIcon, FunnelIcon } from '@heroicons/react/24/solid';
import type {
  MovieResult,
  PersonResult,
  TvResult,
} from '@server/models/Search';
import { useRouter } from 'next/router';
import { useState } from 'react';
import { useIntl } from 'react-intl';

const messages = defineMessages('components.Search', {
  search: 'Search',
  searchresults: 'Search Results',
  activefilters:
    '{count, plural, one {# Active Filter} other {# Active Filters}}',
  sortRelevance: 'Relevance',
  sortPopularityDesc: 'Popularity Descending',
  sortPopularityAsc: 'Popularity Ascending',
  sortReleaseDateDesc: 'Release Date Descending',
  sortReleaseDateAsc: 'Release Date Ascending',
  sortTmdbRatingDesc: 'TMDB Rating Descending',
  sortTmdbRatingAsc: 'TMDB Rating Ascending',
  sortTitleAsc: 'Title (A-Z) Ascending',
  sortTitleDesc: 'Title (Z-A) Descending',
});

type SearchMediaType = 'all' | 'movie' | 'tv';

const Search = () => {
  const intl = useIntl();
  const router = useRouter();
  const updateQueryParams = useUpdateQueryParams({});
  const [showFilters, setShowFilters] = useState(false);

  const preparedFilters = prepareFilterValues(router.query);
  const rawMediaType =
    typeof router.query.mediaType === 'string' ? router.query.mediaType : 'all';
  const mediaType: SearchMediaType =
    rawMediaType === 'movie' || rawMediaType === 'tv' ? rawMediaType : 'all';

  const {
    isLoadingInitialData,
    isEmpty,
    isLoadingMore,
    isReachingEnd,
    titles,
    fetchMore,
    error,
  } = useDiscover<
    MovieResult | TvResult | PersonResult,
    Record<string, never>,
    FilterOptions & { query?: string | string[]; mediaType: SearchMediaType }
  >(
    `/api/v1/search`,
    {
      ...preparedFilters,
      query: router.query.query,
      mediaType,
    },
    { hideAvailable: false, hideBlocklisted: false, hideRequested: false }
  );

  if (error) {
    return <ErrorPage statusCode={500} />;
  }

  return (
    <>
      <PageTitle title={intl.formatMessage(messages.search)} />
      <div className="mb-5 mt-1">
        <Header>{intl.formatMessage(messages.searchresults)}</Header>

        <div className="mt-4 flex flex-col justify-between gap-3 lg:flex-row lg:items-center">
          <div className="inline-flex rounded-md border border-gray-600 bg-gray-800 p-0.5">
            {(
              [
                ['all', 'All'],
                ['movie', 'Movies'],
                ['tv', 'Series'],
              ] as [SearchMediaType, string][]
            ).map(([val, label]) => (
              <button
                key={val}
                type="button"
                onClick={() => updateQueryParams('mediaType', val)}
                className={`rounded px-4 py-1.5 text-sm font-medium transition focus:outline-none ${
                  mediaType === val
                    ? 'bg-indigo-600 text-white shadow'
                    : 'text-gray-300 hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex flex-grow flex-col sm:flex-row lg:flex-grow-0">
            <div className="mb-2 flex flex-grow sm:mb-0 sm:mr-2 lg:flex-grow-0">
              <span className="inline-flex cursor-default items-center rounded-l-md border border-r-0 border-gray-500 bg-gray-800 px-3 text-gray-100 sm:text-sm">
                <BarsArrowDownIcon className="h-6 w-6" />
              </span>
              <select
                id="sortBy"
                name="sortBy"
                className="rounded-r-only"
                value={preparedFilters.sortBy || ''}
                onChange={(e) => updateQueryParams('sortBy', e.target.value)}
              >
                <option value="">
                  {intl.formatMessage(messages.sortRelevance)}
                </option>
                <option value="popularity.desc">
                  {intl.formatMessage(messages.sortPopularityDesc)}
                </option>
                <option value="popularity.asc">
                  {intl.formatMessage(messages.sortPopularityAsc)}
                </option>
                <option value="release_date.desc">
                  {intl.formatMessage(messages.sortReleaseDateDesc)}
                </option>
                <option value="release_date.asc">
                  {intl.formatMessage(messages.sortReleaseDateAsc)}
                </option>
                <option value="vote_average.desc">
                  {intl.formatMessage(messages.sortTmdbRatingDesc)}
                </option>
                <option value="vote_average.asc">
                  {intl.formatMessage(messages.sortTmdbRatingAsc)}
                </option>
                <option value="original_title.asc">
                  {intl.formatMessage(messages.sortTitleAsc)}
                </option>
                <option value="original_title.desc">
                  {intl.formatMessage(messages.sortTitleDesc)}
                </option>
              </select>
            </div>
            <FilterSlideover
              type={mediaType === 'tv' ? 'tv' : 'movie'}
              currentFilters={preparedFilters}
              onClose={() => setShowFilters(false)}
              show={showFilters}
              hideStudio
            />
            <div className="mb-2 flex flex-grow sm:mb-0 lg:flex-grow-0">
              <Button onClick={() => setShowFilters(true)} className="w-full">
                <FunnelIcon />
                <span>
                  {intl.formatMessage(messages.activefilters, {
                    count: countActiveFilters(preparedFilters),
                  })}
                </span>
              </Button>
            </div>
          </div>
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

export default Search;
