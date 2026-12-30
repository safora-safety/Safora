# Add project specific ProGuard rules here.
# By default, the flags in this file are appended to flags specified
# in /usr/local/Cellar/android-sdk/24.3.3/tools/proguard/proguard-android.txt
# You can edit the include path and order by changing the proguardFiles
# directive in build.gradle.
#
# For more details, see
#   http://developer.android.com/guide/developing/tools/proguard.html

# Add any project specific keep options here:

# React Native & Native Modules
-keep class com.facebook.react.** { *; }
-keep @interface com.facebook.react.bridge.ReactMethod
-keep @interface com.facebook.react.module.annotations.ReactModule
-keep @com.facebook.react.module.annotations.ReactModule class * { *; }
-keepclassmembers class * extends com.facebook.react.bridge.NativeModule {
    @com.facebook.react.bridge.ReactMethod *;
}
-keepclassmembers class * {
    @com.facebook.react.bridge.ReactMethod <methods>;
    @com.facebook.react.uimanager.annotations.ReactProp <methods>;
    @com.facebook.react.uimanager.annotations.ReactPropGroup <methods>;
}
-keepattributes *Annotation*,Signature,InnerClasses,EnclosingMethod

# OkHttp & Okio (used by NativeSosSender & React Native networking)
-dontwarn okhttp3.**
-dontwarn okio.**
-dontwarn javax.annotation.**
-dontwarn org.conscrypt.**
-dontwarn org.bouncycastle.**
-dontwarn org.openjsse.**
-keepnames class okhttp3.internal.publicsuffix.PublicSuffixDatabase

# React Native Screens & Fragment preservation
-keep class com.swmansion.rnscreens.** { *; }

# React Native Safe Area Context
-keep class com.th3rdwave.safeareacontext.** { *; }

# React Native Maps
-keep class com.rnmaps.** { *; }

# AsyncStorage (v3 Room DB & legacy)
-keep class org.asyncstorage.** { *; }
-keep class com.reactnativecommunity.asyncstorage.** { *; }

# Nitro Modules
-keep class com.margelo.nitro.** { *; }

# Firebase
-keep class com.google.firebase.** { *; }
-dontwarn com.google.firebase.**

# Firebase Crashlytics (readable release stack traces)
-keepattributes SourceFile,LineNumberTable
-renamesourcefileattribute SourceFile

# Keychain, Device Info, Google Sign-In, Geolocation, WebView, Image Picker, Config
-keep class com.oblador.keychain.** { *; }
-keep class com.learnium.RNDeviceInfo.** { *; }
-keep class com.reactnativegooglesignin.** { *; }
-keep class com.reactnativecommunity.geolocation.** { *; }
-keep class com.reactnativecommunity.webview.** { *; }
-keep class com.imagepicker.** { *; }
-keep class com.lugg.RNCConfig.** { *; }

# Google Play Services & OAuth
-keep class com.google.android.gms.** { *; }
-dontwarn com.google.android.gms.**

# Custom Foreground Service & Bridge
-keep class com.mobile.BuildConfig { *; }
-keep class com.mobile.SafeWalkService* { *; }
-keep class com.mobile.SafeWalkService** { *; }
-keep class com.mobile.SafeWalkServiceModule** { *; }
-keep class com.mobile.SafeWalkServicePackage** { *; }

# Phase 5 Native Triggers & Flavor Capabilities
-keep class com.mobile.SafeWalkService { *; }
-keep class com.mobile.SafeWalkServiceModule { *; }
-keep class com.mobile.SafeWalkServicePackage { *; }
-keep class com.mobile.SaforaTriggers* { *; }
-keep class com.mobile.SaforaTriggersModule { *; }
-keep class com.mobile.SaforaTriggersPackage { *; }
-keep class com.mobile.SaforaTtsModule { *; }
-keep class com.mobile.GuardForegroundService { *; }
-keep class com.mobile.SosAudioPromptActivity { *; }
-keep class com.mobile.SaforaTileService { *; }
-keep class com.mobile.SaforaSosWidgetProvider { *; }
-keep class com.mobile.SaforaWidgetActionReceiver { *; }
-keep class com.mobile.GuardBootReceiver { *; }
-keep class com.mobile.AudioPromptDismissReceiver { *; }
# Only present in the apk flavor (not play flavor)
-dontwarn com.mobile.VolumePanicAccessibilityService
-keep class com.mobile.VolumePanicAccessibilityService { *; }
-dontwarn com.mobile.QuickSosButtonAccessibilityService
-keep class com.mobile.QuickSosButtonAccessibilityService { *; }
-keep class com.mobile.FlavorCapabilities { *; }
-keep class com.mobile.NativeSosSender { *; }
-keep class com.mobile.SecureTokenStore { *; }

