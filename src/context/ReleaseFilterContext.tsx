import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';

export interface ReleaseFilterContextValue {
  showUnreleased: boolean;
  digitalOnly: boolean;
  rfParam: string;
  setShowUnreleased: (value: boolean) => void;
  setDigitalOnly: (value: boolean) => void;
}

const ReleaseFilterContext = createContext<ReleaseFilterContextValue>({
  showUnreleased: false,
  digitalOnly: false,
  rfParam: '0-0',
  setShowUnreleased: () => undefined,
  setDigitalOnly: () => undefined,
});

function readCookie(name: string): string | undefined {
  if (typeof document === 'undefined') return undefined;
  const m = document.cookie.match(new RegExp(`(?:^|;\\s*)${name}=([^;]*)`));
  return m ? decodeURIComponent(m[1]) : undefined;
}

function writeCookie(name: string, value: string): void {
  if (typeof document === 'undefined') return;
  document.cookie = `${name}=${encodeURIComponent(value)}; Path=/; Max-Age=31536000; SameSite=Lax`;
}

export const ReleaseFilterProvider = ({
  children,
}: {
  children: React.ReactNode;
}) => {
  const [showUnreleased, setShowUnreleasedState] = useState(false);
  const [digitalOnly, setDigitalOnlyState] = useState(false);

  useEffect(() => {
    const savedUnreleased = readCookie('seerr_show_unreleased') === '1';
    const savedDigital =
      !savedUnreleased && readCookie('seerr_digital_only') === '1';
    setShowUnreleasedState(savedUnreleased);
    setDigitalOnlyState(savedDigital);
  }, []);

  const setShowUnreleased = useCallback((value: boolean) => {
    setShowUnreleasedState(value);
    writeCookie('seerr_show_unreleased', value ? '1' : '0');
    if (value) {
      setDigitalOnlyState(false);
      writeCookie('seerr_digital_only', '0');
    }
  }, []);

  const setDigitalOnly = useCallback((value: boolean) => {
    setDigitalOnlyState(value);
    writeCookie('seerr_digital_only', value ? '1' : '0');
    if (value) {
      setShowUnreleasedState(false);
      writeCookie('seerr_show_unreleased', '0');
    }
  }, []);

  const rfParam = `${showUnreleased ? '1' : '0'}-${
    !showUnreleased && digitalOnly ? '1' : '0'
  }`;

  const value = useMemo(
    () => ({
      showUnreleased,
      digitalOnly,
      rfParam,
      setShowUnreleased,
      setDigitalOnly,
    }),
    [showUnreleased, digitalOnly, rfParam, setShowUnreleased, setDigitalOnly]
  );

  return (
    <ReleaseFilterContext.Provider value={value}>
      {children}
    </ReleaseFilterContext.Provider>
  );
};

export const useReleaseFilter = (): ReleaseFilterContextValue =>
  useContext(ReleaseFilterContext);
