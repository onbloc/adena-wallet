// Message type URLs follow the names the Adena extension exposes to dApps.
export const GnoMessageType = {
  BANK_MSG_SEND: '/bank.MsgSend',
  VM_CALL: '/vm.m_call',
  VM_ADDPKG: '/vm.m_addpkg',
  VM_RUN: '/vm.m_run',
  AUTH_CREATE_SESSION: '/auth.m_create_session',
  AUTH_REVOKE_SESSION: '/auth.m_revoke_session',
} as const;

export type GnoMessageType = (typeof GnoMessageType)[keyof typeof GnoMessageType];

export interface GnoMemPackage {
  name: string;
  path: string;
  files: { name: string; body: string }[];
}

export interface BankSendValue {
  from_address: string;
  to_address: string;
  amount: string;
}

export interface VmCallValue {
  caller: string;
  send: string;
  max_deposit: string;
  pkg_path: string;
  func: string;
  args: string[] | null;
}

export interface VmAddPackageValue {
  creator: string;
  send: string;
  max_deposit: string;
  package: GnoMemPackage;
}

export interface VmRunValue {
  caller: string;
  send: string;
  max_deposit: string;
  package: GnoMemPackage;
}

interface SessionKeyValue {
  creator: string;
  // Compressed secp256k1 bytes; wrapped as a TM2 Any when encoding.
  session_key: Uint8Array;
}

interface CreateSessionValue extends SessionKeyValue {
  expires_at: number;
  allow_paths: string[];
  spend_limit: string;
}

export type GnoMessage
  = | { type: typeof GnoMessageType.BANK_MSG_SEND; value: BankSendValue }
    | { type: typeof GnoMessageType.VM_CALL; value: VmCallValue }
    | { type: typeof GnoMessageType.VM_ADDPKG; value: VmAddPackageValue }
    | { type: typeof GnoMessageType.VM_RUN; value: VmRunValue }
    | { type: typeof GnoMessageType.AUTH_CREATE_SESSION; value: CreateSessionValue }
    | { type: typeof GnoMessageType.AUTH_REVOKE_SESSION; value: SessionKeyValue };
