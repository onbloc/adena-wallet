import React, { ReactElement } from 'react';

import { Text } from '../../atoms';

// Sheet title, shared with the Android overlay.
export const DappRequestTitle = ({ title }: { title: string }): ReactElement => (
  <Text variant='title' accessibilityRole='header'>{title}</Text>
);
