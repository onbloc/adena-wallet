// Simulator test for AdenaStrictHttpRequest, driven by scripts/test-native-strict-http.sh.
// Usage: strict-http-request-test <url> <expected status>; exits 0 only when the 3xx comes back unfollowed.
#import <Foundation/Foundation.h>

#import "AdenaStrictHttpRequest.h"

int main(int argc, const char *argv[])
{
  @autoreleasepool {
    if (argc != 3) {
      fprintf(stderr, "usage: %s <url> <expected status>\n", argv[0]);
      return 2;
    }

    NSURL *url = [NSURL URLWithString:@(argv[1])];
    NSInteger expected = atoi(argv[2]);
    __block NSInteger status = -1;
    dispatch_semaphore_t done = dispatch_semaphore_create(0);

    [AdenaStrictHttpRequest postJson:url
                                body:@"{\"signed\":true}"
                             timeout:5
                          completion:^(NSInteger received, NSString *body, NSError *error) {
                            if (error) {
                              fprintf(stderr, "error: %s\n", error.localizedDescription.UTF8String);
                            }
                            status = received;
                            dispatch_semaphore_signal(done);
                          }];
    dispatch_semaphore_wait(done, dispatch_time(DISPATCH_TIME_NOW, 10 * NSEC_PER_SEC));
    printf("status %ld\n", (long)status);
    return status == expected ? 0 : 1;
  }
}
