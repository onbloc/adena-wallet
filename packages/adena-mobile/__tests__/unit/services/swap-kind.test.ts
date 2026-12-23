import { ChainFamily } from '../../../src/domain/network';
import { Token, TokenType } from '../../../src/domain/token';
import { DEX_API_CONFIG } from '../../../src/resources';
import { resolveSwapKind } from '../../../src/services/swap.service';

const config = DEX_API_CONFIG['gnoland-1'].swap!;
const grc20 = (id: string): Token => ({ id, networkId: 'gnoland-1', family: ChainFamily.GNO, type: TokenType.GRC20, name: id, symbol: 'T', decimals: 6, isNative: false });
const GNOT: Token = { id: 'ugnot', networkId: 'gnoland-1', family: ChainFamily.GNO, type: TokenType.NATIVE, name: 'Gno.land', symbol: 'GNOT', decimals: 6, denom: 'ugnot', isNative: true };
const WUGNOT = grc20('gno.land/r/gnoland/wugnot.wugnot');
const BUBBLE = grc20('gno.land/r/g1leu8d2vsplhehcfkjg50mwgdpxdkt8tztu95wr/bubble.BUBBLE');
const WBUBBLE = grc20('gno.land/r/g1leu8d2vsplhehcfkjg50mwgdpxdkt8tztu95wr/wbubble.BUBBLE');
const GNS = grc20('gno.land/r/gnoswap/gns.GNS');

describe('resolveSwapKind', () => {
  it('wraps and unwraps GNOT/wugnot and BUBBLE/wrapped BUBBLE instead of routing them', () => {
    expect(resolveSwapKind(config, GNOT, WUGNOT)).toBe('wrap');
    expect(resolveSwapKind(config, WUGNOT, GNOT)).toBe('unwrap');
    expect(resolveSwapKind(config, BUBBLE, WBUBBLE)).toBe('wrap');
    expect(resolveSwapKind(config, WBUBBLE, BUBBLE)).toBe('unwrap');
  });

  it('routes every other pair, and refuses the unregistered BUBBLE against anything but its wrapper', () => {
    expect(resolveSwapKind(config, GNOT, GNS)).toBe('route');
    expect(resolveSwapKind(config, WBUBBLE, GNS)).toBe('route');
    expect(resolveSwapKind(config, BUBBLE, GNS)).toBeNull();
    expect(resolveSwapKind(config, GNOT, BUBBLE)).toBeNull();
  });
});
