#import <AdenaMobileSpecs/AdenaMobileSpecs.h>
#import <Foundation/Foundation.h>
// The generated Swift header also declares SceneDelegate, whose superclass it does not import.
#import <React-RCTAppDelegate/RCTDefaultReactNativeFactoryDelegate.h>

#import "AdenaMobile-Swift.h"

// TurboModule `AdenaLaunchNotification` (registered through codegenConfig.ios.modulesProvider).
// Hands JS the notification tap SceneDelegate captured from the scene's connection options.
@interface AdenaLaunchNotification : NativeAdenaLaunchNotificationSpecBase <NativeAdenaLaunchNotificationSpec>
@end

@implementation AdenaLaunchNotification

+ (NSString *)moduleName
{
  return @"AdenaLaunchNotification";
}

- (std::shared_ptr<facebook::react::TurboModule>)getTurboModule:(const facebook::react::ObjCTurboModule::InitParams &)params
{
  return std::make_shared<facebook::react::NativeAdenaLaunchNotificationSpecJSI>(params);
}

- (void)takeLaunchNotification:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject
{
  resolve([AdenaLaunchNotificationStore take]);
}

@end
