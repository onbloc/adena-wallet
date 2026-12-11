import { closeApprovalSurface, setSidePanelApprovalCloser } from './side-panel-approval';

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
