#import <AdenaMobileSpecs/AdenaMobileSpecs.h>

#import "AdenaStrictHttpRequest.h"

// TurboModule `AdenaStrictHttp` (registered through codegenConfig.ios.modulesProvider).
// For requests whose body must not reach any URL but the one given, e.g. a signed tx.
@interface AdenaStrictHttp : NativeAdenaStrictHttpSpecBase <NativeAdenaStrictHttpSpec>
@end

@implementation AdenaStrictHttp

+ (NSString *)moduleName
{
  return @"AdenaStrictHttp";
}

- (std::shared_ptr<facebook::react::TurboModule>)getTurboModule:(const facebook::react::ObjCTurboModule::InitParams &)params
{
  return std::make_shared<facebook::react::NativeAdenaStrictHttpSpecJSI>(params);
}

- (void)postJson:(NSString *)url
            body:(NSString *)body
       timeoutMs:(double)timeoutMs
         resolve:(RCTPromiseResolveBlock)resolve
          reject:(RCTPromiseRejectBlock)reject
{
  NSURL *target = [NSURL URLWithString:url];
  NSString *scheme = target.scheme.lowercaseString;

  if (!target.host || !([scheme isEqualToString:@"https"] || [scheme isEqualToString:@"http"])) {
    reject(@"E_URL", @"Invalid URL", nil);
    return;
  }

  [AdenaStrictHttpRequest postJson:target
                              body:body
                           timeout:MAX(timeoutMs, 1000) / 1000.0
                        completion:^(NSInteger status, NSString *responseBody, NSError *error) {
                          if (error) {
                            reject(@"E_NETWORK", error.localizedDescription, error);
                          } else {
                            resolve(@{ @"status" : @(status), @"body" : responseBody ?: @"" });
                          }
                        }];
}

@end
