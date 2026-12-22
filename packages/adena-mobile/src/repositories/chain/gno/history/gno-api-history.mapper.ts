import { fromBase64, toHex } from '@cosmjs/encoding';

import { Activity, ActivityAmount, ActivityDirection, ActivityNft, ActivityStatus, ActivitySwap, ActivityType } from '../../../../domain/activity';
import { TransactionAction, TransactionHistoryItem } from '../../../../infrastructure/http/onbloc-api.client';
import { parseRegistryKey, stripTokenSequence } from '../gno-token-key';

const MESSAGE = {
  BANK_SEND: '/bank.MsgSend',
  VM_CALL: '/vm.m_call',
  VM_ADDPKG: '/vm.m_addpkg',
  VM_RUN: '/vm.m_run',
  SESSIONS: ['/auth.m_create_session', '/auth.m_revoke_session', '/auth.m_revoke_all_sessions'],
  PACKAGE_APPROVAL: ['/vm.m_enable_package', '/vm.m_reject_package'],
} as const;

// GnoSwap router realm, unversioned or under a version segment (gno.land/r/gnoswap/v1/router).
const GNOSWAP_ROUTER_PATH = /^gno\.land\/r\/gnoswap\/(?:v\d+\/)?router$/;

// The native coin wrapper; its Deposit / Withdraw wrap and unwrap GNOT 1:1.
const WUGNOT_PATH = /^gno\.land\/r\/(?:gnoland|demo)\/wugnot$/;
// wugnot's registry key, as transaction details report it.
const WUGNOT_TOKEN = /^gno\.land\/r\/(?:gnoland|demo)\/wugnot\.wugnot$/;
const NATIVE_DENOM = 'ugnot';

// ExactInSwapRoute / ExactOutSwapRoute (and older SwapRoute) calls; an unnamed router call counts too.
const isGnoSwapSwap = (item: TransactionHistoryItem): boolean =>
  (item.func ?? []).some(func => GNOSWAP_ROUTER_PATH.test(func.pkgPath ?? '') && (!func.funcType || /SwapRoute$/i.test(func.funcType)));

// Older API deployments return base64 hashes.
export const toHexHash = (hash: string): string => {
  if (/^[0-9a-fA-F]{64}$/.test(hash)) {
    return hash.toLowerCase();
  }

  try {
    return toHex(fromBase64(hash));
  }
  catch {
    return hash;
  }
};

export const titleFromMessageType = (messageType?: string): string => {
  const segment = (messageType ?? '').split(/[./]/).filter(Boolean).pop()?.replace(/^m_/, '') ?? '';

  if (!segment) {
    return 'Contract Interaction';
  }

  return segment.split('_').filter(Boolean).map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(' ');
};

// A side with no value, no denom, or the native coin can never carry an NFT id (an unused side
// reports the native-coin placeholder, not necessarily "0", so a non-zero amount there is still a
// filler, not an id).
const isNftSide = (side?: { denom: string; value: string }): side is { denom: string; value: string } =>
  Boolean(side && side.value !== '' && side.denom !== '' && side.denom !== NATIVE_DENOM);

// The history API also reports an unused side as a real id's "0" with no way to tell them apart by
// value alone. A "0" is trusted only when the viewer is a party to the transfer (direction is not
// NONE, as for an approved operator moving someone else's token) and the call succeeded — a failed
// transfer's placeholder "0" is assumed just as unreliable, though this has not been confirmed.
const grc721TokenId = (
  matching: { denom: string; value: string } | undefined,
  other: { denom: string; value: string } | undefined,
  direction: ActivityDirection,
  successYn: boolean,
): ActivityNft | undefined => {
  const matchingSide = isNftSide(matching) ? matching : undefined;
  const otherSide = isNftSide(other) ? other : undefined;
  const nonZero = [matchingSide, otherSide].find(side => side && side.value !== '0');
  const chosen = nonZero ?? (direction !== ActivityDirection.NONE && successYn ? matchingSide ?? otherSide : undefined);

  return chosen ? { tokenId: chosen.value, pkgPath: parseRegistryKey(chosen.denom)?.pkgPath ?? chosen.denom } : undefined;
};

const toAmount = (amount?: { denom: string; value: string }, fallbackDenom = ''): ActivityAmount | undefined =>
  amount && (amount.value || amount.denom)
    ? { value: amount.value || '0', denom: stripTokenSequence(amount.denom || fallbackDenom) }
    : undefined;

