import { EventKeyType } from '@common/constants/event-key.constant';

type StatusType = 'event';

interface Message {
  code: number;
  description: string;
}

const MESSAGE_TYPES: { [key in EventKeyType]: Message } = {
  changedAccount: {
    code: 0,
    description: 'Account has been successfully changed.',
  },
  changedNetwork: {
    code: 0,
    description: 'Network has been successfully changed.',
  },
};

export interface EventMessageData {
  code: number;
  key?: string;
  hostname?: string;
  protocol?: string;
  type: EventKeyType;
  status: StatusType;
  message: string;
  data: any;
}

export class EventMessage {
  private key: string;

  private code: number;

  private type: EventKeyType;

  private status: StatusType;

  private description: string;

  private data: any;

  constructor(messageKey: EventKeyType, status?: StatusType, data?: any, key?: string) {
    const { code, description } = MESSAGE_TYPES[messageKey];
    this.key = key ?? '';
    this.code = code;
    this.type = messageKey;
    this.status = status ?? 'event';
    this.description = description;
    this.data = data;
  }

  public get message(): EventMessageData {
    return {
      key: this.key,
      code: this.code,
      status: this.status,
      type: this.type,
      message: this.description,
      data: this.data,
    };
  }

  public getCode = (): number => {
    return this.code;
  };

  public getType = (): 'changedAccount' | 'changedNetwork' => {
    return this.type;
  };

  public getStatus = (): 'event' => {
    return this.status;
  };

  public getDescription = (): string => {
    return this.description;
  };

  public getData = (): any => {
    return this.data;
  };

  /** `target` binds the event to the page it was meant for; see `isEventForPage`. */
  public static event = (
    messageKey: EventKeyType,
    data?: any,
    target?: EventPage,
  ): EventMessageData => {
    return { ...new EventMessage(messageKey, 'event', data).message, ...target };
  };
}

type EventPage = { protocol: string; hostname: string };

/**
 * Whether the page the content script runs in is the one the event was meant
 * for. The tab may have navigated between the sender's site check and delivery.
 */
export const isEventForPage = (message: EventMessageData, page: EventPage): boolean =>
  !!message.protocol
  && !!message.hostname
  && message.protocol === page.protocol
  && message.hostname === page.hostname;
