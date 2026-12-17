#import <Cocoa/Cocoa.h>
#import <AVFoundation/AVFoundation.h>
#import <CoreAudio/CoreAudio.h>
#import <CoreAudio/CATapDescription.h>
#import <CoreAudio/AudioHardwareTapping.h>
#import <unistd.h>
#import <signal.h>

// Only include the chosen player's own process family. No microphone, global
// mix, device routing change or system output recording fallback.
static AudioObjectPropertyAddress addr(AudioObjectPropertySelector s) {
    return (AudioObjectPropertyAddress){s,kAudioObjectPropertyScopeGlobal,kAudioObjectPropertyElementMain};
}
static NSString *bundleID(NSString *key) {
    return (@{@"qq":@"com.tencent.QQMusicMac", @"netease":@"com.netease.163music"})[key];
}
static NSArray *ids(NSString *key) {
    if ([key isEqual:@"qq"]) return @[@"com.tencent.QQMusicMac"];
    if ([key isEqual:@"netease"]) return @[@"com.netease.163music", @"com.netease.163music.helper", @"com.netease.163music.helper.renderer", @"com.netease.163music.helper.gpu", @"com.netease.163music.helper.plugin"];
    return @[];
}
static NSArray<NSNumber*> *audioProcesses(NSString *key) {
    UInt32 bytes=0;
    AudioObjectPropertyAddress a=addr(kAudioHardwarePropertyProcessObjectList);
    if(AudioObjectGetPropertyDataSize(kAudioObjectSystemObject,&a,0,NULL,&bytes) || !bytes) return @[];
    NSMutableData *storage=[NSMutableData dataWithLength:bytes];
    if(AudioObjectGetPropertyData(kAudioObjectSystemObject,&a,0,NULL,&bytes,storage.mutableBytes)) return @[];
    AudioObjectID *list=storage.mutableBytes;
    NSMutableArray *selected=[NSMutableArray array];
    NSArray *allowed=ids(key);
    for(UInt32 i=0;i<bytes/sizeof(AudioObjectID);i++){
        AudioObjectPropertyAddress p=addr(kAudioProcessPropertyPID);
        pid_t pid=0;
        UInt32 n=sizeof(pid);
        if(AudioObjectGetPropertyData(list[i],&p,0,NULL,&n,&pid) || pid<=0) continue;
        NSRunningApplication *running=[NSRunningApplication runningApplicationWithProcessIdentifier:pid];
        if(running.bundleIdentifier && [allowed containsObject:running.bundleIdentifier])
            [selected addObject:@(list[i])];
    }
    return selected;
}
static volatile sig_atomic_t stopping=0;
static void quitSignal(int s){stopping=1;}
static int fail(int code){fprintf(stderr,"WAKAMUSIC_ERROR %d\n",code);return code;}
static int capture(NSString *key) {
    NSString *app=bundleID(key);
    if(!app) return fail(20);
    NSArray *running=[NSRunningApplication runningApplicationsWithBundleIdentifier:app];
    if(!running.count){
        NSURL *url=[NSWorkspace.sharedWorkspace URLForApplicationWithBundleIdentifier:app];
        if(!url) return fail(21);
        [NSWorkspace.sharedWorkspace openURL:url];
        for(int i=0;i<150 && !running.count && !stopping;i++){
            [NSRunLoop.currentRunLoop runUntilDate:[NSDate dateWithTimeIntervalSinceNow:0.1]];
            running=[NSRunningApplication runningApplicationsWithBundleIdentifier:app];
        }
    }
    if(!running.count||stopping) return fail(22);
    NSArray *procs=audioProcesses(key);
    if (@available(macOS 26,*)) { /* bundle filtering covers late playback */ }
    else {
        for (int i=0;i<100 && !procs.count && !stopping;i++){
            usleep(100000);
            procs=audioProcesses(key);
        }
        if(!procs.count) return fail(22);
    }
    CATapDescription *desc=[[CATapDescription alloc] initStereoMixdownOfProcesses:procs];
    desc.privateTap=YES; desc.exclusive=NO; desc.muteBehavior=CATapUnmuted;
    desc.name=[@"Wakamusic • " stringByAppendingString:[key isEqual:@"qq"]?@"QQ Music":@"网易云音乐"];
    desc.UUID=[NSUUID UUID];
    if(@available(macOS 26,*)){
        desc.bundleIDs=ids(key);
        desc.processRestoreEnabled=YES;
    }
    if(desc.isExclusive || !ids(key).count) return fail(20);
    AudioObjectID tap=0,device=0;
    AudioDeviceIOProcID proc=NULL;
    if(AudioHardwareCreateProcessTap(desc,&tap) || !tap) return fail(23);
    @try {
        NSDictionary *spec=@{
            @kAudioAggregateDeviceUIDKey:NSUUID.UUID.UUIDString,
            @kAudioAggregateDeviceNameKey:desc.name,
            @kAudioAggregateDeviceIsPrivateKey:@YES,
            @kAudioAggregateDeviceIsStackedKey:@NO,
            @kAudioAggregateDeviceTapAutoStartKey:@YES,
            @kAudioAggregateDeviceTapListKey:@[@{@kAudioSubTapUIDKey:desc.UUID.UUIDString,
                                                @kAudioSubTapDriftCompensationKey:@YES}]
        };
        if(AudioHardwareCreateAggregateDevice((__bridge CFDictionaryRef)spec,&device)||!device) return fail(24);
        AudioStreamBasicDescription fmt={0};
        UInt32 len=sizeof(fmt);
        AudioObjectPropertyAddress f=addr(kAudioDevicePropertyStreamFormat);
        f.mScope=kAudioDevicePropertyScopeInput;
        if(AudioObjectGetPropertyData(device,&f,0,NULL,&len,&fmt) || !fmt.mBytesPerFrame || fmt.mSampleRate<8000 || fmt.mChannelsPerFrame!=2) return fail(25);
        AVAudioFormat *inFormat=[[AVAudioFormat alloc] initWithStreamDescription:&fmt];
        AVAudioFormat *outFormat=[[AVAudioFormat alloc] initWithCommonFormat:AVAudioPCMFormatInt16 sampleRate:48000 channels:2 interleaved:YES];
        AVAudioConverter *convert=[[AVAudioConverter alloc] initFromFormat:inFormat toFormat:outFormat];
        if(!convert) return fail(25);
        dispatch_queue_t io=dispatch_queue_create("app.wakamusic.tap",DISPATCH_QUEUE_SERIAL);
        dispatch_queue_t writer=dispatch_queue_create("app.wakamusic.resample",DISPATCH_QUEUE_SERIAL);
        dispatch_semaphore_t space=dispatch_semaphore_create(12);
        UInt32 stride=fmt.mBytesPerFrame;
        OSStatus status=AudioDeviceCreateIOProcIDWithBlock(&proc,device,io,^(const AudioTimeStamp *now,const AudioBufferList *in,const AudioTimeStamp *it,AudioBufferList *out,const AudioTimeStamp *ot) {
            if(stopping || !in || !in->mNumberBuffers || !in->mBuffers[0].mData) return;
            UInt32 frames=in->mBuffers[0].mDataByteSize/stride;
            if(!frames || frames>32768 || dispatch_semaphore_wait(space,DISPATCH_TIME_NOW)) return;
            @autoreleasepool {
                AVAudioPCMBuffer *buf=[[AVAudioPCMBuffer alloc] initWithPCMFormat:inFormat frameCapacity:frames];
                buf.frameLength=frames;
                AudioBufferList *dest=buf.mutableAudioBufferList;
                if(!dest||dest->mNumberBuffers!=in->mNumberBuffers){dispatch_semaphore_signal(space);return;}
                for(UInt32 i=0;i<dest->mNumberBuffers;i++){
                    UInt32 size=dest->mBuffers[i].mDataByteSize;
                    if(!in->mBuffers[i].mData || in->mBuffers[i].mDataByteSize<size){dispatch_semaphore_signal(space);return;}
                    memcpy(dest->mBuffers[i].mData,in->mBuffers[i].mData,size);
                }
                dispatch_async(writer,^{
                    @autoreleasepool {
                        AVAudioPCMBuffer *pcm=[[AVAudioPCMBuffer alloc] initWithPCMFormat:outFormat frameCapacity:(UInt32)ceil(frames*48000.0/inFormat.sampleRate)+128];
                        __block BOOL used=NO;
                        NSError *error=nil;
                        [convert convertToBuffer:pcm error:&error withInputFromBlock:^AVAudioBuffer *(AVAudioPacketCount wanted,AVAudioConverterInputStatus *st) {
                            if(used){*st=AVAudioConverterInputStatus_NoDataNow;return nil;}
                            used=YES;*st=AVAudioConverterInputStatus_HaveData;return buf;
                        }];
                        if(error) stopping=1;
                        if(pcm.frameLength && !stopping){
                            const char *p=pcm.audioBufferList->mBuffers[0].mData;
                            int remain=(int)pcm.frameLength*4;
                            while(remain>0){
                                ssize_t w=write(STDOUT_FILENO,p,remain);
                                if(w<=0){stopping=1;break;}
                                remain-=(int)w;p+=w;
                            }
                        }
                    }
                    dispatch_semaphore_signal(space);
                });
            }
        });
        if(status || !proc || AudioDeviceStart(device,proc)) return fail(23);
        fprintf(stderr,"WAKAMUSIC_READY\n"); fflush(stderr);
        pid_t parent=getppid();
        while(!stopping && getppid()==parent && parent>1) {
            @autoreleasepool {
                [NSRunLoop.currentRunLoop runUntilDate:[NSDate dateWithTimeIntervalSinceNow:.3]];
                if(![NSRunningApplication runningApplicationsWithBundleIdentifier:app].count) break;
            }
        }
        return 0;
    } @finally {
        if(proc){AudioDeviceStop(device,proc);AudioDeviceDestroyIOProcID(device,proc);}
        if(device) AudioHardwareDestroyAggregateDevice(device);
        AudioHardwareDestroyProcessTap(tap);
    }
}
@interface Wakamusic : NSObject<NSApplicationDelegate>
@property(strong) NSTask *task;
@property(strong) NSStatusItem *status;
@end
@implementation Wakamusic
-(void)applicationDidFinishLaunching:(NSNotification*)note {
    NSURL *root=[NSBundle.mainBundle.resourceURL URLByAppendingPathComponent:@"app"];
    self.status=[NSStatusBar.systemStatusBar statusItemWithLength:NSVariableStatusItemLength];
    self.status.button.image=[NSImage imageWithSystemSymbolName:@"waveform.circle.fill" accessibilityDescription:@"Wakamusic"];
    self.status.button.toolTip=@"Wakamusic · Discord radio";
    NSMenu *menu=[NSMenu new];
    [menu addItemWithTitle:@"Wakamusic · Discord radio" action:nil keyEquivalent:@""];
    [menu addItemWithTitle:@"Quit Wakamusic" action:@selector(terminate:) keyEquivalent:@"q"];
    self.status.menu=menu;
    self.task=[NSTask new];
    self.task.currentDirectoryURL=root;
    self.task.executableURL=[root URLByAppendingPathComponent:@"runtime/node"];
    self.task.arguments=@[@"server.mjs"];
    self.task.environment=@{@"HOME":NSHomeDirectory(),@"PATH":@"/usr/bin:/bin:/usr/sbin:/sbin",@"WAKAMUSIC_CAPTURE":NSBundle.mainBundle.executablePath,@"TMPDIR":NSTemporaryDirectory()};
    self.task.standardOutput=NSFileHandle.fileHandleWithNullDevice;
    self.task.standardError=NSFileHandle.fileHandleWithNullDevice;
    self.task.terminationHandler=^(NSTask *task){dispatch_async(dispatch_get_main_queue(),^{[NSApp terminate:nil];});};
    NSError *error=nil;
    if(![self.task launchAndReturnError:&error]) {
        NSAlert *alert=[NSAlert alertWithError:error]; [alert runModal]; [NSApp terminate:nil];
    }
}
-(BOOL)applicationShouldHandleReopen:(NSApplication*)app hasVisibleWindows:(BOOL)visible {
    if(self.task.running) kill(self.task.processIdentifier,SIGUSR2);
    return NO;
}
-(void)applicationWillTerminate:(NSNotification*)note { if(self.task.running) [self.task terminate]; }
@end
int main(int argc,const char **argv) {
    @autoreleasepool {
        if(argc==3){
            NSString *key=[NSString stringWithUTF8String:argv[2]];
            if(!bundleID(key)) return fail(20);
            if(!strcmp(argv[1],"--check")){
                printf("%s %s\n",key.UTF8String,[NSWorkspace.sharedWorkspace URLForApplicationWithBundleIdentifier:bundleID(key)]?"installed":"missing");return 0;
            }
            if(!strcmp(argv[1],"--capture")){
                signal(SIGTERM,quitSignal);signal(SIGINT,quitSignal);signal(SIGPIPE,SIG_IGN);
                return capture(key);
            }
            return fail(20);
        }
        NSApplication *app=[NSApplication sharedApplication];
        Wakamusic *delegate=[Wakamusic new]; app.delegate=delegate;
        [app run];
    }
    return 0;
}