const isPositive = (amount?: ActivityAmount): amount is ActivityAmount => Boolean(amount && amount.denom && /^\d+$/.test(amount.value) && /[1-9]/.test(amount.value));

// wugnot minted (Deposit) or burned (Withdraw) across the transaction detail's grc20 actions.
const wugnotTotal = (actions: TransactionAction[], type: 'mint' | 'burn'): { total: bigint; denom?: string } => {
  let total = 0n;
  let denom: string | undefined;

  for (const action of actions) {
    if (action.tag !== 'grc20' || action.type !== type) {
      continue;
    }

    for (const asset of action.assets ?? []) {
      const assetDenom = stripTokenSequence(asset.assetType ?? '');

      if (asset.key === 'amount' && WUGNOT_TOKEN.test(assetDenom) && /^\d+$/.test(asset.value ?? '')) {
        total += BigInt(asset.value as string);
        denom = assetDenom;
      }
    }
  }

  return { total, denom };
};

// A wugnot side fully covered by a wrap in the same transaction is reported as GNOT; a partly covered one stays wugnot.
const asNativeIfWrapped = (amount: ActivityAmount, wrapped: { total: bigint }): ActivityAmount =>
  WUGNOT_TOKEN.test(amount.denom) && wrapped.total >= BigInt(amount.value) ? { value: amount.value, denom: NATIVE_DENOM } : amount;

// Executed amounts of a GnoSwap swap from the transaction detail (the account list reports 0 for swaps).
// Several swap actions (split routes) are summed per side.
export const swapFromActions = (actions: TransactionAction[]): ActivitySwap | null => {
  const totals: Record<'amountIn' | 'amountOut', ActivityAmount | null> = { amountIn: null, amountOut: null };

  for (const action of actions) {
    if (action.tag !== 'gnoswap' || action.type !== 'swap') {
      continue;
    }

    for (const asset of action.assets ?? []) {
      if ((asset.key !== 'amountIn' && asset.key !== 'amountOut') || !asset.assetType || !/^\d+$/.test(asset.value ?? '')) {
        continue;
      }

      const denom = stripTokenSequence(asset.assetType);
      const current = totals[asset.key];

      if (current && current.denom !== denom) {
        return null;
      }

      totals[asset.key] = { denom, value: (BigInt(current?.value ?? '0') + BigInt(asset.value as string)).toString() };
    }
  }

  const sent = totals.amountIn ?? undefined;
  const received = totals.amountOut ?? undefined;

  if (!isPositive(sent) || !isPositive(received)) {
    return null;
  }

  // GNOT wrapped into the route (or the route's wugnot unwrapped) in the same transaction is what the wallet spent or got.
  return {
    sent: asNativeIfWrapped(sent, wugnotTotal(actions, 'mint')),
    received: asNativeIfWrapped(received, wugnotTotal(actions, 'burn')),
  };
};

// Both sides of a 1:1 wrap (GNOT -> wugnot) or unwrap (wugnot -> GNOT) of `value`.
const wrapSides = (value: string, wrappedDenom: string, unwrap: boolean): ActivitySwap => {
  const native = { value, denom: NATIVE_DENOM };
  const wrapped = { value, denom: wrappedDenom };

  return unwrap ? { sent: wrapped, received: native } : { sent: native, received: wrapped };
};

// Wrapped amount of a wugnot Deposit (mint) or Withdraw (burn) from the transaction detail.
export const wrapFromActions = (actions: TransactionAction[], unwrap: boolean): ActivitySwap | null => {
  const { total, denom } = wugnotTotal(actions, unwrap ? 'burn' : 'mint');

  return denom && total > 0n ? wrapSides(total.toString(), denom, unwrap) : null;
};

