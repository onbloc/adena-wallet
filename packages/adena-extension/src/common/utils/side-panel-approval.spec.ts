import { isApprovalActedOn, markApprovalActedOn } from './approval-response';
import {
  beginAnsweringApproval,
  closeApprovalSurface,
  closeIfPopupActedOn,
  isApprovalSuperseded,
  leaveIfApprovalEnded,
  setSidePanelApprovalActiveKeyReader,
  setSidePanelApprovalCloser,
  setSidePanelApprovalReserver,
} from './side-panel-approval';

describe('closeApprovalSurface', () => {
  beforeEach(() => {
    window.close = vi.fn();
  });

  afterEach(() => {
    setSidePanelApprovalCloser(null);
    window.history.replaceState(null, '', '/');
  });

  it('closes the popup window', () => {
    window.history.replaceState(null, '', '/popup.html');
    closeApprovalSurface();
    expect(window.close).toHaveBeenCalled();
  });

  it('leaves the approval screen in the side panel instead of closing it', () => {
    const closer = vi.fn();
    setSidePanelApprovalCloser(closer);
    window.history.replaceState(null, '', '/sidepanel.html');

    closeApprovalSurface('k1');

    expect(closer).toHaveBeenCalledWith('k1');
    expect(window.close).not.toHaveBeenCalled();
  });
});

describe('leaveIfApprovalEnded', () => {
  afterEach(() => {
    setSidePanelApprovalCloser(null);
    setSidePanelApprovalActiveKeyReader(null);
    window.history.replaceState(null, '', '/');
  });

  it('lets a popup window act on its request', () => {
    window.history.replaceState(null, '', '/popup.html');
    setSidePanelApprovalActiveKeyReader(() => null);

    expect(leaveIfApprovalEnded('k1')).toBe(false);
  });

  it('lets the side panel act while the background still holds the request', () => {
    window.history.replaceState(null, '', '/sidepanel.html');
    setSidePanelApprovalActiveKeyReader(() => 'k1');

    expect(leaveIfApprovalEnded('k1')).toBe(false);
  });

  it('leaves a side panel approval whose request already ended', () => {
    const closer = vi.fn();
    window.history.replaceState(null, '', '/sidepanel.html');
    setSidePanelApprovalCloser(closer);
    setSidePanelApprovalActiveKeyReader(() => 'k2');

    expect(leaveIfApprovalEnded('k1')).toBe(true);
    expect(closer).toHaveBeenCalledWith('k1');
  });

  it('does not end the active approval when the screen has no request key', () => {
    const closer = vi.fn();
    window.history.replaceState(null, '', '/sidepanel.html');
    setSidePanelApprovalCloser(closer);
    setSidePanelApprovalActiveKeyReader(() => 'k1');

    expect(leaveIfApprovalEnded(undefined)).toBe(false);
    expect(closer).not.toHaveBeenCalled();
  });
});

describe('beginAnsweringApproval', () => {
  const closer = vi.fn();
  const reserver = vi.fn(async (_key: string): Promise<boolean> => true);

  beforeEach(() => {
    closer.mockClear();
    reserver.mockReset().mockImplementation(async () => true);
    window.history.replaceState(null, '', '/sidepanel.html');
    setSidePanelApprovalCloser(closer);
    setSidePanelApprovalReserver(reserver);
  });

  afterEach(() => {
    setSidePanelApprovalCloser(null);
    setSidePanelApprovalActiveKeyReader(null);
    setSidePanelApprovalReserver(null);
    window.history.replaceState(null, '', '/');
  });

  it('proceeds once the background reserved the request', async () => {
    setSidePanelApprovalActiveKeyReader(() => 'k1');

    expect(await beginAnsweringApproval('k1')).toBe(true);
    expect(reserver).toHaveBeenCalledWith('k1');
    expect(closer).not.toHaveBeenCalled();
  });

  it('leaves the screen when the background refused, e.g. it already replaced the request', async () => {
    setSidePanelApprovalActiveKeyReader(() => 'k1');
    reserver.mockImplementation(async () => false);

    expect(await beginAnsweringApproval('k1')).toBe(false);
    expect(closer).toHaveBeenCalledWith('k1');
  });

  it('leaves a request that ended during signing without asking the background', async () => {
    setSidePanelApprovalActiveKeyReader(() => null);

    expect(await beginAnsweringApproval('k1')).toBe(false);
    expect(reserver).not.toHaveBeenCalled();
    expect(closer).toHaveBeenCalledWith('k1');
  });

  it('proceeds in a popup window without a reservation', async () => {
    window.history.replaceState(null, '', '/popup.html');
    setSidePanelApprovalActiveKeyReader(() => null);

    expect(await beginAnsweringApproval('k1')).toBe(true);
    expect(reserver).not.toHaveBeenCalled();
  });
});

describe('isApprovalSuperseded', () => {
  afterEach(() => {
    setSidePanelApprovalActiveKeyReader(null);
    window.history.replaceState(null, '', '/');
  });

  it('is true once the side panel holds a different request', () => {
    window.history.replaceState(null, '', '/sidepanel.html');
    setSidePanelApprovalActiveKeyReader(() => 'k2');

    expect(isApprovalSuperseded('k1')).toBe(true);
    expect(isApprovalSuperseded('k2')).toBe(false);
  });

  it('is false when no request is active, e.g. after the connection dropped', () => {
    window.history.replaceState(null, '', '/sidepanel.html');
    setSidePanelApprovalActiveKeyReader(() => null);

    expect(isApprovalSuperseded('k1')).toBe(false);
  });

  it('is false in a popup window', () => {
    window.history.replaceState(null, '', '/popup.html');
    setSidePanelApprovalActiveKeyReader(() => 'k2');

    expect(isApprovalSuperseded('k1')).toBe(false);
  });
});

describe('a request a popup already acted on', () => {
  beforeEach(() => {
    window.close = vi.fn();
    window.sessionStorage.clear();
  });

  afterEach(() => {
    window.sessionStorage.clear();
    setSidePanelApprovalCloser(null);
    setSidePanelApprovalActiveKeyReader(null);
    setSidePanelApprovalReserver(null);
    window.history.replaceState(null, '', '/');
  });

  it('is recorded when a popup begins answering, and refused after that', async () => {
    window.history.replaceState(null, '', '/popup.html');

    await expect(beginAnsweringApproval('k1')).resolves.toBe(true);
    expect(isApprovalActedOn('k1')).toBe(true);
    expect(window.close).not.toHaveBeenCalled();

    // Reached again with the back button or a reload.
    expect(closeIfPopupActedOn('k1')).toBe(true);
    expect(leaveIfApprovalEnded('k1')).toBe(true);
    await expect(beginAnsweringApproval('k1')).resolves.toBe(false);
    expect(window.close).toHaveBeenCalledTimes(3);

    expect(leaveIfApprovalEnded('k2')).toBe(false);
  });

  it('does not touch the side panel, which follows the request the background holds', async () => {
    window.history.replaceState(null, '', '/sidepanel.html');
    const closer = vi.fn();
    setSidePanelApprovalCloser(closer);
    setSidePanelApprovalActiveKeyReader(() => 'k1');
    setSidePanelApprovalReserver(async () => true);
    // A dApp that reuses a key: an earlier request with it was acted on.
    markApprovalActedOn('k1');

    expect(closeIfPopupActedOn('k1')).toBe(false);
    await expect(beginAnsweringApproval('k1')).resolves.toBe(true);
    expect(closer).not.toHaveBeenCalled();
    expect(window.close).not.toHaveBeenCalled();
  });
});
