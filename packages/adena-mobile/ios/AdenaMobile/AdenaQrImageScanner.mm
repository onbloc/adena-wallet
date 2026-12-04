#import <AdenaMobileSpecs/AdenaMobileSpecs.h>
#import <CoreImage/CoreImage.h>
#import <Vision/Vision.h>

// TurboModule `AdenaQrImageScanner` (registered through codegenConfig.ios.modulesProvider).
// Reads QR codes in a picked photo with the system frameworks, so iOS needs no MLKit.
@interface AdenaQrImageScanner : NativeAdenaQrImageScannerSpecBase <NativeAdenaQrImageScannerSpec>
@end

@implementation AdenaQrImageScanner

+ (NSString *)moduleName
{
  return @"AdenaQrImageScanner";
}

- (std::shared_ptr<facebook::react::TurboModule>)getTurboModule:(const facebook::react::ObjCTurboModule::InitParams &)params
{
  return std::make_shared<facebook::react::NativeAdenaQrImageScannerSpecJSI>(params);
}

- (void)scanQrCodes:(NSString *)uri resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject
{
  dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
    NSURL *url = [uri hasPrefix:@"file:"] ? [NSURL URLWithString:uri] : [NSURL fileURLWithPath:uri];
    // EXIF orientation applied, so a rotated photo is read upright.
    CIImage *image = url ? [CIImage imageWithContentsOfURL:url options:@{ kCIImageApplyOrientationProperty : @YES }] : nil;

    if (!image) {
      reject(@"E_IMAGE", @"Could not load this photo", nil);
      return;
    }

    NSMutableOrderedSet<NSString *> *payloads = [NSMutableOrderedSet orderedSet];
    VNDetectBarcodesRequest *request = [VNDetectBarcodesRequest new];
    request.symbologies = @[ VNBarcodeSymbologyQR ];

    if ([[[VNImageRequestHandler alloc] initWithCIImage:image options:@{}] performRequests:@[ request ] error:nil]) {
      for (VNBarcodeObservation *observation in request.results) {
        if (observation.payloadStringValue.length > 0) {
          [payloads addObject:observation.payloadStringValue];
        }
      }
    }

    // Core Image as a fallback, e.g. where Vision cannot run its detector.
    if (payloads.count == 0) {
      CIDetector *detector = [CIDetector detectorOfType:CIDetectorTypeQRCode context:nil options:@{ CIDetectorAccuracy : CIDetectorAccuracyHigh }];

      for (CIFeature *feature in [detector featuresInImage:image]) {
        NSString *message = [feature isKindOfClass:CIQRCodeFeature.class] ? ((CIQRCodeFeature *)feature).messageString : nil;

        if (message.length > 0) {
          [payloads addObject:message];
        }
      }
    }

    resolve(payloads.array);
  });
}

@end
