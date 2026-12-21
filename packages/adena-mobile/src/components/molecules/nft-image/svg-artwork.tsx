import React, { ReactElement, useEffect, useMemo, useRef, useState } from 'react';
import { DimensionValue } from 'react-native';
import { SvgAst } from 'react-native-svg';

import { ErrorBoundary } from '../../../app/error-boundary';
import { parseSafeSvg } from '../../../utils/safe-svg';
import { evictSvg, getLoadedSvg, loadSvg, retainSvg } from './remote-svg-cache';

interface SvgArtworkProps {
  onError: () => void;
  width?: DimensionValue;
  height?: DimensionValue;
}

// Draws untrusted SVG markup within the size/complexity limits, without its external image references.
export const SafeSvgXml = ({ xml, onError, width = '100%', height = '100%' }: SvgArtworkProps & { xml: string }): ReactElement | null => {
  const ast = useMemo(() => parseSafeSvg(xml), [xml]);
  const onErrorRef = useRef(onError);

  onErrorRef.current = onError;

  useEffect(() => {
    if (ast === null) {
      onErrorRef.current();
    }
  }, [ast]);

  // A render error in the untrusted tree stays here and shows the placeholder, not the app-wide lock screen.
  return ast === null
    ? null
    : (
        <ErrorBoundary onError={() => onErrorRef.current()} fallback={() => null}>
          <SvgAst ast={ast} override={{ width, height }} />
        </ErrorBoundary>
      );
};

// Draws a remote SVG from the shared cache, so a second mount shows it at once.
export const RemoteSvg = ({ uri, onError, width, height }: SvgArtworkProps & { uri: string }): ReactElement | null => {
  const [xml, setXml] = useState(() => getLoadedSvg(uri) ?? null);
  const onErrorRef = useRef(onError);

  onErrorRef.current = onError;

  // Keeps this artwork cached while it is shown, for copies mounted later.
  useEffect(() => retainSvg(uri), [uri]);

  useEffect(() => {
    if (xml !== null) {
      return;
    }

    let current = true;

    loadSvg(uri).then(
      loadedXml => current && setXml(loadedXml),
      () => current && onErrorRef.current(),
    );

    return (): void => {
      current = false;
    };
  }, [uri, xml]);

  const handleDrawError = (): void => {
    evictSvg(uri, xml as string);
    onErrorRef.current();
  };

  return xml === null ? null : <SafeSvgXml xml={xml} onError={handleDrawError} width={width} height={height} />;
};
