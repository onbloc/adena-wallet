import {
  beginAnsweringApproval,
  closeApprovalSurface,
  isApprovalSuperseded,
  leaveIfApprovalEnded,
  setSidePanelApprovalActiveKeyReader,
  setSidePanelApprovalAnsweredMarker,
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
  const marker = vi.fn();

  beforeEach(() => {
    closer.mockClear();
    marker.mockClear();
    window.history.replaceState(null, '', '/sidepanel.html');
    setSidePanelApprovalCloser(closer);
    setSidePanelApprovalAnsweredMarker(marker);
  });

  afterEach(() => {
    setSidePanelApprovalCloser(null);
    setSidePanelApprovalActiveKeyReader(null);
    setSidePanelApprovalAnsweredMarker(null);
    window.history.replaceState(null, '', '/');
  });

  it('marks a request the panel still holds as answered', () => {
    setSidePanelApprovalActiveKeyReader(() => 'k1');

    expect(beginAnsweringApproval('k1')).toBe(true);
    expect(marker).toHaveBeenCalledWith('k1');
    expect(closer).not.toHaveBeenCalled();
  });

  it('leaves a request that ended during signing without marking it', () => {
    setSidePanelApprovalActiveKeyReader(() => null);

    expect(beginAnsweringApproval('k1')).toBe(false);
    expect(marker).not.toHaveBeenCalled();
    expect(closer).toHaveBeenCalledWith('k1');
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
