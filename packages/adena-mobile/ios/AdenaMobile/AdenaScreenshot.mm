#import <AdenaMobileSpecs/AdenaMobileSpecs.h>
#import <UIKit/UIKit.h>

// TurboModule `AdenaScreenshot` (registered through codegenConfig.ios.modulesProvider).
// iOS cannot block screenshots, so JS is told right after one was taken.
@interface AdenaScreenshot : NativeAdenaScreenshotSpecBase <NativeAdenaScreenshotSpec>
@end

@implementation AdenaScreenshot

+ (NSString *)moduleName
{
  return @"AdenaScreenshot";
}

- (instancetype)init
{
  if (self = [super init]) {
    [NSNotificationCenter.defaultCenter addObserver:self
                                           selector:@selector(userDidTakeScreenshot)
                                               name:UIApplicationUserDidTakeScreenshotNotification
                                             object:nil];
  }
  return self;
}

- (std::shared_ptr<facebook::react::TurboModule>)getTurboModule:(const facebook::react::ObjCTurboModule::InitParams &)params
{
  return std::make_shared<facebook::react::NativeAdenaScreenshotSpecJSI>(params);
}

- (void)userDidTakeScreenshot
{
  if (_eventEmitterCallback) {
    [self emitOnScreenshot];
  }
}

- (void)invalidate
{
  [NSNotificationCenter.defaultCenter removeObserver:self];
}

@end
