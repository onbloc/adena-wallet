import { dateToLocal, formatAddress, getDateText } from '@common/utils/client-utils';
import { toHexHash } from '@common/utils/hash-utils';
import { TransactionInfo, TransactionWithPageInfo } from '@types';

import {
  TransactionHistoryItem,
  TransactionHistoryResponse,
} from '../response/transaction-history-response';

function isHistoryItemGRC20Transfer(
  historyItem: TransactionHistoryItem,
): historyItem is TransactionHistoryItem {
  return historyItem.isGRC20Transfer;
}

function isHistoryItemBankMsgSend(
  historyItem: TransactionHistoryItem,
): historyItem is TransactionHistoryItem {
  if (historyItem.messageCount !== 1) {
    return false;
  }

  return historyItem.func?.[0].messageType === '/bank.MsgSend';
}

function calledRealmsOf(
  { func, callerAddress, fromAddress }: TransactionHistoryItem,
  viewer: string,
): { calledRealms?: string[] } {
  if ((callerAddress || fromAddress) !== viewer) {
    return {};
  }
  const paths = (func ?? [])
    .filter(({ messageType, pkgPath }) => messageType === '/vm.m_call' && !!pkgPath)
    .map(({ pkgPath }) => pkgPath);
  return paths.length > 0 ? { calledRealms: paths } : {};
}

function isHistoryItemVmMCall(
  historyItem: TransactionHistoryItem,
): historyItem is TransactionHistoryItem {
  if (historyItem.messageCount !== 1) {
    return false;
  }

  return historyItem.func?.[0].messageType === '/vm.m_call';
}

function isHistoryItemVmMAddPkg(
  historyItem: TransactionHistoryItem,
): historyItem is TransactionHistoryItem {
  if (historyItem.messageCount !== 1) {
    return false;
  }

  return historyItem.func?.[0].messageType === '/vm.m_addpkg';
}

const SESSION_MESSAGE_TYPES = [
  '/auth.m_create_session',
  '/auth.m_revoke_session',
  '/auth.m_revoke_all_sessions',
];

function isHistoryItemSession(
  historyItem: TransactionHistoryItem,
): historyItem is TransactionHistoryItem {
  if (historyItem.messageCount !== 1) {
    return false;
  }

  return SESSION_MESSAGE_TYPES.includes(historyItem.func?.[0].messageType);
}

// Package approval messages (gno.land package parking). The API maps them to
// `/vm.m_enable_package` / `/vm.m_reject_package`; older API deployments and the
// per-token GRC20 history endpoint still return the raw stored message type with
// an empty funcType, so both spellings are recognised.
const PACKAGE_APPROVAL_TITLE_MAP: Record<string, string> = {
  '/vm.m_enable_package': 'Enable Package',
  enable_package: 'Enable Package',
  '/vm.m_reject_package': 'Reject Package',
  reject_package: 'Reject Package',
};

function isHistoryItemPackageApproval(
  historyItem: TransactionHistoryItem,
): historyItem is TransactionHistoryItem {
  if (historyItem.messageCount !== 1) {
    return false;
  }

  return historyItem.func?.[0].messageType in PACKAGE_APPROVAL_TITLE_MAP;
}

function isHistoryItemVmMRun(
  historyItem: TransactionHistoryItem,
): historyItem is TransactionHistoryItem {
  if (historyItem.messageCount !== 1) {
    return false;
  }

  return historyItem.func?.[0].messageType === '/vm.m_run';
}

/**
 * Human-readable title derived from a raw message type, used when the API
 * returns an empty funcType (unknown or not-yet-mapped message kinds).
 * `/vm.m_enable_package` -> `Enable Package`, `enable_package` -> `Enable Package`,
 * `/bank.MsgSend` -> `MsgSend`. Falls back to `Contract Interaction`.
 */
