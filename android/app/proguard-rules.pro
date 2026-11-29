# Square Mobile Payments SDK ProGuard / R8 Rules
-keep class com.squareup.sdk.mobilepayments.** { *; }
-dontwarn com.squareup.sdk.mobilepayments.**

# Jetpack Compose & Kotlin Serialization Rules
-keepattributes *Annotation*,Signature,InnerClasses,EnclosingMethod
-keepclassmembers class * {
    @androidx.compose.runtime.Composable *;
}
-dontwarn sun.misc.Unsafe
