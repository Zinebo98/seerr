import { useReleaseFilter } from '@app/context/ReleaseFilterContext';

const ReleaseFilterToggle = () => {
  const { showUnreleased, digitalOnly, setShowUnreleased, setDigitalOnly } =
    useReleaseFilter();

  return (
    <div className="mx-4 mb-3 rounded-lg border border-gray-700/80 bg-gray-800/80 p-3 text-xs text-gray-200">
      <div className="mb-2 flex items-center justify-between">
        <span className="font-semibold uppercase tracking-wider text-gray-400">
          Release Filter
        </span>
        <span
          className={`h-2 w-2 rounded-full ${
            !showUnreleased ? 'bg-green-400' : 'bg-gray-500'
          }`}
        />
      </div>

      <button
        type="button"
        onClick={() => setShowUnreleased(!showUnreleased)}
        className="mb-2 flex w-full items-center justify-between gap-2 text-left transition hover:text-white focus:outline-none"
      >
        <span className="leading-tight">
          <span className="block font-medium text-gray-100">
            Show Unreleased
          </span>
          <span className="block text-[10px] text-gray-400">
            Include future movies
          </span>
        </span>
        <span
          className={`relative inline-flex h-5 w-9 flex-shrink-0 items-center rounded-full transition-colors ${
            showUnreleased ? 'bg-indigo-600' : 'bg-gray-600'
          }`}
        >
          <span
            className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
              showUnreleased ? 'translate-x-4' : 'translate-x-1'
            }`}
          />
        </span>
      </button>

      <button
        type="button"
        disabled={showUnreleased}
        onClick={() => !showUnreleased && setDigitalOnly(!digitalOnly)}
        className={`flex w-full items-center justify-between gap-2 text-left transition focus:outline-none ${
          showUnreleased
            ? 'cursor-not-allowed opacity-40'
            : 'hover:text-white'
        }`}
      >
        <span className="leading-tight">
          <span className="block font-medium text-gray-100">
            Digital / Blu-ray Only
          </span>
          <span className="block text-[10px] text-gray-400">
            Hide cinema-only releases
          </span>
        </span>
        <span
          className={`relative inline-flex h-5 w-9 flex-shrink-0 items-center rounded-full transition-colors ${
            !showUnreleased && digitalOnly ? 'bg-indigo-600' : 'bg-gray-600'
          }`}
        >
          <span
            className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
              !showUnreleased && digitalOnly ? 'translate-x-4' : 'translate-x-1'
            }`}
          />
        </span>
      </button>
    </div>
  );
};

export default ReleaseFilterToggle;
