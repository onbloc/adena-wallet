import { readArtifact } from '../artifact';
import { AlternativesCard, parseAlternatives } from './alternatives';
import { BalanceShortfallCard, parseBalanceShortfall } from './balance-shortfall';
import { DepositAddressCard, parseDepositAddress } from './deposit-address';
import { ExchangesCard, parseExchanges } from './exchanges';
import { InputRequestCard, parseInputRequest } from './input-request';
import { InsufficientBalanceCard, parseInsufficientBalance } from './insufficient-balance';
import { CardOwner, CardParser } from './parser';
import { parseRealms, RealmsCard } from './realms';
import { parseSchedule, ScheduleCard } from './schedule';
import { parseTokenPrice, TokenPriceCard } from './token-price';
import { parseVerificationStopped, VerificationStoppedCard } from './verification-stopped';

/** To add a card, add its type here and its parser below. */
export type AnswerCard
  = | InsufficientBalanceCard
    | DepositAddressCard
    | TokenPriceCard
    | ExchangesCard
    | RealmsCard
    | InputRequestCard
    | ScheduleCard
    | BalanceShortfallCard
    | VerificationStoppedCard
    | AlternativesCard;
export type AnswerCardKind = AnswerCard['kind'];
export type AnswerCardOf<Kind extends AnswerCardKind> = Extract<AnswerCard, { kind: Kind }>;

const parsers: { [Kind in AnswerCardKind]: CardParser<AnswerCardOf<Kind>> } = {
  insufficient_balance: parseInsufficientBalance,
  deposit_address: parseDepositAddress,
  token_price: parseTokenPrice,
  exchanges: parseExchanges,
  realms: parseRealms,
  input_request: parseInputRequest,
  schedule: parseSchedule,
  balance_shortfall: parseBalanceShortfall,
  verification_stopped: parseVerificationStopped,
  alternatives: parseAlternatives,
};

/** Every card this package can read. */
export const ANSWER_CARD_KINDS = Object.keys(parsers) as readonly AnswerCardKind[];

/**
 * Reads the card of a tool result. Null for a card that is unknown, invalid or
 * of another chain or account: the answer's text is enough without it.
 */
export const readAnswerCard = (message: unknown, identity: CardOwner): AnswerCard | null => {
  const artifact = readArtifact(message);
  const kind = ANSWER_CARD_KINDS.find(known => known === artifact?.kind);
  if (!artifact || !kind || artifact.chain_id !== identity.chainId) return null;
  return parsers[kind](artifact, identity);
};
