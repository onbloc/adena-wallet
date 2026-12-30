export interface TransactionWithPageInfo {
  page: {
    hasNext: boolean;
    cursor: string | null;
  };
  transactions: TransactionInfo[];
}

export interface TransactionInfo {
  hash: string;
  height?: number;
  logo: string;
  type: 'TRANSFER' | 'TRANSFER_GRC721' | 'ADD_PACKAGE' | 'CONTRACT_CALL' | 'MULTI_CONTRACT_CALL';
  typeName?: string;
  /** A GRC20 transfer reported by the API, whose amount can fall back to GNOT. */
  isTokenTransfer?: boolean;
  status: 'SUCCESS' | 'FAIL';
  title: string;
  description?: string;
  extraInfo?: string;
  storageDeposit?: {
    value: number;
    denom: string;
  };
  amount: {
    value: string;
    denom: string;
  };
  /** Realm paths this account called itself; absent when it signed no call. */
  calledRealms?: string[];
  /** The amount is in base units: no source knew the token's decimals. */
  amountUnresolved?: boolean;
  valueType: 'DEFAULT' | 'ACTIVE' | 'BLUR';
  date: string;
  from?: string;
  originFrom?: string;
  to?: string;
  originTo?: string;
  callerAddress?: string;
  sessionAddress?: string;
  networkFee?: {
    value: string;
    denom: string;
  };
}
