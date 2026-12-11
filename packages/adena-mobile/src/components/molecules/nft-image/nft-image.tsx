import React, { ReactElement, useEffect, useRef, useState } from 'react';
import { DimensionValue, Image, View } from 'react-native';
import { SvgXml } from 'react-native-svg';

import { assets } from '../../../assets';
import { ImageSourceKind, resolveImageSource } from '../../../utils/image-source';
import { Skeleton, Text } from '../../atoms';
import { useStyles } from './nft-image.styles';
import { evictLoadedSvg, getLoadedSvg, loadSvg, retainSvg } from './remote-svg-cache';

// Draws a remote SVG from the shared cache, so a second mount shows it at once.
const RemoteSvg = ({ uri, onError }: { uri: string; onError: () => void }): ReactElement | null => {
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

  // A payload that cannot be drawn is not kept, so a retry fetches it again.
  const handleDrawError = (): void => {
    if (xml !== null) {
      evictLoadedSvg(uri, xml);
    }

    onError();
  };

  return xml === null ? null : <SvgXml xml={xml} width='100%' height='100%' onError={handleDrawError} />;
};

export interface NftImageProps {
  uri?: string | null;
  loading?: boolean;
  size?: DimensionValue;
  // Changing this (e.g. on pull-to-refresh) retries a source that failed before.
  retryKey?: string | number;
  // Shown under the placeholder glyph when there is no artwork, so image-only grids stay identifiable.
  placeholderLabel?: string;
}

// Square artwork frame; renders SVG (inline or remote) and raster images, with a placeholder on failure.
export const NftImage = ({ uri, loading = false, size = '100%', retryKey, placeholderLabel }: NftImageProps): ReactElement => {
  // Failure belongs to one source and retry key; keyed elements remount per URI so an old element cannot report late errors.
  const styles = useStyles();
  const [failure, setFailure] = useState<{ uri?: string | null; retryKey?: string | number } | null>(null);
  const failed = failure !== null && failure.uri === uri && failure.retryKey === retryKey;
  const source = failed ? { kind: ImageSourceKind.NONE } : resolveImageSource(uri);

  if (loading) {
    return <View style={[styles.frame, { width: size }]}><Skeleton height={400} /></View>;
  }

  const handleError = (): void => setFailure({ uri, retryKey });

  const handleSvgUriError = (): void => setFailure({ uri, retryKey });

  const handleImageError = (): void => setFailure({ uri, retryKey });

  return (
    <View style={[styles.frame, { width: size }]}>
      {source.kind === ImageSourceKind.SVG_XML && <SvgXml key={uri ?? ''} xml={source.xml} width='100%' height='100%' onError={handleError} />}
      {source.kind === ImageSourceKind.SVG_URI && <RemoteSvg key={source.uri} uri={source.uri} onError={handleSvgUriError} />}
      {source.kind === ImageSourceKind.RASTER && (
        <Image key={source.uri} source={{ uri: source.uri }} style={styles.fill} resizeMode='cover' onError={handleImageError} accessibilityIgnoresInvertColors />
      )}
      {source.kind === ImageSourceKind.NONE && (
        <View style={styles.placeholder}>
          <assets.emptyImage width={40} height={40} />
          {placeholderLabel && <Text variant='meta' color='secondary' numberOfLines={2} style={styles.placeholderLabel}>{placeholderLabel}</Text>}
        </View>
      )}
    </View>
  );
};
