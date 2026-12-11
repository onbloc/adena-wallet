import {
  closeApprovalSurface,
  leaveIfApprovalEnded,
  setSidePanelApprovalActiveCheck,
  setSidePanelApprovalCloser,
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
    setSidePanelApprovalActiveCheck(null);
    window.history.replaceState(null, '', '/');
  });

  it('lets a popup window act on its request', () => {
    window.history.replaceState(null, '', '/popup.html');
    setSidePanelApprovalActiveCheck(() => false);

    expect(leaveIfApprovalEnded('k1')).toBe(false);
  });

  it('lets the side panel act while the background still holds the request', () => {
    window.history.replaceState(null, '', '/sidepanel.html');
    setSidePanelApprovalActiveCheck(key => key === 'k1');

    expect(leaveIfApprovalEnded('k1')).toBe(false);
  });

  it('leaves a side panel approval whose request already ended', () => {
    const closer = vi.fn();
    window.history.replaceState(null, '', '/sidepanel.html');
    setSidePanelApprovalCloser(closer);
    setSidePanelApprovalActiveCheck(key => key === 'k2');

    expect(leaveIfApprovalEnded('k1')).toBe(true);
    expect(closer).toHaveBeenCalledWith('k1');
  });

  it('does not end the active approval when the screen has no request key', () => {
    const closer = vi.fn();
    window.history.replaceState(null, '', '/sidepanel.html');
    setSidePanelApprovalCloser(closer);
    setSidePanelApprovalActiveCheck(key => key === 'k1');

    expect(leaveIfApprovalEnded(undefined)).toBe(false);
    expect(closer).not.toHaveBeenCalled();
  });
});
