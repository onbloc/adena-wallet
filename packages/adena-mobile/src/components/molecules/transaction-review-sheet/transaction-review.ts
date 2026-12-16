import { FeeSelectorProps } from '../fee-selector';
import { TransactionReview } from './transaction-review-sheet';

const fromWallet = (name?: string): TransactionReview['rows'] => name ? [{ label: 'From wallet', value: name, emphasis: true }] : [];

export interface TransferReviewData {
  // e.g. "1 GNOT", and the bare number and symbol it is made of.
  amountLabel: string;
  amountValue: string;
  symbol: string;
  amountFiatLabel?: string;
  recipientName?: string;
  recipientAddress: string;
  // The sending account's name.
  fromName?: string;
  networkName: string;
  memo?: string;
  // Contract of a GRC20 token, shown so the user can tell look-alike tokens apart.
  tokenRealm?: string;
  totalLabel?: string;
  totalFiatLabel?: string;
  // The refundable deposit the chain holds for new storage, in the native coin (e.g. "0.01 GNOT"), when there is one.
  storageDeposit?: string;
  fee: FeeSelectorProps;
}

const storageRows = (storageDeposit?: string): TransactionReview['rows'] =>
  storageDeposit ? [{ label: 'Storage deposit', value: storageDeposit, emphasis: true }] : [];

// A token transfer as the shared transaction review shows it, like the Send flow's own review.
export const toTransferReview = (data: TransferReviewData): TransactionReview => ({
  title: 'Review send',
  confirmLabel: `Send ${data.amountLabel}`,
  headline: { caption: 'You send', value: data.amountValue, unit: data.symbol, sublabel: data.amountFiatLabel },
  recipient: { name: data.recipientName, address: data.recipientAddress },
  rows: [
    ...fromWallet(data.fromName),
    { label: 'Network', value: data.networkName, emphasis: true },
    ...(data.memo ? [{ label: 'Memo', value: data.memo, multiline: true }] : []),
    ...(data.tokenRealm ? [{ label: 'Token realm', value: data.tokenRealm, multiline: true }] : []),
    ...storageRows(data.storageDeposit),
  ],
  totalLabel: data.totalLabel,
  totalFiatLabel: data.totalFiatLabel,
  fee: data.fee,
});

export interface ApprovalReviewData {
  amountLabel: string;
  amountValue: string;
  symbol: string;
  spenderName?: string;
  spenderAddress: string;
  fromName?: string;
  networkName: string;
  // Contract of the GRC20 token, shown so the user can tell look-alike tokens apart.
  tokenRealm?: string;
  storageDeposit?: string;
  fee: FeeSelectorProps;
}

// A token allowance as the shared transaction review shows it: what the spender may use, and who it is.
export const toApprovalReview = (data: ApprovalReviewData): TransactionReview => ({
  title: 'Review approval',
  confirmLabel: `Approve ${data.amountLabel}`,
  headline: { caption: 'You approve', value: data.amountValue, unit: data.symbol },
  recipient: { label: 'Spender', name: data.spenderName, address: data.spenderAddress },
  rows: [
    ...fromWallet(data.fromName),
    { label: 'Network', value: data.networkName, emphasis: true },
    ...(data.tokenRealm ? [{ label: 'Token realm', value: data.tokenRealm, multiline: true }] : []),
    { label: 'Allowance', value: 'Replaces an earlier approval for this spender and token', multiline: true },
    ...storageRows(data.storageDeposit),
  ],
  fee: data.fee,
});

export interface RealmCallReviewData {
  func: string;
  pkgPath: string;
  args: { name: string; type: string; value: string }[];
  // Coins sent along, already formatted; empty when none.
  attached?: string;
  fromName?: string;
  networkName: string;
  fee: FeeSelectorProps;
}

// A realm call as the shared transaction review shows it: the function as the headline, then every value the user signs.
export const toRealmCallReview = (data: RealmCallReviewData): TransactionReview => ({
  title: 'Review transaction',
  confirmLabel: 'Confirm',
  headline: { caption: 'You call', value: data.func, sublabel: data.pkgPath },
  rows: [
    ...fromWallet(data.fromName),
    { label: 'Network', value: data.networkName, emphasis: true },
    ...data.args.map(arg => ({ label: `${arg.name} · ${arg.type}`, value: arg.value, multiline: true })),
    ...(data.attached ? [{ label: 'Attached coins', value: data.attached, emphasis: true }] : []),
  ],
  fee: data.fee,
});

export interface ActionReviewData {
  // e.g. "Create limit order".
  title: string;
  // What the user agrees to, then one line per message of the transaction, in order.
  rows: { label: string; value: string; multiline?: boolean }[];
  steps: string[];
  notices: string[];
  // Native coins the transaction spends itself (e.g. "1 GNOT" wrapped), already formatted; empty when none.
  nativeSend?: string;
  fromName?: string;
  networkName: string;
  storageDeposit?: string;
  fee: FeeSelectorProps;
}

// A GnoSwap order or liquidity action as the shared transaction review shows it: every verified detail, each step the
// one signature covers, and every warning.
export const toActionReview = (data: ActionReviewData): TransactionReview => ({
  title: data.title,
  confirmLabel: 'Confirm',
  headline: { caption: 'You sign', value: data.title },
  rows: [
    ...fromWallet(data.fromName),
    { label: 'Network', value: data.networkName, emphasis: true },
    ...data.rows,
    ...(data.nativeSend ? [{ label: 'Sends', value: data.nativeSend, emphasis: true }] : []),
    ...data.steps.map((step, index) => ({ label: `Step ${index + 1}`, value: step, multiline: true })),
    ...storageRows(data.storageDeposit),
  ],
  notices: data.notices,
  fee: data.fee,
});
