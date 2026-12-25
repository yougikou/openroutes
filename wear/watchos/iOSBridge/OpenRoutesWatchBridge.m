#import <React/RCTBridgeModule.h>

@interface RCT_EXTERN_MODULE(OpenRoutesWear, NSObject)

RCT_EXTERN_METHOD(isAvailable:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(sendRoutePackage:(NSString *)payloadJson
                  manifestJson:(NSString *)manifestJson
                  tileFilePaths:(NSArray<NSString *> *)tileFilePaths
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)

@end
