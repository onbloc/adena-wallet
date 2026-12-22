#import <AdenaMobileSpecs/AdenaMobileSpecs.h>
#import <sys/sysctl.h>
#import <time.h>

// TurboModule `AdenaMonotonicClock` (registered through codegenConfig.ios.modulesProvider).
@interface AdenaMonotonicClock : NativeAdenaMonotonicClockSpecBase <NativeAdenaMonotonicClockSpec>
@end

@implementation AdenaMonotonicClock

+ (NSString *)moduleName
{
  return @"AdenaMonotonicClock";
}

- (std::shared_ptr<facebook::react::TurboModule>)getTurboModule:(const facebook::react::ObjCTurboModule::InitParams &)params
{
  return std::make_shared<facebook::react::NativeAdenaMonotonicClockSpecJSI>(params);
}

// CLOCK_MONOTONIC_RAW keeps counting while the device sleeps; CLOCK_UPTIME_RAW and systemUptime do not.
- (NSNumber *)elapsedRealtimeMs
{
  return @(clock_gettime_nsec_np(CLOCK_MONOTONIC_RAW) / 1000000);
}

// Empty when the sandbox refuses the read.
- (NSString *)bootId
{
  char uuid[64] = {0};
  size_t size = sizeof(uuid) - 1;

  if (sysctlbyname("kern.bootsessionuuid", uuid, &size, NULL, 0) != 0) {
    return @"";
  }

  return [NSString stringWithUTF8String:uuid] ?: @"";
}

@end