// Mirrors the extension's TransactionHistoryMapper rule order.
export const mapApiHistoryItem = (item: TransactionHistoryItem, viewer: string): Activity => {
  const message = item.func?.[0];
  const messageType = message?.messageType ?? '';
  const functionTitle = message?.funcType || titleFromMessageType(messageType);
  const received = item.toAddress === viewer;
  const base = {
    hash: toHexHash(item.txHash),
    height: item.blockHeight,
    status: item.successYn ? ActivityStatus.SUCCESS : ActivityStatus.FAIL,
    networkFee: toAmount(item.fee),
    from: item.fromAddress || undefined,
    to: item.toAddress || undefined,
    timestamp: item.timestamp,
  } as const;

  // Swaps span several messages (wrap, approve, route, unwrap), so they are matched before the multi-message rule.
  if (isGnoSwapSwap(item)) {
    const sent = toAmount(item.amountOut);
    const swapReceived = toAmount(item.amountIn);

    return {
      ...base,
      type: ActivityType.SWAP,
      typeName: 'Swap',
      title: 'Swapped',
      direction: ActivityDirection.NONE,
      amount: isPositive(sent) ? sent : undefined,
      // A failed swap exchanged nothing.
      swap: item.successYn && isPositive(sent) && isPositive(swapReceived) ? { sent, received: swapReceived } : undefined,
    };
  }

  // A lone wugnot Deposit / Withdraw; the list carries at most the GNOT sent, so an unwrap's amount comes from the detail.
  if (item.messageCount === 1 && messageType === MESSAGE.VM_CALL && WUGNOT_PATH.test(message?.pkgPath ?? '') && (message?.funcType === 'Deposit' || message?.funcType === 'Withdraw')) {
    const unwrap = message.funcType === 'Withdraw';
    const moved = item.successYn ? [toAmount(item.amountOut), toAmount(item.amountIn)].find(amount => isPositive(amount) && amount.denom === NATIVE_DENOM) : undefined;
    // The registry key, as the transaction detail reports the wrapped side.
    const swap = moved ? wrapSides(moved.value, `${message.pkgPath}.wugnot`, unwrap) : undefined;

    return {
      ...base,
      type: unwrap ? ActivityType.UNWRAP : ActivityType.WRAP,
      typeName: unwrap ? 'Unwrap' : 'Wrap',
      title: unwrap ? 'Unwrapped' : 'Wrapped',
      direction: ActivityDirection.NONE,
      amount: swap?.sent,
      swap,
    };
  }

  if (item.messageCount > 1) {
    return {
      ...base,
      type: ActivityType.MULTI_CONTRACT_CALL,
      typeName: functionTitle,
      title: functionTitle,
      direction: received ? ActivityDirection.IN : ActivityDirection.NONE,
      extraInfo: `+${item.messageCount - 1}`,
    };
  }

  if (messageType === MESSAGE.BANK_SEND || item.isGRC20Transfer) {
    return {
      ...base,
      type: ActivityType.TRANSFER,
      typeName: received ? 'Received' : 'Sent',
      title: received ? 'Received' : 'Sent',
      direction: received ? ActivityDirection.IN : ActivityDirection.OUT,
      amount: toAmount(received ? item.amountIn : item.amountOut, 'ugnot'),
    };
  }

  if (messageType === MESSAGE.VM_CALL && item.isGRC721Transfer) {
    // Neither side is the viewer when it moved someone else's token.
    const sentDirection = item.fromAddress === viewer ? ActivityDirection.OUT : ActivityDirection.NONE;
    const direction = received ? ActivityDirection.IN : sentDirection;

    return {
      ...base,
      type: ActivityType.TRANSFER_GRC721,
      typeName: 'Contract Interaction',
      title: functionTitle,
      direction,
      nft: grc721TokenId(received ? item.amountIn : item.amountOut, received ? item.amountOut : item.amountIn, direction, item.successYn),
    };
  }

  if (messageType === MESSAGE.VM_CALL) {
    return {
      ...base,
      type: ActivityType.CONTRACT_CALL,
      typeName: 'Contract Interaction',
      title: functionTitle,
      direction: ActivityDirection.NONE,
      amount: toAmount(item.amountOut),
    };
  }

  if (messageType === MESSAGE.VM_ADDPKG) {
    return { ...base, type: ActivityType.ADD_PACKAGE, typeName: 'Add Package', title: 'AddPkg', direction: ActivityDirection.NONE };
  }

  if ((MESSAGE.SESSIONS as readonly string[]).includes(messageType)) {
    return { ...base, type: ActivityType.CONTRACT_CALL, typeName: 'Session Account', title: functionTitle, direction: ActivityDirection.NONE };
  }

  if ((MESSAGE.PACKAGE_APPROVAL as readonly string[]).includes(messageType)) {
    return { ...base, type: ActivityType.CONTRACT_CALL, typeName: 'Package Approval', title: functionTitle, direction: ActivityDirection.NONE };
  }

  if (messageType === MESSAGE.VM_RUN) {
    return { ...base, type: ActivityType.CONTRACT_CALL, typeName: 'Run', title: 'Run', direction: ActivityDirection.NONE, amount: toAmount(item.amountOut) };
  }

  return { ...base, type: ActivityType.CONTRACT_CALL, typeName: 'Contract Interaction', title: functionTitle, direction: ActivityDirection.NONE };
};
