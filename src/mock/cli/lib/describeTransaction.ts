import { TransactionType } from '../../../agent';
import type { PreparedTransaction } from '../../../agent';

export type TransactionDescription = {
  title: string;
  rows: [label: string, value: string][];
  /** Shown before signing when the transaction needs extra care. */
  warning?: string;
};

export const REALM_CALL_WARNING =
  'Realm function call. Check the realm, function and arguments before signing; no coins are attached.';

/** What the chat prints for a prepared transaction. */
export function describeTransaction(summary: PreparedTransaction['summary']): TransactionDescription {
  if (summary.type === TransactionType.RealmCall) {
    const rows: TransactionDescription['rows'] = [
      ['Caller', summary.from],
      ['Realm', summary.pkgPath],
      ['Function', summary.func],
      ...summary.args.map(({ name, type, value }): [string, string] => [`${name} (${type})`, value]),
      ['Chain', summary.chainId],
    ];
    return { title: 'Realm call prepared', rows, warning: REALM_CALL_WARNING };
  }
  const isTransfer = summary.type === TransactionType.Transfer;
  const rows: TransactionDescription['rows'] = [
    [isTransfer ? 'From' : 'Owner', summary.from],
    isTransfer ? ['To', summary.to] : ['Spender', summary.spender],
    ['Amount', `${summary.amount} ${summary.token}`],
  ];
  if (summary.packagePath) rows.push(['Token realm', summary.packagePath]);
  rows.push(['Chain', summary.chainId]);
  return { title: isTransfer ? 'Transfer prepared' : 'Approval prepared', rows };
}
