import { fireEvent, render, screen } from '@testing-library/react-native';
import React from 'react';

import { ChatNftGrid } from '../../../../src/components/molecules';
import { NftCardView } from '../../../../src/components/view-models';

const card = (id: string): NftCardView => ({ key: `m:${id}`, title: `#${id}`, subtitle: 'Gnoswap NFT', imageUri: null, imageLoading: false });

describe('ChatNftGrid', () => {
  it('shows each NFT as the NFT tab does: the id as title and the collection as subtitle', async () => {
    await render(<ChatNftGrid items={[card('1'), card('2')]} onOpen={jest.fn()} />);

    expect(screen.getByText('#1')).toBeTruthy();
    expect(screen.getByText('#2')).toBeTruthy();
    expect(screen.getAllByText('Gnoswap NFT')).toHaveLength(2);
  });

  it('reports the tapped card by its key', async () => {
    const onOpen = jest.fn();

    await render(<ChatNftGrid items={[card('1'), card('2'), card('3'), card('4')]} onOpen={onOpen} />);
    await fireEvent.press(screen.getByRole('button', { name: 'Gnoswap NFT #4' }));

    expect(onOpen).toHaveBeenCalledWith('m:4');
  });

  it('says how many NFTs are not shown', async () => {
    await render(<ChatNftGrid items={[card('1')]} more={5} onOpen={jest.fn()} />);
    expect(screen.getByText('+5 more')).toBeTruthy();
  });
});
