#import <AdenaMobileSpecs/AdenaMobileSpecs.h>

// One request on its own ephemeral session; the session keeps this delegate alive until it is invalidated.
@interface AdenaStrictHttpRequest : NSObject <NSURLSessionDataDelegate>
- (instancetype)initWithResolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject;
@end

@implementation AdenaStrictHttpRequest {
  RCTPromiseResolveBlock _resolve;
  RCTPromiseRejectBlock _reject;
  NSMutableData *_data;
  NSInteger _status;
}

- (instancetype)initWithResolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject
{
  if (self = [super init]) {
    _resolve = resolve;
    _reject = reject;
    _data = [NSMutableData data];
  }
  return self;
}

// Refusing the redirect completes the task with the 3xx response; the body is never re-sent.
- (void)URLSession:(NSURLSession *)session
                          task:(NSURLSessionTask *)task
    willPerformHTTPRedirection:(NSHTTPURLResponse *)response
                    newRequest:(NSURLRequest *)request
             completionHandler:(void (^)(NSURLRequest *))completionHandler
{
  completionHandler(nil);
}

- (void)URLSession:(NSURLSession *)session
              dataTask:(NSURLSessionDataTask *)dataTask
    didReceiveResponse:(NSURLResponse *)response
     completionHandler:(void (^)(NSURLSessionResponseDisposition))completionHandler
{
  _status = [response isKindOfClass:NSHTTPURLResponse.class] ? ((NSHTTPURLResponse *)response).statusCode : 0;
  completionHandler(NSURLSessionResponseAllow);
}

- (void)URLSession:(NSURLSession *)session dataTask:(NSURLSessionDataTask *)dataTask didReceiveData:(NSData *)data
{
  [_data appendData:data];
}

- (void)URLSession:(NSURLSession *)session task:(NSURLSessionTask *)task didCompleteWithError:(NSError *)error
{
  if (error) {
    _reject(@"E_NETWORK", error.localizedDescription, error);
  } else {
    NSString *body = [[NSString alloc] initWithData:_data encoding:NSUTF8StringEncoding];
    _resolve(@{ @"status" : @(_status), @"body" : body ?: @"" });
  }
  [session finishTasksAndInvalidate];
}

@end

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

  NSMutableURLRequest *request = [NSMutableURLRequest requestWithURL:target
                                                         cachePolicy:NSURLRequestReloadIgnoringLocalCacheData
                                                     timeoutInterval:MAX(timeoutMs, 1000) / 1000.0];
  request.HTTPMethod = @"POST";
  request.HTTPBody = [body dataUsingEncoding:NSUTF8StringEncoding];
  [request setValue:@"application/json" forHTTPHeaderField:@"Content-Type"];

  NSURLSessionConfiguration *configuration = [NSURLSessionConfiguration ephemeralSessionConfiguration];
  configuration.HTTPShouldSetCookies = NO;
  configuration.URLCache = nil;

  AdenaStrictHttpRequest *delegate = [[AdenaStrictHttpRequest alloc] initWithResolve:resolve reject:reject];
  NSURLSession *session = [NSURLSession sessionWithConfiguration:configuration delegate:delegate delegateQueue:nil];

  [[session dataTaskWithRequest:request] resume];
}

@end
