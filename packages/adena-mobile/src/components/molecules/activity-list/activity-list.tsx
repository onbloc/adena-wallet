import React, { ReactElement } from 'react';
import { View } from 'react-native';

import { Button, Skeleton } from '../../atoms';
import { ActivitySectionView } from '../../view-models';
import { ActivityRow } from '../activity-row';
import { EmptyState } from '../empty-state';
import { InlineAlert } from '../inline-alert';
import { SectionLabel } from '../section-label';
import { useStyles } from './activity-list.styles';

export interface ActivityListProps {
  sections: ActivitySectionView[];
  loading: boolean;
  error?: string;
  // A first page arrived, so a later failure keeps it on screen.
  loaded: boolean;
  loadMoreFailed: boolean;
  retrying: boolean;
  // Repeats the request that failed: the next page or the refresh.
  onRetry: () => void;
  supported: boolean;
  hasMore: boolean;
  loadingMore: boolean;
  onLoadMore: () => void;
  onOpen: (key: string) => void;
  // Draws the timeline line beside the sections (Activity tab).
  timeline?: boolean;
}

// Page section shared by the activity and token detail pages.
export const ActivityList = ({ sections, loading, error, loaded, loadMoreFailed, retrying, onRetry, supported, hasMore, loadingMore, onLoadMore, onOpen, timeline = false }: ActivityListProps): ReactElement => {
  const styles = useStyles();

  if (!supported) {
    return <EmptyState title='History is not available' description='This network does not provide transaction history.' />;
  }

  if (loading) {
    return <View style={styles.list}>{[0, 1, 2].map(key => <Skeleton key={key} height={60} />)}</View>;
  }

  if (error && !loaded) {
    return <InlineAlert tone='error' title='Unable to load activity' description={error} />;
  }

  // A remembered next-page failure keeps the footer after a background refetch clears `error`.
  const footer = (error || loadMoreFailed) && (
    <View style={styles.footer}>
      <InlineAlert tone='error' title={loadMoreFailed ? 'Couldn’t load more activity.' : 'Couldn’t refresh activity.'} />
      <Button label='Retry' tone='secondary' size='compact' loading={retrying} loadingLabel='Retrying…' onPress={onRetry} />
    </View>
  );

  if (sections.length === 0) {
    const empty = <EmptyState title='No activity yet' description='Transactions you make will appear here.' />;

    return footer
      ? (
          <View style={styles.list}>
            {empty}
            {footer}
          </View>
        )
      : empty;
  }

  return (
    <View style={styles.list}>
      <View style={[styles.sections, timeline && styles.timeline]} testID={timeline ? 'activity-timeline' : undefined}>
        {sections.map(section => (
          <View key={section.title} style={styles.section}>
            <SectionLabel label={section.title} />
            {section.items.map((item) => {
              const handlePress = (): void => onOpen(item.key);

              return (
                <ActivityRow
                  key={item.key}
                  title={item.title}
                  description={item.description}
                  amountLabel={item.amountLabel}
                  tone={item.tone}
                  failed={item.failed}
                  extraInfo={item.extraInfo}
                  icon={item.icon}
                  summary={item.summary}
                  timeLabel={item.timeLabel}
                  onPress={handlePress}
                />
              );
            })}
          </View>
        ))}
      </View>
      {footer}
      {/* Retry stands in for Load more after a failed page. */}
      {hasMore && !loadMoreFailed && <Button label='Load more' tone='secondary' size='compact' loading={loadingMore} loadingLabel='Loading…' onPress={onLoadMore} />}
    </View>
  );
};
