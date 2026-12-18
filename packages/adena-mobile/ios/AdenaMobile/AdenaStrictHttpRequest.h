#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

typedef void (^AdenaStrictHttpCompletion)(NSInteger status, NSString *_Nullable body, NSError *_Nullable error);

// POSTs JSON to exactly `url`: a redirect is refused, so the task completes with the 3xx and the body is never re-sent.
// Foundation only, so it also builds into the simulator test (scripts/test-native-strict-http.sh).
@interface AdenaStrictHttpRequest : NSObject

+ (void)postJson:(NSURL *)url body:(NSString *)body timeout:(NSTimeInterval)timeout completion:(AdenaStrictHttpCompletion)completion;

@end

NS_ASSUME_NONNULL_END
