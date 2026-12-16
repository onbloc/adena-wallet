#import "AdenaStrictHttpRequest.h"

// One request on its own ephemeral session; the session keeps this delegate alive until it is invalidated.
@interface AdenaStrictHttpRequest () <NSURLSessionDataDelegate>
@end

@implementation AdenaStrictHttpRequest {
  AdenaStrictHttpCompletion _completion;
  NSMutableData *_data;
  NSInteger _status;
}

+ (void)postJson:(NSURL *)url body:(NSString *)body timeout:(NSTimeInterval)timeout completion:(AdenaStrictHttpCompletion)completion
{
  NSMutableURLRequest *request = [NSMutableURLRequest requestWithURL:url
                                                         cachePolicy:NSURLRequestReloadIgnoringLocalCacheData
                                                     timeoutInterval:timeout];
  request.HTTPMethod = @"POST";
  request.HTTPBody = [body dataUsingEncoding:NSUTF8StringEncoding];
  [request setValue:@"application/json" forHTTPHeaderField:@"Content-Type"];

  NSURLSessionConfiguration *configuration = [NSURLSessionConfiguration ephemeralSessionConfiguration];
  configuration.HTTPShouldSetCookies = NO;
  configuration.URLCache = nil;

  AdenaStrictHttpRequest *delegate = [AdenaStrictHttpRequest new];
  delegate->_completion = [completion copy];
  delegate->_data = [NSMutableData data];

  NSURLSession *session = [NSURLSession sessionWithConfiguration:configuration delegate:delegate delegateQueue:nil];
  [[session dataTaskWithRequest:request] resume];
}

// Refusing the redirect completes the task with the 3xx response.
- (void)URLSession:(NSURLSession *)session
                          task:(NSURLSessionTask *)task
    willPerformHTTPRedirection:(NSHTTPURLResponse *)response
                    newRequest:(NSURLRequest *)request
             completionHandler:(void (^)(NSURLRequest *_Nullable))completionHandler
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
    _completion(0, nil, error);
  } else {
    _completion(_status, [[NSString alloc] initWithData:_data encoding:NSUTF8StringEncoding] ?: @"", nil);
  }
  [session finishTasksAndInvalidate];
}

@end