function titleFromMessageType(messageType: string | undefined): string {
  if (!messageType) {
    return 'Contract Interaction';
  }

  const lastSegment = messageType.split(/[./]/).filter(Boolean).pop() ?? '';
  const withoutPrefix = lastSegment.replace(/^m_/, '');
  if (!withoutPrefix) {
    return 'Contract Interaction';
  }

  return withoutPrefix
    .split('_')
    .filter(Boolean)
    .map(word => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

// The per-token GRC20 history endpoint denominates amounts in the API's full
// on-chain token ID `{packagePath}.{symbol}.{sequence}` (e.g.
// `gno.land/r/gnoswap/gns.GNS.0000000`), while the wallet identifies a token by
// the registry key `{packagePath}.{symbol}`. Strip the numeric sequence so the
// amount resolves to the wallet's token metadata (decimals, symbol, logo).
// The sequence is a lower-case cford32 seqid (7 or 13 chars, e.g. `000000c`); matching
// that exact shape keeps a dotted symbol (`USDC.e`) intact.
const TOKEN_ID_SEQUENCE_SUFFIX
  = /^(.+\/[^/.]+\.[^/]+)\.(?:[0-9a-hjkmnp-tv-z]{7}|[0-9a-hjkmnp-tv-z]{13})$/;

export function normalizeTokenDenom(denom: string): string {
  const matched = TOKEN_ID_SEQUENCE_SUFFIX.exec(denom);
  return matched ? matched[1] : denom;
}

function functionTitle(historyItem: TransactionHistoryItem): string {
  const message = historyItem.func?.[0];
  return message?.funcType || titleFromMessageType(message?.messageType);
}

const GNOSWAP_ROUTER_PATH = /^gno\.land\/r\/gnoswap\/(?:v\d+\/)?router$/;
const WUGNOT_PATH = /^gno\.land\/r\/(?:gnoland|demo)\/wugnot$/;

/** A GnoSwap swap, alone or with only the wraps and approvals that it needs. */
function isGnoSwapSwap({ func }: TransactionHistoryItem): boolean {
  const isSwap = ({ pkgPath, funcType }: TransactionHistoryItem['func'][number]): boolean =>
    GNOSWAP_ROUTER_PATH.test(pkgPath ?? '') && /SwapRoute$/.test(funcType ?? '');
  const calls = func ?? [];
  return calls.some(isSwap) && calls.every(call =>
    isSwap(call) || call.funcType === 'Approve'
    || (WUGNOT_PATH.test(call.pkgPath ?? '') && ['Deposit', 'Withdraw'].includes(call.funcType)));
}

export class TransactionHistoryMapper {
  public static queryToDisplay(
    transactions: TransactionInfo[],
  ): { title: string; transactions: TransactionInfo[] }[] {
    const initValue: { title: string; transactions: TransactionInfo[] }[] = [];

    return transactions.reduce(
      (accum: { title: string; transactions: TransactionInfo[] }[], current) => {
        const title = getDateText(current.date.slice(0, 10));
        const accumIndex = accum.findIndex(item => item.title === title);
        if (accumIndex < 0) {
          accum.push({
            title,
            transactions: [current],
          });
        }
        else {
          accum[accumIndex].transactions.push(current);
        }
        return accum;
      },
      initValue,
    );
  }

  public static fromResponse(
    response: TransactionHistoryResponse | null,
    callerAddress: string,
  ): TransactionWithPageInfo {
    if (!response) {
      return {
        page: {
          hasNext: false,
          cursor: null,
        },
        transactions: [],
      };
    }

    const { page, items } = response;
    const mappedTxs = items.map(item =>
      TransactionHistoryMapper.mappedHistoryItem(item, callerAddress),
    );
    return {
      page,
      transactions: mappedTxs,
    };
  }

  private static mappedHistoryItem(
    historyItem: TransactionHistoryItem,
    callerAddress: string,
  ): TransactionInfo {
    const mapped = TransactionHistoryMapper.mappedHistoryItemByType(historyItem, callerAddress);

    // Session attribution is carried by the transaction itself, so it holds
    // regardless of which account is currently selected — a session-signed tx
    // shows its master (callerAddress) / session (sessionAddress) pair even when
    // viewed from the master account's history.
    return {
      ...mapped,
      amount: {
        ...mapped.amount,
        denom: normalizeTokenDenom(mapped.amount.denom),
      },
      ...(isGnoSwapSwap(historyItem) ? { title: 'Swap', typeName: 'Swap' } : {}),
      ...calledRealmsOf(historyItem, callerAddress),
      callerAddress: historyItem.callerAddress || '',
      sessionAddress: historyItem.sessionAddress || '',
    };
  }

  private static mappedHistoryItemByType(
    historyItem: TransactionHistoryItem,
    callerAddress: string,
  ): TransactionInfo {
    if (historyItem.messageCount > 1) {
      return TransactionHistoryMapper.mappedHistoryItemMultiCall(historyItem, callerAddress);
    }

    if (isHistoryItemBankMsgSend(historyItem)) {
      return TransactionHistoryMapper.mappedBankMsgSend(historyItem, callerAddress);
    }

    if (isHistoryItemGRC20Transfer(historyItem)) {
      return {
        ...TransactionHistoryMapper.mappedBankMsgSend(historyItem, callerAddress),
        isTokenTransfer: true,
      };
    }

    if (isHistoryItemVmMCall(historyItem)) {
      return TransactionHistoryMapper.mappedHistoryItemVmMCall(historyItem, callerAddress);
    }

    if (isHistoryItemVmMAddPkg(historyItem)) {
      return TransactionHistoryMapper.mappedHistoryItemVmMAddPkg(historyItem);
    }

    if (isHistoryItemSession(historyItem)) {
      return TransactionHistoryMapper.mappedHistoryItemSession(historyItem);
    }

    if (isHistoryItemPackageApproval(historyItem)) {
      return TransactionHistoryMapper.mappedHistoryItemPackageApproval(historyItem);
    }

    if (isHistoryItemVmMRun(historyItem)) {
      return TransactionHistoryMapper.mappedHistoryItemVmMRun(historyItem);
    }

    return TransactionHistoryMapper.mappedHistoryItemDefault(historyItem);
  }

  private static mappedHistoryItemMultiCall(
    historyItem: TransactionHistoryItem,
    callerAddress: string,
  ): TransactionInfo {
    const isReceived = historyItem.toAddress === callerAddress;

    let valueType: 'BLUR' | 'DEFAULT' | 'ACTIVE' = 'BLUR';

    if (historyItem.successYn) {
      valueType = isReceived ? 'ACTIVE' : 'DEFAULT';
    }

    const message = historyItem.func?.[0];

    return {
      hash: toHexHash(historyItem.txHash),
      logo: '',
      type: 'MULTI_CONTRACT_CALL',
      status: historyItem.successYn ? 'SUCCESS' : 'FAIL',
      typeName: message.funcType || titleFromMessageType(message.messageType),
      storageDeposit: historyItem.storageDeposit,
      title: functionTitle(historyItem),
      extraInfo: `+${historyItem.messageCount - 1}`,
      amount: {
        value: '',
        denom: '',
      },
      to:
        !isReceived && historyItem.toAddress
          ? `${formatAddress(historyItem.toAddress, 4)}`
          : undefined,
      from:
        isReceived && historyItem.fromAddress
          ? `${formatAddress(historyItem.fromAddress, 4)}`
          : undefined,
      originTo: historyItem.toAddress || '',
      originFrom: historyItem.fromAddress || '',
      valueType,
      date: dateToLocal(historyItem.timestamp).value,
      networkFee: {
        value: `${historyItem.fee.value || '0'}`,
        denom: `${historyItem.fee.denom}`,
      },
    };
  }

  private static mappedBankMsgSend(
    historyItem: TransactionHistoryItem,
    callerAddress: string,
  ): TransactionInfo {
    const isReceived = historyItem.toAddress === callerAddress;
    const functionName = isReceived ? 'Receive' : 'Send';

    let valueType: 'BLUR' | 'DEFAULT' | 'ACTIVE' = 'BLUR';

    if (historyItem.successYn) {
      valueType = isReceived ? 'ACTIVE' : 'DEFAULT';
    }

    // Show the counterparty: on a Send the recipient (To), on a Receive the
    // sender (From). Direction is derived from the queried account, so keying the
    // label off isReceived keeps it correct for both bank sends and GRC20 transfers.
    const description = isReceived
      ? `From: ${formatAddress(historyItem.fromAddress, 4)}`
      : `To: ${formatAddress(historyItem.toAddress, 4)}`;

    const amount = isReceived ? historyItem.amountIn : historyItem.amountOut;

    return {
      hash: toHexHash(historyItem.txHash),
      logo: '',
      type: 'TRANSFER',
      typeName: functionName,
      storageDeposit: historyItem.storageDeposit,
      status: historyItem.successYn ? 'SUCCESS' : 'FAIL',
      title: functionName,
      description,
      amount: {
        value: `${amount.value || '0'}`,
        denom: amount.denom || 'ugnot',
      },
      to:
        !isReceived && historyItem.toAddress
          ? `${formatAddress(historyItem.toAddress, 4)}`
          : undefined,
      from:
        isReceived && historyItem.fromAddress
          ? `${formatAddress(historyItem.fromAddress, 4)}`
          : undefined,
      originTo: historyItem.toAddress || '',
      originFrom: historyItem.fromAddress || '',
      valueType,
      date: dateToLocal(historyItem.timestamp).value,
      networkFee: {
        value: `${historyItem.fee.value || '0'}`,
        denom: `${historyItem.fee.denom}`,
      },
    };
  }

  private static mappedHistoryItemVmMCall(
    historyItem: TransactionHistoryItem,
    callerAddress: string,
  ): TransactionInfo {
    const isTransfer = historyItem.isGRC20Transfer;
    const isReceived = historyItem.toAddress === callerAddress;
    const functionName = isTransfer
      ? isReceived
        ? 'Receive'
        : 'Send'
      : functionTitle(historyItem);

    let valueType: 'BLUR' | 'DEFAULT' | 'ACTIVE' = 'BLUR';

    if (historyItem.successYn) {
      valueType = 'DEFAULT';

      if (isTransfer) {
        valueType = isReceived ? 'ACTIVE' : 'DEFAULT';
      }
    }

    const transactionType = isTransfer ? 'TRANSFER' : 'CONTRACT_CALL';

    const amount = isTransfer && isReceived ? historyItem.amountIn : historyItem.amountOut;

    return {
      hash: toHexHash(historyItem.txHash),
      logo: '',
      type: transactionType,
      typeName: 'Contract Interaction',
      storageDeposit: historyItem.storageDeposit,
      status: historyItem.successYn ? 'SUCCESS' : 'FAIL',
      title: functionName,
      amount: {
        value: `${amount.value || '0'}`,
        denom: amount.denom || '',
      },
      valueType,
      description: isTransfer
        ? isReceived
          ? `From: ${formatAddress(historyItem.fromAddress, 4)}`
          : `To: ${formatAddress(historyItem.toAddress, 4)}`
        : '',
      to: isTransfer && !isReceived ? `${formatAddress(historyItem.toAddress, 4)}` : undefined,
      from: isTransfer && isReceived ? `${formatAddress(historyItem.fromAddress, 4)}` : undefined,
      originTo: historyItem.toAddress || '',
      originFrom: historyItem.fromAddress || '',
      date: dateToLocal(historyItem.timestamp).value,
      networkFee: {
        value: `${historyItem.fee.value || '0'}`,
        denom: `${historyItem.fee.denom}`,
      },
    };
  }

  private static mappedHistoryItemVmMAddPkg(historyItem: TransactionHistoryItem): TransactionInfo {
    let valueType: 'BLUR' | 'DEFAULT' | 'ACTIVE' = 'BLUR';

    if (historyItem.successYn) {
      valueType = 'DEFAULT';
    }
    return {
      hash: toHexHash(historyItem.txHash),
      logo: '',
      type: 'ADD_PACKAGE',
      status: historyItem.successYn ? 'SUCCESS' : 'FAIL',
      typeName: 'Add Package',
      storageDeposit: historyItem.storageDeposit,
      title: 'AddPkg',
      amount: {
        value: `${historyItem.amountIn.value || '0'}`,
        denom: historyItem.amountIn.denom || 'ugnot',
      },
      valueType,
      date: dateToLocal(historyItem.timestamp).value,
      networkFee: {
        value: `${historyItem.fee.value || '0'}`,
        denom: `${historyItem.fee.denom}`,
      },
    };
  }

  private static mappedHistoryItemSession(historyItem: TransactionHistoryItem): TransactionInfo {
    const valueType = historyItem.successYn ? 'DEFAULT' : 'BLUR';

    const sessionTitleMap: Record<string, string> = {
      '/auth.m_create_session': 'Create Session',
      '/auth.m_revoke_session': 'Revoke Session',
      '/auth.m_revoke_all_sessions': 'Revoke All Sessions',
    };
    const messageType = historyItem.func[0].messageType;
    const title = sessionTitleMap[messageType] ?? historyItem.func[0].funcType;

    return {
      hash: toHexHash(historyItem.txHash),
      logo: '',
      type: 'CONTRACT_CALL',
      status: historyItem.successYn ? 'SUCCESS' : 'FAIL',
      typeName: 'Session Account',
      storageDeposit: historyItem.storageDeposit,
      title,
      amount: {
        value: '0',
        denom: 'ugnot',
      },
      valueType,
      date: dateToLocal(historyItem.timestamp).value,
      networkFee: {
        value: `${historyItem.fee.value || '0'}`,
        denom: `${historyItem.fee.denom}`,
      },
    };
  }

  private static mappedHistoryItemPackageApproval(
    historyItem: TransactionHistoryItem,
  ): TransactionInfo {
    const valueType = historyItem.successYn ? 'DEFAULT' : 'BLUR';
    const messageType = historyItem.func[0].messageType;

    return {
      hash: toHexHash(historyItem.txHash),
      logo: '',
      type: 'CONTRACT_CALL',
      typeName: 'Package Approval',
      storageDeposit: historyItem.storageDeposit,
      status: historyItem.successYn ? 'SUCCESS' : 'FAIL',
      title: PACKAGE_APPROVAL_TITLE_MAP[messageType],
      amount: {
        value: `${historyItem.amountIn.value || '0'}`,
        denom: historyItem.amountIn.denom || 'ugnot',
      },
      valueType,
      date: dateToLocal(historyItem.timestamp).value,
      networkFee: {
        value: `${historyItem.fee.value || '0'}`,
        denom: `${historyItem.fee.denom}`,
      },
    };
  }

  private static mappedHistoryItemVmMRun(historyItem: TransactionHistoryItem): TransactionInfo {
    const valueType = historyItem.successYn ? 'DEFAULT' : 'BLUR';

    return {
      hash: toHexHash(historyItem.txHash),
      logo: '',
      type: 'CONTRACT_CALL',
      typeName: 'Contract Interaction',
      storageDeposit: historyItem.storageDeposit,
      status: historyItem.successYn ? 'SUCCESS' : 'FAIL',
      title: 'Run',
      amount: {
        value: `${historyItem.amountOut.value || '0'}`,
        denom: historyItem.amountOut.denom || 'ugnot',
      },
      valueType,
      date: dateToLocal(historyItem.timestamp).value,
      networkFee: {
        value: `${historyItem.fee.value || '0'}`,
        denom: `${historyItem.fee.denom}`,
      },
    };
  }

  private static mappedHistoryItemDefault(historyItem: TransactionHistoryItem): TransactionInfo {
    const valueType = historyItem.successYn ? 'DEFAULT' : 'BLUR';
    return {
      hash: toHexHash(historyItem.txHash),
      logo: '',
      type: 'CONTRACT_CALL',
      typeName: 'Contract Interaction',
      storageDeposit: historyItem.storageDeposit,
      status: historyItem.successYn ? 'SUCCESS' : 'FAIL',
      title: functionTitle(historyItem),
      amount: {
        value: `${historyItem.amountIn.value || '0'}`,
        denom: historyItem.amountIn.denom || 'ugnot',
      },
      valueType,
      date: dateToLocal(historyItem.timestamp).value,
      networkFee: {
        value: `${historyItem.fee.value || '0'}`,
        denom: `${historyItem.fee.denom}`,
      },
    };
  }
}
