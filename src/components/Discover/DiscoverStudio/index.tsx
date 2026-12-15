import Button from '@app/components/Common/Button';
import CachedImage from '@app/components/Common/CachedImage';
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
import globalMessages from '@app/i18n/globalMessages';
import ErrorPage from '@app/pages/_error';
import defineMessages from '@app/utils/defineMessages';
import { BarsArrowDownIcon, FunnelIcon } from '@heroicons/react/24/solid';
import type { MovieSortOptions as TMDBSortOptions } from '@server/api/themoviedb';
import type { ProductionCompany } from '@server/models/common';
import type { MovieResult, TvResult } from '@server/models/Search';
import { useRouter } from 'next/router';
import { useState } from 'react';
import { useIntl } from 'react-intl';

const messages = defineMessages('components.Discover.DiscoverStudio', {
  studioMovies: '{studio}',
  activefilters:
    '{count, plural, one {# Active Filter} other {# Active Filters}}',
  sortPopularityAsc: 'Popularity Ascending',
  sortPopularityDesc: 'Popularity Descending',
  sortReleaseDateAsc: 'Release Date Ascending',
  sortReleaseDateDesc: 'Release Date Descending',
  sortTmdbRatingAsc: 'TMDB Rating Ascending',
  sortTmdbRatingDesc: 'TMDB Rating Descending',
  sortTitleAsc: 'Title (A-Z) Ascending',
  sortTitleDesc: 'Title (Z-A) Descending',
});

const SortOptions: Record<string, TMDBSortOptions> = {
  PopularityAsc: 'popularity.asc',
  PopularityDesc: 'popularity.desc',
  ReleaseDateAsc: 'release_date.asc',
  ReleaseDateDesc: 'release_date.desc',
  TmdbRatingAsc: 'vote_average.asc',
  TmdbRatingDesc: 'vote_average.desc',
  TitleAsc: 'original_title.asc',
  TitleDesc: 'original_title.desc',
} as const;

type StudioMediaType = 'all' | 'movie' | 'tv';

const DiscoverMovieStudio = () => {
  const router = useRouter();
  const intl = useIntl();
  const updateQueryParams = useUpdateQueryParams({});
  const [showFilters, setShowFilters] = useState(false);

  const preparedFilters = prepareFilterValues(router.query);
  const rawMediaType =
    typeof router.query.mediaType === 'string' ? router.query.mediaType : 'all';
  const mediaType: StudioMediaType =
    rawMediaType === 'movie' || rawMediaType === 'tv' ? rawMediaType : 'all';

  const {
    isLoadingInitialData,
    isEmpty,
    isLoadingMore,
    isReachingEnd,
    titles,
    fetchMore,
    error,
    firstResultData,
  } = useDiscover<
    MovieResult | TvResult,
    { studio: ProductionCompany },
    FilterOptions & { mediaType: StudioMediaType }
  >(`/api/v1/discover/movies/studio/${router.query.studioId}`, {
    ...preparedFilters,
    mediaType,
  });

  if (error) {
    return <ErrorPage statusCode={500} />;
  }

  const title = isLoadingInitialData
    ? intl.formatMessage(globalMessages.loading)
    : intl.formatMessage(messages.studioMovies, {
        studio: firstResultData?.studio.name,
      });

  return (
    <>
      <PageTitle title={title} />
      <div className="mb-5 mt-1">
        <Header>
          {firstResultData?.studio.logoPath ? (
            <div className="relative mb-6 flex h-24 justify-center sm:h-32">
              <CachedImage
                type="tmdb"
                src={`https://image.tmdb.org/t/p/w780_filter(duotone,ffffff,bababa)${firstResultData.studio.logoPath}`}
                alt={firstResultData.studio.name}
                className="object-contain"
                fill
              />
            </div>
          ) : (
            title
          )}
        </Header>

        <div className="mt-4 flex flex-col justify-between gap-3 lg:flex-row lg:items-center">
          <div className="inline-flex rounded-md border border-gray-600 bg-gray-800 p-0.5">
            {(
              [
                ['all', 'All'],
                ['movie', 'Movies'],
                ['tv', 'Series'],
              ] as [StudioMediaType, string][]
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
                value={preparedFilters.sortBy || SortOptions.PopularityDesc}
                onChange={(e) => updateQueryParams('sortBy', e.target.value)}
              >
                <option value={SortOptions.PopularityDesc}>
                  {intl.formatMessage(messages.sortPopularityDesc)}
                </option>
                <option value={SortOptions.PopularityAsc}>
                  {intl.formatMessage(messages.sortPopularityAsc)}
                </option>
                <option value={SortOptions.ReleaseDateDesc}>
                  {intl.formatMessage(messages.sortReleaseDateDesc)}
                </option>
                <option value={SortOptions.ReleaseDateAsc}>
                  {intl.formatMessage(messages.sortReleaseDateAsc)}
                </option>
                <option value={SortOptions.TmdbRatingDesc}>
                  {intl.formatMessage(messages.sortTmdbRatingDesc)}
                </option>
                <option value={SortOptions.TmdbRatingAsc}>
                  {intl.formatMessage(messages.sortTmdbRatingAsc)}
                </option>
                <option value={SortOptions.TitleAsc}>
                  {intl.formatMessage(messages.sortTitleAsc)}
                </option>
                <option value={SortOptions.TitleDesc}>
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

export default DiscoverMovieStudio;
