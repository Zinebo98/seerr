import AirDateBadge from '@app/components/AirDateBadge';
import Button from '@app/components/Common/Button';
import CachedImage from '@app/components/Common/CachedImage';
import LoadingSpinner from '@app/components/Common/LoadingSpinner';
import TvRequestModal from '@app/components/RequestModal/TvRequestModal';
import { useUser } from '@app/hooks/useUser';
import globalMessages from '@app/i18n/globalMessages';
import defineMessages from '@app/utils/defineMessages';
import { ArrowDownTrayIcon } from '@heroicons/react/24/outline';
import { Permission } from '@server/lib/permissions';
import type { SeasonWithEpisodes } from '@server/models/Tv';
import { useState } from 'react';
import { useIntl } from 'react-intl';
import useSWR, { mutate } from 'swr';

const messages = defineMessages('components.TvDetails.Season', {
  somethingwentwrong: 'Something went wrong while retrieving season data.',
  noepisodes: 'Episode list unavailable.',
});

type SeasonProps = {
  seasonNumber: number;
  tvId: number;
};

const Season = ({ seasonNumber, tvId }: SeasonProps) => {
  const intl = useIntl();
  const { hasPermission } = useUser();
  const [requestEpisode, setRequestEpisode] = useState<number | null>(null);
  const { data, error } = useSWR<SeasonWithEpisodes>(
    `/api/v1/tv/${tvId}/season/${seasonNumber}`
  );

  const canRequestTv = hasPermission(
    [Permission.REQUEST, Permission.REQUEST_TV],
    { type: 'or' }
  );

  if (!data && !error) {
    return <LoadingSpinner />;
  }

  if (!data) {
    return <div>{intl.formatMessage(messages.somethingwentwrong)}</div>;
  }

  return (
    <>
      {requestEpisode !== null && (
        <TvRequestModal
          tmdbId={tvId}
          initialEpisode={{ seasonNumber, episodeNumber: requestEpisode }}
          onCancel={() => setRequestEpisode(null)}
          onComplete={() => {
            setRequestEpisode(null);
            mutate(`/api/v1/tv/${tvId}`);
          }}
        />
      )}
      <div className="flex flex-col justify-center divide-y divide-gray-700">
        {data.episodes.length === 0 ? (
          <p>{intl.formatMessage(messages.noepisodes)}</p>
        ) : (
          data.episodes
            .slice()
            .reverse()
            .map((episode) => {
              return (
                <div
                  className="flex flex-col space-y-4 py-4 xl:flex-row xl:space-x-4 xl:space-y-4"
                  key={`season-${seasonNumber}-episode-${episode.episodeNumber}`}
                >
                  <div className="flex-1">
                    <div className="flex flex-col space-y-2 xl:flex-row xl:items-center xl:space-x-2 xl:space-y-0">
                      <h3 className="text-lg">
                        {episode.episodeNumber} - {episode.name}
                      </h3>
                      {episode.airDate && (
                        <AirDateBadge airDate={episode.airDate} />
                      )}
                      {canRequestTv && (
                        <Button
                          buttonType="primary"
                          buttonSize="sm"
                          onClick={() =>
                            setRequestEpisode(episode.episodeNumber)
                          }
                        >
                          <ArrowDownTrayIcon className="mr-1 h-4 w-4" />
                          <span>
                            {intl.formatMessage(globalMessages.request)}
                          </span>
                        </Button>
                      )}
                    </div>
                    {episode.overview && <p>{episode.overview}</p>}
                  </div>
                  {episode.stillPath && (
                    <div className="relative aspect-video xl:h-32">
                      <CachedImage
                        type="tmdb"
                        className="rounded-lg object-contain"
                        src={episode.stillPath}
                        alt=""
                        fill
                      />
                    </div>
                  )}
                </div>
              );
            })
        )}
      </div>
    </>
  );
};

export default Season;
