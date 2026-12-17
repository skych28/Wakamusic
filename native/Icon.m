#import <Cocoa/Cocoa.h>
int main(void){
    @autoreleasepool {
        for(int side=16; side<=512; side*=2) {
            if(side==64) continue;
            for(int scale=1; scale<=2; scale++){
                int px=side*scale;
                NSBitmapImageRep *img=[[NSBitmapImageRep alloc] initWithBitmapDataPlanes:NULL pixelsWide:px pixelsHigh:px bitsPerSample:8 samplesPerPixel:4 hasAlpha:YES isPlanar:NO colorSpaceName:NSDeviceRGBColorSpace bytesPerRow:0 bitsPerPixel:0];
                [NSGraphicsContext saveGraphicsState];
                [NSGraphicsContext setCurrentContext:[NSGraphicsContext graphicsContextWithBitmapImageRep:img]];
                NSAffineTransform *tr=[NSAffineTransform transform];[tr scaleBy:px/56.0];[tr translateXBy:4 yBy:4];[tr concat];
                [[NSColor colorWithSRGBRed:.99 green:.33 blue:.17 alpha:1] setFill];
                [[NSBezierPath bezierPathWithRoundedRect:NSMakeRect(0,0,48,48) xRadius:11 yRadius:11] fill];
                [[NSColor colorWithWhite:.09 alpha:1] setFill];
                int h[]={4,18,30,16,6};
                for(int i=0;i<5;i++) [[NSBezierPath bezierPathWithRoundedRect:NSMakeRect(7.75+7*i,21.75-h[i]*.5,4.5,h[i]+4.5) xRadius:2.25 yRadius:2.25] fill];
                [NSGraphicsContext restoreGraphicsState];
                NSString *path=[NSString stringWithFormat:@"work/build.nosync/Wakamusic.iconset/icon_%dx%d%@.png",side,side,scale==1?@"":@"@2x"];
                if(![[img representationUsingType:NSBitmapImageFileTypePNG properties:@{}] writeToFile:path atomically:YES]) return 1;
            }
        }
    }
}
